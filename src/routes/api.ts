import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { Router, Request, Response } from 'express';
import multer from 'multer';
import { ConfigStore, UPLOADS_DIR } from '../store/configStore.js';
import { ObsService } from '../services/obsService.js';
import { AutopilotEngine } from '../services/autopilotEngine.js';
import { ProviderRegistry } from '../providers/index.js';
import { generateStreamCardPng } from '../services/cardGenerator.js';
import { CardTheme, ProviderId, StreamPreset } from '../types.js';

const storage = multer.diskStorage({
  destination: (_req, _file, cb) => {
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    cb(null, UPLOADS_DIR);
  },
  filename: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    const base = path
      .basename(file.originalname || 'media', ext)
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .slice(0, 40);
    const stamp = Date.now().toString(36);
    cb(null, `${base || 'media'}_${stamp}${ext}`);
  },
});

const ALLOWED_EXTS = new Set([
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.mp4',
  '.mov',
  '.webm',
]);

const upload = multer({
  storage,
  limits: { fileSize: 40 * 1024 * 1024 }, // 40 MB
  fileFilter: (_req, file, cb) => {
    const ext = path.extname(file.originalname || '').toLowerCase();
    if (!ALLOWED_EXTS.has(ext)) {
      cb(new Error(`Неподдерживаемый формат файла (${ext}). Разрешены: PNG, JPG, GIF, MP4, WEBP.`));
      return;
    }
    cb(null, true);
  },
});

export function createApiRouter(
  store: ConfigStore,
  obsService: ObsService,
  engine: AutopilotEngine,
  providers: ProviderRegistry,
): Router {
  const router = Router();

  // Initial & polling state
  router.get('/state', (_req: Request, res: Response) => {
    res.json(engine.getFullState());
  });

  // Real-time Server-Sent Events (SSE)
  router.get('/events', (req: Request, res: Response) => {
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const sendPayload = (payload: unknown) => {
      res.write(`event: state\ndata: ${JSON.stringify(payload)}\n\n`);
    };

    sendPayload(engine.getFullState());

    const onState = (payload: unknown) => {
      sendPayload(payload);
    };

    engine.on('stateChanged', onState);

    const heartbeat = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 18000);

    req.on('close', () => {
      clearInterval(heartbeat);
      engine.off('stateChanged', onState);
    });
  });

  // Quick update stream title / category / streamerName / activePresetId
  router.patch('/stream', (req: Request, res: Response) => {
    const { streamerName, title, category, activePresetId, applyPresetDefaults } = req.body ?? {};
    store.updateConfig((draft) => {
      if (typeof streamerName === 'string') {
        draft.stream.streamerName = streamerName.trim() || 'CHRDK';
      }
      if (typeof activePresetId === 'string') {
        const target = draft.presets.find((p) => p.id === activePresetId);
        if (target) {
          draft.stream.activePresetId = target.id;
          if (applyPresetDefaults) {
            draft.stream.title = target.defaultTitle;
            draft.stream.category = target.defaultCategory;
          }
        }
      }
      if (typeof title === 'string') {
        draft.stream.title = title;
      }
      if (typeof category === 'string') {
        draft.stream.category = category;
      }
    });
    engine.broadcastState();
    res.json({ ok: true, state: engine.getFullState() });
  });

  // Update automation settings
  router.put('/automation', (req: Request, res: Response) => {
    const body = req.body ?? {};
    store.updateConfig((draft) => {
      draft.automation = {
        ...draft.automation,
        ...body,
      };
    });
    engine.broadcastState();
    res.json({ ok: true, state: engine.getFullState() });
  });

  // Update OBS WebSocket settings
  router.put('/obs', async (req: Request, res: Response) => {
    const body = req.body ?? {};
    const updated = store.updateConfig((draft) => {
      draft.obs = {
        ...draft.obs,
        enabled: body.enabled !== undefined ? Boolean(body.enabled) : draft.obs.enabled,
        host: typeof body.host === 'string' ? body.host.trim() || '127.0.0.1' : draft.obs.host,
        port: body.port !== undefined ? Number(body.port) || 4455 : draft.obs.port,
        password: typeof body.password === 'string' ? body.password : draft.obs.password,
      };
    });
    await obsService.updateSettings(updated.obs);
    engine.broadcastState();
    res.json({ ok: true, state: engine.getFullState() });
  });

  router.post('/obs/reconnect', async (_req: Request, res: Response) => {
    const connected = await obsService.connectNow();
    res.json({ ok: connected, obs: obsService.getSnapshot() });
  });

  router.post('/obs/simulate/start', (_req: Request, res: Response) => {
    obsService.simulateStreamStart();
    res.json({ ok: true });
  });

  router.post('/obs/simulate/stop', (_req: Request, res: Response) => {
    obsService.simulateStreamStop();
    res.json({ ok: true });
  });

  // Update Providers config (Telegram / VK / MAX)
  router.put('/providers', (req: Request, res: Response) => {
    const body = req.body ?? {};
    store.updateConfig((draft) => {
      if (body.telegram && typeof body.telegram === 'object') {
        draft.providers.telegram = {
          ...draft.providers.telegram,
          ...body.telegram,
        };
      }
      if (body.vk && typeof body.vk === 'object') {
        draft.providers.vk = {
          ...draft.providers.vk,
          ...body.vk,
        };
      }
      if (body.max && typeof body.max === 'object') {
        draft.providers.max = {
          ...draft.providers.max,
          ...body.max,
        };
      }
    });
    engine.log('info', 'system', 'Настройки площадок сохранены.');
    res.json({ ok: true, state: engine.getFullState() });
  });

  // Test provider connection
  router.post('/providers/:id/test', async (req: Request, res: Response) => {
    const id = req.params.id as ProviderId;
    if (!['telegram', 'vk', 'max'].includes(id)) {
      res.status(400).json({ ok: false, details: 'Неизвестный провайдер' });
      return;
    }

    try {
      const tempConfig = store.getConfig();
      if (id === 'telegram' && req.body?.telegram) {
        tempConfig.providers.telegram = {
          ...tempConfig.providers.telegram,
          ...req.body.telegram,
        };
      }
      const provider = providers.get(id);
      const result = await provider.testConnection(tempConfig);
      engine.log(result.ok ? 'success' : 'warn', id, result.details);
      res.json(result);
    } catch (err: any) {
      const msg = err?.message || String(err);
      engine.log('error', id, `Проверка связи не удалась: ${msg}`);
      res.status(400).json({ ok: false, details: msg });
    }
  });

  // Create preset
  router.post('/presets', (req: Request, res: Response) => {
    const sourcePreset = store.getActivePreset();
    const newId = `preset_${crypto.randomUUID().slice(0, 8)}`;
    const name =
      typeof req.body?.name === 'string' && req.body.name.trim()
        ? req.body.name.trim()
        : `${sourcePreset.name} (копия)`;

    const created: StreamPreset = {
      ...structuredClone(sourcePreset),
      id: newId,
      name,
    };

    store.updateConfig((draft) => {
      draft.presets.push(created);
      draft.stream.activePresetId = created.id;
    });

    engine.log('info', 'system', `Создан новый пресет «${created.name}»`);
    res.json({ ok: true, preset: created, state: engine.getFullState() });
  });

  // Update preset
  router.put('/presets/:id', (req: Request, res: Response) => {
    const presetId = req.params.id;
    const patch = req.body ?? {};
    let found = false;

    store.updateConfig((draft) => {
      const idx = draft.presets.findIndex((p) => p.id === presetId);
      if (idx === -1) return;
      found = true;
      const current = draft.presets[idx];
      draft.presets[idx] = {
        ...current,
        ...patch,
        id: current.id,
        autoCard: {
          ...current.autoCard,
          ...(patch.autoCard ?? {}),
        },
        buttons: Array.isArray(patch.buttons) ? patch.buttons : current.buttons,
      };
    });

    if (!found) {
      res.status(404).json({ ok: false, error: 'Пресет не найден' });
      return;
    }

    engine.broadcastState();
    res.json({ ok: true, state: engine.getFullState() });
  });

  // Delete preset
  router.delete('/presets/:id', (req: Request, res: Response) => {
    const presetId = req.params.id;
    const cfg = store.getConfig();
    if (cfg.presets.length <= 1) {
      res.status(400).json({ ok: false, error: 'Нельзя удалить единственный пресет' });
      return;
    }

    store.updateConfig((draft) => {
      draft.presets = draft.presets.filter((p) => p.id !== presetId);
      if (draft.stream.activePresetId === presetId) {
        draft.stream.activePresetId = draft.presets[0].id;
      }
    });

    engine.log('info', 'system', 'Пресет удалён.');
    res.json({ ok: true, state: engine.getFullState() });
  });

  // Live Auto-Card PNG Preview
  router.get('/card-preview', (req: Request, res: Response) => {
    try {
      const cfg = store.getConfig();
      const preset = store.getActivePreset();

      const streamerName =
        typeof req.query.streamer === 'string' ? req.query.streamer : cfg.stream.streamerName;
      const title = typeof req.query.title === 'string' ? req.query.title : cfg.stream.title;
      const category =
        typeof req.query.category === 'string' ? req.query.category : cfg.stream.category;
      const theme = (
        typeof req.query.theme === 'string' ? req.query.theme : preset.autoCard.theme
      ) as CardTheme;
      const badgeText =
        typeof req.query.badgeText === 'string' ? req.query.badgeText : preset.autoCard.badgeText;
      const subtitleFooter =
        typeof req.query.subtitleFooter === 'string'
          ? req.query.subtitleFooter
          : preset.autoCard.subtitleFooter;
      const customBgFile =
        typeof req.query.customBgFile === 'string'
          ? req.query.customBgFile
          : preset.autoCard.customBgFile;
      const dimOpacity =
        req.query.dimOpacity !== undefined
          ? Number(req.query.dimOpacity)
          : preset.autoCard.dimOpacity;

      const png = generateStreamCardPng({
        streamerName,
        title,
        category,
        settings: {
          theme,
          badgeText,
          subtitleFooter,
          customBgFile,
          dimOpacity,
        },
      });

      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'no-store');
      res.send(png);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || String(err) });
    }
  });

  // Live OBS Scene Screenshot Preview
  router.get('/obs/screenshot-preview', async (req: Request, res: Response) => {
    try {
      const scene = typeof req.query.scene === 'string' ? req.query.scene : undefined;
      const buf = await obsService.captureSceneScreenshot(scene);
      if (!buf) {
        res.status(404).json({ ok: false, error: 'OBS не подключён' });
        return;
      }
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'no-store');
      res.send(buf);
    } catch (err: any) {
      res.status(500).json({ ok: false, error: err?.message || String(err) });
    }
  });

  // Media File Upload
  router.post('/upload', (req: Request, res: Response) => {
    upload.single('file')(req, res, (err: any) => {
      if (err) {
        res.status(400).json({ ok: false, error: err?.message || 'Ошибка загрузки файла' });
        return;
      }
      if (!req.file) {
        res.status(400).json({ ok: false, error: 'Файл не передан' });
        return;
      }
      engine.log('success', 'system', `Загружен медиафайл: ${req.file.filename}`);
      res.json({
        ok: true,
        filename: req.file.filename,
        url: `/uploads/${encodeURIComponent(req.file.filename)}`,
        uploadedFiles: store.listUploadedFiles(),
      });
    });
  });

  router.delete('/upload/:filename', (req: Request, res: Response) => {
    const safeName = path.basename(req.params.filename || '');
    if (!safeName || safeName.startsWith('.')) {
      res.status(400).json({ ok: false, error: 'Некорректное имя файла' });
      return;
    }
    const fullPath = path.join(UPLOADS_DIR, safeName);
    if (fs.existsSync(fullPath)) {
      fs.unlinkSync(fullPath);
    }
    engine.broadcastState();
    res.json({ ok: true, uploadedFiles: store.listUploadedFiles() });
  });

  // Autopilot manual & countdown actions
  router.post('/actions/publish', async (req: Request, res: Response) => {
    const mode = req.body?.mode === 'test' ? 'test' : 'manual';
    const result = await engine.executeStartPublish(mode);
    if (!result.ok) {
      res.status(400).json(result);
      return;
    }
    res.json(result);
  });

  router.post('/actions/countdown/cancel', (_req: Request, res: Response) => {
    engine.cancelCountdown();
    res.json({ ok: true });
  });

  router.post('/actions/countdown/confirm', async (_req: Request, res: Response) => {
    await engine.confirmCountdownNow();
    res.json({ ok: true });
  });

  router.post('/actions/cooldown/reset', (_req: Request, res: Response) => {
    engine.resetCooldown();
    res.json({ ok: true });
  });

  router.post('/actions/session/end-now', async (_req: Request, res: Response) => {
    const result = await engine.executeStreamEndAction();
    res.json(result);
  });

  router.delete('/logs', (_req: Request, res: Response) => {
    store.clearLogs();
    engine.broadcastState();
    res.json({ ok: true });
  });

  return router;
}
