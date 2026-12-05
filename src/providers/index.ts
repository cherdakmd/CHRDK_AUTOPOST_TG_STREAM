import { AppConfig, ProviderId, ProviderStatusInfo } from '../types.js';
import { SocialProvider } from './baseProvider.js';
import { TelegramProvider } from './telegramProvider.js';
import { VkProvider } from './vkProvider.js';
import { MaxProvider } from './maxProvider.js';

export class ProviderRegistry {
  private readonly providers: Map<ProviderId, SocialProvider>;

  constructor() {
    this.providers = new Map<ProviderId, SocialProvider>([
      ['telegram', new TelegramProvider()],
      ['vk', new VkProvider()],
      ['max', new MaxProvider()],
    ]);
  }

  get(id: ProviderId): SocialProvider {
    const provider = this.providers.get(id);
    if (!provider) {
      throw new Error(`Unknown provider: ${id}`);
    }
    return provider;
  }

  getAll(): SocialProvider[] {
    return Array.from(this.providers.values());
  }

  getActiveProviders(config: AppConfig): SocialProvider[] {
    return this.getAll().filter((p) => p.implemented && p.isEnabled(config));
  }

  getStatusSnapshot(config: AppConfig): ProviderStatusInfo[] {
    return this.getAll().map((p) => {
      const configured = p.isConfigured(config);
      const enabled = p.isEnabled(config);
      let badge = 'Скоро';
      if (p.implemented) {
        if (!enabled) badge = 'Выкл';
        else if (!configured) badge = 'Нужна настройка';
        else badge = 'Активен';
      }
      return {
        id: p.id,
        name: p.displayName,
        implemented: p.implemented,
        enabled,
        configured,
        badge,
      };
    });
  }
}
