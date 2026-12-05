const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');
function setup(realDB = null) {
  let html = fs.readFileSync(path.join(__dirname, '../../CHRDK_OBS_Dock.html'), 'utf8');
  const anchor = "    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);\n    else init();";
  html = html.replace(anchor, `
    persistConfig = function () {}; persistRuntime = function () {};
    renderAll = function () {}; renderHeaderAndBanners = function () {}; renderLiveTabFields = function () {};
    scheduleCardPreviewRefresh = function () {}; showToast = function () {};
    const storage = {};
    if (!window.useRealDB) {
      idbPut = async function (store, item) { storage[item.id] = JSON.parse(JSON.stringify(item)); };
      idbDelete = async function (store, id) { delete storage[id]; };
    }
    window.Q = { App, storage, postQueueTick, postQueueLoad, onObsStreamStopped, executeStartPublish, tgRequest, testWebSocketPost, createDefaultConfig, createDefaultRuntime, resolveCardTheme,
      setTwitchFetch: function(fn) { twitchFetchInfo = fn; },
      setRoute: function (fn) { tgEnsureRoute = fn; }, setSend: function (fn) { tgPublishStreamStart = fn; },
      setMedia: function (fn) { resolveMediaAttachment = fn; }, setFetchOnce: function (fn) { tgFetchOnce = fn; },
      setProbe: function (fn) { tgProbeRoutes = fn; }, setMtCall: function (fn) { tgMtCall = fn; }, setMtAvailable: function (fn) { tgMtAvailable = fn; } };
  `);
  const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'https://example.test/', beforeParse(w) { w.useRealDB = Boolean(realDB); if (realDB) w.indexedDB = realDB; } });
  const t = dom.window.Q; assert.ok(t);
  t.App.config = t.createDefaultConfig(); t.App.runtime = t.createDefaultRuntime();
  t.App.config.providers.telegram.botToken = '12345:testing'; t.App.config.providers.telegram.chatId = '@test_channel';
  t.App.config.twitch.autoFetch = false;
  t.App.obsClient = { streaming: true, connected: true, simulated: false };
  t.setMedia(async () => null);
  return { dom, t };
}
function unreachable() { const e = new Error('no route'); e.tgNetwork = true; return e; }
function defer() { let resolve; const promise = new Promise(r => resolve = r); return { promise, resolve }; }

test('unreachable before sending is queued and is sent after recovery', async () => {
  const { dom, t } = setup(); let online = false, sends = 0;
  t.setRoute(async () => { if (!online) throw unreachable(); return 'https://example.test'; });
  t.setSend(async () => { sends++; return { chatId: '@test_channel', messageId: 42, hasMedia: false }; });
  const result = await t.executeStartPublish('auto');
  assert.equal(result.queued, true); assert.equal(sends, 0); assert.equal(t.storage.pendingAutopost.value.state, 'waiting');
  online = true; t.App.postQueue.nextAttempt = 0; await t.postQueueTick();
  assert.equal(sends, 1); assert.equal(t.App.postQueue, null); assert.equal(t.storage.pendingAutopost, undefined);
  assert.equal(t.App.runtime.activeSession.messages[0].messageId, 42); dom.window.close();
});

test('queue persists and refuses to send while stopped, disconnected or identity changed', async () => {
  const { dom, t } = setup(); let sends = 0;
  t.setRoute(async () => { throw unreachable(); }); await t.executeStartPublish('auto');
  t.setRoute(async () => 'ok'); t.setSend(async () => { sends++; }); t.App.postQueue.nextAttempt = 0;
  t.App.obsClient.connected = false; await t.postQueueTick(); t.App.obsClient.connected = true;
  t.App.obsClient.streaming = false; await t.postQueueTick(); t.App.obsClient.streaming = true;
  t.App.config.providers.telegram.chatId = '@another'; await t.postQueueTick();
  assert.equal(sends, 0); assert.equal(t.App.postQueue.state, 'waiting');
  t.App.config.providers.telegram.chatId = '@test_channel'; t.App.obsClient.streaming = false;
  await t.onObsStreamStopped(); assert.equal(t.storage.pendingAutopost, undefined); dom.window.close();
});

test('response lost after request stops queue and never resends', async () => {
  const { dom, t } = setup(); let sends = 0;
  t.setRoute(async () => { throw unreachable(); }); await t.executeStartPublish('auto');
  t.setRoute(async () => 'ok'); t.setSend(async () => { sends++; throw new Error('network lost'); });
  t.App.postQueue.nextAttempt = 0; await t.postQueueTick(); assert.equal(t.App.postQueue.state, 'uncertain');
  await t.postQueueTick(); assert.equal(sends, 1); assert.equal(t.storage.pendingAutopost.value.state, 'uncertain'); dom.window.close();
});

test('network failure after send never retries a different route', async () => {
  const { dom, t } = setup(); let sends = 0, probes = 0;
  t.setRoute(async () => 'https://first.example');
  t.setFetchOnce(async () => { sends++; throw unreachable(); });
  t.setProbe(async () => { probes++; return [{ ok: true, base: 'https://other.example' }]; });
  await assert.rejects(t.tgRequest(t.App.config, 'sendMessage', { text: 'x' }), /Пост мог уйти/);
  assert.equal(sends, 1); assert.equal(probes, 0); dom.window.close();
});

test('only one retry can run and stopping while probing prevents send', async () => {
  const { dom, t } = setup(); let sends = 0;
  t.setRoute(async () => { throw unreachable(); }); await t.executeStartPublish('auto');
  const pending = defer(); t.setRoute(() => pending.promise); t.setSend(async () => { sends++; });
  t.App.postQueue.nextAttempt = 0; const work = t.postQueueTick(); await t.postQueueTick();
  t.App.obsClient.streaming = false; await t.onObsStreamStopped(); pending.resolve('ok'); await work;
  assert.equal(sends, 0); assert.equal(t.App.postQueue, null); dom.window.close();
});

test('persisted sending marker exists before request and stop during send is handled', async () => {
  const { dom, t } = setup();
  t.setRoute(async () => { throw unreachable(); }); await t.executeStartPublish('auto');
  const started = defer(), sending = defer(); t.setRoute(async () => 'ok');
  t.setSend(async () => { assert.equal(t.storage.pendingAutopost.value.state, 'sending'); started.resolve(); await sending.promise; return { chatId: '@test_channel', messageId: 42, hasMedia: false, pinned: false }; });
  t.App.config.automation.onStreamEnd = 'none'; t.App.config.automation.unpinOnEnd = false;
  t.App.postQueue.nextAttempt = 0; const work = t.postQueueTick(); await started.promise;
  t.App.obsClient.streaming = false; await t.onObsStreamStopped(); sending.resolve(); await work;
  assert.equal(t.App.runtime.activeSession.endedHandled, true); assert.equal(t.App.postQueue, null); dom.window.close();
});

test('first auto send has persisted protection and uncertain result blocks retries', async () => {
  const { dom, t } = setup(); let sends = 0;
  t.setRoute(async () => 'ok');
  t.setSend(async () => { sends++; assert.equal(t.storage.pendingAutopost.value.state, 'sending'); throw new Error('connection lost'); });
  await t.executeStartPublish('auto');
  assert.equal(t.App.postQueue.state, 'uncertain'); await t.postQueueTick(); assert.equal(sends, 1);
  assert.equal((await t.executeStartPublish('manual')).ok, false); dom.window.close();
});

test('WebSocket test sends and deletes only in test chat via MT route', async () => {
  const { dom, t } = setup(); let methods = [];
  t.App.config.providers.telegram.testChatId = '@test_room'; t.setMtAvailable(() => true); dom.window.confirm = () => true;
  t.setMtCall(async (tg, token, method, params) => { methods.push({ method, params }); if (method === 'sendMessage') return { message_id: 9 }; return true; });
  assert.match(await t.testWebSocketPost(), /отправлено и удалено/);
  assert.deepEqual(methods.map(x => x.method), ['sendMessage', 'deleteMessage']);
  assert.equal(methods[0].params.chat_id, '@test_room'); assert.equal(methods[1].params.message_id, 9); dom.window.close();
});

test('WebSocket test stops on ambiguous failure without retry and protects main chat', async () => {
  const { dom, t } = setup(); let calls = 0;
  t.setMtAvailable(() => true); dom.window.confirm = () => true;
  t.setMtCall(async () => { calls++; throw unreachable(); });
  t.App.config.providers.telegram.testChatId = '@test_channel';
  await assert.rejects(t.testWebSocketPost(), /совпадает/); assert.equal(calls, 0);
  t.App.config.providers.telegram.testChatId = '@test_room';
  await assert.rejects(t.testWebSocketPost(), /могло прийти/); assert.equal(calls, 1); dom.window.close();
});

test('real IndexedDB preserves waiting and converts interrupted sending to uncertain on restart', async () => {
  const { IDBFactory } = require('fake-indexeddb'); const db = new IDBFactory();
  const first = setup(db); first.t.setRoute(async () => { throw unreachable(); });
  await first.t.executeStartPublish('auto'); assert.equal(first.t.App.postQueue.state, 'waiting'); first.dom.window.close();
  const second = setup(db); await second.t.postQueueLoad(); assert.equal(second.t.App.postQueue.state, 'waiting');
  const started = defer(), pending = defer(); second.t.setRoute(async () => 'ok');
  second.t.setSend(async () => { started.resolve(); await pending.promise; return { chatId: '@test_channel', messageId: 1 }; });
  second.t.App.postQueue.nextAttempt = 0; const work = second.t.postQueueTick(); await started.promise;
  const restarted = setup(db); await restarted.t.postQueueLoad(); assert.equal(restarted.t.App.postQueue.state, 'uncertain');
  let calls = 0; restarted.t.setSend(async () => { calls++; }); await restarted.t.postQueueTick(); assert.equal(calls, 0);
  pending.resolve(); await work; second.dom.window.close(); restarted.dom.window.close();
});


test('auto publication chooses the Twitch category before preparing media without mutating preset', async () => {
  const { dom, t } = setup(); const p = t.App.config.presets[0]; p.autoCard.theme = 'auto';
  t.App.config.twitch.autoFetch = true; t.App.config.twitch.channel = 'test_channel';
  t.App.config.stream.category = 'Dota 2'; t.App.config.stream.title = 'Old';
  t.setTwitchFetch(async () => ({login:'test_channel',title:'New',category:'Minecraft',categoryAvailable:true}));
  t.setRoute(async () => 'ok'); let style;
  t.setMedia(async preset => { style = t.resolveCardTheme(preset.autoCard.theme, t.App.config.stream.category); return null; });
  t.setSend(async () => ({chatId:'@test_channel',messageId:42,hasMedia:false}));
  const result = await t.executeStartPublish('auto');
  assert.equal(result.ok, true); assert.equal(style, 'game_minecraft'); assert.equal(p.autoCard.theme, 'auto');
  dom.window.close();
});

test('failed Twitch category retains current dock category for auto selection', async () => {
  const { dom, t } = setup(); t.App.config.presets[0].autoCard.theme = 'auto';
  t.App.config.twitch.autoFetch = true; t.App.config.twitch.channel = 'test_channel'; t.App.config.stream.category = 'Dota 2';
  t.setTwitchFetch(async () => ({login:'test_channel',title:'New',category:'',categoryAvailable:false}));
  t.setRoute(async () => 'ok'); let style;
  t.setMedia(async preset => { style = t.resolveCardTheme(preset.autoCard.theme, t.App.config.stream.category); return null; });
  t.setSend(async () => ({chatId:'@test_channel',messageId:42,hasMedia:false}));
  await t.executeStartPublish('auto'); assert.equal(style, 'game_dota'); dom.window.close();
});
