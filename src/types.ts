export type ProviderId = 'telegram' | 'vk' | 'max';

export type MediaMode = 'auto_card' | 'custom_media' | 'obs_screenshot' | 'none';

export type CardTheme = 'chrdk_dark' | 'cyber_violet' | 'minimal_ember';

export type ButtonWidth = 'half' | 'full';

export type StreamEndAction = 'edit' | 'delete' | 'none';

export interface InlineButton {
  id: string;
  enabled: boolean;
  label: string;
  url: string;
  width: ButtonWidth;
}

export interface AutoCardSettings {
  theme: CardTheme;
  badgeText: string;        // e.g. "В ЭФИРЕ"
  subtitleFooter: string;   // e.g. "TWITCH  •  YOUTUBE  •  VK VIDEO LIVE"
  customBgFile: string;     // filename inside data/uploads/ or empty string
  dimOpacity: number;       // 0.25 .. 0.90 when customBgFile is used
}

export interface StreamPreset {
  id: string;
  name: string;
  defaultTitle: string;
  defaultCategory: string;
  templateHtml: string;
  endTemplateHtml: string;
  mediaMode: MediaMode;
  customMediaFile: string;  // filename inside data/uploads/ (jpg, png, gif, mp4)
  obsSceneName: string;     // empty = current active program scene
  autoCard: AutoCardSettings;
  disableWebPreview: boolean;
  buttons: InlineButton[];
}

export interface ObsConnectionSettings {
  enabled: boolean;
  host: string;             // default "127.0.0.1"
  port: number;             // default 4455
  password: string;
}

export interface AutomationSettings {
  autopostEnabled: boolean;
  startDelaySeconds: number;      // e.g. 10s buffer to cancel miss-clicks
  cooldownMinutes: number;        // e.g. 180m reconnect anti-spam protection
  pinMessage: boolean;
  silentPin: boolean;
  unpinOnEnd: boolean;
  onStreamEnd: StreamEndAction;   // 'edit' | 'delete' | 'none'
  endDelaySeconds: number;        // e.g. 120s grace delay in case of brief disconnect
  keepButtonsOnEnd: boolean;
}

export interface TelegramSettings {
  enabled: boolean;
  botToken: string;
  chatId: string;                 // e.g. "@chrdk_channel" or "-1001234567890"
  testChatId: string;             // optional chat/group ID for safe test posts
  apiBaseUrl: string;             // default "https://api.telegram.org"
  proxyUrl: string;               // optional socks5://... or http://...
}

export interface VkSettings {
  enabled: boolean;
  accessToken: string;
  groupId: string;
}

export interface MaxSettings {
  enabled: boolean;
  botToken: string;
  chatId: string;
}

export interface ProvidersConfig {
  telegram: TelegramSettings;
  vk: VkSettings;
  max: MaxSettings;
}

export interface CurrentStreamDraft {
  streamerName: string;           // e.g. "CHRDK"
  title: string;
  category: string;
  activePresetId: string;
}

export interface AppConfig {
  version: number;
  stream: CurrentStreamDraft;
  obs: ObsConnectionSettings;
  automation: AutomationSettings;
  providers: ProvidersConfig;
  presets: StreamPreset[];
}

export interface PublishedMessageRef {
  provider: ProviderId;
  chatId: string;
  messageId: string | number;
  hasMedia: boolean;
  pinned: boolean;
  publishedAt: string;
}

export interface ActiveStreamSession {
  id: string;
  startedAt: string;
  publishedAt: string;
  title: string;
  category: string;
  presetId: string;
  messages: PublishedMessageRef[];
  endedHandled: boolean;
}

export interface LogEntry {
  id: string;
  timestamp: string;
  level: 'info' | 'success' | 'warn' | 'error';
  source: 'system' | 'obs' | 'autopilot' | 'telegram' | 'vk' | 'max';
  message: string;
}

export interface PersistedRuntime {
  lastAutopostAt: string | null;
  activeSession: ActiveStreamSession | null;
  logs: LogEntry[];
}

export type AutopilotPhase =
  | 'idle'
  | 'countdown_start'
  | 'publishing'
  | 'live_posted'
  | 'cooldown_skipped'
  | 'countdown_end'
  | 'ending_post';

export interface ObsStatusSnapshot {
  connected: boolean;
  connecting: boolean;
  streaming: boolean;
  simulated: boolean;
  currentScene: string;
  availableScenes: string[];
  streamDurationSec: number;
  obsVersion: string;
  lastError: string | null;
}

export interface AutopilotStatusSnapshot {
  phase: AutopilotPhase;
  countdownRemainingSec: number;
  countdownTotalSec: number;
  cooldownRemainingMin: number;
  lastAutopostAt: string | null;
  activeSession: ActiveStreamSession | null;
  canForcePostAfterSkip: boolean;
}

export interface ProviderStatusInfo {
  id: ProviderId;
  name: string;
  implemented: boolean;
  enabled: boolean;
  configured: boolean;
  badge: string;
}

export interface FullStatePayload {
  config: AppConfig;
  obs: ObsStatusSnapshot;
  autopilot: AutopilotStatusSnapshot;
  providersStatus: ProviderStatusInfo[];
  uploadedFiles: UploadedMediaInfo[];
  logs: LogEntry[];
}

export interface UploadedMediaInfo {
  filename: string;
  url: string;
  kind: 'image' | 'gif' | 'video';
  sizeBytes: number;
  updatedAt: string;
}
