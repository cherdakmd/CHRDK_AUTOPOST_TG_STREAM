// Вшивает tools/gramjs-bundle/dist/gramjs.min.js в CHRDK_OBS_Dock.html между маркерами.
// Запуск из корня репозитория: node tools/embed-gramjs.mjs
import fs from 'fs';
const htmlPath = 'CHRDK_OBS_Dock.html';
const lib = fs.readFileSync('tools/gramjs-bundle/dist/gramjs.min.js', 'utf8').trim();
if (/<\/script|<!--|<script/i.test(lib)) throw new Error('bundle contains sequences that break <script> parsing');
const html = fs.readFileSync(htmlPath, 'utf8');
const begin = '<script type="text/plain" id="chrdkGramLib">';
const end = '</script><!-- /chrdkGramLib -->';
const i = html.indexOf(begin), j = html.indexOf(end);
if (i < 0 || j < 0 || j < i) throw new Error('markers not found');
fs.writeFileSync(htmlPath, html.slice(0, i + begin.length) + lib + html.slice(j));
console.log('embedded', (lib.length / 1024).toFixed(0) + ' KB');
