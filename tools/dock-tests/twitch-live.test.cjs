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
    persistConfig = function () {};
    persistRuntime = function () {};
    renderAll = function () {};
    renderHeaderAndBanners = function () {};
    renderLiveTabFields = function () {};
    scheduleCardPreviewRefresh = function () {};
    showToast = function () {};
    window.testDock = { App, twitchLiveTick, executeStartPublish, executeStreamEndAction, createDefaultConfig, createDefaultRuntime, bindEvents, populateSettingsTab,
      setFetch: function (fn) { twitchFetchInfo = fn; },
      setRequest: function (fn) { tgRequest = fn; },
      setPublish: function (fn) { tgPublishStreamStart = fn; },
      setEnd: function (fn) { tgHandleStreamEnd = fn; },
      setMedia: function (fn) { resolveMediaAttachment = fn; }
    };`);
  const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'https://example.test/' });
  const t = dom.window.testDock;
  assert.ok(t, 'dock script loaded');
  t.App.config = t.createDefaultConfig();
  t.App.runtime = t.createDefaultRuntime();
  t.App.config.twitch.channel = 'test_channel';
  t.App.config.providers.telegram.enabled = true;
  t.App.obsClient = { connected: true, streaming: true, simulated: false };
  t.App.autopilot.phase = 'live_posted';
  const session = { id: 's', title: 'Old', category: 'Game', presetId: t.App.config.presets[0].id,
    messages: [{ chatId: '@channel', messageId: 10, hasMedia: false, pinned: false }], endedHandled: false,
    twitchLive: { template: '<b>{title}</b> {category} {time}', streamer: 'S', at: '2020-01-01T12:34:00Z', buttons: [{ label: 'Twitch', url: 'https://twitch.tv/test_channel', enabled: true, width: 'full' }], disableWebPreview: true, text: '<b>Old</b> Game 12:34' } };
  // Render expected initial time in the environment's local timezone, as the dock does.
  const date = new Date(session.twitchLive.at);
  session.twitchLive.text = `<b>Old</b> Game ${String(date.getHours()).padStart(2, '0')}:${String(date.getMinutes()).padStart(2, '0')}`;
  t.App.runtime.activeSession = session;
  t.App.autopilot.activeSession = session;
  return { dom, t, session };
}
async function tick(t) { t.App.twitchLiveLastCheck = 0; t.twitchLiveTick(); if (t.App.twitchLivePending) await t.App.twitchLivePending; }
function deferred() { let resolve; const promise = new Promise(r => { resolve = r; }); return { promise, resolve }; }

test('updates text, keeps original keyboard and time, skips unchanged data', async () => {
  const { dom, t, session } = setup(); const calls = [];
  t.setFetch(async () => ({ title: 'New & bright', category: 'New Game' }));
  t.setRequest(async (cfg, method, params) => { calls.push({ method, params }); });
  await tick(t);
  assert.equal(calls.length, 1); assert.equal(calls[0].method, 'editMessageText');
  assert.match(calls[0].params.text, /New &amp; bright/); assert.match(calls[0].params.text, /New Game/);
  assert.ok(calls[0].params.text.endsWith(session.twitchLive.text.slice(-5)));
  assert.equal(calls[0].params.reply_markup.inline_keyboard[0][0].url, 'https://twitch.tv/test_channel');
  assert.equal(session.title, 'New & bright'); assert.equal(t.App.config.stream.category, 'New Game');
  await tick(t); assert.equal(calls.length, 1); dom.window.close();
});

test('updates a media caption, not the media itself, and tolerates category fetch failure', async () => {
  const { dom, t, session } = setup(); let call;
  session.messages[0].hasMedia = true;
  t.setFetch(async () => ({ title: 'Next', category: '', categoryAvailable: false }));
  t.setRequest(async (cfg, method, params) => { call = { method, params }; });
  await tick(t); assert.equal(call.method, 'editMessageCaption'); assert.match(call.params.caption, /Next/);
  assert.equal(session.category, 'Game'); assert.equal(call.params.media, undefined); dom.window.close();
});

test('no updates while disabled, stopped, disconnected, during finish, or for old sessions', async () => {
  const { dom, t, session } = setup(); let calls = 0;
  t.setFetch(async () => { calls++; return { title: 'Next', category: 'Other' }; });
  t.setRequest(async () => {});
  t.App.config.twitch.liveUpdate = false; await tick(t); t.App.config.twitch.liveUpdate = true;
  t.App.obsClient.streaming = false; await tick(t); t.App.obsClient.streaming = true;
  t.App.obsClient.connected = false; await tick(t); t.App.obsClient.connected = true;
  t.App.autopilot.phase = 'ending_post'; await tick(t); t.App.autopilot.phase = 'live_posted';
  delete session.twitchLive; await tick(t);
  assert.equal(calls, 0); dom.window.close();
});

test('failure retries without losing old values; Telegram not-modified is success', async () => {
  const { dom, t, session } = setup(); let calls = 0;
  t.setFetch(async () => ({ title: 'Next', category: 'Other' }));
  t.setRequest(async () => { calls++; if (calls === 1) throw new Error('offline'); throw new Error('Bad Request: message is not modified'); });
  await tick(t); assert.equal(session.title, 'Old');
  await tick(t); assert.equal(session.title, 'Next'); assert.equal(calls, 2); dom.window.close();
});

test('stop during fetch prevents edit; single flight prevents overlaps', async () => {
  const { dom, t } = setup(); const fetch = deferred(); let edits = 0, fetches = 0;
  t.setFetch(() => { fetches++; return fetch.promise; }); t.setRequest(async () => { edits++; });
  t.twitchLiveTick(); t.App.twitchLiveLastCheck = 0; t.twitchLiveTick(); assert.equal(fetches, 1);
  t.App.obsClient.streaming = false; fetch.resolve({ title: 'Next', category: 'Other' });
  await t.App.twitchLivePending; assert.equal(edits, 0); dom.window.close();
});

test('finish waits for in-flight edit before sending final state', async () => {
  const { dom, t, session } = setup(); const edit = deferred(); const started = deferred(); const order = [];
  t.setFetch(async () => ({ title: 'Next', category: 'Other' }));
  t.setRequest(async () => { order.push('edit-start'); started.resolve(); await edit.promise; order.push('edit-done'); });
  t.setEnd(async (cfg, payload) => { order.push('end'); assert.match(payload.endTextHtml, /Next|заверш/i); });
  t.twitchLiveTick(); await started.promise;
  t.App.obsClient.streaming = false;
  const finish = t.executeStreamEndAction();
  await Promise.resolve(); assert.deepEqual(order, ['edit-start']);
  edit.resolve(); await finish;
  assert.deepEqual(order, ['edit-start', 'edit-done', 'end']); assert.equal(session.endedHandled, true); dom.window.close();
});

test('publication captures a session snapshot, including manual posts', async () => {
  const { dom, t } = setup(); let payload;
  const p = t.App.config.presets[0]; p.templateHtml = '<b>{title}</b> {category}'; p.buttons = [];
  t.App.config.stream.title = 'Published'; t.App.config.stream.category = 'Category';
  t.setMedia(async () => null); t.setPublish(async (cfg, value) => { payload = value; return { chatId: '@channel', messageId: 2, hasMedia: false }; });
  const result = await t.executeStartPublish('manual');
  assert.equal(result.ok, true); assert.equal(t.App.runtime.activeSession.twitchLive.text, payload.textHtml);
  p.templateHtml = 'changed later'; assert.equal(t.App.runtime.activeSession.twitchLive.template, '<b>{title}</b> {category}'); dom.window.close();
});

test('channel change or switch-off during fetch prevents edits', async () => {
  for (const mode of ['channel', 'switch']) {
    const { dom, t } = setup(); const fetch = deferred(); let edits = 0;
    t.setFetch(() => fetch.promise); t.setRequest(async () => { edits++; });
    t.twitchLiveTick();
    if (mode === 'channel') t.App.config.twitch.channel = 'other_channel';
    else t.App.config.twitch.liveUpdate = false;
    fetch.resolve({ title: 'New', category: 'Other' });
    await t.App.twitchLivePending; assert.equal(edits, 0); dom.window.close();
  }
});

test('settings switch persists and is independent of fetching at start', () => {
  const { dom, t } = setup();
  t.bindEvents(); t.populateSettingsTab(true);
  const checkbox = dom.window.document.getElementById('chkTwitchLiveUpdate');
  assert.equal(checkbox.checked, true);
  checkbox.checked = false; checkbox.dispatchEvent(new dom.window.Event('change'));
  assert.equal(t.App.config.twitch.liveUpdate, false); assert.equal(t.App.config.twitch.autoFetch, true);
  dom.window.close();
});

test('a successfully cleared Twitch category clears the stored category', async () => {
  const { dom, t, session } = setup();
  t.setFetch(async () => ({ title: 'Old', category: '', categoryAvailable: true }));
  t.setRequest(async () => {});
  await tick(t); assert.equal(session.category, ''); assert.equal(t.App.config.stream.category, ''); dom.window.close();
});
