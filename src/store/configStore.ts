import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import {
  AppConfig,
  InlineButton,
  LogEntry,
  PersistedRuntime,
  StreamPreset,
  UploadedMediaInfo,
} from '../types.js';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const CONFIG_PATH = path.join(DATA_DIR, 'config.json');
const RUNTIME_PATH = path.join(DATA_DIR, 'runtime.json');
const MAX_LOGS = 150;

function createDefaultButtons(): InlineButton[] {
  return [
    {
      id: 'btn_twitch',
      enabled: true,
      label: '🟣 Twitch',
      url: 'https://www.twitch.tv/dedworkshop',
      width: 'half',
    },
    {
      id: 'btn_youtube',
      enabled: true,
      label: '🔴 YouTube',
      url: 'https://www.youtube.com/@CHRDK_STREAM',
      width: 'half',
    },
    {
      id: 'btn_vkvideo',
      enabled: true,
      label: '🔵 VK Видео Live',
      url: 'https://live.vkvideo.ru/dedworkshop',
      width: 'half',
    },
    {
      id: 'btn_donate',
      enabled: true,
      label: '💸 Поддержать',
      url: 'https://www.donationalerts.com/r/dedworkshop',
      width: 'half',
    },
  ];
}

export function createDefaultPresets(): StreamPreset[] {
  return [
    {
      id: 'preset_main',
      name: '🔥 Основной эфир',
      defaultTitle: 'Вечерний подруб! Залетайте пообщаться и почиллить',
      defaultCategory: 'Just Chatting / Игры',
      templateHtml:
        '🔴 <b>{streamer} — СТРИМ ЗАПУЩЕН!</b>\n\n' +
        '<blockquote>🎬 <b>{title}</b>\n' +
        '🎮 Категория: <code>{category}</code></blockquote>\n\n' +
        'Залетайте в чат, всех жду на эфире! 👇',
      endTemplateHtml:
        '🏁 <b>{streamer} — СТРИМ ЗАВЕРШЁН!</b>\n\n' +
        '<blockquote>🎬 {title}\n' +
        '🎮 Категория: <code>{category}</code></blockquote>\n\n' +
        'Спасибо каждому, кто был на стриме и поддерживал! До скорой встречи ❤️',
      mediaMode: 'auto_card',
      customMediaFile: '',
      obsSceneName: '',
      autoCard: {
        theme: 'chrdk_dark',
        badgeText: 'В ЭФИРЕ',
        subtitleFooter: 'TWITCH  •  YOUTUBE  •  VK VIDEO LIVE',
        customBgFile: '',
        dimOpacity: 0.65,
      },
      disableWebPreview: true,
      buttons: createDefaultButtons(),
    },
    {
      id: 'preset_gaming',
      name: '🎮 Игровой подруб',
      defaultTitle: 'Плотная катка без тильта! Залетай на огонек',
      defaultCategory: 'Gaming / Экшен',
      templateHtml:
        '⚡ <b>{streamer} ВРЫВАЕТСЯ В ЭФИР!</b>\n\n' +
        '<blockquote>🎯 <b>{title}</b>\n' +
        '🕹 Играем: <code>{category}</code></blockquote>\n\n' +
        'Жми на удобную площадку ниже и го в чат 👇',
      endTemplateHtml:
        '🏁 <b>ИГРОВОЙ ЭФИР ОКОНЧЕН!</b>\n\n' +
        '<blockquote>🕹 Были в: <code>{category}</code>\n' +
        '💬 {title}</blockquote>\n\n' +
        'Всем респект за компанию на катке! 👊',
      mediaMode: 'auto_card',
      customMediaFile: '',
      obsSceneName: '',
      autoCard: {
        theme: 'minimal_ember',
        badgeText: 'LIVE STREAM',
        subtitleFooter: 'CHRDK GAMING  •  ПРЯМОЙ ЭФИР',
        customBgFile: '',
        dimOpacity: 0.65,
      },
      disableWebPreview: true,
      buttons: createDefaultButtons(),
    },
    {
      id: 'preset_chill',
      name: '🌙 Ночной разговорный',
      defaultTitle: 'Ламповый ночной стрим: общаемся, смотрим разное',
      defaultCategory: 'Just Chatting',
      templateHtml:
        '🌙 <b>НОЧНОЙ ПОДРУБ НА КАНАЛЕ {streamer}!</b>\n\n' +
        '<blockquote>💬 <b>{title}</b>\n' +
        '✨ Формат: <code>{category}</code></blockquote>\n\n' +
        'Наливайте чай и залетайте на стрим 👇',
      endTemplateHtml:
        '🌙 <b>НОЧНОЙ ЭФИР ЗАВЕРШЁН</b>\n\n' +
        'Спасибо за душевную атмосферу сегодня! Всем доброй ночи ✨',
      mediaMode: 'auto_card',
      customMediaFile: '',
      obsSceneName: '',
      autoCard: {
        theme: 'cyber_violet',
        badgeText: 'В ЭФИРЕ',
        subtitleFooter: 'CHRDK  •  LATE NIGHT STREAM',
        customBgFile: '',
        dimOpacity: 0.65,
      },
      disableWebPreview: true,
      buttons: createDefaultButtons(),
    },
  ];
}

export function createDefaultConfig(): AppConfig {
  const presets = createDefaultPresets();
  const first = presets[0];
  return {
    version: 1,
    stream: {
      streamerName: 'CHRDK',
      title: first.defaultTitle,
      category: first.defaultCategory,
      activePresetId: first.id,
    },
    obs: {
      enabled: true,
      host: '127.0.0.1',
      port: 4455,
      password: '',
    },
    automation: {
      autopostEnabled: true,
      startDelaySeconds: 10,
      cooldownMinutes: 180,
      pinMessage: true,
      silentPin: true,
      unpinOnEnd: true,
      onStreamEnd: 'edit',
      endDelaySeconds: 120,
      keepButtonsOnEnd: true,
    },
    providers: {
      telegram: {
        enabled: true,
        botToken: '',
        chatId: '',
        testChatId: '',
        apiBaseUrl: 'https://api.telegram.org',
        proxyUrl: '',
      },
      vk: {
        enabled: false,
        accessToken: '',
        groupId: '',
      },
      max: {
        enabled: false,
        botToken: '',
        chatId: '',
      },
    },
    presets,
  };
}

function createDefaultRuntime(): PersistedRuntime {
  return {
    lastAutopostAt: null,
    activeSession: null,
    logs: [],
  };
}

function atomicWriteJson(filePath: string, data: unknown): void {
  fs.mkdirSync(path.dirname(filePath), { recursive: true });
  const tmpPath = `${filePath}.${process.pid}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

export class ConfigStore {
  private config: AppConfig;
  private runtime: PersistedRuntime;

  constructor() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    fs.mkdirSync(UPLOADS_DIR, { recursive: true });
    this.config = this.loadOrInitConfig();
    this.runtime = this.loadOrInitRuntime();
  }

  private loadOrInitConfig(): AppConfig {
    const defaults = createDefaultConfig();
    if (!fs.existsSync(CONFIG_PATH)) {
      atomicWriteJson(CONFIG_PATH, defaults);
      return defaults;
    }
    try {
      const raw = JSON.parse(fs.readFileSync(CONFIG_PATH, 'utf8')) as Partial<AppConfig>;
      const merged: AppConfig = {
        version: 1,
        stream: { ...defaults.stream, ...(raw.stream ?? {}) },
        obs: { ...defaults.obs, ...(raw.obs ?? {}) },
        automation: { ...defaults.automation, ...(raw.automation ?? {}) },
        providers: {
          telegram: { ...defaults.providers.telegram, ...(raw.providers?.telegram ?? {}) },
          vk: { ...defaults.providers.vk, ...(raw.providers?.vk ?? {}) },
          max: { ...defaults.providers.max, ...(raw.providers?.max ?? {}) },
        },
        presets:
          Array.isArray(raw.presets) && raw.presets.length > 0
            ? raw.presets.map((p) => ({
                ...defaults.presets[0],
                ...p,
                autoCard: {
                  ...defaults.presets[0].autoCard,
                  ...(p.autoCard ?? {}),
                },
                buttons: Array.isArray(p.buttons) ? p.buttons : createDefaultButtons(),
              }))
            : defaults.presets,
      };
      // Ensure activePresetId exists
      if (!merged.presets.some((p) => p.id === merged.stream.activePresetId)) {
        merged.stream.activePresetId = merged.presets[0].id;
      }
      return merged;
    } catch {
      return defaults;
    }
  }

  private loadOrInitRuntime(): PersistedRuntime {
    const defaults = createDefaultRuntime();
    if (!fs.existsSync(RUNTIME_PATH)) {
      atomicWriteJson(RUNTIME_PATH, defaults);
      return defaults;
    }
    try {
      const raw = JSON.parse(fs.readFileSync(RUNTIME_PATH, 'utf8')) as Partial<PersistedRuntime>;
      return {
        lastAutopostAt: raw.lastAutopostAt ?? null,
        activeSession: raw.activeSession ?? null,
        logs: Array.isArray(raw.logs) ? raw.logs.slice(-MAX_LOGS) : [],
      };
    } catch {
      return defaults;
    }
  }

  getConfig(): AppConfig {
    return structuredClone(this.config);
  }

  /**
   * Returns config safe for client display or full config (since this is a local single-user OBS helper,
   * the user edits botToken and OBS password directly in the settings tab).
   */
  updateConfig(mutator: (draft: AppConfig) => void): AppConfig {
    const draft = this.getConfig();
    mutator(draft);
    // Validate bounds
    draft.automation.startDelaySeconds = Math.max(
      0,
      Math.min(120, Math.round(Number(draft.automation.startDelaySeconds) || 0)),
    );
    draft.automation.cooldownMinutes = Math.max(
      0,
      Math.min(1440, Math.round(Number(draft.automation.cooldownMinutes) || 0)),
    );
    draft.automation.endDelaySeconds = Math.max(
      0,
      Math.min(1800, Math.round(Number(draft.automation.endDelaySeconds) || 0)),
    );
    draft.obs.port = Math.max(1, Math.min(65535, Math.round(Number(draft.obs.port) || 4455)));
    if (!draft.providers.telegram.apiBaseUrl?.trim()) {
      draft.providers.telegram.apiBaseUrl = 'https://api.telegram.org';
    }
    draft.providers.telegram.apiBaseUrl = draft.providers.telegram.apiBaseUrl.replace(/\/+$/, '');

    if (!Array.isArray(draft.presets) || draft.presets.length === 0) {
      draft.presets = createDefaultPresets();
    }
    if (!draft.presets.some((p) => p.id === draft.stream.activePresetId)) {
      draft.stream.activePresetId = draft.presets[0].id;
    }

    this.config = draft;
    atomicWriteJson(CONFIG_PATH, this.config);
    return this.getConfig();
  }

  getActivePreset(): StreamPreset {
    const found = this.config.presets.find((p) => p.id === this.config.stream.activePresetId);
    return structuredClone(found ?? this.config.presets[0]);
  }

  getRuntime(): PersistedRuntime {
    return structuredClone(this.runtime);
  }

  updateRuntime(mutator: (rt: PersistedRuntime) => void): PersistedRuntime {
    const draft = this.getRuntime();
    mutator(draft);
    draft.logs = draft.logs.slice(-MAX_LOGS);
    this.runtime = draft;
    atomicWriteJson(RUNTIME_PATH, this.runtime);
    return this.getRuntime();
  }

  addLog(
    level: LogEntry['level'],
    source: LogEntry['source'],
    message: string,
  ): LogEntry {
    const entry: LogEntry = {
      id: crypto.randomUUID(),
      timestamp: new Date().toISOString(),
      level,
      source,
      message,
    };
    this.runtime.logs.push(entry);
    if (this.runtime.logs.length > MAX_LOGS) {
      this.runtime.logs = this.runtime.logs.slice(-MAX_LOGS);
    }
    atomicWriteJson(RUNTIME_PATH, this.runtime);
    return entry;
  }

  clearLogs(): void {
    this.runtime.logs = [];
    atomicWriteJson(RUNTIME_PATH, this.runtime);
  }

  listUploadedFiles(): UploadedMediaInfo[] {
    if (!fs.existsSync(UPLOADS_DIR)) return [];
    const entries = fs.readdirSync(UPLOADS_DIR);
    const items: UploadedMediaInfo[] = [];
    for (const filename of entries) {
      if (filename.startsWith('.')) continue;
      const fullPath = path.join(UPLOADS_DIR, filename);
      try {
        const stat = fs.statSync(fullPath);
        if (!stat.isFile()) continue;
        const ext = path.extname(filename).toLowerCase();
        let kind: UploadedMediaInfo['kind'] | null = null;
        if (['.jpg', '.jpeg', '.png', '.webp'].includes(ext)) kind = 'image';
        else if (ext === '.gif') kind = 'gif';
        else if (['.mp4', '.mov', '.webm'].includes(ext)) kind = 'video';
        if (!kind) continue;
        items.push({
          filename,
          url: `/uploads/${encodeURIComponent(filename)}`,
          kind,
          sizeBytes: stat.size,
          updatedAt: stat.mtime.toISOString(),
        });
      } catch {
        // Ignore unreadable files
      }
    }
    return items.sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  }
}
