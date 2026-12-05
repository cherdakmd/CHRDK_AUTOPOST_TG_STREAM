const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

function setup() {
  let html = fs.readFileSync(path.join(__dirname, '../../CHRDK_OBS_Dock.html'), 'utf8');
  const anchor = "    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);\n    else init();";
  assert.ok(html.includes(anchor));
  html = html.replace(anchor, '    window.cardTest = { CARD_PALETTES, CARD_EMOJI, drawThemeMotif, drawCard, App };');
  let created = 0;
  const dom = new JSDOM(html, { runScripts: 'dangerously', url: 'https://example.test/', beforeParse(window) {
    window.Image = class {
      constructor() { created++; }
      set src(value) { this.url = value; queueMicrotask(() => this.onload()); }
    };
  } });
  return { dom, t: dom.window.cardTest, count: () => created };
}

const styles = ['game_cs', 'game_minecraft', 'life_irl', 'life_cooking', 'game_gta', 'game_dota', 'game_valorant', 'game_fortnite', 'game_horror', 'game_racing'];
test('all ten thematic styles use distinct embedded offline Twemoji SVGs', async () => {
  const { dom, t, count } = setup(); const urls = new Set(); let drawCalls = 0;
  const ctx = { save() {}, restore() {}, drawImage(img, x, y, w, h) {
    assert.ok(img.url.startsWith('data:image/svg+xml;base64,'));
    assert.ok(Buffer.from(img.url.split(',')[1], 'base64').toString().startsWith('<svg '));
    assert.deepEqual([x,y,w,h], [924,248,232,232]); drawCalls++;
  } };
  for (const style of styles) {
    const palette = t.CARD_PALETTES[style]; assert.ok(palette);
    urls.add(t.CARD_EMOJI[palette.motif]);
    await t.drawThemeMotif(ctx, palette);
  }
  assert.equal(urls.size, 10); assert.equal(drawCalls, 10); assert.equal(count(), 10);
  await t.drawThemeMotif(ctx, t.CARD_PALETTES.game_cs);
  assert.equal(count(), 10, 'decoded emoji is cached');
  await t.drawThemeMotif(ctx, t.CARD_PALETTES.chrdk_dark);
  await t.drawThemeMotif(ctx, t.CARD_PALETTES.cyber_violet);
  await t.drawThemeMotif(ctx, t.CARD_PALETTES.minimal_ember);
  assert.equal(drawCalls, 11, 'legacy styles do not draw emoji');
  dom.window.close();
});

test('thematic title is constrained to leave space for emoji; old title layout is unchanged', async () => {
  const { dom, t } = setup(); const calls = []; const gradient = { addColorStop() {} };
  const ctx = { createLinearGradient: () => gradient, createRadialGradient: () => gradient,
    fillText: (...args) => calls.push(args), drawImage() {}, fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {},
    stroke() {}, fill() {}, arc() {}, arcTo() {}, closePath() {}, save() {}, restore() {}, roundRect() {} };
  const canvas = { getContext: () => ctx };
  const input = { streamerName: 'Streamer', title: 'Тестовое название', category: 'Game', settings: { theme: 'game_cs' } };
  await t.drawCard(canvas, input);
  assert.equal(canvas.width, 1280); assert.equal(canvas.height, 720);
  assert.equal(calls.find(x => x[0] === input.title)[3], 740);
  calls.length = 0; input.settings.theme = 'chrdk_dark'; await t.drawCard(canvas, input);
  assert.equal(calls.find(x => x[0] === input.title).length, 3);
  dom.window.close();
});
