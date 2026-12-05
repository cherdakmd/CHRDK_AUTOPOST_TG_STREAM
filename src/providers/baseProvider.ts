import {
  AppConfig,
  InlineButton,
  ProviderId,
  PublishedMessageRef,
  StreamEndAction,
} from '../types.js';

export interface MediaAttachment {
  kind: 'photo' | 'animation' | 'video';
  buffer: Buffer;
  filename: string;
  mimeType: string;
}

export interface PublishPayload {
  textHtml: string;
  media: MediaAttachment | null;
  buttons: InlineButton[];
  disableWebPreview: boolean;
  pinMessage: boolean;
  silentPin: boolean;
  targetChatOverride?: string; // e.g., when sending a test post to testChatId
}

export interface EndStreamPayload {
  ref: PublishedMessageRef;
  action: StreamEndAction;
  unpin: boolean;
  endTextHtml: string;
  buttons: InlineButton[];
  keepButtons: boolean;
  disableWebPreview: boolean;
}

export interface TestConnectionResult {
  ok: boolean;
  details: string;
}

export interface SocialProvider {
  readonly id: ProviderId;
  readonly displayName: string;
  readonly implemented: boolean;

  isEnabled(config: AppConfig): boolean;
  isConfigured(config: AppConfig): boolean;
  testConnection(config: AppConfig): Promise<TestConnectionResult>;
  publishStreamStart(config: AppConfig, payload: PublishPayload): Promise<PublishedMessageRef>;
  handleStreamEnd(config: AppConfig, payload: EndStreamPayload): Promise<void>;
}
