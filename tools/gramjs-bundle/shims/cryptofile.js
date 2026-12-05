// Замена telegram/CryptoFile.js (в Node это модуль crypto) на браузерную реализацию GramJS.
const c = require('telegram/crypto/crypto');
Object.defineProperty(exports, '__esModule', { value: true });
exports.default = c;
