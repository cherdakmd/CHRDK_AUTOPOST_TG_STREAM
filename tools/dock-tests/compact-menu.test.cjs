const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

function dock() {
  let html = fs.readFileSync(path.join(__dirname, '../../CHRDK_OBS_Dock.html'), 'utf8');
  const anchor = "    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);\n    else init();";
  assert.ok(html.includes(anchor));
  html = html.replace(anchor, `
    persistConfig = function () {}; persistRuntime = function () {};
    renderHeaderAndBanners = function () {}; scheduleCardPreviewRefresh = function () {};
    showToast = function () {};
    window.menuTest = { App, createDefaultConfig, createDefaultRuntime, bindEvents, bindObsConnectionUi, bindTelegramRouteUi, bindTestPostUi, populateSettingsTab, showMirrorCode };
  `);
  const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'https://example.test/' });
  const t = dom.window.menuTest; assert.ok(t);
  t.App.config = t.createDefaultConfig(); t.App.runtime = t.createDefaultRuntime();
  t.App.obsClient = { connected: false, streaming: false, getSnapshot() { return { connected: false, streaming: false }; }, connect() {} };
  t.bindEvents(); t.bindObsConnectionUi(); t.bindTelegramRouteUi(); t.bindTestPostUi(); t.populateSettingsTab(true);
  return { dom, t, document: dom.window.document };
}

test('settings are accessible as six native collapsed sections without losing controls', () => {
  const { dom, document } = dock();
  const expected = { settingsProfile: 'inpTwitchChannel', settingsTelegram: 'inpTgBotToken', settingsMultiplatform: null,
    settingsObs: 'inpObsHost', settingsAutomation: 'btnSaveAutomation', settingsReset: 'btnResetAll' };
  for (const [sectionId, controlId] of Object.entries(expected)) {
    const section = document.getElementById(sectionId);
    assert.equal(section.tagName, 'DETAILS'); assert.equal(section.open, false);
    assert.equal(section.querySelector(':scope > summary').tagName, 'SUMMARY');
    if (controlId) assert.ok(section.contains(document.getElementById(controlId)));
    section.querySelector('summary').click(); assert.equal(section.open, true);
    section.querySelector('summary').click(); assert.equal(section.open, false);
  }
  dom.window.close();
});

test('OBS help opens the correct settings subsection and switches tabs', () => {
  const { dom, t, document } = dock();
  document.getElementById('btnObsHelpSettings').click();
  assert.equal(t.App.activeTab, 'settings');
  assert.equal(document.getElementById('settingsObs').open, true);
  assert.equal(document.getElementById('tab-settings').classList.contains('active'), true);
  dom.window.close();
});

test('Telegram mirror help and copy fallback open nested menus', () => {
  const { dom, t, document } = dock();
  document.getElementById('btnTgHelpDetails').click();
  assert.equal(t.App.activeTab, 'settings'); assert.equal(document.getElementById('settingsTelegram').open, true);
  assert.equal(document.getElementById('tgMirrorDetails').open, true);
  document.querySelector('[data-tab="live"]').click(); document.getElementById('settingsTelegram').open = false;
  t.showMirrorCode(true); assert.equal(t.App.activeTab, 'settings');
  assert.equal(document.getElementById('settingsTelegram').open, true);
  assert.equal(document.getElementById('tgMirrorDetails').open, true);
  assert.notEqual(document.getElementById('tgMirrorCodeView').style.display, 'none');
  dom.window.close();
});

test('settings keep user edits while opening and closing sections', () => {
  const { dom, document } = dock(); const profile = document.getElementById('settingsProfile');
  profile.open = true; const input = document.getElementById('inpTwitchChannel'); input.value = 'my_channel';
  profile.open = false; profile.open = true; assert.equal(input.value, 'my_channel');
  const check = document.getElementById('chkTgEnabled'); const original = check.checked;
  document.getElementById('settingsTelegram').open = true; check.click(); assert.notEqual(check.checked, original);
  dom.window.close();
});

test('live and template tabs have accessible expandable sections and keep alerts visible', () => {
  const { dom, document } = dock();
  const groups = { liveAutomation: 'chkAutopostMaster', liveDetails: 'inpStreamTitle', liveManual: 'btnPublishTest', livePreview: 'mobilePreviewMount',
    presetManagement: 'inpPresetName', presetMedia: 'selCardTheme', presetText: 'txtTemplateHtml', presetButtons: 'btnAddInlineButton' };
  for (const [sectionId, controlId] of Object.entries(groups)) {
    const section = document.getElementById(sectionId); assert.equal(section.tagName, 'DETAILS');
    assert.equal(section.open, false); assert.ok(section.contains(document.getElementById(controlId)));
    section.querySelector('summary').click(); assert.equal(section.open, true);
  }
  assert.equal(document.getElementById('postQueueBox').closest('details'), null);
  assert.equal(document.getElementById('activeSessionBox').closest('details'), null);
  assert.equal(document.getElementById('btnSavePreset').closest('details'), null);
  dom.window.close();
});

test('first-run wizard opens the collapsed test controls', () => {
  const { dom, document } = dock();
  document.getElementById('btnWizOpenTest').click();
  assert.equal(document.getElementById('liveManual').open, true);
  assert.equal(document.getElementById('testPostPanel').classList.contains('open'), true);
  dom.window.close();
});

test('ten themed styles supplement the three legacy styles', () => {
  const { dom, document } = dock();
  const select = document.getElementById('selCardTheme');
  const values = [...select.options].map(x => x.value);
  assert.equal(values.length, 14); assert.equal(new Set(values).size, 14); assert.ok(values.includes("auto"));
  for (const value of ['chrdk_dark', 'cyber_violet', 'minimal_ember', 'game_cs', 'game_minecraft', 'life_irl', 'life_cooking', 'game_gta', 'game_dota', 'game_valorant', 'game_fortnite', 'game_horror', 'game_racing']) {
    assert.ok(values.includes(value), value);
  }
  dom.window.close();
});
