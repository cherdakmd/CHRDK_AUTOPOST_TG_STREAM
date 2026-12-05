#!/usr/bin/env node
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PROJECT_ROOT = path.resolve(__dirname, '..');
const PORT = Number(process.env.PORT) || 3737;
const BASE_URL = `http://127.0.0.1:${PORT}`;

async function isServerAlive() {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 700);
    const res = await fetch(`${BASE_URL}/api/health`, { signal: controller.signal });
    clearTimeout(timer);
    return res.ok;
  } catch {
    return false;
  }
}

async function startBackground() {
  if (await isServerAlive()) {
    console.log(`[OK] Сервер CHRDK Autopost уже работает (${BASE_URL}).`);
    return;
  }

  const entryScript = path.join(PROJECT_ROOT, 'dist', 'index.js');
  const child = spawn(process.execPath, [entryScript], {
    cwd: PROJECT_ROOT,
    detached: true,
    windowsHide: true,
    stdio: 'ignore',
  });
  child.unref();

  for (let i = 0; i < 15; i += 1) {
    await new Promise((r) => setTimeout(r, 250));
    if (await isServerAlive()) {
      console.log(`[OK] Фоновый сервер запущен (${BASE_URL}).`);
      return;
    }
  }
  console.log(`[INFO] Команда запуска отправлена (${BASE_URL}).`);
}

async function stopBackground() {
  if (!(await isServerAlive())) {
    console.log('[OK] Сервер сейчас не запущен.');
    return;
  }
  try {
    await fetch(`${BASE_URL}/api/shutdown`, { method: 'POST' });
    console.log('[OK] Фоновый сервер остановлен.');
  } catch {
    console.log('[OK] Команда остановки отправлена.');
  }
}

const cmd = process.argv[2] || 'start';
if (cmd === 'stop') {
  await stopBackground();
} else {
  await startBackground();
}
