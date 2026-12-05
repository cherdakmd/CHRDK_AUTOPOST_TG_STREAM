const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM } = require('jsdom');

function setup() {
  let html = fs.readFileSync(path.join(__dirname, '../../CHRDK_OBS_Dock.html'), 'utf8');
  const anchor = "    if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);\n    else init();";
  assert.ok(html.includes(anchor));
  html = html.replace(anchor, '    window.cardTest = { CARD_PALETTES, CARD_BACKGROUNDS, resolveCardTheme, fitCardTitle, drawCard, App };');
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
test('every themed card draws exactly one background image and no emoji overlay', async () => {
  const { dom, t, count } = setup(); const gradient = { addColorStop() {} }; const drawn = [];
  const ctx = { createLinearGradient: () => gradient, createRadialGradient: () => gradient,
    fillText() {}, measureText: text => ({width: text.length * 15}), drawImage(img, ...args) { drawn.push([img.url, ...args]); },
    fillRect() {}, beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {}, arc() {}, arcTo() {}, closePath() {}, save() {}, restore() {}, roundRect() {} };
  const canvas = { getContext: () => ctx };
  for (const style of styles) {
    drawn.length = 0;
    await t.drawCard(canvas, {title:'Test',category:'Minecraft',settings:{theme:style}});
    assert.equal(drawn.length, 1, style);
    assert.equal(drawn[0][0], t.CARD_BACKGROUNDS[style]);
    assert.deepEqual(drawn[0].slice(1), [0,0,1280,720]);
  }
  assert.equal(count(), 10);
  drawn.length = 0;
  await t.drawCard(canvas, {title:'Test',category:'Minecraft',settings:{theme:'auto'}});
  assert.equal(drawn.length, 1); assert.equal(drawn[0][0], t.CARD_BACKGROUNDS.game_minecraft);
  assert.equal(count(), 10, 'decoded background is cached');
  dom.window.close();
});

test('title stays within the text area in themed and legacy cards', async () => {
  const { dom, t } = setup(); const calls = []; const gradient = { addColorStop() {} };
  const ctx = { createLinearGradient: () => gradient, createRadialGradient: () => gradient,
    fillText: (...args) => calls.push(args), measureText: text => ({ width: Array.from(text).length * 25 }), drawImage() {}, fillRect() {}, strokeRect() {}, beginPath() {}, moveTo() {}, lineTo() {},
    stroke() {}, fill() {}, arc() {}, arcTo() {}, closePath() {}, save() {}, restore() {}, roundRect() {} };
  const canvas = { getContext: () => ctx };
  const input = { streamerName: 'Streamer', title: 'Тестовое название', category: 'Game', settings: { theme: 'game_cs' } };
  await t.drawCard(canvas, input);
  assert.equal(canvas.width, 1280); assert.equal(canvas.height, 720);
  assert.equal(calls.find(x => x[0] === input.title)[3], 740);
  calls.length = 0; input.settings.theme = 'chrdk_dark'; await t.drawCard(canvas, input);
  assert.equal(calls.find(x => x[0] === input.title)[3], 1060);
  dom.window.close();
});


test('auto theme uses exact category aliases, leaves manual themes alone, and falls back predictably', () => {
  const { dom, t } = setup();
  for (const [name, style] of [['Counter-Strike', 'game_cs'], ['  MINECRAFT  ', 'game_minecraft'], ['Just Chatting', 'life_irl'], ['Food & Drink', 'life_cooking'], ['Grand Theft Auto V', 'game_gta'], ['Dota 2', 'game_dota'], ['VALORANT', 'game_valorant'], ['Fortnite', 'game_fortnite'], ['Horror Games', 'game_horror'], ['Racing', 'game_racing']]) assert.equal(t.resolveCardTheme('auto', name), style);
  for (const name of ['', 'Random Minecraft Clone', 'User not found', 'Unknown']) assert.equal(t.resolveCardTheme('auto', name), 'chrdk_dark');
  assert.equal(t.resolveCardTheme('game_gta', 'Minecraft'), 'game_gta');
  assert.equal(t.resolveCardTheme('bad', 'Minecraft'), 'chrdk_dark'); dom.window.close();
});

test('ten unique offline JPEG backgrounds', () => {
  const { dom, t } = setup();
  assert.equal(new Set(styles.map(x => t.CARD_BACKGROUNDS[x])).size, 10);
  for (const x of styles) {
    const data = t.CARD_BACKGROUNDS[x]; assert.ok(data.startsWith('data:image/jpeg;base64,'));
    assert.equal(Buffer.from(data.split(',')[1], 'base64').subarray(0, 2).toString('hex'), 'ffd8');
  }
  dom.window.close();
});

test('long titles fit by measured width, split long words and visibly truncate overflow', () => {
  const { dom, t } = setup();
  const ctx = { font: '', measureText(text) { return { width: Array.from(text).length * Number(this.font.match(/(\d+)px/)[1]) * .6 }; } };
  for (const text of ['Широкое название с длинными словами для интересного эфира '.repeat(4), 'W'.repeat(500)]) {
    const fitted = t.fitCardTitle(ctx, text, 740);
    assert.ok(fitted.lines.length <= 4); assert.ok(fitted.size >= 30 && fitted.size <= 62);
    assert.ok(fitted.lines.every(line => ctx.measureText(line).width <= 740));
    assert.ok(365 - (fitted.lines.length - 1) * fitted.lineHeight / 2 - fitted.size >= 235);
    assert.ok(fitted.lines.at(-1).endsWith('…'));
  }
  dom.window.close();
});

test('custom background overrides embedded art; missing custom falls back to theme', async () => {
  const { dom, t } = setup(); const drawn = []; const gradient = { addColorStop() {} };
  dom.window.URL.createObjectURL = () => 'blob:custom'; dom.window.URL.revokeObjectURL = () => {};
  const ctx = { font: '', measureText: text => ({width: text.length * 15}), createLinearGradient: () => gradient, createRadialGradient: () => gradient,
    fillText() {}, drawImage(img) { drawn.push(img.url); }, fillRect() {}, strokeRect() {}, beginPath() {}, moveTo() {}, lineTo() {},
    stroke() {}, fill() {}, arc() {}, arcTo() {}, closePath() {}, save() {}, restore() {}, roundRect() {} };
  const canvas = { getContext: () => ctx }; t.App.fileRecords = [{filename:'own.jpg',blob: new dom.window.Blob(['x'])}];
  const input = { title:'Test', category:'Minecraft', settings: {theme:'auto',customBgFile:'own.jpg'} };
  await t.drawCard(canvas, input); assert.deepEqual(drawn, ['blob:custom']);
  drawn.length = 0; input.settings.customBgFile = 'missing.jpg'; await t.drawCard(canvas, input);
  assert.deepEqual(drawn, [t.CARD_BACKGROUNDS.game_minecraft]); dom.window.close();
});

test('thematic backgrounds use a smooth seam-covering fade; custom backgrounds keep their original gradient', async () => {
  const { dom, t } = setup(); const gradients = [];
  dom.window.URL.createObjectURL = () => 'blob:custom'; dom.window.URL.revokeObjectURL = () => {};
  const ctx = { font: '', measureText: text => ({ width:text.length * 15 }),
    createLinearGradient(...coordinates) { const g = { coordinates, stops: [], addColorStop(...args) { this.stops.push(args); } }; gradients.push(g); return g; },
    createRadialGradient() { return { addColorStop() {} }; }, fillText() {}, drawImage() {}, fillRect() {},
    beginPath() {}, moveTo() {}, lineTo() {}, stroke() {}, fill() {}, arc() {}, arcTo() {}, closePath() {}, save() {}, restore() {}, roundRect() {} };
  const canvas = { getContext: () => ctx };
  const input = { title: 'Test', category: 'Minecraft', settings: { theme:'auto' } };
  await t.drawCard(canvas, input);
  assert.deepEqual(gradients[0].coordinates, [0, 0, 1280, 0]);
  assert.deepEqual(gradients[0].stops.map(s => s[0]), [0, 0.5, 0.6, 0.8, 1]);
  assert.equal(gradients[0].stops[1][1], 'rgba(7, 9, 14, 0.96)');
  gradients.length = 0; t.App.fileRecords = [{filename:'own.jpg',blob:new dom.window.Blob(['x'])}]; input.settings.customBgFile = 'own.jpg';
  await t.drawCard(canvas, input);
  assert.deepEqual(gradients[0].coordinates, [0, 0, 1152, 0]);
  assert.deepEqual(gradients[0].stops.map(s => s[0]), [0, 0.65, 1]);
  dom.window.close();
});
