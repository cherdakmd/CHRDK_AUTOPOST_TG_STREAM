const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

test('legacy warning and background localhost probe are removed; OBS connection UI still binds', () => {
  let html = fs.readFileSync(path.join(__dirname, '../../CHRDK_OBS_Dock.html'), 'utf8');
  for (const forbidden of ['legacyWarnCard', 'btnDismissLegacy', 'probeLegacyDaemon', 'http://127.0.0.1:3737/api/health']) {
    assert.equal(html.includes(forbidden), false, forbidden);
  }
  const anchor = "    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);\n    else init();";
  assert.ok(html.includes(anchor));
  html = html.replace(anchor, '    window.bindObsForTest = bindObsConnectionUi;');
  const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'https://example.test/' });
  assert.doesNotThrow(() => dom.window.bindObsForTest());
  assert.ok(dom.window.document.getElementById('obsHelpCard'));
  dom.window.close();
});
