import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { EventEmitter } from 'node:events';
import {
  ActiveStreamSession,
  AutopilotPhase,
  AutopilotStatusSnapshot,
  FullStatePayload,
  LogEntry,
  PublishedMessageRef,
  StreamPreset,
} from '../types.js';
import { ConfigStore, UPLOADS_DIR } from '../store/configStore.js';
import { ObsService } from './obsService.js';
import { ProviderRegistry } from '../providers/index.js';
import { MediaAttachment } from '../providers/baseProvider.js';
import { generateStreamCardPng } from './cardGenerator.js';
import { renderTemplateHtml } from './templateEngine.js';

export class AutopilotEngine extends EventEmitter {
  private phase: AutopilotPhase = 'idle';
  private countdownTimer: NodeJS.Timeout | null = null;
  private countdownRemainingSec = 0;
  private countdownTotalSec = 0;
  private canForcePostAfterSkip = false;

  constructor(
    private readonly store: ConfigStore,
    private readonly obsService: ObsService,
    private readonly providers: ProviderRegistry,
  ) {
    super();

    // Restore active session phase if exists
    const rt = this.store.getRuntime();
    if (rt.activeSession && !rt.activeSession.endedHandled) {
      this.phase = 'live_posted';
    }

    this.bindObsEvents();
  }

  private bindObsEvents(): void {
    this.obsService.on('log', (level: LogEntry['level'], msg: string) => {
      this.log(level, 'obs', msg);
    });

    this.obsService.on('statusChanged', () => {
      this.broadcastState();
    });

    this.obsService.on('streamStarted', () => {
      void this.onObsStreamStarted();
    });

    this.obsService.on('streamStopped', () => {
      void this.onObsStreamStopped();
    });
  }

  log(level: LogEntry['level'], source: LogEntry['source'], message: string): void {
    this.store.addLog(level, source, message);
    this.broadcastState();
  }

  broadcastState(): void {
    this.emit('stateChanged', this.getFullState());
  }

  private clearCountdown(): void {
    if (this.countdownTimer) {
      clearInterval(this.countdownTimer);
      this.countdownTimer = null;
    }
    this.countdownRemainingSec = 0;
    this.countdownTotalSec = 0;
  }

  private getCooldownRemainingMinutes(): number {
    const config = this.store.getConfig();
    const rt = this.store.getRuntime();
    const cooldownMin = config.automation.cooldownMinutes;
    if (!rt.lastAutopostAt || cooldownMin <= 0) return 0;

    const elapsedMs = Date.now() - new Date(rt.lastAutopostAt).getTime();
    if (Number.isNaN(elapsedMs) || elapsedMs < 0) return 0;
    const remainingMin = cooldownMin - elapsedMs / 60000;
    return remainingMin > 0 ? Math.ceil(remainingMin) : 0;
  }

  private async onObsStreamStarted(): Promise<void> {
    const config = this.store.getConfig();
    const rt = this.store.getRuntime();

    // 1. If we were waiting on stream-end grace delay (brief internet drop / OBS restart), cancel end action!
    if (this.phase === 'countdown_end') {
      this.clearCountdown();
      this.phase = rt.activeSession && !rt.activeSession.endedHandled ? 'live_posted' : 'idle';
      this.log(
        'success',
        'autopilot',
        'Трансляция возобновлена во время защитной паузы! Завершение поста отменено, повторный анонс не требуется.',
      );
      return;
    }

    // 2. Check master autopost switch
    if (!config.automation.autopostEnabled) {
      this.log(
        'info',
        'autopilot',
        'Эфир в OBS запущен, но тумблер «Автопост» выключен. Вы можете отправить пост вручную.',
      );
      return;
    }

    // 3. Check reconnect cooldown guard
    const cooldownRem = this.getCooldownRemainingMinutes();
    if (cooldownRem > 0) {
      this.phase = 'cooldown_skipped';
      this.canForcePostAfterSkip = true;
      this.log(
        'warn',
        'autopilot',
        `Анти-спам (защита от реконнекта): до конца кулдауна осталось ${cooldownRem} мин. Автопост пропущен. Нажмите «Опубликовать сейчас», если это новый эфир.`,
      );
      return;
    }

    // 4. Start countdown buffer against accidental clicks
    const delaySec = config.automation.startDelaySeconds;
    if (delaySec <= 0) {
      await this.executeStartPublish('auto');
      return;
    }

    this.clearCountdown();
    this.phase = 'countdown_start';
    this.countdownTotalSec = delaySec;
    this.countdownRemainingSec = delaySec;
    this.canForcePostAfterSkip = false;
    this.log(
      'info',
      'autopilot',
      `Старт трансляции зафиксирован! Публикация анонса через ${delaySec} сек...`,
    );

    this.countdownTimer = setInterval(() => {
      this.countdownRemainingSec -= 1;
      if (this.countdownRemainingSec <= 0) {
        this.clearCountdown();
        void this.executeStartPublish('auto');
      } else {
        this.broadcastState();
      }
    }, 1000);
  }

  private async onObsStreamStopped(): Promise<void> {
    // If stream stopped before start countdown completed, abort autopost!
    if (this.phase === 'countdown_start') {
      this.clearCountdown();
      this.phase = 'idle';
      this.log(
        'warn',
        'autopilot',
        'Трансляция остановлена до истечения таймера — автопост автоматически отменён.',
      );
      return;
    }

    const config = this.store.getConfig();
    const rt = this.store.getRuntime();
    const active = rt.activeSession;

    if (!active || active.endedHandled || active.messages.length === 0) {
      this.phase = 'idle';
      this.broadcastState();
      return;
    }

    const needsEndAction =
      config.automation.onStreamEnd !== 'none' || config.automation.unpinOnEnd;

    if (!needsEndAction) {
      this.phase = 'idle';
      this.store.updateRuntime((draft) => {
        if (draft.activeSession) draft.activeSession.endedHandled = true;
      });
      this.broadcastState();
      return;
    }

    const endDelay = config.automation.endDelaySeconds;
    if (endDelay <= 0) {
      await this.executeStreamEndAction();
      return;
    }

    this.clearCountdown();
    this.phase = 'countdown_end';
    this.countdownTotalSec = endDelay;
    this.countdownRemainingSec = endDelay;
    this.log(
      'info',
      'autopilot',
      `Эфир остановлен. Защитная пауза ${endDelay} сек на случай реконнекта перед обновлением поста...`,
    );

    this.countdownTimer = setInterval(() => {
      this.countdownRemainingSec -= 1;
      if (this.countdownRemainingSec <= 0) {
        this.clearCountdown();
        void this.executeStreamEndAction();
      } else {
        this.broadcastState();
      }
    }, 1000);
  }

  cancelCountdown(): void {
    if (this.phase === 'countdown_start') {
      this.clearCountdown();
      this.phase = 'idle';
      this.log('warn', 'autopilot', 'Автопост отменён пользователем.');
    } else if (this.phase === 'countdown_end') {
      this.clearCountdown();
      this.store.updateRuntime((draft) => {
        if (draft.activeSession) draft.activeSession.endedHandled = true;
      });
      this.phase = 'idle';
      this.log('info', 'autopilot', 'Обновление поста после стрима отменено — пост сохранён без изменений.');
    }
  }

  async confirmCountdownNow(): Promise<void> {
    if (this.phase === 'countdown_start') {
      this.clearCountdown();
      await this.executeStartPublish('auto');
    } else if (this.phase === 'countdown_end') {
      this.clearCountdown();
      await this.executeStreamEndAction();
    }
  }

  resetCooldown(): void {
    this.store.updateRuntime((rt) => {
      rt.lastAutopostAt = null;
    });
    if (this.phase === 'cooldown_skipped') {
      this.phase = 'idle';
      this.canForcePostAfterSkip = false;
    }
    this.log('info', 'autopilot', 'Кулдаун защиты от реконнекта сброшен вручную.');
  }

  private async resolveMediaAttachment(preset: StreamPreset): Promise<MediaAttachment | null> {
    const config = this.store.getConfig();

    if (preset.mediaMode === 'none') {
      return null;
    }

    if (preset.mediaMode === 'auto_card') {
      const pngBuffer = generateStreamCardPng({
        streamerName: config.stream.streamerName,
        title: config.stream.title,
        category: config.stream.category,
        settings: preset.autoCard,
      });
      return {
        kind: 'photo',
        buffer: pngBuffer,
        filename: 'chrdk-stream-card.png',
        mimeType: 'image/png',
      };
    }

    if (preset.mediaMode === 'obs_screenshot') {
      try {
        const shot = await this.obsService.captureSceneScreenshot(preset.obsSceneName);
        if (shot) {
          return {
            kind: 'photo',
            buffer: shot,
            filename: 'obs-scene.png',
            mimeType: 'image/png',
          };
        }
      } catch (err: any) {
        this.log(
          'warn',
          'obs',
          `Не удалось снять скриншот сцены OBS (${err?.message || err}) — генерирую авто-обложку.`,
        );
      }

      // Fallback to auto card so post still looks great
      const fallbackBuffer = generateStreamCardPng({
        streamerName: config.stream.streamerName,
        title: config.stream.title,
        category: config.stream.category,
        settings: preset.autoCard,
      });
      return {
        kind: 'photo',
        buffer: fallbackBuffer,
        filename: 'chrdk-stream-card.png',
        mimeType: 'image/png',
      };
    }

    if (preset.mediaMode === 'custom_media') {
      if (preset.customMediaFile) {
        const safeName = path.basename(preset.customMediaFile);
        const fullPath = path.join(UPLOADS_DIR, safeName);
        if (fs.existsSync(fullPath)) {
          const buffer = fs.readFileSync(fullPath);
          const ext = path.extname(safeName).toLowerCase();
          if (ext === '.gif') {
            return { kind: 'animation', buffer, filename: safeName, mimeType: 'image/gif' };
          }
          if (['.mp4', '.mov', '.webm'].includes(ext)) {
            return { kind: 'video', buffer, filename: safeName, mimeType: 'video/mp4' };
          }
          const mime = ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
          return { kind: 'photo', buffer, filename: safeName, mimeType: mime };
        }
      }
      this.log(
        'warn',
        'autopilot',
        'Файл баннера/GIF не выбран или не найден — пост отправляется с авто-карточкой.',
      );
      const fallbackBuffer = generateStreamCardPng({
        streamerName: config.stream.streamerName,
        title: config.stream.title,
        category: config.stream.category,
        settings: preset.autoCard,
      });
      return {
        kind: 'photo',
        buffer: fallbackBuffer,
        filename: 'chrdk-stream-card.png',
        mimeType: 'image/png',
      };
    }

    return null;
  }

  async executeStartPublish(
    trigger: 'auto' | 'manual' | 'test',
  ): Promise<{ ok: boolean; error?: string; publishedCount: number }> {
    const config = this.store.getConfig();
    const preset = this.store.getActivePreset();
    const activeProviders = this.providers.getActiveProviders(config);

    if (activeProviders.length === 0) {
      const msg = 'Нет включённых площадок для публикации. Проверьте настройки Telegram.';
      this.log('error', 'autopilot', msg);
      return { ok: false, error: msg, publishedCount: 0 };
    }

    const previousPhase = this.phase;
    if (trigger !== 'test') {
      this.clearCountdown();
      this.phase = 'publishing';
      this.canForcePostAfterSkip = false;
      this.broadcastState();
    }

    const textHtml = renderTemplateHtml(preset.templateHtml, {
      streamer: config.stream.streamerName,
      title: config.stream.title,
      category: config.stream.category,
    });

    let media: MediaAttachment | null = null;
    try {
      media = await this.resolveMediaAttachment(preset);
    } catch (err: any) {
      this.log('error', 'autopilot', `Ошибка подготовки медиа: ${err?.message || err}`);
    }

    const publishedRefs: PublishedMessageRef[] = [];
    const errors: string[] = [];

    for (const provider of activeProviders) {
      try {
        const targetOverride =
          trigger === 'test' && provider.id === 'telegram' && config.providers.telegram.testChatId
            ? config.providers.telegram.testChatId
            : undefined;

        const ref = await provider.publishStreamStart(config, {
          textHtml,
          media,
          buttons: preset.buttons,
          disableWebPreview: preset.disableWebPreview,
          pinMessage: trigger === 'test' ? false : config.automation.pinMessage,
          silentPin: config.automation.silentPin,
          targetChatOverride: targetOverride,
        });

        publishedRefs.push(ref);
        const pinLabel = ref.pinned ? ' + закреплён 📌' : '';
        const modeLabel = trigger === 'test' ? '[ТЕСТ] ' : '';
        this.log(
          'success',
          provider.id,
          `${modeLabel}Анонс опубликован в ${provider.displayName} (${ref.chatId}, msg #${ref.messageId})${pinLabel}`,
        );
      } catch (err: any) {
        const errMsg = err?.message || String(err);
        errors.push(`${provider.displayName}: ${errMsg}`);
        this.log('error', provider.id, `Ошибка публикации: ${errMsg}`);
      }
    }

    if (trigger === 'test') {
      this.phase = previousPhase;
      this.broadcastState();
      return {
        ok: publishedRefs.length > 0,
        error: errors.length > 0 ? errors.join('; ') : undefined,
        publishedCount: publishedRefs.length,
      };
    }

    if (publishedRefs.length > 0) {
      const nowIso = new Date().toISOString();
      const session: ActiveStreamSession = {
        id: crypto.randomUUID(),
        startedAt: nowIso,
        publishedAt: nowIso,
        title: config.stream.title,
        category: config.stream.category,
        presetId: preset.id,
        messages: publishedRefs,
        endedHandled: false,
      };
      this.store.updateRuntime((rt) => {
        rt.lastAutopostAt = nowIso;
        rt.activeSession = session;
      });
      this.phase = 'live_posted';
      this.broadcastState();
      return { ok: true, publishedCount: publishedRefs.length };
    } else {
      this.phase = 'idle';
      this.broadcastState();
      return {
        ok: false,
        error: errors.join('; ') || 'Не удалось опубликовать анонс',
        publishedCount: 0,
      };
    }
  }

  async executeStreamEndAction(): Promise<{ ok: boolean; error?: string }> {
    this.clearCountdown();
    const config = this.store.getConfig();
    const rt = this.store.getRuntime();
    const session = rt.activeSession;

    if (!session || session.endedHandled || session.messages.length === 0) {
      this.phase = 'idle';
      this.broadcastState();
      return { ok: true };
    }

    this.phase = 'ending_post';
    this.broadcastState();

    const preset =
      config.presets.find((p) => p.id === session.presetId) ?? this.store.getActivePreset();

    const endTextHtml = renderTemplateHtml(preset.endTemplateHtml, {
      streamer: config.stream.streamerName,
      title: session.title || config.stream.title,
      category: session.category || config.stream.category,
    });

    const errors: string[] = [];

    for (const ref of session.messages) {
      try {
        const provider = this.providers.get(ref.provider);
        await provider.handleStreamEnd(config, {
          ref,
          action: config.automation.onStreamEnd,
          unpin: config.automation.unpinOnEnd,
          endTextHtml,
          buttons: preset.buttons,
          keepButtons: config.automation.keepButtonsOnEnd,
          disableWebPreview: preset.disableWebPreview,
        });

        const actionDesc =
          config.automation.onStreamEnd === 'delete'
            ? 'удалён'
            : config.automation.onStreamEnd === 'edit'
              ? 'обновлён на «Стрим завершён»'
              : 'откреплён';
        this.log(
          'success',
          ref.provider,
          `Пост #${ref.messageId} в ${provider.displayName} ${actionDesc}.`,
        );
      } catch (err: any) {
        const msg = err?.message || String(err);
        errors.push(msg);
        this.log('error', ref.provider, `Не удалось завершить пост #${ref.messageId}: ${msg}`);
      }
    }

    this.store.updateRuntime((draft) => {
      if (draft.activeSession) {
        draft.activeSession.endedHandled = true;
      }
    });

    this.phase = 'idle';
    this.broadcastState();

    return {
      ok: errors.length === 0,
      error: errors.length > 0 ? errors.join('; ') : undefined,
    };
  }

  getAutopilotSnapshot(): AutopilotStatusSnapshot {
    const rt = this.store.getRuntime();
    return {
      phase: this.phase,
      countdownRemainingSec: this.countdownRemainingSec,
      countdownTotalSec: this.countdownTotalSec,
      cooldownRemainingMin: this.getCooldownRemainingMinutes(),
      lastAutopostAt: rt.lastAutopostAt,
      activeSession: rt.activeSession,
      canForcePostAfterSkip: this.canForcePostAfterSkip,
    };
  }

  getFullState(): FullStatePayload {
    const config = this.store.getConfig();
    const rt = this.store.getRuntime();
    return {
      config,
      obs: this.obsService.getSnapshot(),
      autopilot: this.getAutopilotSnapshot(),
      providersStatus: this.providers.getStatusSnapshot(config),
      uploadedFiles: this.store.listUploadedFiles(),
      logs: [...rt.logs].reverse(), // newest first for UI convenience
    };
  }
}
