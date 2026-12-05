import { AppConfig, PublishedMessageRef } from '../types.js';
import {
  EndStreamPayload,
  PublishPayload,
  SocialProvider,
  TestConnectionResult,
} from './baseProvider.js';

/**
 * Архитектурный модуль ВКонтакте (VK API wall.post / photos.getWallUploadServer).
 * Готов к подключению на следующем этапе без изменения ядра автопостинга.
 */
export class VkProvider implements SocialProvider {
  readonly id = 'vk' as const;
  readonly displayName = 'ВКонтакте';
  readonly implemented = false;

  isEnabled(config: AppConfig): boolean {
    return Boolean(config.providers.vk.enabled) && this.implemented;
  }

  isConfigured(config: AppConfig): boolean {
    return Boolean(config.providers.vk.accessToken && config.providers.vk.groupId);
  }

  async testConnection(_config: AppConfig): Promise<TestConnectionResult> {
    return {
      ok: false,
      details: 'Интеграция с ВКонтакте заложена в архитектуру и будет добавлена в следующем обновлении.',
    };
  }

  async publishStreamStart(
    _config: AppConfig,
    _payload: PublishPayload,
  ): Promise<PublishedMessageRef> {
    throw new Error('Провайдер ВКонтакте ещё в разработке');
  }

  async handleStreamEnd(_config: AppConfig, _payload: EndStreamPayload): Promise<void> {
    // Заглушка жизненного цикла ВК
  }
}
