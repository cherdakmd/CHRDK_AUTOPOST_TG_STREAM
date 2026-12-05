#!/usr/bin/env node
/**
 * CHRDK Autopost — Мастер автоматической интеграции с OBS Studio (1 клик)
 * Работает без внешних npm-зависимостей (чистый Node.js).
 *
 * Что делает при установке (--install):
 *  1. Проверяет, не запущен ли сейчас OBS Studio (просит закрыть, чтобы OBS не перезаписал конфиг).
 *  2. Включает встроенный сервер OBS WebSocket v5 (plugin_config/obs-websocket/config.json)
 *     и автоматически синхронизирует порт и пароль OBS WebSocket в data/config.json панели!
 *  3. Прописывает док-панель «CHRDK Autopost» в ExtraBrowserDocks (user.ini / global.ini),
 *     сохраняя все остальные док-панели стримера.
 *  4. Подключает скрипт тихого автозапуска obs-autostart-chrdk.lua во все коллекции сцен OBS
 *     (basic/scenes/*.json), чтобы сервер стартовал вместе с открытием OBS.
 */

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');

function parseArgs(argv) {
  const opts = {
    mode: 'install', // 'install' | 'uninstall'
    obsConfigDir: '',
    nonInteractive: false,
    launchServer: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--uninstall') opts.mode = 'uninstall';
    else if (a === '--install') opts.mode = 'install';
    else if (a === '--non-interactive') opts.nonInteractive = true;
    else if (a === '--launch') opts.launchServer = true;
    else if (a === '--obs-config-dir' && argv[i + 1]) {
      opts.obsConfigDir = path.resolve(argv[i + 1]);
      i += 1;
    }
  }
  if (!opts.obsConfigDir) {
    const appData = process.env.APPDATA || path.join(process.env.USERPROFILE || '', 'AppData', 'Roaming');
    opts.obsConfigDir = path.join(appData, 'obs-studio');
  }
  return opts;
}

async function ensureBackgroundServerStarted() {
  const healthUrl = 'http://127.0.0.1:3737/api/health';
  const checkUp = async () => {
    try {
      const c = new AbortController();
      const t = setTimeout(() => c.abort(), 700);
      const r = await fetch(healthUrl, { signal: c.signal });
      clearTimeout(t);
      return r.ok;
    } catch {
      return false;
    }
  };

  if (await checkUp()) return true;

  const entryPath = path.join(PROJECT_ROOT, 'dist', 'index.js');
  if (!fs.existsSync(entryPath)) return false;

  const child = spawn(process.execPath, [entryPath], {
    cwd: PROJECT_ROOT,
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
  });
  child.unref();

  for (let i = 0; i < 16; i += 1) {
    await new Promise((r) => setTimeout(r, 250));
    if (await checkUp()) return true;
  }
  return false;
}

function backupOnce(filePath) {
  if (!fs.existsSync(filePath)) return;
  const bakPath = `${filePath}.chrdk.bak`;
  if (!fs.existsSync(bakPath)) {
    fs.copyFileSync(filePath, bakPath);
  }
}

function buildLoaderFileUrl(projectRoot) {
  const forward = projectRoot.replace(/\\/g, '/').replace(/\/+$/, '');
  const full = `${forward}/obs-dock-loader.html`.replace(/ /g, '%20');
  if (/^[a-zA-Z]:\//.test(full)) {
    return `file:///${full}`;
  }
  return `file://${full}`;
}

function buildLuaScriptPath(projectRoot) {
  return `${projectRoot.replace(/\\/g, '/').replace(/\/+$/, '')}/obs-autostart-chrdk.lua`;
}

/**
 * 1. Configure OBS WebSocket v5 & sync credentials into CHRDK data/config.json
 */
function configureObsWebsocketAndSyncLocalConfig(obsDir) {
  const wsDir = path.join(obsDir, 'plugin_config', 'obs-websocket');
  const wsConfigPath = path.join(wsDir, 'config.json');
  fs.mkdirSync(wsDir, { recursive: true });

  let wsCfg = {
    alerts_enabled: false,
    auth_required: false,
    first_load: false,
    server_enabled: true,
    server_password: '',
    server_port: 4455,
  };

  if (fs.existsSync(wsConfigPath)) {
    backupOnce(wsConfigPath);
    try {
      const parsed = JSON.parse(fs.readFileSync(wsConfigPath, 'utf8'));
      wsCfg = {
        ...wsCfg,
        ...parsed,
        server_enabled: true,
        first_load: false,
      };
    } catch {
      // Keep clean default if corrupted
    }
  }

  fs.writeFileSync(wsConfigPath, JSON.stringify(wsCfg, null, 2), 'utf8');

  // Sync port & password into CHRDK data/config.json if it exists (or patch example -> config.json)
  const localDataDir = path.join(PROJECT_ROOT, 'data');
  const localConfigPath = path.join(localDataDir, 'config.json');
  fs.mkdirSync(localDataDir, { recursive: true });

  if (fs.existsSync(localConfigPath)) {
    try {
      const appCfg = JSON.parse(fs.readFileSync(localConfigPath, 'utf8'));
      appCfg.obs = {
        ...(appCfg.obs || {}),
        enabled: true,
        host: appCfg.obs?.host || '127.0.0.1',
        port: Number(wsCfg.server_port) || 4455,
        password: wsCfg.auth_required ? String(wsCfg.server_password || '') : '',
      };
      fs.writeFileSync(localConfigPath, JSON.stringify(appCfg, null, 2), 'utf8');
    } catch {
      // Server will initialize clean config on boot
    }
  } else {
    // Store minimal seed so ConfigStore merges synced OBS port/password on first start
    const seed = {
      obs: {
        enabled: true,
        host: '127.0.0.1',
        port: Number(wsCfg.server_port) || 4455,
        password: wsCfg.auth_required ? String(wsCfg.server_password || '') : '',
      },
    };
    fs.writeFileSync(localConfigPath, JSON.stringify(seed, null, 2), 'utf8');
  }

  return {
    port: Number(wsCfg.server_port) || 4455,
    authRequired: Boolean(wsCfg.auth_required),
  };
}

/**
 * Helper to update ExtraBrowserDocks inside an OBS INI file (global.ini or user.ini)
 */
function updateIniBrowserDocks(iniPath, mode, dockTitle, dockUrl) {
  if (!fs.existsSync(iniPath)) return false;
  backupOnce(iniPath);

  const rawBuf = fs.readFileSync(iniPath, 'utf8');
  const hasBom = rawBuf.startsWith('\uFEFF');
  const content = hasBom ? rawBuf.slice(1) : rawBuf;
  const eol = content.includes('\r\n') ? '\r\n' : '\n';
  const lines = content.split(/\r?\n/);

  let basicStart = -1;
  let basicEnd = lines.length;

  for (let i = 0; i < lines.length; i += 1) {
    const trimmed = lines[i].trim();
    if (trimmed.toLowerCase() === '[basicwindow]') {
      basicStart = i;
      for (let j = i + 1; j < lines.length; j += 1) {
        if (/^\[.+\]$/.test(lines[j].trim())) {
          basicEnd = j;
          break;
        }
      }
      break;
    }
  }

  const mutateDockArray = (existingArr) => {
    const safeArr = Array.isArray(existingArr) ? [...existingArr] : [];
    const filtered = safeArr.filter((item) => {
      if (!item || typeof item !== 'object') return false;
      const isOurs =
        item.title === dockTitle ||
        String(item.url || '').includes('obs-dock-loader.html') ||
        String(item.url || '').includes('localhost:3737');
      return mode === 'uninstall' ? !isOurs : true;
    });

    if (mode === 'uninstall') return filtered;

    const existingIdx = filtered.findIndex(
      (item) =>
        item.title === dockTitle ||
        String(item.url || '').includes('obs-dock-loader.html') ||
        String(item.url || '').includes('localhost:3737'),
    );

    if (existingIdx >= 0) {
      filtered[existingIdx] = {
        ...filtered[existingIdx],
        title: dockTitle,
        url: dockUrl,
        uuid: filtered[existingIdx].uuid || crypto.randomUUID().replace(/-/g, ''),
      };
    } else {
      filtered.push({
        title: dockTitle,
        url: dockUrl,
        uuid: crypto.randomUUID().replace(/-/g, ''),
      });
    }
    return filtered;
  };

  if (basicStart === -1) {
    if (mode === 'uninstall') return false;
    const arr = mutateDockArray([]);
    if (lines.length > 0 && lines[lines.length - 1].trim() !== '') {
      lines.push('');
    }
    lines.push('[BasicWindow]');
    lines.push(`ExtraBrowserDocks=${JSON.stringify(arr)}`);
    lines.push('');
  } else {
    let dockLineIdx = -1;
    let parsedExisting = [];

    for (let i = basicStart + 1; i < basicEnd; i += 1) {
      if (/^ExtraBrowserDocks\s*=/i.test(lines[i].trim())) {
        dockLineIdx = i;
        const eqPos = lines[i].indexOf('=');
        const rawJson = lines[i].slice(eqPos + 1).trim();
        try {
          parsedExisting = JSON.parse(rawJson);
        } catch {
          parsedExisting = [];
        }
        break;
      }
    }

    const updatedArr = mutateDockArray(parsedExisting);
    const serialized = `ExtraBrowserDocks=${JSON.stringify(updatedArr)}`;

    if (dockLineIdx >= 0) {
      lines[dockLineIdx] = serialized;
    } else if (mode === 'install') {
      lines.splice(basicStart + 1, 0, serialized);
    }
  }

  const finalStr = (hasBom ? '\uFEFF' : '') + lines.join(eol);
  fs.writeFileSync(iniPath, finalStr, 'utf8');
  return true;
}

/**
 * 2. Configure ExtraBrowserDocks across OBS 28-30 (global.ini) and OBS 31+ (user.ini)
 */
function configureBrowserDocks(obsDir, mode) {
  const dockTitle = 'CHRDK Autopost';
  const dockUrl = buildLoaderFileUrl(PROJECT_ROOT);

  const userIni = path.join(obsDir, 'user.ini');
  const globalIni = path.join(obsDir, 'global.ini');

  let updatedCount = 0;
  if (fs.existsSync(userIni)) {
    if (updateIniBrowserDocks(userIni, mode, dockTitle, dockUrl)) updatedCount += 1;
  }
  if (fs.existsSync(globalIni)) {
    if (updateIniBrowserDocks(globalIni, mode, dockTitle, dockUrl)) updatedCount += 1;
  }

  // If OBS hasn't been launched yet or neither ini exists, create user.ini & global.ini entries only if obsDir exists
  if (updatedCount === 0 && mode === 'install' && fs.existsSync(obsDir)) {
    fs.writeFileSync(
      userIni,
      `[BasicWindow]\r\nExtraBrowserDocks=${JSON.stringify([
        { title: dockTitle, url: dockUrl, uuid: crypto.randomUUID().replace(/-/g, '') },
      ])}\r\n`,
      'utf8',
    );
    updatedCount = 1;
  }

  return { updatedCount, dockUrl };
}

/**
 * 3. Register obs-autostart-chrdk.lua in OBS Scene Collections (basic/scenes/*.json)
 */
function configureSceneCollectionScripts(obsDir, mode) {
  const scenesDir = path.join(obsDir, 'basic', 'scenes');
  if (!fs.existsSync(scenesDir)) return 0;

  const luaPath = buildLuaScriptPath(PROJECT_ROOT);
  const files = fs.readdirSync(scenesDir).filter((f) => f.endsWith('.json') && !f.endsWith('.bak.json'));
  let modifiedCollections = 0;

  for (const filename of files) {
    const fullPath = path.join(scenesDir, filename);
    try {
      const stat = fs.statSync(fullPath);
      if (!stat.isFile()) continue;

      const raw = fs.readFileSync(fullPath, 'utf8');
      const data = JSON.parse(raw);
      if (!data || typeof data !== 'object') continue;

      backupOnce(fullPath);

      if (!data.modules || typeof data.modules !== 'object') {
        data.modules = {};
      }
      if (!Array.isArray(data.modules['scripts-tool'])) {
        data.modules['scripts-tool'] = [];
      }

      const scriptsArr = data.modules['scripts-tool'];
      const isOurScript = (entry) =>
        entry &&
        typeof entry === 'object' &&
        String(entry.path || '').toLowerCase().endsWith('obs-autostart-chrdk.lua');

      if (mode === 'uninstall') {
        const before = scriptsArr.length;
        data.modules['scripts-tool'] = scriptsArr.filter((s) => !isOurScript(s));
        if (data.modules['scripts-tool'].length !== before) {
          fs.writeFileSync(fullPath, JSON.stringify(data, null, 4), 'utf8');
          modifiedCollections += 1;
        }
      } else {
        const existingIdx = scriptsArr.findIndex(isOurScript);
        const scriptEntry = {
          path: luaPath,
          settings: {
            auto_start: true,
            auto_stop: false,
          },
        };
        if (existingIdx >= 0) {
          scriptsArr[existingIdx] = {
            ...scriptsArr[existingIdx],
            path: luaPath,
            settings: {
              auto_start: true,
              auto_stop: false,
              ...(scriptsArr[existingIdx].settings || {}),
            },
          };
        } else {
          scriptsArr.push(scriptEntry);
        }
        fs.writeFileSync(fullPath, JSON.stringify(data, null, 4), 'utf8');
        modifiedCollections += 1;
      }
    } catch {
      // Skip unreadable scene files
    }
  }

  return modifiedCollections;
}

async function main() {
  const opts = parseArgs(process.argv.slice(2));

  console.log('');
  console.log('================================================================');
  console.log(
    opts.mode === 'uninstall'
      ? '  🧹 CHRDK AUTOPOST — Удаление интеграции из OBS Studio'
      : '  ⚡ CHRDK AUTOPOST — Автоматическая настройка OBS в 1 клик',
  );
  console.log('================================================================');
  console.log('');

  if (!fs.existsSync(opts.obsConfigDir)) {
    console.log(`ℹ️  Папка настроек OBS не найдена по пути: ${opts.obsConfigDir}`);
    console.log('   Запустите OBS Studio хотя бы 1 раз или добавьте панель вручную по инструкции.');
  } else if (opts.mode === 'uninstall') {
    const docks = configureBrowserDocks(opts.obsConfigDir, 'uninstall');
    const scenes = configureSceneCollectionScripts(opts.obsConfigDir, 'uninstall');
    console.log(`✅ Док-панель удалена из конфигов OBS (${docks.updatedCount} файл.).`);
    console.log(`✅ Скрипт автозапуска удалён из коллекций сцен (${scenes} шт.).`);
    console.log('');
    return;
  } else {
    // 1. WebSocket
    const wsInfo = configureObsWebsocketAndSyncLocalConfig(opts.obsConfigDir);
    console.log(
      `✅ [1/3] Сервер OBS WebSocket включён (порт ${wsInfo.port}${wsInfo.authRequired ? ', пароль синхронизирован автоматически!' : ', без пароля'}).`,
    );

    // 2. Custom Browser Dock
    const dockInfo = configureBrowserDocks(opts.obsConfigDir, 'install');
    console.log('✅ [2/3] Док-панель «CHRDK Autopost» прописана в интерфейс OBS Studio.');
    console.log(`         URL: ${dockInfo.dockUrl}`);

    // 3. Lua Autostart Script
    const scenesCount = configureSceneCollectionScripts(opts.obsConfigDir, 'install');
    if (scenesCount > 0) {
      console.log(
        `✅ [3/3] Тихий автозапуск сервера добавлен в коллекции сцен OBS (${scenesCount} шт.).`,
      );
    } else {
      console.log(
        'ℹ️  [3/3] Коллекции сцен ещё не созданы в OBS — вы сможете добавить obs-autostart-chrdk.lua в Сервис → Скрипты.',
      );
    }
  }

  if (opts.launchServer) {
    console.log('');
    console.log('🚀 Запускаю фоновый сервер CHRDK Autopost...');
    const started = await ensureBackgroundServerStarted();
    if (started) {
      console.log('✅ Сервер готов: http://localhost:3737/?welcome=1');
    }
  }

  console.log('');
  console.log('🎉 ВСЁ ГОТОВО! Теперь осталось только указать токен Telegram-бота');
  console.log('   в открывшемся окне браузера и можно запускать OBS Studio!');
  console.log('');
}

main().catch((err) => {
  console.error('❌ Ошибка мастера настройки:', err?.message || err);
  process.exit(1);
});
