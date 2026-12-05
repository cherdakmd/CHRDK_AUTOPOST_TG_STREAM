import * as esbuild from 'esbuild';
import { createRequire } from 'module';
import path from 'path';
import fs from 'fs';
const require = createRequire(import.meta.url);
const tgDir = path.dirname(require.resolve('telegram/package.json'));
const shim = (n) => path.resolve('shims', n);
const plugin = {
  name: 'chrdk-browser-shims',
  setup(b) {
    b.onResolve({ filter: /CryptoFile$/ }, () => ({ path: shim('cryptofile.js') }));
    b.onResolve({ filter: /^(fs|net|socks|node-localstorage|constants|stream|tls|http|https|zlib)$/ }, () => ({ path: shim('empty.js') }));
    b.onResolve({ filter: /\/(net|socks|localStorage)$/ }, (a) => a.importer.startsWith(tgDir) ? { path: shim('empty.js') } : undefined);
    b.onResolve({ filter: /^websocket$/ }, () => ({ path: shim('websocket.js') }));
    b.onResolve({ filter: /^util$/ }, () => ({ path: shim('util.js') }));
    b.onResolve({ filter: /^os$/ }, () => ({ path: shim('os.js') }));
    b.onResolve({ filter: /^path$/ }, () => ({ path: require.resolve('path-browserify') }));
    b.onResolve({ filter: /^crypto$/ }, () => ({ path: path.join(tgDir, 'crypto', 'crypto.js') }));
  }
};
await esbuild.build({
  entryPoints: ['entry.js'], bundle: true, minify: true, format: 'iife', platform: 'browser', target: ['chrome95'],
  outfile: 'dist/gramjs.min.js', plugins: [plugin], legalComments: 'none',
  define: { 'process.env.NODE_ENV': '"production"', global: 'globalThis' },
  inject: ['inject-process.js'], logLevel: 'warning'
});
// Безопасно для вшивания в <script>: экранируем HTML-последовательности внутри строковых литералов.
let out = fs.readFileSync('dist/gramjs.min.js', 'utf8').replace(/"<!--"/g, '"\\x3C!--"');
if (/<\/script|<!--|<script/i.test(out)) throw new Error('bundle contains sequences that break <script> parsing');
fs.writeFileSync('dist/gramjs.min.js', out);
console.log('dist/gramjs.min.js', (out.length / 1024).toFixed(0) + ' KB');
