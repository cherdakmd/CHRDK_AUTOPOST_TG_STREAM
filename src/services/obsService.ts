import { EventEmitter } from 'node:events';
import OBSWebSocket from 'obs-websocket-js';
import { ObsConnectionSettings, ObsStatusSnapshot } from '../types.js';

export class ObsService extends EventEmitter {
  private obs: OBSWebSocket;
  private settings: ObsConnectionSettings;
  private reconnectTimer: NodeJS.Timeout | null = null;
  private durationTimer: NodeJS.Timeout | null = null;
  private destroyed = false;

  private connected = false;
  private connecting = false;
  private streaming = false;
  private simulated = false;
  private currentScene = '';
  private availableScenes: string[] = [];
  private streamDurationSec = 0;
  private obsVersion = '';
  private lastError: string | null = null;
  private loggedDisconnectHint = false;

  constructor(initialSettings: ObsConnectionSettings) {
    super();
    this.settings = { ...initialSettings };
    this.obs = new OBSWebSocket();
    this.bindObsEvents();
    this.startDurationTicker();
  }

  private bindObsEvents(): void {
    this.obs.on('ConnectionClosed', (err) => {
      const wasConnected = this.connected;
      this.connected = false;
      this.connecting = false;
      if (!this.simulated) {
        this.streaming = false;
        this.streamDurationSec = 0;
      }

      // Check authentication error code (4009 in obs-websocket v5)
      if (err && (err as any).code === 4009) {
        this.lastError = 'Неверный пароль OBS WebSocket (проверьте Сервис → Настройки сервера WebSocket)';
        this.emit('log', 'error', this.lastError);
      } else if (wasConnected) {
        this.lastError = 'Связь с OBS закрыта, ожидание запуска OBS...';
        this.emit('log', 'warn', 'Соединение с OBS Studio потеряно. Переподключение в фоне...');
      }

      this.emit('statusChanged', this.getSnapshot());
      this.scheduleReconnect(5000);
    });

    this.obs.on('CurrentProgramSceneChanged', (data) => {
      this.currentScene = data.sceneName || '';
      this.emit('statusChanged', this.getSnapshot());
    });

    this.obs.on('SceneListChanged', (data) => {
      if (Array.isArray(data.scenes)) {
        this.availableScenes = data.scenes
          .map((s: any) => String(s.sceneName || ''))
          .filter(Boolean);
        this.emit('statusChanged', this.getSnapshot());
      }
    });

    this.obs.on('StreamStateChanged', (data) => {
      const state = String(data.outputState || '');

      if (state === 'OBS_WEBSOCKET_OUTPUT_STARTED') {
        this.simulated = false;
        this.streaming = true;
        this.streamDurationSec = 0;
        this.emit('statusChanged', this.getSnapshot());
        this.emit('streamStarted', { simulated: false });
      } else if (state === 'OBS_WEBSOCKET_OUTPUT_STOPPED') {
        const wasStreaming = this.streaming;
        this.simulated = false;
        this.streaming = false;
        this.streamDurationSec = 0;
        this.emit('statusChanged', this.getSnapshot());
        if (wasStreaming) {
          this.emit('streamStopped', { simulated: false });
        }
      } else if (state === 'OBS_WEBSOCKET_OUTPUT_RECONNECTED') {
        this.streaming = true;
        this.emit('log', 'info', 'OBS восстановил поток после краткого разрыва сети.');
        this.emit('statusChanged', this.getSnapshot());
      }
    });
  }

  private startDurationTicker(): void {
    this.durationTimer = setInterval(() => {
      if (this.streaming) {
        this.streamDurationSec += 1;
        this.emit('statusChanged', this.getSnapshot());
      }
    }, 1000);
  }

  start(): void {
    if (!this.settings.enabled) {
      this.lastError = 'Подключение к OBS выключено в настройках';
      this.emit('statusChanged', this.getSnapshot());
      return;
    }
    void this.connectNow();
  }

  async updateSettings(next: ObsConnectionSettings): Promise<void> {
    const changed =
      this.settings.enabled !== next.enabled ||
      this.settings.host !== next.host ||
      this.settings.port !== next.port ||
      this.settings.password !== next.password;

    this.settings = { ...next };
    if (!changed) return;

    this.clearReconnect();
    if (this.connected) {
      try {
        await this.obs.disconnect();
      } catch {
        // Ignore disconnect error
      }
    }
    this.connected = false;
    this.connecting = false;
    this.loggedDisconnectHint = false;

    if (this.settings.enabled) {
      await this.connectNow();
    } else {
      this.lastError = 'Подключение к OBS выключено';
      this.emit('statusChanged', this.getSnapshot());
    }
  }

  async connectNow(): Promise<boolean> {
    if (this.destroyed || !this.settings.enabled || this.connecting || this.connected) {
      return this.connected;
    }
    this.clearReconnect();
    this.connecting = true;
    this.emit('statusChanged', this.getSnapshot());

    const url = `ws://${this.settings.host || '127.0.0.1'}:${this.settings.port || 4455}`;

    try {
      await this.obs.connect(url, this.settings.password || undefined);
      this.connected = true;
      this.connecting = false;
      this.lastError = null;
      this.loggedDisconnectHint = false;

      // Sync initial OBS state
      try {
        const ver = await this.obs.call('GetVersion');
        this.obsVersion = ver.obsVersion || '';
      } catch {
        this.obsVersion = '';
      }

      try {
        const scenesRes = await this.obs.call('GetSceneList');
        this.currentScene = scenesRes.currentProgramSceneName || '';
        this.availableScenes = Array.isArray(scenesRes.scenes)
          ? scenesRes.scenes
              .map((s: any) => String(s.sceneName || ''))
              .filter(Boolean)
              .reverse()
          : [];
      } catch {
        // Ignore scene list error
      }

      try {
        const streamRes = await this.obs.call('GetStreamStatus');
        this.streaming = Boolean(streamRes.outputActive);
        this.streamDurationSec = Math.floor(Number(streamRes.outputDuration || 0) / 1000);
        if (this.streaming) {
          this.simulated = false;
          this.emit(
            'log',
            'info',
            'Подключено к OBS Studio (эфир уже идёт — автопост не дублируется, доступна ручная отправка).',
          );
        } else {
          this.emit(
            'log',
            'success',
            `Подключено к OBS Studio ${this.obsVersion ? `v${this.obsVersion}` : ''} (${url})`,
          );
        }
      } catch {
        this.emit('log', 'success', `Подключено к OBS Studio (${url})`);
      }

      this.emit('statusChanged', this.getSnapshot());
      return true;
    } catch (err: any) {
      this.connected = false;
      this.connecting = false;
      const msg = String(err?.message || err || '');
      if (msg.includes('Authentication') || (err && err.code === 4009)) {
        this.lastError = 'Ошибка авторизации OBS WebSocket — проверьте пароль в настройках';
        if (!this.loggedDisconnectHint) {
          this.loggedDisconnectHint = true;
          this.emit('log', 'error', this.lastError);
        }
      } else {
        this.lastError = `Ожидание OBS (${url})...`;
        if (!this.loggedDisconnectHint) {
          this.loggedDisconnectHint = true;
          this.emit(
            'log',
            'info',
            `Ожидание подключения к OBS WebSocket (${url}). Убедитесь, что в OBS включён Сервис → Настройки сервера WebSocket.`,
          );
        }
      }
      this.emit('statusChanged', this.getSnapshot());
      this.scheduleReconnect(5000);
      return false;
    }
  }

  private scheduleReconnect(delayMs: number): void {
    if (this.destroyed || !this.settings.enabled || this.reconnectTimer) return;
    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
      void this.connectNow();
    }, delayMs);
  }

  private clearReconnect(): void {
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
  }

  async captureSceneScreenshot(preferredScene?: string): Promise<Buffer | null> {
    if (!this.connected) return null;
    const targetSource = preferredScene?.trim() || this.currentScene;
    if (!targetSource) return null;

    const response = await this.obs.call('GetSourceScreenshot', {
      sourceName: targetSource,
      imageFormat: 'png',
      imageWidth: 1280,
      imageHeight: 720,
    });

    const dataUrl = String(response.imageData || '');
    const base64Part = dataUrl.includes(',') ? dataUrl.split(',')[1] : dataUrl;
    if (!base64Part) return null;
    return Buffer.from(base64Part, 'base64');
  }

  simulateStreamStart(): void {
    this.simulated = true;
    this.streaming = true;
    this.streamDurationSec = 0;
    this.emit('log', 'info', '🧪 [Симуляция] Запущен тестовый старт трансляции OBS');
    this.emit('statusChanged', this.getSnapshot());
    this.emit('streamStarted', { simulated: true });
  }

  simulateStreamStop(): void {
    const wasStreaming = this.streaming;
    this.simulated = false;
    this.streaming = false;
    this.streamDurationSec = 0;
    this.emit('log', 'info', '🧪 [Симуляция] Остановлен тестовый поток OBS');
    this.emit('statusChanged', this.getSnapshot());
    if (wasStreaming) {
      this.emit('streamStopped', { simulated: true });
    }
  }

  getSnapshot(): ObsStatusSnapshot {
    return {
      connected: this.connected,
      connecting: this.connecting,
      streaming: this.streaming,
      simulated: this.simulated,
      currentScene: this.currentScene,
      availableScenes: [...this.availableScenes],
      streamDurationSec: this.streamDurationSec,
      obsVersion: this.obsVersion,
      lastError: this.lastError,
    };
  }

  async destroy(): Promise<void> {
    this.destroyed = true;
    this.clearReconnect();
    if (this.durationTimer) clearInterval(this.durationTimer);
    if (this.connected) {
      try {
        await this.obs.disconnect();
      } catch {
        // Ignore
      }
    }
  }
}
