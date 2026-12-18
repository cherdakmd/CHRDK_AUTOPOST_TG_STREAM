const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

function setup() {
  let html = fs.readFileSync(path.join(__dirname, '../../CHRDK_OBS_Dock.html'), 'utf8');
  const anchor = "    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);\n    else init();";
  assert.ok(html.includes(anchor));
  html = html.replace(anchor, `
    persistConfig = function () {}; persistRuntime = function () {};
    renderAll = function () {}; renderHeaderAndBanners = function () {}; renderLiveTabFields = function () {};
    scheduleCardPreviewRefresh = function () {}; showToast = function () {};
    const storage = {};
    idbPut = async function (store, item) { storage[item.id] = JSON.parse(JSON.stringify(item)); };
    idbDelete = async function (store, id) { delete storage[id]; };
    window.T = {
      App, storage, createDefaultConfig, createDefaultRuntime, createDefaultPresets, createDefaultButtons, bindEvents, populateSettingsTab,
      tgPublishStreamStart, manualPinAction, executeStartPublish, executeStreamEndAction, postQueueTick,
      renderTemplateHtml, formatUptimeLabel, formatViewersLabel, validateTemplateHtml, twitchApplyInfo, twitchGetAssets,
      makeBackup, parseBackup, uid, drawCard, tgRequest,
      setRequest: function (fn) { tgRequest = fn; },
      setPublish: function (fn) { tgPublishStreamStart = fn; },
      setMedia: function (fn) { resolveMediaAttachment = fn; },
      setRoute: function (fn) { tgEnsureRoute = fn; },
      setSend: function (fn) { tgPublishStreamStart = fn; },
      setEnd: function (fn) { tgHandleStreamEnd = fn; },
      setFetchText: function (fn) { twitchFetchText = fn; }
    };
  `);
  const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'https://example.test/' });
  const t = dom.window.T;
  assert.ok(t, 'dock script loaded');
  t.App.config = t.createDefaultConfig();
  t.App.runtime = t.createDefaultRuntime();
  t.App.config.providers.telegram.botToken = '12345:testing';
  t.App.config.providers.telegram.chatId = '@test_channel';
  t.App.obsClient = { connected: true, streaming: true, simulated: false, streamDurationSec: 0 };
  return { dom, t };
}

// ----------------------------- Автозакреп на виду -----------------------------

test('quick pin toggle on live tab turns auto-pin off and stays in sync with settings', () => {
  const { dom, t } = setup();
  t.bindEvents(); t.populateSettingsTab(true);
  const doc = dom.window.document;
  const quick = doc.getElementById('chkPinQuick');
  const settings = doc.getElementById('chkPinMessage');
  assert.equal(quick.checked, true);
  quick.checked = false; quick.dispatchEvent(new dom.window.Event('change'));
  assert.equal(t.App.config.automation.pinMessage, false);
  assert.equal(settings.checked, false);
  settings.checked = true; settings.dispatchEvent(new dom.window.Event('change'));
  assert.equal(quick.checked, true);
  dom.window.close();
});

// ----------------------------- Замена закрепа, тихий пост, ошибка закрепа -----------------------------

test('replace pin unpins the latest message before pinning and silent post sets disable_notification', async () => {
  const { dom, t } = setup();
  const calls = [];
  t.setRequest(async (cfg, method, params) => {
    calls.push({ method, params });
    if (method === 'sendMessage') return { message_id: 7 };
    return true;
  });
  const ref = await t.tgPublishStreamStart(t.App.config, {
    textHtml: 'hi', media: null, buttons: [], disableWebPreview: true, silentPost: true,
    pinMessage: true, silentPin: true, replacePin: true, targetChatOverride: '@test_channel'
  });
  assert.deepEqual(calls.map(x => x.method), ['sendMessage', 'unpinChatMessage', 'pinChatMessage']);
  assert.equal(calls[0].params.disable_notification, true);
  assert.equal(calls[1].params.message_id, undefined);
  assert.equal(calls[2].params.message_id, 7);
  assert.equal(ref.pinned, true);
  dom.window.close();
});

test('failed pin records pinError and publish logs a visible warning', async () => {
  const { dom, t } = setup();
  t.setRoute(async () => 'ok');
  t.setMedia(async () => null);
  t.setRequest(async (cfg, method) => {
    if (method === 'sendMessage') return { message_id: 9 };
    if (method === 'pinChatMessage') throw new Error('Bad Request: not enough rights');
    return true;
  });
  const result = await t.executeStartPublish('manual');
  assert.equal(result.ok, true);
  const ref = t.App.runtime.activeSession.messages[0];
  assert.equal(ref.pinned, false);
  assert.match(ref.pinError, /not enough rights/);
  const warn = t.App.runtime.logs.find(x => x.level === 'warn' && /НЕ закреплён/.test(x.message));
  assert.ok(warn, 'warning about missing pin is logged');
  dom.window.close();
});

test('manual pin buttons act on the active post and unpin-all clears every chat once', async () => {
  const { dom, t } = setup();
  const calls = [];
  t.setRequest(async (cfg, method, params) => { calls.push({ method, params }); return true; });
  t.App.runtime.activeSession = {
    id: 's', startedAt: new Date().toISOString(), publishedAt: new Date().toISOString(),
    title: 'T', category: 'C', presetId: 'p', endedHandled: false,
    messages: [
      { chatId: '@a', messageId: 1, hasMedia: false, pinned: true },
      { chatId: '@b', messageId: 2, hasMedia: false, pinned: true }
    ]
  };
  await t.manualPinAction('unpin');
  assert.deepEqual(calls.map(x => x.method), ['unpinChatMessage', 'unpinChatMessage']);
  assert.equal(calls[0].params.message_id, 1);
  assert.equal(t.App.runtime.activeSession.messages[0].pinned, false);
  calls.length = 0;
  await t.manualPinAction('unpinAll');
  assert.deepEqual(calls.map(x => x.method), ['unpinAllChatMessages', 'unpinAllChatMessages']);
  assert.deepEqual(calls.map(x => x.params.chat_id), ['@a', '@b']);
  calls.length = 0;
  await t.manualPinAction('pin');
  assert.deepEqual(calls.map(x => x.method), ['pinChatMessage', 'pinChatMessage']);
  assert.equal(t.App.runtime.activeSession.messages[1].pinned, true);
  dom.window.close();
});

// ----------------------------- Мультипостинг -----------------------------

test('publication goes to the main channel and extra chats, deduplicated', async () => {
  const { dom, t } = setup();
  t.setRoute(async () => 'ok');
  t.setMedia(async () => null);
  const targets = [];
  t.setSend(async (cfg, payload) => { targets.push(payload.targetChatOverride); return { chatId: payload.targetChatOverride, messageId: targets.length, hasMedia: false, pinned: true }; });
  t.App.config.providers.telegram.extraChats = ['@second', '@second', '@test_channel'];
  const result = await t.executeStartPublish('manual');
  assert.equal(result.ok, true);
  assert.deepEqual(targets, ['@test_channel', '@second']);
  assert.equal(t.App.runtime.activeSession.messages.length, 2);
  dom.window.close();
});

// ----------------------------- {uptime} и {viewers} -----------------------------

test('uptime and viewers placeholders render and format correctly', () => {
  const { dom, t } = setup();
  assert.equal(t.formatUptimeLabel(45), '45 с');
  assert.equal(t.formatUptimeLabel(9 * 60), '9 мин');
  assert.equal(t.formatUptimeLabel(3 * 3600 + 12 * 60), '3 ч 12 мин');
  assert.equal(t.formatViewersLabel('1234567'), '1 234 567');
  assert.equal(t.formatViewersLabel(''), '');
  const html = t.renderTemplateHtml('{title} · {uptime} · {viewers} зрителей', {
    title: 'Стрим', uptime: '1 ч 5 мин', viewers: '1 200'
  });
  assert.equal(html, 'Стрим · 1 ч 5 мин · 1 200 зрителей');
  const end = t.renderTemplateHtml('🏁 Эфир длился {uptime}', { uptime: '2 ч 3 мин' });
  assert.equal(end, '🏁 Эфир длился 2 ч 3 мин');
  dom.window.close();
});

test('stream end fills uptime from the real session duration', async () => {
  const { dom, t } = setup();
  let payload = null;
  t.setEnd(async (cfg, p) => { payload = p; });
  t.App.runtime.activeSession = {
    id: 's', startedAt: new Date(Date.now() - 3 * 3600 * 1000).toISOString(),
    publishedAt: new Date(Date.now() - 3 * 3600 * 1000).toISOString(),
    title: 'T', category: 'C', presetId: t.App.config.presets[0].id, endedHandled: false,
    messages: [{ chatId: '@test_channel', messageId: 5, hasMedia: false, pinned: true }]
  };
  t.App.autopilot.activeSession = t.App.runtime.activeSession;
  t.App.config.presets[0].endTemplateHtml = '🏁 Длился {uptime}';
  await t.executeStreamEndAction();
  assert.ok(payload);
  assert.match(payload.endTextHtml, /Длился 3 ч \d+ мин/);
  dom.window.close();
});

// ----------------------------- Проверка HTML-тегов -----------------------------

test('template validation flags unsupported and unclosed tags and passes clean html', () => {
  const { dom, t } = setup();
  assert.equal(t.validateTemplateHtml('<b>Привет</b> <i>мир</i>').length, 0);
  const bad = t.validateTemplateHtml('<font color="red">x</font>');
  assert.equal(bad.length, 1);
  assert.match(bad[0], /<font>/);
  const unclosed = t.validateTemplateHtml('<b>текст');
  assert.equal(unclosed.length, 1);
  assert.match(unclosed[0], /не закрыт/);
  const noHref = t.validateTemplateHtml('<a>ссылка</a>');
  assert.match(noHref[0], /href/);
  dom.window.close();
});

// ----------------------------- Twitch: флаги и оформление -----------------------------

test('twitch apply respects pull flags but the manual button can force', () => {
  const { dom, t } = setup();
  t.App.config.twitch.pull = { title: false, category: true, avatar: true, brand: false };
  t.App.config.stream.title = 'Dock title';
  t.twitchApplyInfo({ login: 'chan', title: 'Live title', category: 'Minecraft', categoryAvailable: true, at: Date.now() });
  assert.equal(t.App.config.stream.title, 'Dock title');
  assert.equal(t.App.config.stream.category, 'Minecraft');
  t.twitchApplyInfo({ login: 'chan', title: 'Live title', category: 'Minecraft', categoryAvailable: true, at: Date.now() }, { manual: true });
  assert.equal(t.App.config.stream.title, 'Live title');
  dom.window.close();
});

test('twitch assets return brand when enabled and degrade gracefully without network', async () => {
  const { dom, t } = setup();
  t.App.config.twitch.channel = 'my_channel';
  t.App.config.twitch.pull = { title: true, category: true, avatar: false, brand: true };
  let assets = await t.twitchGetAssets();
  assert.equal(assets.brand, 'my_channel');
  assert.equal(assets.avatar, null);
  t.App.config.twitch.pull = { title: true, category: true, avatar: true, brand: false };
  t.setFetchText(async () => { throw new Error('offline'); });
  assets = await t.twitchGetAssets();
  assert.equal(assets.brand, '');
  assert.equal(assets.avatar, null);
  dom.window.close();
});

test('card draws the channel avatar and uses the pulled brand instead of streamer name', async () => {
  const { dom, t } = setup();
  const gradient = { addColorStop() {} };
  const texts = [], images = [];
  let clipped = false;
  const ctx = {
    createLinearGradient: () => gradient, createRadialGradient: () => gradient,
    fillText: (...args) => texts.push(args), measureText: text => ({ width: Array.from(String(text)).length * 20 }),
    drawImage: (...args) => images.push(args), fillRect() {}, strokeRect() {}, beginPath() {}, moveTo() {}, lineTo() {},
    stroke() {}, fill() {}, arc() {}, arcTo() {}, closePath() {}, save() {}, restore() {}, roundRect() {},
    clip() { clipped = true; }
  };
  const canvas = { getContext: () => ctx };
  const avatar = { width: 300, height: 300, url: 'avatar-img' };
  await t.drawCard(canvas, {
    streamerName: 'Стример из дока', title: 'Тест', category: 'Minecraft',
    settings: { theme: 'chrdk_dark' },
    assets: { avatar: avatar, brand: 'dedworkshop', login: 'dedworkshop' }
  });
  assert.ok(clipped, 'avatar is clipped into a circle');
  assert.ok(images.some(args => args[0] === avatar), 'avatar image is drawn');
  assert.ok(texts.some(args => args[0] === 'DEDWORKSHOP'), 'pulled brand replaces the streamer name');
  assert.ok(!texts.some(args => args[0] === 'СТРИМЕР ИЗ ДОКА'), 'manual streamer name is not drawn when brand is pulled');
  dom.window.close();
});

// ----------------------------- Резервная копия без медиа -----------------------------

test('backup can skip media and stays restorable', async () => {
  const { dom, t } = setup();
  t.App.config.providers.telegram.botToken = 'secret-token';
  const backup = await t.makeBackup(false, false);
  assert.equal(backup.files.length, 0);
  assert.equal(backup.includesMedia, false);
  const text = JSON.stringify(backup);
  assert.doesNotMatch(text, /secret-token/);
  const restored = t.parseBackup(text, t.createDefaultConfig());
  assert.equal(restored.files.length, 0);
  assert.equal(restored.config.presets.length >= 1, true);
  dom.window.close();
});

// ----------------------------- «Отправить сейчас» для очереди -----------------------------

test('queue send-now button posts immediately instead of waiting for the timer', async () => {
  const { dom, t } = setup();
  t.bindEvents();
  let sends = 0;
  t.setRoute(async () => 'ok');
  t.setMedia(async () => null);
  t.setSend(async () => { sends++; return { chatId: '@test_channel', messageId: 3, hasMedia: false, pinned: true }; });
  t.App.postQueue = { state: 'waiting', bot: '12345', chat: '@test_channel', nextAttempt: Date.now() + 60 * 60 * 1000 };
  const btn = dom.window.document.getElementById('btnSendPostQueueNow');
  btn.click();
  await new Promise(resolve => setTimeout(resolve, 20));
  assert.equal(sends, 1);
  assert.equal(t.App.postQueue, null);
  dom.window.close();
});
