// CHRDK Autopost — OBS Studio Custom Browser Dock Frontend
// Uses strictly relative /api/* endpoints for seamless local & preview operation.

const state = {
  server: null,
  activeTab: 'live',
  previewMode: 'start', // 'start' | 'end'
  presetDraft: null,    // Local editable copy of current preset in "Шаблон" tab
  presetDirty: false,
  quickSetupDismissed: false,
  cardPreviewUrl: '',
  cardDebounceTimer: null,
  streamSaveTimer: null,
};

function $(id) {
  return document.getElementById(id);
}

function showToast(msg, kind = 'ok') {
  const stack = $('toastStack');
  if (!stack) return;
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  stack.appendChild(el);
  setTimeout(() => {
    el.style.opacity = '0';
    el.style.transition = 'opacity 0.25s';
    setTimeout(() => el.remove(), 260);
  }, 3200);
}

async function apiFetch(url, options = {}) {
  const opts = { ...options };
  if (opts.body && typeof opts.body === 'object' && !(opts.body instanceof FormData)) {
    opts.headers = { 'Content-Type': 'application/json', ...(opts.headers || {}) };
    opts.body = JSON.stringify(opts.body);
  }
  const res = await fetch(url, opts);
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    throw new Error(data.error || data.details || `Ошибка HTTP ${res.status}`);
  }
  return data;
}

function formatDuration(sec) {
  const s = Math.max(0, Math.floor(sec || 0));
  const hh = String(Math.floor(s / 3600)).padStart(2, '0');
  const mm = String(Math.floor((s % 3600) / 60)).padStart(2, '0');
  const ss = String(s % 60).padStart(2, '0');
  return hh !== '00' ? `${hh}:${mm}:${ss}` : `${mm}:${ss}`;
}

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

/**
 * Safely renders Telegram-supported HTML subset for live preview
 */
function renderTelegramSafeHtml(templateStr, ctx) {
  const now = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  const dateStr = `${pad(now.getDate())}.${pad(now.getMonth() + 1)}.${now.getFullYear()}`;
  const timeStr = `${pad(now.getHours())}:${pad(now.getMinutes())}`;

  // Tokenize allowed Telegram HTML tags first, escape everything else, then restore tags
  let work = String(templateStr ?? '');
  const tokens = {
    '{streamer}': escapeHtml(ctx.streamer || 'CHRDK'),
    '{title}': escapeHtml(ctx.title || 'Прямой эфир'),
    '{category}': escapeHtml(ctx.category || 'Stream'),
    '{game}': escapeHtml(ctx.category || 'Stream'),
    '{date}': escapeHtml(dateStr),
    '{time}': escapeHtml(timeStr),
  };

  // Protect safe Telegram HTML tags using placeholders
  const savedTags = [];
  const tagRegex = /<\/?(b|strong|i|em|u|s|strike|del|code|pre|blockquote|tg-spoiler)\s*>|<a\s+href=["']([^"']+)["']\s*>|<\/a\s*>/gi;
  work = work.replace(tagRegex, (match, simpleTag, href) => {
    const idx = savedTags.length;
    if (href) {
      const safeHref = /^(https?:\/\/|tg:\/\/)/i.test(href.trim()) ? escapeHtml(href.trim()) : '#';
      savedTags.push(`<a href="${safeHref}" target="_blank" rel="noopener noreferrer">`);
    } else {
      savedTags.push(match.toLowerCase());
    }
    return `@@TGTAG_${idx}@@`;
  });

  // Escape any raw <, >, & outside allowed tags
  work = escapeHtml(work);

  // Substitute dynamic stream variables (already escaped)
  for (const [k, v] of Object.entries(tokens)) {
    work = work.split(k).join(v);
  }

  // Restore allowed Telegram tags
  work = work.replace(/@@TGTAG_(\d+)@@/g, (_m, idx) => savedTags[Number(idx)] || '');
  return work.trim();
}

function normalizeUrl(raw) {
  const t = String(raw ?? '').trim();
  if (!t) return null;
  if (/^(https?:\/\/|tg:\/\/)/i.test(t)) return t;
  if (/^[a-z0-9.-]+\.[a-z]{2,}(\/.*)?$/i.test(t)) return `https://${t}`;
  return null;
}

function buildKeyboardRows(buttons) {
  const rows = [];
  let pendingHalf = null;
  for (const b of buttons || []) {
    if (!b.enabled) continue;
    const label = String(b.label ?? '').trim();
    const url = normalizeUrl(b.url);
    if (!label || !url) continue;
    const item = { text: label, url };
    if (b.width === 'half') {
      if (pendingHalf) {
        rows.push([pendingHalf, item]);
        pendingHalf = null;
      } else {
        pendingHalf = item;
      }
    } else {
      if (pendingHalf) {
        rows.push([pendingHalf]);
        pendingHalf = null;
      }
      rows.push([item]);
    }
  }
  if (pendingHalf) rows.push([pendingHalf]);
  return rows;
}

// ==================== RENDER FUNCTIONS ====================

function syncPresetDraftFromServer(force = false) {
  if (!state.server) return;
  const activeId = state.server.config.stream.activePresetId;
  const serverPreset =
    state.server.config.presets.find((p) => p.id === activeId) || state.server.config.presets[0];

  if (force || !state.presetDraft || state.presetDraft.id !== serverPreset.id || !state.presetDirty) {
    state.presetDraft = structuredClone(serverPreset);
    state.presetDirty = false;
    populatePresetEditorFields();
  }
}

function renderHeaderAndBanners() {
  if (!state.server) return;
  const { config, obs, autopilot, providersStatus } = state.server;

  // Brand header
  const brandName = (config.stream.streamerName || 'CHRDK').toUpperCase();
  $('brandTitleText').textContent = `${brandName} AUTOPOST`;
  $('brandLiveDot').classList.toggle('streaming', Boolean(obs.streaming));

  // OBS Status Pill
  const pillObs = $('pillObsStatus');
  const pillObsText = $('pillObsText');
  pillObs.className = 'status-pill';
  if (obs.streaming) {
    pillObs.classList.add('live');
    pillObsText.textContent = `${obs.simulated ? 'ТЕСТ ' : ''}В ЭФИРЕ ${formatDuration(obs.streamDurationSec)}`;
  } else if (obs.connected) {
    pillObs.classList.add('ok');
    pillObsText.textContent = 'OBS: Подключён';
  } else if (!config.obs.enabled) {
    pillObsText.textContent = 'OBS: Выкл';
  } else {
    pillObs.classList.add('warn');
    pillObsText.textContent = 'OBS: Ожидание';
  }

  // TG Status Pill & Quick Onboarding Card
  const tgStat = providersStatus.find((p) => p.id === 'telegram');
  const pillTg = $('pillTgStatus');
  const pillTgText = $('pillTgText');
  pillTg.className = 'status-pill';
  if (tgStat) {
    if (tgStat.enabled && tgStat.configured) {
      pillTg.classList.add('ok');
      pillTgText.textContent = 'TG: Готов';
    } else if (!tgStat.enabled) {
      pillTgText.textContent = 'TG: Выкл';
    } else {
      pillTg.classList.add('warn');
      pillTgText.textContent = 'TG: Укажите токен';
    }

    const quickCard = $('quickSetupCard');
    if (quickCard) {
      const shouldShowQuick = !tgStat.configured && !state.quickSetupDismissed;
      quickCard.style.display = shouldShowQuick ? 'flex' : 'none';
    }
  }

  // Master Autopost switch
  const chkMaster = $('chkAutopostMaster');
  if (document.activeElement !== chkMaster) {
    chkMaster.checked = Boolean(config.automation.autopostEnabled);
  }
  $('autopostStatusSub').textContent = config.automation.autopostEnabled
    ? `Включён • буфер ${config.automation.startDelaySeconds} сек • анти-спам ${config.automation.cooldownMinutes} мин`
    : 'Автоматическая отправка выключена (доступна ручная кнопка)';

  // Cooldown badge
  const cdBadge = $('cooldownBadge');
  if (autopilot.cooldownRemainingMin > 0) {
    cdBadge.textContent = `🛡 Кулдаун: ${autopilot.cooldownRemainingMin} мин`;
  } else {
    cdBadge.textContent = '';
  }

  // Active Session Box
  const activeBox = $('activeSessionBox');
  const session = autopilot.activeSession;
  if (session && !session.endedHandled && session.messages?.length > 0) {
    activeBox.style.display = 'block';
    const msgRef = session.messages[0];
    $('activeSessionLabel').textContent = `📌 Активный пост #${msgRef.messageId} (${msgRef.chatId})`;
  } else {
    activeBox.style.display = 'none';
  }

  // Dynamic Countdown / Skip Banner
  const banner = $('autopilotBanner');
  banner.className = 'autopilot-banner';

  if (autopilot.phase === 'countdown_start') {
    banner.classList.add('visible', 'countdown-start');
    $('bannerTitle').textContent = '🚀 Эфир запущен! Публикация поста...';
    $('bannerTimer').textContent = `${autopilot.countdownRemainingSec} сек`;
    $('bannerProgressWrap').style.display = 'block';
    const pct =
      autopilot.countdownTotalSec > 0
        ? (autopilot.countdownRemainingSec / autopilot.countdownTotalSec) * 100
        : 0;
    $('bannerProgressBar').style.width = `${Math.max(0, Math.min(100, pct))}%`;
    $('bannerSubtext').textContent = 'Защита от случайного нажатия старта трансляции в OBS';
    $('btnBannerConfirm').textContent = '⚡ Отправить сразу';
    $('btnBannerConfirm').style.display = 'inline-flex';
    $('btnBannerCancel').textContent = '✕ Отменить';
  } else if (autopilot.phase === 'countdown_end') {
    banner.classList.add('visible', 'countdown-end');
    $('bannerTitle').textContent = '🏁 Эфир остановлен — ожидание реконнекта';
    $('bannerTimer').textContent = `${autopilot.countdownRemainingSec} сек`;
    $('bannerProgressWrap').style.display = 'block';
    const pct =
      autopilot.countdownTotalSec > 0
        ? (autopilot.countdownRemainingSec / autopilot.countdownTotalSec) * 100
        : 0;
    $('bannerProgressBar').style.width = `${Math.max(0, Math.min(100, pct))}%`;
    $('bannerSubtext').textContent =
      'Если OBS просто вылетел — перезапустите стрим, и пост не закроется';
    $('btnBannerConfirm').textContent = '🏁 Завершить сейчас';
    $('btnBannerConfirm').style.display = 'inline-flex';
    $('btnBannerCancel').textContent = 'Оставить пост как есть';
  } else if (autopilot.phase === 'cooldown_skipped' && autopilot.canForcePostAfterSkip) {
    banner.classList.add('visible', 'cooldown-skip');
    $('bannerTitle').textContent = '🛡 Сработала защита от реконнекта';
    $('bannerTimer').textContent = `${autopilot.cooldownRemainingMin} мин`;
    $('bannerProgressWrap').style.display = 'none';
    $('bannerSubtext').textContent =
      'Повторный автопост пропущен, чтобы не спамить в канал после перезапуска потока.';
    $('btnBannerConfirm').textContent = '📤 Всё равно опубликовать';
    $('btnBannerConfirm').style.display = 'inline-flex';
    $('btnBannerCancel').textContent = 'Скрыть';
  } else if (autopilot.phase === 'publishing') {
    banner.classList.add('visible', 'countdown-start');
    $('bannerTitle').textContent = '⏳ Отправка анонса в Telegram...';
    $('bannerTimer').textContent = '';
    $('bannerProgressWrap').style.display = 'none';
    $('bannerSubtext').textContent = 'Генерируем карточку и загружаем пост с кнопками';
    $('btnBannerConfirm').style.display = 'none';
    $('btnBannerCancel').style.display = 'none';
  } else {
    $('btnBannerCancel').style.display = 'inline-flex';
  }
}

function renderLiveTabFields() {
  if (!state.server) return;
  const { config } = state.server;

  // Populate presets dropdown
  const sel = $('selActivePreset');
  const currentOptionsSig = Array.from(sel.options)
    .map((o) => `${o.value}:${o.textContent}`)
    .join('|');
  const nextOptionsSig = config.presets.map((p) => `${p.id}:${p.name}`).join('|');

  if (currentOptionsSig !== nextOptionsSig) {
    sel.innerHTML = '';
    for (const p of config.presets) {
      const opt = document.createElement('option');
      opt.value = p.id;
      opt.textContent = p.name;
      sel.appendChild(opt);
    }
  }
  if (document.activeElement !== sel) {
    sel.value = config.stream.activePresetId;
  }

  const inpTitle = $('inpStreamTitle');
  if (document.activeElement !== inpTitle) {
    inpTitle.value = config.stream.title || '';
  }

  const inpCat = $('inpStreamCategory');
  if (document.activeElement !== inpCat) {
    inpCat.value = config.stream.category || '';
  }
}

function populatePresetEditorFields() {
  const p = state.presetDraft;
  if (!p || !state.server) return;

  $('inpPresetName').value = p.name || '';
  $('inpPresetDefTitle').value = p.defaultTitle || '';
  $('inpPresetDefCat').value = p.defaultCategory || '';
  $('txtTemplateHtml').value = p.templateHtml || '';
  $('txtEndTemplateHtml').value = p.endTemplateHtml || '';
  $('chkDisableWebPreview').checked = Boolean(p.disableWebPreview);
  $('inpObsSceneName').value = p.obsSceneName || '';

  // Auto-card fields
  $('selCardTheme').value = p.autoCard?.theme || 'chrdk_dark';
  $('inpCardBadge').value = p.autoCard?.badgeText || 'В ЭФИРЕ';
  $('inpCardFooter').value = p.autoCard?.subtitleFooter || '';

  // Populate uploaded file selects
  refreshUploadedFileDropdowns();

  // Media mode selection cards
  updateMediaModeUI(p.mediaMode);

  // Render buttons editor list
  renderButtonsEditor();
  updateCharCount();
}

function refreshUploadedFileDropdowns() {
  if (!state.server || !state.presetDraft) return;
  const files = state.server.uploadedFiles || [];
  const p = state.presetDraft;

  const selBg = $('selCardBgFile');
  selBg.innerHTML = '<option value="">— Фирменный градиент темы —</option>';
  for (const f of files.filter((x) => x.kind === 'image')) {
    const opt = document.createElement('option');
    opt.value = f.filename;
    opt.textContent = f.filename;
    selBg.appendChild(opt);
  }
  selBg.value = p.autoCard?.customBgFile || '';

  const selCustom = $('selCustomMediaFile');
  selCustom.innerHTML = '<option value="">— Файл не выбран —</option>';
  for (const f of files) {
    const opt = document.createElement('option');
    opt.value = f.filename;
    opt.textContent = `[${f.kind.toUpperCase()}] ${f.filename}`;
    selCustom.appendChild(opt);
  }
  selCustom.value = p.customMediaFile || '';

  // Update OBS scenes datalist
  const dl = $('obsScenesDatalist');
  dl.innerHTML = '';
  for (const scene of state.server.obs.availableScenes || []) {
    const opt = document.createElement('option');
    opt.value = scene;
    dl.appendChild(opt);
  }
}

function updateMediaModeUI(mode) {
  document.querySelectorAll('#mediaModeGrid .media-card').forEach((card) => {
    card.classList.toggle('selected', card.dataset.mediaMode === mode);
  });
  $('subMediaAutoCard').style.display = mode === 'auto_card' ? 'flex' : 'none';
  $('subMediaCustom').style.display = mode === 'custom_media' ? 'flex' : 'none';
  $('subMediaObsShot').style.display = mode === 'obs_screenshot' ? 'flex' : 'none';
  $('subMediaNone').style.display = mode === 'none' ? 'block' : 'none';
}

function renderButtonsEditor() {
  const list = $('buttonsEditorList');
  const p = state.presetDraft;
  if (!list || !p) return;
  list.innerHTML = '';

  p.buttons.forEach((btn, idx) => {
    const wrap = document.createElement('div');
    wrap.className = 'button-edit-item';

    wrap.innerHTML = `
      <div class="button-edit-top">
        <label class="switch" title="Включить / выключить кнопку">
          <input type="checkbox" data-btn-idx="${idx}" data-btn-field="enabled" ${btn.enabled ? 'checked' : ''} />
          <span class="slider"></span>
        </label>
        <input
          type="text"
          class="obs-input"
          style="flex: 1;"
          placeholder="Текст (напр. 🟣 Twitch)"
          value="${escapeHtml(btn.label)}"
          data-btn-idx="${idx}"
          data-btn-field="label"
        />
        <button type="button" class="btn btn-sm" data-btn-move="-1" data-btn-idx="${idx}" title="Выше" ${idx === 0 ? 'disabled' : ''}>↑</button>
        <button type="button" class="btn btn-sm" data-btn-move="1" data-btn-idx="${idx}" title="Ниже" ${idx === p.buttons.length - 1 ? 'disabled' : ''}>↓</button>
        <button type="button" class="btn btn-sm" data-btn-del="${idx}" title="Удалить кнопку">✕</button>
      </div>
      <div class="button-edit-bottom">
        <input
          type="text"
          class="obs-input"
          placeholder="https://twitch.tv/..."
          value="${escapeHtml(btn.url)}"
          data-btn-idx="${idx}"
          data-btn-field="url"
        />
        <select class="obs-select" data-btn-idx="${idx}" data-btn-field="width">
          <option value="half" ${btn.width === 'half' ? 'selected' : ''}>½ В ряд</option>
          <option value="full" ${btn.width === 'full' ? 'selected' : ''}>1/1 Широкая</option>
        </select>
      </div>
    `;
    list.appendChild(wrap);
  });
}

function updateCharCount() {
  if (!state.presetDraft || !state.server) return;
  const p = state.presetDraft;
  const plainEstimate = p.templateHtml.replace(/<[^>]+>/g, '');
  const limit = p.mediaMode === 'none' ? 4096 : 1024;
  const lbl = $('charCountLabel');
  lbl.textContent = `${plainEstimate.length} / ${limit}`;
  lbl.style.color = plainEstimate.length > limit ? '#ff7b72' : '';
}

function populateSettingsTab(force = false) {
  if (!state.server) return;
  const { config } = state.server;

  const setIfNotFocused = (id, val, isCheck = false) => {
    const el = $(id);
    if (!el) return;
    if (!force && document.activeElement === el) return;
    if (isCheck) el.checked = Boolean(val);
    else el.value = val ?? '';
  };

  setIfNotFocused('inpStreamerName', config.stream.streamerName);
  setIfNotFocused('chkTgEnabled', config.providers.telegram.enabled, true);
  setIfNotFocused('inpTgBotToken', config.providers.telegram.botToken);
  setIfNotFocused('inpTgChatId', config.providers.telegram.chatId);
  setIfNotFocused('inpTgTestChatId', config.providers.telegram.testChatId);
  setIfNotFocused('inpTgProxy', config.providers.telegram.proxyUrl);
  setIfNotFocused('inpTgApiBase', config.providers.telegram.apiBaseUrl);

  setIfNotFocused('chkObsEnabled', config.obs.enabled, true);
  setIfNotFocused('inpObsHost', config.obs.host);
  setIfNotFocused('inpObsPort', config.obs.port);
  setIfNotFocused('inpObsPassword', config.obs.password);

  setIfNotFocused('inpStartDelay', config.automation.startDelaySeconds);
  setIfNotFocused('inpCooldownMin', config.automation.cooldownMinutes);
  setIfNotFocused('chkPinMessage', config.automation.pinMessage, true);
  setIfNotFocused('chkSilentPin', config.automation.silentPin, true);
  setIfNotFocused('selOnStreamEnd', config.automation.onStreamEnd);
  setIfNotFocused('inpEndDelay', config.automation.endDelaySeconds);
  setIfNotFocused('chkUnpinOnEnd', config.automation.unpinOnEnd, true);
  setIfNotFocused('chkKeepButtonsOnEnd', config.automation.keepButtonsOnEnd, true);
}

function renderLogs() {
  if (!state.server) return;
  const container = $('logsContainer');
  const logs = state.server.logs || [];
  if (logs.length === 0) {
    container.innerHTML = '<div class="hint-text">Журнал событий пока пуст.</div>';
    return;
  }

  container.innerHTML = logs
    .map((entry) => {
      const dt = new Date(entry.timestamp);
      const timeStr = dt.toLocaleTimeString('ru-RU', {
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      return `
        <div class="log-item ${escapeHtml(entry.level)}">
          <div class="log-meta">
            <span>${escapeHtml(entry.source)}</span>
            <span>${escapeHtml(timeStr)}</span>
          </div>
          <div>${escapeHtml(entry.message)}</div>
        </div>
      `;
    })
    .join('');
}

// ==================== LIVE TELEGRAM PREVIEW ====================

function scheduleCardPreviewRefresh() {
  if (state.cardDebounceTimer) clearTimeout(state.cardDebounceTimer);
  state.cardDebounceTimer = setTimeout(() => {
    refreshTelegramPreviewNow();
  }, 180);
}

function refreshTelegramPreviewNow() {
  if (!state.server || !state.presetDraft) return;
  const cfg = state.server.config;
  const p = state.presetDraft;

  const liveStreamer = $('inpStreamerName')?.value?.trim() || cfg.stream.streamerName || 'CHRDK';
  const liveTitle = $('inpStreamTitle')?.value ?? cfg.stream.title;
  const liveCategory = $('inpStreamCategory')?.value ?? cfg.stream.category;

  const isEndMode = state.previewMode === 'end';
  const rawTemplate = isEndMode ? p.endTemplateHtml : p.templateHtml;
  const htmlBody = renderTelegramSafeHtml(rawTemplate, {
    streamer: liveStreamer,
    title: liveTitle,
    category: liveCategory,
  });

  // Determine media element HTML
  let mediaHtml = '';
  if (p.mediaMode === 'auto_card') {
    const params = new URLSearchParams({
      streamer: liveStreamer,
      title: liveTitle,
      category: liveCategory,
      theme: p.autoCard.theme || 'chrdk_dark',
      badgeText: p.autoCard.badgeText || 'В ЭФИРЕ',
      subtitleFooter: p.autoCard.subtitleFooter || '',
      customBgFile: p.autoCard.customBgFile || '',
      dimOpacity: String(p.autoCard.dimOpacity ?? 0.65),
    });
    const imgUrl = `/api/card-preview?${params.toString()}`;
    mediaHtml = `<div class="tg-media-wrap"><img src="${escapeHtml(imgUrl)}" alt="Stream Card Preview" /></div>`;
  } else if (p.mediaMode === 'custom_media') {
    if (p.customMediaFile) {
      const url = `/uploads/${encodeURIComponent(p.customMediaFile)}`;
      const lower = p.customMediaFile.toLowerCase();
      if (lower.endsWith('.mp4') || lower.endsWith('.webm') || lower.endsWith('.mov')) {
        mediaHtml = `<div class="tg-media-wrap"><video src="${escapeHtml(url)}" autoplay muted loop playsinline></video></div>`;
      } else {
        mediaHtml = `<div class="tg-media-wrap"><img src="${escapeHtml(url)}" alt="Custom Banner" /></div>`;
      }
    } else {
      mediaHtml = `<div class="tg-media-wrap" style="display:flex;align-items:center;justify-content:center;color:#7d93a8;font-size:12px;">Загрузите баннер или GIF во вкладке «Шаблон»</div>`;
    }
  } else if (p.mediaMode === 'obs_screenshot') {
    if (state.server.obs.connected) {
      const q = new URLSearchParams({
        scene: p.obsSceneName || '',
        t: String(Math.floor(Date.now() / 5000)),
      });
      mediaHtml = `<div class="tg-media-wrap"><img src="/api/obs/screenshot-preview?${q.toString()}" alt="OBS Scene" /></div>`;
    } else {
      mediaHtml = `<div class="tg-media-wrap" style="display:flex;align-items:center;justify-content:center;color:#7d93a8;font-size:11.5px;padding:12px;text-align:center;">📸 При старте эфира сюда подставится свежий скриншот сцены из OBS Studio</div>`;
    }
  }

  // Inline keyboard
  const showButtons = !isEndMode || cfg.automation.keepButtonsOnEnd;
  const kbRows = showButtons ? buildKeyboardRows(p.buttons) : [];
  const kbHtml =
    kbRows.length > 0
      ? `<div class="tg-inline-kb">
          ${kbRows
            .map(
              (row) => `
            <div class="tg-kb-row" style="grid-template-columns: repeat(${row.length}, 1fr);">
              ${row
                .map(
                  (btn) =>
                    `<a class="tg-kb-btn" href="${escapeHtml(btn.url)}" target="_blank" rel="noopener noreferrer">${escapeHtml(btn.text)}</a>`,
                )
                .join('')}
            </div>`,
            )
            .join('')}
        </div>`
      : '';

  const nowTime = new Date().toLocaleTimeString('ru-RU', { hour: '2-digit', minute: '2-digit' });
  const channelLabel = cfg.providers.telegram.chatId || `@${liveStreamer.toLowerCase()}_channel`;
  const pinIcon = !isEndMode && cfg.automation.pinMessage ? '📌 Закреплено • ' : '';

  const previewMarkup = `
    <div class="tg-preview-container">
      <div class="tg-channel-bar">
        <span>📢 ${escapeHtml(channelLabel)}</span>
        <span>${pinIcon}${isEndMode ? 'После эфира' : 'Анонс старта'}</span>
      </div>
      <div class="tg-bubble">
        ${mediaHtml}
        <div class="tg-text-body">${htmlBody || '<span style="color:#6d869e;">Пустой текст</span>'}</div>
        <div class="tg-meta-time">
          <span>👁 1.2K</span>
          <span>${isEndMode ? 'изменено ' : ''}${nowTime}</span>
        </div>
      </div>
      ${kbHtml}
    </div>
  `;

  $('mobilePreviewMount').innerHTML = previewMarkup;
  $('desktopPreviewMount').innerHTML = previewMarkup;
}

// ==================== EVENT BINDINGS ====================

function bindEvents() {
  // Quick Onboarding Card actions
  const btnDismissQuick = $('btnDismissQuickSetup');
  if (btnDismissQuick) {
    btnDismissQuick.addEventListener('click', () => {
      state.quickSetupDismissed = true;
      $('quickSetupCard').style.display = 'none';
    });
  }

  const btnQuickConnect = $('btnQuickConnectTg');
  if (btnQuickConnect) {
    btnQuickConnect.addEventListener('click', async () => {
      const botToken = $('inpQuickTgToken').value.trim();
      const chatId = $('inpQuickTgChat').value.trim();
      const proxyUrl = $('inpQuickTgProxy').value.trim();
      const fb = $('quickSetupFeedback');

      if (!botToken || !chatId) {
        fb.textContent = 'Укажите и токен бота, и @юзернейм (или ID) канала';
        fb.style.color = '#f2cc60';
        return;
      }

      btnQuickConnect.disabled = true;
      fb.textContent = 'Проверяю связь с Telegram и сохраняю...';
      fb.style.color = '';

      try {
        const tgPayload = {
          enabled: true,
          botToken,
          chatId,
          proxyUrl,
          apiBaseUrl: state.server?.config?.providers?.telegram?.apiBaseUrl || 'https://api.telegram.org',
        };
        const testRes = await apiFetch('/api/providers/telegram/test', {
          method: 'POST',
          body: { telegram: tgPayload },
        });
        if (!testRes.ok) {
          fb.textContent = testRes.details;
          fb.style.color = '#ff7b72';
          showToast('Проверьте права бота в канале', 'err');
          return;
        }
        const saveRes = await apiFetch('/api/providers', {
          method: 'PUT',
          body: { telegram: tgPayload },
        });
        applyFullState(saveRes.state, false);
        populateSettingsTab(true);
        showToast('🎉 Telegram подключён! Панель готова к эфирам!');
      } catch (err) {
        fb.textContent = err.message;
        fb.style.color = '#ff7b72';
        showToast(err.message, 'err');
      } finally {
        btnQuickConnect.disabled = false;
      }
    });
  }

  const btnCopyUrl = $('btnCopyDockUrl');
  if (btnCopyUrl) {
    btnCopyUrl.addEventListener('click', async () => {
      const urlToCopy = 'http://localhost:3737';
      try {
        await navigator.clipboard.writeText(urlToCopy);
        showToast(`Скопировано: ${urlToCopy}`);
      } catch {
        showToast(`Адрес панели: ${urlToCopy}`);
      }
    });
  }

  // Dock width toggle on desktop screens
  $('btnToggleDockWidth').addEventListener('click', () => {
    document.body.classList.toggle('force-dock-only');
    const narrow = document.body.classList.contains('force-dock-only');
    $('btnToggleDockWidth').textContent = narrow ? '🖥 Широкий вид' : '📐 Вид дока OBS';
  });

  // Navigation Tabs
  document.querySelectorAll('.dock-tabs .tab-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.tab;
      state.activeTab = target;
      document.querySelectorAll('.dock-tabs .tab-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.tab === target);
      });
      document.querySelectorAll('.tab-pane').forEach((pane) => {
        pane.classList.toggle('active', pane.id === `tab-${target}`);
      });
    });
  });

  // Preview mode switchers (Start vs End)
  document.querySelectorAll('.preview-mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.previewMode = btn.dataset.mode;
      document.querySelectorAll('.preview-mode-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.mode === state.previewMode);
      });
      refreshTelegramPreviewNow();
    });
  });

  // Master Autopost Switch
  $('chkAutopostMaster').addEventListener('change', async (e) => {
    try {
      await apiFetch('/api/automation', {
        method: 'PUT',
        body: { autopostEnabled: e.target.checked },
      });
      showToast(e.target.checked ? 'Автопост при старте включён' : 'Автопост выключен');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  // Switch active preset
  $('selActivePreset').addEventListener('change', async (e) => {
    try {
      state.presetDirty = false;
      const res = await apiFetch('/api/stream', {
        method: 'PATCH',
        body: { activePresetId: e.target.value, applyPresetDefaults: false },
      });
      applyFullState(res.state, true);
      showToast('Пресет переключён');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  // Apply preset default title/category
  $('btnApplyPresetDefaults').addEventListener('click', async () => {
    try {
      const presetId = $('selActivePreset').value;
      const res = await apiFetch('/api/stream', {
        method: 'PATCH',
        body: { activePresetId: presetId, applyPresetDefaults: true },
      });
      applyFullState(res.state, true);
      showToast('Подставлены заголовок и категория из пресета');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  // Auto-save Stream Title & Category on typing
  const handleStreamDraftInput = () => {
    $('saveIndicator').textContent = 'Сохранение...';
    scheduleCardPreviewRefresh();
    if (state.streamSaveTimer) clearTimeout(state.streamSaveTimer);
    state.streamSaveTimer = setTimeout(async () => {
      try {
        await apiFetch('/api/stream', {
          method: 'PATCH',
          body: {
            title: $('inpStreamTitle').value,
            category: $('inpStreamCategory').value,
          },
        });
        $('saveIndicator').textContent = 'Сохранено ✓';
      } catch {
        $('saveIndicator').textContent = 'Ошибка сохранения';
      }
    }, 380);
  };
  $('inpStreamTitle').addEventListener('input', handleStreamDraftInput);
  $('inpStreamCategory').addEventListener('input', handleStreamDraftInput);

  // Manual Publish & Test Publish
  $('btnPublishNow').addEventListener('click', async () => {
    const btn = $('btnPublishNow');
    btn.disabled = true;
    try {
      // Flush current title/category first
      await apiFetch('/api/stream', {
        method: 'PATCH',
        body: {
          title: $('inpStreamTitle').value,
          category: $('inpStreamCategory').value,
        },
      });
      await apiFetch('/api/actions/publish', { method: 'POST', body: { mode: 'manual' } });
      showToast('Анонс успешно опубликован в Telegram! 🚀');
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  $('btnPublishTest').addEventListener('click', async () => {
    const btn = $('btnPublishTest');
    btn.disabled = true;
    try {
      await apiFetch('/api/stream', {
        method: 'PATCH',
        body: {
          title: $('inpStreamTitle').value,
          category: $('inpStreamCategory').value,
        },
      });
      await apiFetch('/api/actions/publish', { method: 'POST', body: { mode: 'test' } });
      showToast('Тестовый пост отправлен!');
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      btn.disabled = false;
    }
  });

  // End Active Post Manually
  $('btnEndPostNow').addEventListener('click', async () => {
    try {
      await apiFetch('/api/actions/session/end-now', { method: 'POST' });
      showToast('Пост обновлён (завершение эфира)');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  // Countdown Banner Buttons
  $('btnBannerConfirm').addEventListener('click', async () => {
    try {
      if (state.server?.autopilot?.phase === 'cooldown_skipped') {
        await apiFetch('/api/actions/publish', { method: 'POST', body: { mode: 'manual' } });
        showToast('Анонс опубликован принудительно');
      } else {
        await apiFetch('/api/actions/countdown/confirm', { method: 'POST' });
      }
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  $('btnBannerCancel').addEventListener('click', async () => {
    try {
      if (state.server?.autopilot?.phase === 'cooldown_skipped') {
        await apiFetch('/api/actions/cooldown/reset', { method: 'POST' });
      } else {
        await apiFetch('/api/actions/countdown/cancel', { method: 'POST' });
      }
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  // OBS Simulator Buttons
  $('btnSimStart').addEventListener('click', async () => {
    await apiFetch('/api/obs/simulate/start', { method: 'POST' });
  });
  $('btnSimStop').addEventListener('click', async () => {
    await apiFetch('/api/obs/simulate/stop', { method: 'POST' });
  });

  // ==================== TAB 2: PRESET EDITOR ====================

  const markPresetEdited = () => {
    if (!state.presetDraft) return;
    state.presetDirty = true;
    state.presetDraft.name = $('inpPresetName').value;
    state.presetDraft.defaultTitle = $('inpPresetDefTitle').value;
    state.presetDraft.defaultCategory = $('inpPresetDefCat').value;
    state.presetDraft.templateHtml = $('txtTemplateHtml').value;
    state.presetDraft.endTemplateHtml = $('txtEndTemplateHtml').value;
    state.presetDraft.disableWebPreview = $('chkDisableWebPreview').checked;
    state.presetDraft.obsSceneName = $('inpObsSceneName').value;
    state.presetDraft.customMediaFile = $('selCustomMediaFile').value;
    state.presetDraft.autoCard = {
      ...state.presetDraft.autoCard,
      theme: $('selCardTheme').value,
      badgeText: $('inpCardBadge').value,
      subtitleFooter: $('inpCardFooter').value,
      customBgFile: $('selCardBgFile').value,
    };
    updateCharCount();
    scheduleCardPreviewRefresh();
  };

  [
    'inpPresetName',
    'inpPresetDefTitle',
    'inpPresetDefCat',
    'txtTemplateHtml',
    'txtEndTemplateHtml',
    'chkDisableWebPreview',
    'inpObsSceneName',
    'selCustomMediaFile',
    'selCardTheme',
    'inpCardBadge',
    'inpCardFooter',
    'selCardBgFile',
  ].forEach((id) => {
    $(id).addEventListener('input', markPresetEdited);
    $(id).addEventListener('change', markPresetEdited);
  });

  // Media mode card selection
  document.querySelectorAll('#mediaModeGrid .media-card').forEach((card) => {
    card.addEventListener('click', () => {
      if (!state.presetDraft) return;
      state.presetDraft.mediaMode = card.dataset.mediaMode;
      state.presetDirty = true;
      updateMediaModeUI(state.presetDraft.mediaMode);
      updateCharCount();
      scheduleCardPreviewRefresh();
    });
  });

  // Insert variable tokens & HTML formatting tags into template textarea
  document.querySelectorAll('[data-insert-token]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const ta = $('txtTemplateHtml');
      const token = chip.dataset.insertToken;
      const start = ta.selectionStart ?? ta.value.length;
      const end = ta.selectionEnd ?? ta.value.length;
      ta.value = ta.value.slice(0, start) + token + ta.value.slice(end);
      ta.focus();
      ta.selectionStart = ta.selectionEnd = start + token.length;
      markPresetEdited();
    });
  });

  document.querySelectorAll('[data-wrap-tag]').forEach((chip) => {
    chip.addEventListener('click', () => {
      const ta = $('txtTemplateHtml');
      const tag = chip.dataset.wrapTag;
      const start = ta.selectionStart ?? 0;
      const end = ta.selectionEnd ?? 0;
      const selected = ta.value.slice(start, end) || 'текст';
      const wrapped = `<${tag}>${selected}</${tag}>`;
      ta.value = ta.value.slice(0, start) + wrapped + ta.value.slice(end);
      ta.focus();
      markPresetEdited();
    });
  });

  // Inline buttons delegation
  $('buttonsEditorList').addEventListener('input', (e) => {
    const t = e.target;
    const idx = Number(t.dataset.btnIdx);
    const field = t.dataset.btnField;
    if (Number.isNaN(idx) || !field || !state.presetDraft) return;
    if (field === 'enabled') {
      state.presetDraft.buttons[idx].enabled = t.checked;
    } else {
      state.presetDraft.buttons[idx][field] = t.value;
    }
    state.presetDirty = true;
    scheduleCardPreviewRefresh();
  });

  $('buttonsEditorList').addEventListener('click', (e) => {
    const delBtn = e.target.closest('[data-btn-del]');
    if (delBtn && state.presetDraft) {
      const idx = Number(delBtn.dataset.btnDel);
      state.presetDraft.buttons.splice(idx, 1);
      state.presetDirty = true;
      renderButtonsEditor();
      scheduleCardPreviewRefresh();
      return;
    }

    const moveBtn = e.target.closest('[data-btn-move]');
    if (moveBtn && state.presetDraft) {
      const idx = Number(moveBtn.dataset.btnIdx);
      const dir = Number(moveBtn.dataset.btnMove);
      const nextIdx = idx + dir;
      if (nextIdx >= 0 && nextIdx < state.presetDraft.buttons.length) {
        const tmp = state.presetDraft.buttons[idx];
        state.presetDraft.buttons[idx] = state.presetDraft.buttons[nextIdx];
        state.presetDraft.buttons[nextIdx] = tmp;
        state.presetDirty = true;
        renderButtonsEditor();
        scheduleCardPreviewRefresh();
      }
    }
  });

  $('btnAddInlineButton').addEventListener('click', () => {
    if (!state.presetDraft) return;
    state.presetDraft.buttons.push({
      id: `btn_${Date.now().toString(36)}`,
      enabled: true,
      label: '🔗 Ссылка',
      url: 'https://www.twitch.tv/dedworkshop',
      width: 'half',
    });
    state.presetDirty = true;
    renderButtonsEditor();
    scheduleCardPreviewRefresh();
  });

  // Upload Custom Media & Card BG
  const handleFileUpload = async (fileInput, targetType) => {
    const file = fileInput.files?.[0];
    if (!file) return;
    const fd = new FormData();
    fd.append('file', file);
    try {
      showToast('Загрузка файла...');
      const res = await apiFetch('/api/upload', { method: 'POST', body: fd });
      state.server.uploadedFiles = res.uploadedFiles;
      if (state.presetDraft) {
        if (targetType === 'cardBg') {
          state.presetDraft.autoCard.customBgFile = res.filename;
        } else {
          state.presetDraft.customMediaFile = res.filename;
          state.presetDraft.mediaMode = 'custom_media';
          updateMediaModeUI('custom_media');
        }
        state.presetDirty = true;
      }
      refreshUploadedFileDropdowns();
      scheduleCardPreviewRefresh();
      showToast(`Файл ${res.filename} загружен!`);
    } catch (err) {
      showToast(err.message, 'err');
    } finally {
      fileInput.value = '';
    }
  };

  $('fileUploadCardBg').addEventListener('change', (e) => handleFileUpload(e.target, 'cardBg'));
  $('fileUploadCustomMedia').addEventListener('change', (e) => handleFileUpload(e.target, 'custom'));

  // Save Preset
  $('btnSavePreset').addEventListener('click', async () => {
    if (!state.presetDraft) return;
    try {
      const res = await apiFetch(`/api/presets/${encodeURIComponent(state.presetDraft.id)}`, {
        method: 'PUT',
        body: state.presetDraft,
      });
      state.presetDirty = false;
      applyFullState(res.state, true);
      showToast('Шаблон пресета сохранён! ✓');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  // Duplicate & Delete Preset
  $('btnDuplicatePreset').addEventListener('click', async () => {
    try {
      const res = await apiFetch('/api/presets', { method: 'POST', body: {} });
      state.presetDirty = false;
      applyFullState(res.state, true);
      showToast('Создана копия пресета');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  $('btnDeletePreset').addEventListener('click', async () => {
    if (!state.presetDraft) return;
    try {
      const res = await apiFetch(`/api/presets/${encodeURIComponent(state.presetDraft.id)}`, {
        method: 'DELETE',
      });
      state.presetDirty = false;
      applyFullState(res.state, true);
      showToast('Пресет удалён');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  // ==================== TAB 3: SETTINGS ====================

  $('btnToggleTokenVis').addEventListener('click', () => {
    const inp = $('inpTgBotToken');
    const isPass = inp.type === 'password';
    inp.type = isPass ? 'text' : 'password';
    $('btnToggleTokenVis').textContent = isPass ? 'Скрыть' : 'Показать';
  });

  $('inpStreamerName').addEventListener('change', async (e) => {
    try {
      await apiFetch('/api/stream', {
        method: 'PATCH',
        body: { streamerName: e.target.value },
      });
      scheduleCardPreviewRefresh();
      showToast('Никнейм канала обновлён');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  const collectTelegramSettings = () => ({
    enabled: $('chkTgEnabled').checked,
    botToken: $('inpTgBotToken').value.trim(),
    chatId: $('inpTgChatId').value.trim(),
    testChatId: $('inpTgTestChatId').value.trim(),
    proxyUrl: $('inpTgProxy').value.trim(),
    apiBaseUrl: $('inpTgApiBase').value.trim() || 'https://api.telegram.org',
  });

  $('btnSaveProviders').addEventListener('click', async () => {
    try {
      await apiFetch('/api/stream', {
        method: 'PATCH',
        body: { streamerName: $('inpStreamerName').value.trim() || 'CHRDK' },
      });
      const res = await apiFetch('/api/providers', {
        method: 'PUT',
        body: { telegram: collectTelegramSettings() },
      });
      applyFullState(res.state, false);
      showToast('Настройки Telegram сохранены! ✓');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  $('btnTestTelegram').addEventListener('click', async () => {
    const out = $('tgTestResult');
    out.textContent = 'Проверка соединения с Telegram Bot API...';
    out.style.color = '';
    try {
      const res = await apiFetch('/api/providers/telegram/test', {
        method: 'POST',
        body: { telegram: collectTelegramSettings() },
      });
      out.textContent = res.details;
      out.style.color = res.ok ? '#7ee787' : '#f2cc60';
      showToast(res.ok ? 'Связь с Telegram работает!' : 'Требуется внимание', res.ok ? 'ok' : 'err');
    } catch (err) {
      out.textContent = err.message;
      out.style.color = '#ff7b72';
      showToast(err.message, 'err');
    }
  });

  $('btnSaveObs').addEventListener('click', async () => {
    try {
      const res = await apiFetch('/api/obs', {
        method: 'PUT',
        body: {
          enabled: $('chkObsEnabled').checked,
          host: $('inpObsHost').value.trim() || '127.0.0.1',
          port: Number($('inpObsPort').value) || 4455,
          password: $('inpObsPassword').value,
        },
      });
      applyFullState(res.state, false);
      showToast('Настройки OBS WebSocket обновлены');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  $('btnSaveAutomation').addEventListener('click', async () => {
    try {
      const res = await apiFetch('/api/automation', {
        method: 'PUT',
        body: {
          startDelaySeconds: Number($('inpStartDelay').value),
          cooldownMinutes: Number($('inpCooldownMin').value),
          pinMessage: $('chkPinMessage').checked,
          silentPin: $('chkSilentPin').checked,
          onStreamEnd: $('selOnStreamEnd').value,
          endDelaySeconds: Number($('inpEndDelay').value),
          unpinOnEnd: $('chkUnpinOnEnd').checked,
          keepButtonsOnEnd: $('chkKeepButtonsOnEnd').checked,
        },
      });
      applyFullState(res.state, false);
      refreshTelegramPreviewNow();
      showToast('Правила автоматики сохранены! ✓');
    } catch (err) {
      showToast(err.message, 'err');
    }
  });

  $('btnResetCooldown').addEventListener('click', async () => {
    await apiFetch('/api/actions/cooldown/reset', { method: 'POST' });
    showToast('Кулдаун сброшен');
  });

  $('btnClearLogs').addEventListener('click', async () => {
    await apiFetch('/api/logs', { method: 'DELETE' });
    showToast('Журнал очищен');
  });
}

// ==================== INITIALIZATION & SSE ====================

function applyFullState(payload, forceSyncPreset = false) {
  const isFirstLoad = !state.server;
  state.server = payload;

  syncPresetDraftFromServer(isFirstLoad || forceSyncPreset);
  renderHeaderAndBanners();
  renderLiveTabFields();
  populateSettingsTab(isFirstLoad);
  renderLogs();

  if (isFirstLoad || forceSyncPreset) {
    refreshTelegramPreviewNow();
  }
}

async function init() {
  bindEvents();

  try {
    const initial = await apiFetch('/api/state');
    applyFullState(initial, true);
  } catch (err) {
    showToast(`Не удалось загрузить состояние: ${err.message}`, 'err');
  }

  // Connect real-time SSE stream
  const connectSse = () => {
    const es = new EventSource('/api/events');
    es.addEventListener('state', (ev) => {
      try {
        const data = JSON.parse(ev.data);
        applyFullState(data, false);
      } catch {
        // Ignore malformed event
      }
    });
    es.onerror = () => {
      es.close();
      setTimeout(connectSse, 3000);
    };
  };
  connectSse();
}

init();
