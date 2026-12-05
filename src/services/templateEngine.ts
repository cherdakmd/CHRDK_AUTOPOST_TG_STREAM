import { InlineButton } from '../types.js';

export interface TemplateContext {
  streamer: string;
  title: string;
  category: string;
  now?: Date;
}

export function escapeHtml(input: string): string {
  return String(input ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function renderTemplateHtml(template: string, ctx: TemplateContext): string {
  const dateObj = ctx.now ?? new Date();
  const pad = (n: number) => String(n).padStart(2, '0');
  const dateStr = `${pad(dateObj.getDate())}.${pad(dateObj.getMonth() + 1)}.${dateObj.getFullYear()}`;
  const timeStr = `${pad(dateObj.getHours())}:${pad(dateObj.getMinutes())}`;

  const replacements: Record<string, string> = {
    '{streamer}': escapeHtml(ctx.streamer || 'CHRDK'),
    '{title}': escapeHtml(ctx.title || 'Прямой эфир'),
    '{category}': escapeHtml(ctx.category || 'Stream'),
    '{game}': escapeHtml(ctx.category || 'Stream'),
    '{date}': escapeHtml(dateStr),
    '{time}': escapeHtml(timeStr),
  };

  let result = String(template ?? '');
  for (const [token, value] of Object.entries(replacements)) {
    result = result.split(token).join(value);
  }
  return result.trim();
}

export function normalizeButtonUrl(rawUrl: string): string | null {
  const trimmed = String(rawUrl ?? '').trim();
  if (!trimmed) return null;
  if (/^(https?:\/\/|tg:\/\/)/i.test(trimmed)) {
    return trimmed;
  }
  // Auto-prepend https:// if user typed e.g. twitch.tv/chrdk
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(trimmed)) {
    return `https://${trimmed}`;
  }
  return null;
}

export interface TgInlineButton {
  text: string;
  url: string;
}

export function buildTelegramInlineKeyboard(buttons: InlineButton[]): TgInlineButton[][] {
  const rows: TgInlineButton[][] = [];
  let pendingHalf: TgInlineButton | null = null;

  for (const btn of buttons) {
    if (!btn.enabled) continue;
    const label = String(btn.label ?? '').trim();
    const url = normalizeButtonUrl(btn.url);
    if (!label || !url) continue;

    const tgBtn: TgInlineButton = { text: label, url };
    if (btn.width === 'half') {
      if (pendingHalf) {
        rows.push([pendingHalf, tgBtn]);
        pendingHalf = null;
      } else {
        pendingHalf = tgBtn;
      }
    } else {
      if (pendingHalf) {
        rows.push([pendingHalf]);
        pendingHalf = null;
      }
      rows.push([tgBtn]);
    }
  }

  if (pendingHalf) {
    rows.push([pendingHalf]);
  }

  return rows;
}
