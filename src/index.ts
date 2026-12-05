import path from 'node:path';
import express from 'express';
import { ConfigStore, UPLOADS_DIR } from './store/configStore.js';
import { ObsService } from './services/obsService.js';
import { ProviderRegistry } from './providers/index.js';
import { AutopilotEngine } from './services/autopilotEngine.js';
import { createApiRouter } from './routes/api.js';

const PORT = Number(process.env.PORT) || 3737;
const HOST = process.env.HOST || '0.0.0.0';

async function bootstrap(): Promise<void> {
  const store = new ConfigStore();
  const initialConfig = store.getConfig();

  const providers = new ProviderRegistry();
  const obsService = new ObsService(initialConfig.obs);
  const engine = new AutopilotEngine(store, obsService, providers);

  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '5mb' }));

  // Allow iframe/CEF embedding & local file:// loader checks for OBS Custom Browser Docks & Arena Live Preview
  app.use((req, res, next) => {
    res.removeHeader('X-Frame-Options');
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, service: 'chrdk-autopost', port: PORT });
  });

  // Serve uploaded images/GIFs/videos
  app.use('/uploads', express.static(UPLOADS_DIR));

  // Serve API
  app.use('/api', createApiRouter(store, obsService, engine, providers));

  let serverRef: ReturnType<typeof app.listen> | null = null;

  const shutdown = async () => {
    if (serverRef) {
      serverRef.close();
    }
    await obsService.destroy();
    process.exit(0);
  };

  // Graceful local-only shutdown endpoint (replaces taskkill in stop scripts)
  app.post('/api/shutdown', (req, res) => {
    const remote = req.socket.remoteAddress || '';
    const isLoopback =
      remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
    if (!isLoopback) {
      res.status(403).json({ ok: false, error: 'Shutdown allowed from localhost only' });
      return;
    }
    res.json({ ok: true });
    setTimeout(() => void shutdown(), 150);
  });

  // Serve OBS Dock Frontend
  const publicDir = path.resolve(process.cwd(), 'public');
  app.use(express.static(publicDir));

  app.get('*', (_req, res) => {
    res.sendFile(path.join(publicDir, 'index.html'));
  });

  const server = app.listen(PORT, HOST, () => {
    console.log('');
    console.log('==========================================================');
    console.log('  🔴 CHRDK AUTOPOST — Док-панель для OBS Studio запущена!');
    console.log('==========================================================');
    console.log(`  URL для OBS Custom Dock:  http://localhost:${PORT}`);
    console.log(`  Сервер слушает адрес:     http://${HOST}:${PORT}`);
    console.log('----------------------------------------------------------');
    console.log('  Как добавить в OBS Studio:');
    console.log('  1. Док-панели -> Пользовательские док-панели браузера...');
    console.log(`  2. Имя: CHRDK Autopost  |  URL: http://localhost:${PORT}`);
    console.log('==========================================================');
    console.log('');

    engine.log('info', 'system', `Сервер CHRDK Autopost запущен на порту ${PORT}`);
    obsService.start();
  });

  serverRef = server;

  server.on('error', (err: NodeJS.ErrnoException) => {
    if (err.code === 'EADDRINUSE') {
      console.log(`[OK] Сервер CHRDK Autopost уже запущен на порту ${PORT}.`);
      process.exit(0);
    }
    console.error('Ошибка запуска сервера:', err);
    process.exit(1);
  });

  process.on('SIGINT', () => void shutdown());
  process.on('SIGTERM', () => void shutdown());
}

void bootstrap();
