import fs from 'node:fs';
import path from 'node:path';
import { Resvg } from '@resvg/resvg-js';
import { AutoCardSettings, CardTheme } from '../types.js';
import { UPLOADS_DIR } from '../store/configStore.js';

export interface CardRenderInput {
  streamerName: string;
  title: string;
  category: string;
  settings: AutoCardSettings;
}

interface ThemePalette {
  bgStart: string;
  bgMid: string;
  bgEnd: string;
  glowPrimary: string;
  glowSecondary: string;
  accent: string;
  accentSoft: string;
  badgeBg: string;
  badgeText: string;
  cardBorder: string;
  categoryBg: string;
  categoryBorder: string;
  categoryText: string;
  footerText: string;
}

const PALETTES: Record<CardTheme, ThemePalette> = {
  chrdk_dark: {
    bgStart: '#0b0d13',
    bgMid: '#121622',
    bgEnd: '#090b10',
    glowPrimary: '#e63946',
    glowSecondary: '#3b66e4',
    accent: '#ff3b4e',
    accentSoft: 'rgba(255, 59, 78, 0.18)',
    badgeBg: '#e63946',
    badgeText: '#ffffff',
    cardBorder: 'rgba(255, 255, 255, 0.10)',
    categoryBg: 'rgba(59, 102, 228, 0.16)',
    categoryBorder: 'rgba(92, 133, 255, 0.40)',
    categoryText: '#9db8ff',
    footerText: '#8b93a7',
  },
  cyber_violet: {
    bgStart: '#0d0818',
    bgMid: '#19102e',
    bgEnd: '#0a0712',
    glowPrimary: '#9146ff',
    glowSecondary: '#ff2a85',
    accent: '#a970ff',
    accentSoft: 'rgba(169, 112, 255, 0.20)',
    badgeBg: '#eb0400',
    badgeText: '#ffffff',
    cardBorder: 'rgba(169, 112, 255, 0.22)',
    categoryBg: 'rgba(145, 70, 255, 0.20)',
    categoryBorder: 'rgba(169, 112, 255, 0.45)',
    categoryText: '#d4b8ff',
    footerText: '#9e92b8',
  },
  minimal_ember: {
    bgStart: '#0f0e0e',
    bgMid: '#1b1615',
    bgEnd: '#0b0a0a',
    glowPrimary: '#ff5500',
    glowSecondary: '#ff1e42',
    accent: '#ff6a2b',
    accentSoft: 'rgba(255, 106, 43, 0.18)',
    badgeBg: '#ff3b30',
    badgeText: '#ffffff',
    cardBorder: 'rgba(255, 120, 60, 0.20)',
    categoryBg: 'rgba(255, 106, 43, 0.16)',
    categoryBorder: 'rgba(255, 130, 77, 0.42)',
    categoryText: '#ffb38a',
    footerText: '#9c928e',
  },
};

function resolveFontFiles(): string[] {
  const candidates = [
    'node_modules/@expo-google-fonts/montserrat/700Bold/Montserrat_700Bold.ttf',
    'node_modules/@expo-google-fonts/montserrat/800ExtraBold/Montserrat_800ExtraBold.ttf',
    'node_modules/@expo-google-fonts/montserrat/900Black/Montserrat_900Black.ttf',
    'node_modules/@expo-google-fonts/inter/500Medium/Inter_500Medium.ttf',
    'node_modules/@expo-google-fonts/inter/600SemiBold/Inter_600SemiBold.ttf',
    'node_modules/@expo-google-fonts/inter/700Bold/Inter_700Bold.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans.ttf',
  ];
  const resolved: string[] = [];
  for (const rel of candidates) {
    const abs = path.isAbsolute(rel) ? rel : path.resolve(process.cwd(), rel);
    if (fs.existsSync(abs)) {
      resolved.push(abs);
    }
  }
  return resolved;
}

const FONT_FILES = resolveFontFiles();

function escapeXml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

/**
 * Strips astral-plane color emojis that standard text TTF fonts don't carry,
 * keeping clean Cyrillic, Latin, numbers, punctuation and geometric symbols.
 */
function cleanSvgText(input: string): string {
  return String(input ?? '')
    .replace(/[\u{1F000}-\u{1FAFF}\u{2600}-\u{27BF}\u{FE00}-\u{FE0F}\u{200D}]/gu, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function wrapTextLines(text: string, maxCharsPerLine: number, maxLines: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return ['Прямой эфир'];

  const lines: string[] = [];
  let current = '';

  for (const word of words) {
    // Handle single very long word
    const safeWord =
      word.length > maxCharsPerLine ? `${word.slice(0, maxCharsPerLine - 1)}…` : word;

    const candidate = current ? `${current} ${safeWord}` : safeWord;
    if (candidate.length <= maxCharsPerLine) {
      current = candidate;
    } else {
      if (current) lines.push(current);
      current = safeWord;
      if (lines.length >= maxLines) {
        break;
      }
    }
  }

  if (current && lines.length < maxLines) {
    lines.push(current);
  } else if (current && lines.length === maxLines) {
    const last = lines[maxLines - 1];
    lines[maxLines - 1] =
      last.length >= maxCharsPerLine - 1
        ? `${last.slice(0, maxCharsPerLine - 2)}…`
        : `${last}…`;
  }

  return lines;
}

function loadCustomBgDataUri(filename: string): string | null {
  if (!filename) return null;
  const safeName = path.basename(filename);
  const fullPath = path.join(UPLOADS_DIR, safeName);
  if (!fs.existsSync(fullPath)) return null;
  const ext = path.extname(safeName).toLowerCase();
  let mime = '';
  if (ext === '.png') mime = 'image/png';
  else if (ext === '.jpg' || ext === '.jpeg') mime = 'image/jpeg';
  else return null; // resvg supports PNG & JPEG natively
  try {
    const buf = fs.readFileSync(fullPath);
    return `data:${mime};base64,${buf.toString('base64')}`;
  } catch {
    return null;
  }
}

export function generateStreamCardPng(input: CardRenderInput): Buffer {
  const palette = PALETTES[input.settings.theme] ?? PALETTES.chrdk_dark;
  const streamer = cleanSvgText(input.streamerName || 'CHRDK').toUpperCase() || 'CHRDK';
  const rawTitle = cleanSvgText(input.title || 'Прямой эфир запущен!');
  const category = cleanSvgText(input.category || 'Stream') || 'Stream';
  const badgeText = cleanSvgText(input.settings.badgeText || 'В ЭФИРЕ').toUpperCase() || 'LIVE';
  const footerText =
    cleanSvgText(input.settings.subtitleFooter || 'TWITCH  •  YOUTUBE  •  VK VIDEO LIVE') ||
    'LIVE STREAM';

  // Adaptive typography based on title length
  let fontSize = 62;
  let lineHeight = 76;
  let maxChars = 25;
  let maxLines = 3;

  if (rawTitle.length > 68) {
    fontSize = 46;
    lineHeight = 58;
    maxChars = 34;
    maxLines = 4;
  } else if (rawTitle.length > 36) {
    fontSize = 54;
    lineHeight = 66;
    maxChars = 29;
    maxLines = 3;
  }

  const titleLines = wrapTextLines(rawTitle, maxChars, maxLines);
  const totalTitleHeight = titleLines.length * lineHeight;
  const titleStartY = Math.round(355 - totalTitleHeight / 2 + fontSize * 0.75);

  const badgeWidth = Math.max(170, badgeText.length * 17 + 68);
  const categoryPillWidth = Math.min(720, Math.max(190, category.length * 14 + 68));

  const customBgUri = loadCustomBgDataUri(input.settings.customBgFile);
  const dimOpacity = Math.max(0.25, Math.min(0.92, Number(input.settings.dimOpacity) || 0.65));

  const titleSvgNodes = titleLines
    .map(
      (line, idx) =>
        `<text x="88" y="${titleStartY + idx * lineHeight}" font-family="Montserrat, DejaVu Sans, sans-serif" font-weight="800" font-size="${fontSize}" fill="#ffffff" letter-spacing="-0.5">${escapeXml(line)}</text>`,
    )
    .join('\n    ');

  const categoryY = titleStartY - fontSize - 46;

  const backgroundLayer = customBgUri
    ? `
    <image href="${customBgUri}" x="0" y="0" width="1280" height="720" preserveAspectRatio="xMidYMid slice" />
    <rect x="0" y="0" width="1280" height="720" fill="#080a10" fill-opacity="${dimOpacity}" />
    <rect x="0" y="0" width="1280" height="720" fill="url(#vignetteGrad)" />`
    : `
    <rect x="0" y="0" width="1280" height="720" fill="url(#bgGrad)" />
    <circle cx="1080" cy="140" r="390" fill="url(#glowPrimary)" />
    <circle cx="200" cy="640" r="360" fill="url(#glowSecondary)" />
    <rect x="0" y="0" width="1280" height="720" fill="url(#gridPattern)" opacity="0.28" />`;

  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="1280" height="720" viewBox="0 0 1280 720">
  <defs>
    <linearGradient id="bgGrad" x1="0%" y1="0%" x2="100%" y2="100%">
      <stop offset="0%" stop-color="${palette.bgStart}" />
      <stop offset="52%" stop-color="${palette.bgMid}" />
      <stop offset="100%" stop-color="${palette.bgEnd}" />
    </linearGradient>
    <linearGradient id="vignetteGrad" x1="0%" y1="0%" x2="90%" y2="0%">
      <stop offset="0%" stop-color="#07090e" stop-opacity="0.82" />
      <stop offset="65%" stop-color="#07090e" stop-opacity="0.45" />
      <stop offset="100%" stop-color="#07090e" stop-opacity="0.20" />
    </linearGradient>
    <radialGradient id="glowPrimary" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${palette.glowPrimary}" stop-opacity="0.32" />
      <stop offset="100%" stop-color="${palette.glowPrimary}" stop-opacity="0" />
    </radialGradient>
    <radialGradient id="glowSecondary" cx="50%" cy="50%" r="50%">
      <stop offset="0%" stop-color="${palette.glowSecondary}" stop-opacity="0.22" />
      <stop offset="100%" stop-color="${palette.glowSecondary}" stop-opacity="0" />
    </radialGradient>
    <linearGradient id="accentBarGrad" x1="0%" y1="0%" x2="0%" y2="100%">
      <stop offset="0%" stop-color="${palette.accent}" />
      <stop offset="100%" stop-color="${palette.glowSecondary}" />
    </linearGradient>
    <pattern id="gridPattern" width="40" height="40" patternUnits="userSpaceOnUse">
      <path d="M 40 0 L 0 0 0 40" fill="none" stroke="#ffffff" stroke-width="1" stroke-opacity="0.06" />
    </pattern>
  </defs>

  ${backgroundLayer}

  <!-- Outer Studio Frame -->
  <rect x="36" y="36" width="1208" height="648" rx="28" fill="none" stroke="${palette.cardBorder}" stroke-width="2" />

  <!-- Left Vertical Accent Bar -->
  <rect x="36" y="160" width="6" height="400" rx="3" fill="url(#accentBarGrad)" />

  <!-- Top Header Row: LIVE Pill + Streamer Brand -->
  <g transform="translate(88, 78)">
    <rect x="0" y="0" width="${badgeWidth}" height="48" rx="12" fill="${palette.badgeBg}" />
    <circle cx="28" cy="24" r="7" fill="#ffffff" />
    <circle cx="28" cy="24" r="12" fill="#ffffff" fill-opacity="0.28" />
    <text x="50" y="31" font-family="Montserrat, DejaVu Sans, sans-serif" font-weight="800" font-size="20" fill="${palette.badgeText}" letter-spacing="1.5">${escapeXml(badgeText)}</text>

    <text x="${badgeWidth + 24}" y="33" font-family="Montserrat, DejaVu Sans, sans-serif" font-weight="900" font-size="28" fill="#ffffff" letter-spacing="2">${escapeXml(streamer)}</text>
  </g>

  <!-- Decorative Corner Watermark -->
  <text x="1192" y="112" text-anchor="end" font-family="Montserrat, DejaVu Sans, sans-serif" font-weight="900" font-size="38" fill="#ffffff" fill-opacity="0.07" letter-spacing="4">${escapeXml(streamer)}</text>

  <!-- Category Pill -->
  <g transform="translate(88, ${Math.max(162, categoryY)})">
    <rect x="0" y="0" width="${categoryPillWidth}" height="42" rx="10" fill="${palette.categoryBg}" stroke="${palette.categoryBorder}" stroke-width="1.5" />
    <rect x="16" y="15" width="12" height="12" rx="3" fill="${palette.accent}" />
    <text x="40" y="28" font-family="Inter, Montserrat, DejaVu Sans, sans-serif" font-weight="700" font-size="20" fill="${palette.categoryText}" letter-spacing="0.4">${escapeXml(category)}</text>
  </g>

  <!-- Main Stream Title -->
  <g>
    ${titleSvgNodes}
  </g>

  <!-- Bottom Divider & Footer -->
  <line x1="88" y1="604" x2="1192" y2="604" stroke="#ffffff" stroke-opacity="0.09" stroke-width="1.5" />
  <text x="88" y="644" font-family="Inter, Montserrat, DejaVu Sans, sans-serif" font-weight="700" font-size="18" fill="${palette.footerText}" letter-spacing="2.2">${escapeXml(footerText)}</text>
  <g transform="translate(1192, 638)">
    <text x="0" y="6" text-anchor="end" font-family="Montserrat, DejaVu Sans, sans-serif" font-weight="700" font-size="17" fill="#ffffff" fill-opacity="0.55" letter-spacing="1">ЗАЛЕТАЙ ПО КНОПКАМ НИЖЕ</text>
  </g>
</svg>`;

  const resvg = new Resvg(svg, {
    fitTo: { mode: 'width', value: 1280 },
    font: {
      fontFiles: FONT_FILES,
      loadSystemFonts: false,
      defaultFontFamily: 'Montserrat',
    },
  });

  const pngData = resvg.render();
  return pngData.asPng();
}
