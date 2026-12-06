const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
const { IDBFactory } = require('fake-indexeddb');
const html = fs.readFileSync(path.resolve(__dirname, '../../CHRDK_OBS_Dock.html'), 'utf8');
function setup() {
  const anchor = "    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);\n    else init();";
  assert.ok(html.includes(anchor));
  const instrumented = html.replace(anchor, `window.T = { App, createDefaultConfig, makeBackup, parseBackup, restoreBackup, idbPut, idbGet, idbAll, readinessSummary, bindEvents, setTest: fn => { tgTestConnection = fn; } };`);
  const dom = new JSDOM(instrumented, { runScripts: 'dangerously', url: 'https://example.test/', beforeParse(w) { w.indexedDB = new IDBFactory(); w.Blob = Blob; w.FileReader = class { readAsDataURL(blob) { blob.arrayBuffer().then(b => { this.result = 'data:' + blob.type + ';base64,' + Buffer.from(b).toString('base64'); this.onload(); }).catch(e => { this.error = e; this.onerror(); }); } }; } });
  const t = dom.window.T;
  t.App.config = t.createDefaultConfig();
  t.App.runtime = { lastAutopostAt: null, activeSession: null, logs: [] };
  t.App.obsClient = { connected: false, simulated: false, streaming: false };
  return { dom, t };
}

test('backup excludes secrets by default, includes media and restores atomically without touching runtime', async () => {
  const { dom, t } = setup(); const c = t.App.config;
  c.obs.password = 'obs-secret'; c.providers.telegram.botToken = 'bot-secret'; c.providers.telegram.mtApiHash = 'hash-secret';
  c.presets[0].autoCard.customBgFile = 'bg.png';
  await t.idbPut('files', { filename:'bg.png', kind:'image', mime:'image/png', updatedAt:'today', blob:new dom.window.Blob(['abc'], {type:'image/png'}) });
  await t.idbPut('kv', {id:'runtime', value:{lastAutopostAt:'kept'}});
  const data = await t.makeBackup(false);
  const text = JSON.stringify(data);
  assert.doesNotMatch(text, /obs-secret|bot-secret|hash-secret/);
  assert.equal(data.files.length, 1);
  const current = t.createDefaultConfig(); current.obs.password = 'current'; current.providers.telegram.botToken = 'current-token';
  const restored = t.parseBackup(text, current);
  assert.equal(restored.config.obs.password, 'current');
  assert.equal(restored.config.providers.telegram.botToken, 'current-token');
  await t.restoreBackup(restored);
  const image = await t.idbGet('files', 'bg.png');
  assert.equal(image.blob.size, 3); assert.equal((await t.idbGet('kv', 'runtime')).value.lastAutopostAt, 'kept');
  assert.equal((await t.idbGet('kv', 'config')).value.presets[0].autoCard.customBgFile, 'bg.png');
  dom.window.close();
});

test('explicit secrets backup round trips; corrupt and unrelated backups are rejected', async () => {
  const { dom, t } = setup(); t.App.config.providers.telegram.botToken = 'secret';
  const backup = await t.makeBackup(true); const current = t.createDefaultConfig();
  assert.equal(t.parseBackup(JSON.stringify(backup), current).config.providers.telegram.botToken, 'secret');
  assert.throws(() => t.parseBackup('{}', current));
  backup.config.presets = 'oops'; assert.throws(() => t.parseBackup(JSON.stringify(backup), current));
  backup.config = t.createDefaultConfig(); backup.files = [{filename:'x', kind:'image', mime:'image/png', updatedAt:'x', data:'broken'}];
  assert.throws(() => t.parseBackup(JSON.stringify(backup), current));
  dom.window.close();
});

test('readiness reports disconnected OBS, disabled automation, missing configuration and cooldown without sending posts', () => {
  const { dom, t } = setup();
  t.App.config.automation.autopostEnabled = false;
  t.App.runtime.lastAutopostAt = new Date().toISOString();
  t.App.config.presets[0].mediaMode = 'custom_media'; t.App.config.presets[0].customMediaFile = 'missing.jpg';
  const result = t.readinessSummary();
  for (const phrase of ['нет подтверждённого подключения', 'выключен', 'укажите токен и канал', 'Кулдаун', 'файл не найден', 'нет включённых кнопок']) assert.ok(result.includes(phrase), phrase);
  dom.window.close();
});

test('readiness button reports Telegram rights warning and does not publish', async () => {
  const { dom, t } = setup(); let checks = 0;
  t.App.config.providers.telegram.botToken = '123:token'; t.App.config.providers.telegram.chatId = '@channel';
  t.setTest(async () => { checks++; return {ok:true, details:'Канал виден. Права бота проверить не удалось.'}; });
  t.bindEvents();
  const button = dom.window.document.getElementById('btnReadiness'); button.click();
  await new Promise(resolve => setTimeout(resolve, 10));
  const result = dom.window.document.getElementById('readinessResult').textContent;
  assert.equal(checks, 1); assert.match(result, /Права бота проверить не удалось/); assert.match(result, /Пост не отправлялся/);
  assert.equal(button.disabled, false); dom.window.close();
});
