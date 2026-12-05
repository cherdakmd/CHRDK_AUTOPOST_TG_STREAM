const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const root = path.resolve(__dirname, '../..');
const html = fs.readFileSync(path.join(root, 'CHRDK_OBS_Dock.html'), 'utf8');

test('all distributed HTML copies are identical and versioned', () => {
  for (const file of ['index.html', 'docs/index.html', 'standalone/CHRDK_OBS_Dock.html'])
    assert.equal(fs.readFileSync(path.join(root, file), 'utf8'), html, file + ' differs from canonical HTML');
  assert.match(html, /const APP_VERSION = '\d+\.\d+\.\d+(?:-[\w.]+)?';/);
});

test('distribution contains no built-in MTProto credentials or executable files', () => {
  assert.match(html, /const TG_BUILTIN_API = \{ id: 0, hash: '' \};/);
  const forbidden = /\.(exe|bat|cmd|vbs|ps1|msi|dll|com|scr|jar)$/i;
  for (const file of fs.readdirSync(path.join(root, 'standalone'))) assert.doesNotMatch(file, forbidden);
});

function routes() {
  const anchor = "    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);\n    else init();";
  assert.ok(html.includes(anchor));
  const instrumented = html.replace(anchor, `
    renderHeaderAndBanners = function () {};
    window.T = { createDefaultConfig, tgProbeRoutes, setFetch: function (fn) { tgFetchOnce = fn; } };
  `);
  const dom = new JSDOM(instrumented, { runScripts: 'dangerously', url: 'https://example.test/' });
  return { dom, t: dom.window.T };
}

test('route checks disclose the token to enabled mirrors; disabled shared mirror receives no request', async () => {
  const { dom, t } = routes(); const cfg = t.createDefaultConfig(); const calls = [];
  cfg.providers.telegram.botToken = '12345:fake-test-token'; cfg.providers.telegram.mtEnabled = false;
  cfg.providers.telegram.apiBaseUrl = 'https://own.example';
  t.setFetch(async (base, token, method) => { calls.push({base, token, method}); return {id: 1}; });
  await t.tgProbeRoutes(cfg, true);
  const shared = 'https://chrdk-tg.deduscraftus.workers.dev';
  assert.ok(calls.some(x => x.base === shared && x.method === 'getMe' && x.token === cfg.providers.telegram.botToken));
  assert.ok(calls.some(x => x.base === 'https://own.example'));
  calls.length = 0; cfg.providers.telegram.useSharedMirror = false;
  await t.tgProbeRoutes(cfg, true);
  assert.ok(!calls.some(x => x.base === shared)); assert.ok(calls.some(x => x.base === 'https://own.example'));
  dom.window.close();
});

test('shared-mirror disclosure remains visible in the dock and distribution instructions', () => {
  const { dom } = routes();
  const checkbox = dom.window.document.getElementById('chkTgSharedMirror');
  assert.ok(checkbox);
  const text = checkbox.closest('.toggle-row').textContent;
  assert.match(text, /При проверке маршрутов/);
  assert.match(text, /токеном бота/);
  assert.match(text, /выключите/);
  const instructions = fs.readFileSync(path.join(root, 'standalone/ПРОЧИТАЙ_МЕНЯ.txt'), 'utf8');
  assert.match(instructions, /токен бота передаётся ему даже при наличии другого пути/);
  dom.window.close();
});
