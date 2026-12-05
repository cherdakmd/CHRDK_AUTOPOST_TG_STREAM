import { AppConfig, PublishedMessageRef } from '../types.js';
import {
  EndStreamPayload,
  PublishPayload,
  SocialProvider,
  TestConnectionResult,
} from './baseProvider.js';

/**
 * Архитектурный модуль мессенджера MAX (MAX Bot API).
 * Готов к подключению без переделки интерфейса док-панели и движка событий.
 */
export class MaxProvider implements SocialProvider {
  readonly id = 'max' as const;
  readonly displayName = 'MAX';
  readonly implemented = false;

  isEnabled(config: AppConfig): boolean {
    return Boolean(config.providers.max.enabled) && this.implemented;
  }

  isConfigured(config: AppConfig): boolean {
    return Boolean(config.providers.max.botToken && config.providers.max.chatId);
  }

  async testConnection(_config: AppConfig): Promise<TestConnectionResult> {
    return {
      ok: false,
      details: 'Интеграция с MAX заложена в архитектуру и будет добавлена в следующем обновлении.',
    };
  }

  async publishStreamStart(
    _config: AppConfig,
    _payload: PublishPayload,
  ): Promise<PublishedMessageRef> {
    throw new Error('Провайдер MAX ещё в разработке');
  }

  async handleStreamEnd(_config: AppConfig, _payload: EndStreamPayload): Promise<void> {
    // Заглушка жизненного цикла MAX
  }
}
