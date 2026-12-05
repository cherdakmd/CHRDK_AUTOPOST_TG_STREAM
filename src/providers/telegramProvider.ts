import fetch, { Response as FetchResponse } from 'node-fetch';
import { SocksProxyAgent } from 'socks-proxy-agent';
import { HttpsProxyAgent } from 'https-proxy-agent';
import type { Agent } from 'node:http';
import { AppConfig, PublishedMessageRef } from '../types.js';
import {
  EndStreamPayload,
  PublishPayload,
  SocialProvider,
  TestConnectionResult,
} from './baseProvider.js';
import { buildTelegramInlineKeyboard } from '../services/templateEngine.js';

interface TgApiEnvelope<T = any> {
  ok: boolean;
  result?: T;
  description?: string;
  error_code?: number;
}

export function normalizeTelegramToken(raw: string): string {
  let token = String(raw ?? '').trim();
  if (/^bot\d+:/i.test(token)) {
    token = token.slice(3);
  }
  return token;
}

export function normalizeTelegramChatId(raw: string): string {
  const trimmed = String(raw ?? '').trim();
  if (!trimmed) return '';
  // Convert https://t.me/channel_name -> @channel_name
  const tmeMatch = trimmed.match(/^(?:https?:\/\/)?t\.me\/([a-zA-Z0-9_]{4,})\/?$/i);
  if (tmeMatch && !tmeMatch[1].startsWith('+')) {
    return `@${tmeMatch[1]}`;
  }
  return trimmed;
}

function createProxyAgent(proxyUrl: string): Agent | undefined {
  const url = String(proxyUrl ?? '').trim();
  if (!url) return undefined;
  if (/^socks/i.test(url)) {
    return new SocksProxyAgent(url) as unknown as Agent;
  }
  if (/^https?:\/\//i.test(url)) {
    return new HttpsProxyAgent(url) as unknown as Agent;
  }
  throw new Error(
    `Некорректный формат прокси "${url}". Используйте socks5://host:port или http://host:port`,
  );
}

export class TelegramProvider implements SocialProvider {
  readonly id = 'telegram' as const;
  readonly displayName = 'Telegram';
  readonly implemented = true;

  isEnabled(config: AppConfig): boolean {
    return Boolean(config.providers.telegram.enabled);
  }

  isConfigured(config: AppConfig): boolean {
    const tg = config.providers.telegram;
    return Boolean(normalizeTelegramToken(tg.botToken) && normalizeTelegramChatId(tg.chatId));
  }

  private buildEndpoint(config: AppConfig, method: string): string {
    const tg = config.providers.telegram;
    const base = (tg.apiBaseUrl || 'https://api.telegram.org').replace(/\/+$/, '');
    const token = normalizeTelegramToken(tg.botToken);
    if (!token) {
      throw new Error('Не указан Bot Token для Telegram в настройках');
    }
    return `${base}/bot${token}/${method}`;
  }

  private async callJson<T = any>(
    config: AppConfig,
    method: string,
    body: Record<string, unknown>,
    timeoutMs = 25000,
  ): Promise<T> {
    const endpoint = this.buildEndpoint(config, method);
    const agent = createProxyAgent(config.providers.telegram.proxyUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res: FetchResponse = await fetch(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
        agent,
        signal: controller.signal,
      });
      const data = (await res.json()) as TgApiEnvelope<T>;
      if (!data.ok) {
        throw new Error(
          `Telegram API (${method}): ${data.description || `HTTP ${res.status}`}`,
        );
      }
      return data.result as T;
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        throw new Error(
          `Превышено время ожидания ответа от Telegram API (${method}). Проверьте интернет или прокси в настройках.`,
        );
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  private async callMultipart<T = any>(
    config: AppConfig,
    method: string,
    form: FormData,
    timeoutMs = 45000,
  ): Promise<T> {
    const endpoint = this.buildEndpoint(config, method);
    const agent = createProxyAgent(config.providers.telegram.proxyUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);

    try {
      const res: FetchResponse = await fetch(endpoint, {
        method: 'POST',
        body: form as any,
        agent,
        signal: controller.signal,
      });
      const data = (await res.json()) as TgApiEnvelope<T>;
      if (!data.ok) {
        throw new Error(
          `Telegram API (${method}): ${data.description || `HTTP ${res.status}`}`,
        );
      }
      return data.result as T;
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        throw new Error(
          `Таймаут загрузки медиа в Telegram (${method}). Проверьте соединение или настройки прокси.`,
        );
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  async testConnection(config: AppConfig): Promise<TestConnectionResult> {
    const tg = config.providers.telegram;
    const token = normalizeTelegramToken(tg.botToken);
    if (!token) {
      return { ok: false, details: 'Введите токен бота от @BotFather' };
    }

    const me = await this.callJson<{ username: string; first_name: string }>(config, 'getMe', {});
    const chatId = normalizeTelegramChatId(tg.chatId);
    if (!chatId) {
      return {
        ok: true,
        details: `Бот @${me.username} активен! Осталось указать ID или @username канала.`,
      };
    }

    try {
      const chat = await this.callJson<{ title?: string; username?: string; type: string }>(
        config,
        'getChat',
        { chat_id: chatId },
      );
      const chatLabel = chat.title || (chat.username ? `@${chat.username}` : chatId);
      return {
        ok: true,
        details: `Бот @${me.username} подключён, канал «${chatLabel}» виден и готов к постам!`,
      };
    } catch (err: any) {
      return {
        ok: false,
        details: `Бот @${me.username} работает, но канал (${chatId}) недоступен: убедитесь, что бот добавлен в администраторы канала. (${err.message})`,
      };
    }
  }

  async publishStreamStart(
    config: AppConfig,
    payload: PublishPayload,
  ): Promise<PublishedMessageRef> {
    const tg = config.providers.telegram;
    const chatId = normalizeTelegramChatId(payload.targetChatOverride || tg.chatId);
    if (!chatId) {
      throw new Error('Не указан ID канала/чата Telegram (например @chrdk или -100...)');
    }

    const inlineKeyboard = buildTelegramInlineKeyboard(payload.buttons);
    const replyMarkup =
      inlineKeyboard.length > 0 ? { inline_keyboard: inlineKeyboard } : undefined;

    let sentMessage: { message_id: number };
    const hasMedia = Boolean(payload.media);

    if (!payload.media) {
      const safeText = payload.textHtml.slice(0, 4096);
      sentMessage = await this.callJson<{ message_id: number }>(config, 'sendMessage', {
        chat_id: chatId,
        text: safeText,
        parse_mode: 'HTML',
        link_preview_options: { is_disabled: payload.disableWebPreview },
        ...(replyMarkup ? { reply_markup: replyMarkup } : {}),
      });
    } else {
      const form = new FormData();
      form.append('chat_id', chatId);
      if (payload.textHtml) {
        form.append('caption', payload.textHtml.slice(0, 1024));
        form.append('parse_mode', 'HTML');
      }
      if (replyMarkup) {
        form.append('reply_markup', JSON.stringify(replyMarkup));
      }

      const blob = new Blob([new Uint8Array(payload.media.buffer)], {
        type: payload.media.mimeType,
      });

      if (payload.media.kind === 'photo') {
        form.append('photo', blob, payload.media.filename);
        sentMessage = await this.callMultipart<{ message_id: number }>(config, 'sendPhoto', form);
      } else if (payload.media.kind === 'animation') {
        form.append('animation', blob, payload.media.filename);
        sentMessage = await this.callMultipart<{ message_id: number }>(
          config,
          'sendAnimation',
          form,
        );
      } else {
        form.append('video', blob, payload.media.filename);
        sentMessage = await this.callMultipart<{ message_id: number }>(config, 'sendVideo', form);
      }
    }

    let pinned = false;
    if (payload.pinMessage && !payload.targetChatOverride) {
      try {
        await this.callJson(config, 'pinChatMessage', {
          chat_id: chatId,
          message_id: sentMessage.message_id,
          disable_notification: payload.silentPin,
        });
        pinned = true;
      } catch {
        // Non-fatal: bot might not have pin rights in some supergroups
        pinned = false;
      }
    }

    return {
      provider: 'telegram',
      chatId,
      messageId: sentMessage.message_id,
      hasMedia,
      pinned,
      publishedAt: new Date().toISOString(),
    };
  }

  async handleStreamEnd(config: AppConfig, payload: EndStreamPayload): Promise<void> {
    const { ref, action, unpin, endTextHtml, buttons, keepButtons, disableWebPreview } = payload;

    if (unpin && ref.pinned) {
      try {
        await this.callJson(config, 'unpinChatMessage', {
          chat_id: ref.chatId,
          message_id: Number(ref.messageId),
        });
      } catch {
        // Ignore if message was already unpinned or deleted manually
      }
    }

    if (action === 'none') return;

    if (action === 'delete') {
      await this.callJson(config, 'deleteMessage', {
        chat_id: ref.chatId,
        message_id: Number(ref.messageId),
      });
      return;
    }

    if (action === 'edit') {
      const inlineKeyboard = keepButtons ? buildTelegramInlineKeyboard(buttons) : [];
      const replyMarkup = { inline_keyboard: inlineKeyboard };

      if (ref.hasMedia) {
        await this.callJson(config, 'editMessageCaption', {
          chat_id: ref.chatId,
          message_id: Number(ref.messageId),
          caption: endTextHtml.slice(0, 1024),
          parse_mode: 'HTML',
          reply_markup: replyMarkup,
        });
      } else {
        await this.callJson(config, 'editMessageText', {
          chat_id: ref.chatId,
          message_id: Number(ref.messageId),
          text: endTextHtml.slice(0, 4096),
          parse_mode: 'HTML',
          link_preview_options: { is_disabled: disableWebPreview },
          reply_markup: replyMarkup,
        });
      }
    }
  }
}
