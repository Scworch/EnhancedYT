// ==UserScript==
// @name         Enhanced YouTube
// @namespace    https://github.com/
// @author       Scworch
// @version      2.4.7
// @description  A customizable userscript that enhances the YouTube experience
// @match        https://www.youtube.com/*
// @match        https://youtube.com/*
// @match        https://m.youtube.com/*
// @grant        GM_addStyle
// @run-at       document-start
// @noframes
// @inject-into  page
// @updateURL    https://raw.githubusercontent.com/Scworch/EnhancedYT/main/enhanced-youtube.user.js
// @downloadURL  https://raw.githubusercontent.com/Scworch/EnhancedYT/main/enhanced-youtube.user.js
// @supportURL   https://github.com/Scworch/EnhancedYT
// ==/UserScript==

(function () {
  'use strict';

  const state = {
    tabId: 'yt-tab-' + Date.now() + '-' + Math.random().toString(16).slice(2),
    observed: false,
    scanTimer: null,
    lastVideo: null,
    volumeLock: false,
    volumeSnapFrame: null,
    qualityTimer: null,
    autoLikeDone: false,
    screenshotButton: null,
    pipButton: null,
    volumeButton: null,
    watchedPercent: null,
    autoplayGuardOriginalPlay: null,
    manualPlayAllowed: false,
    volumeIndicator: null,
    volumeIndicatorTimer: null,
    qualityManuallySet: false,
    videoKey: null,
    watchedSeconds: 0,
    lastWatchedTime: 0,
    lastWatchTick: 0,
    watchProgressSeeded: false,
    videoSeeking: false,
    settingsButton: null,
    settingsMenu: null,
    recoveryLastPosition: null,
    recoveryLastCheck: 0,
    recoveryStalledSince: 0,
    recoveryHasProgressed: false,
    recoveryInProgress: false,
    recoveryAwaitingProgress: false,
    recoveryTargetTime: null,
    recoveryVideoId: null,
    recoveryLastAttempt: 0,
    componentRequestBackoff: new Map(),
    playbackIdentity: null,
    savedPlaybackPosition: null,
    positionRestorePending: false,
    positionRestoreAttempts: 0,
    positionRestoreTimer: null,
    positionRestoreSettleTimer: null,
    lastPositionSaveAt: 0,
    lastPositionLogAt: 0,
    lastLoggedVolume: null,
    lastLoggedQuality: null,
    lastAutoplayBlockLogAt: 0,
  };

  const loadedInBackground = document.hidden;
  const SETTINGS_KEY = 'enhancedYtSettings';
  const PLAYBACK_POSITION_KEY = 'enhancedYtCurrentPlaybackPosition';
  const SCAN_MUTATION_TARGET_SELECTOR = [
    'ytd-masthead',
    'ytd-player',
    'ytd-watch-flexy',
    '.ytp-chrome-controls',
    '.ytp-settings-menu',
    '.ytp-panel-menu',
    '.ytp-right-controls',
  ].join(', ');
  const SCAN_MUTATION_ADDED_SELECTOR = [
    'video',
    '#movie_player',
    'ytd-player',
    'ytd-watch-flexy',
    'ytd-app',
    'ytd-masthead',
    '.ytp-chrome-controls',
    '.ytp-settings-menu',
    '.ytp-panel-menu',
    '.ytp-right-controls',
    '#avatar-btn',
  ].join(', ');
  const SETTINGS = [
    { key: 'volume', title: 'Округление громкости', description: 'Округляет громкость до 5%.' },
    { key: 'autoQuality', title: 'Максимальное качество', description: 'Автоматически выбирает самое высокое доступное качество видео.' },
    { key: 'autoLike', title: 'Автоматический лайк', description: 'Ставит лайк после просмотра 15% видео при подписке или 50% без неё.' },
    { key: 'backgroundAutoplay', title: 'Защита от автозапуска в фоне', description: 'Не запускает автоматически видео, загруженное в фоновой вкладке.' },
    { key: 'hideBranding', title: 'Скрывать брендинг канала', description: 'Убирает изображение и элементы брендинга поверх видео.' },
    { key: 'screenshot', title: 'Кнопка скриншота', description: 'Добавляет кнопку копирования текущего кадра в буфер обмена.' },
    { key: 'pip', title: 'Кнопка Picture-in-Picture', description: 'Добавляет кнопку нативного плавающего окна браузера.' },
    { key: 'watchedPercent', title: 'Процент позиции видео', description: 'Показывает процент текущей позиции видео рядом с таймкодом.' },
    { key: 'digitSeek', title: 'Блокировать перемотку цифрами', description: 'Отключает перемотку видео цифрами 0–9.' },
    { key: 'disableDoubleClick', title: 'Отключить двойной щелчок', description: 'Не переключает полноэкранный режим двойным щелчком по видео.' },
    { key: 'hideEnhancedBitrate', title: 'Скрывать Enhanced Bitrate', description: 'Удаляет Premium-вариант Enhanced bitrate из списка качества.' },
    { key: 'recoverPage', title: 'Восстанавливать зависшую страничку', description: 'Перезапускает видеоплеер и повторяет зависшие сетевые запросы.' },
    { key: 'debugLogging', title: 'Логирование действий', description: 'Показывает в консоли важные действия и ошибки Enhanced YouTube.' },
  ];
  const settings = Object.fromEntries(SETTINGS.map(({ key }) => [key, true]));

  function log(message, details, level = 'info') {
    if (!isEnabled('debugLogging')) {
      return;
    }

    const logger = console[level] || console.info;
    const prefix = `[Enhanced YouTube ${new Date().toLocaleTimeString()}]`;
    if (details === undefined) {
      logger.call(console, prefix, message);
    } else {
      logger.call(console, prefix, message, details);
    }
  }

  function loadSettings() {
    try {
      const saved = JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}');
      for (const { key } of SETTINGS) {
        if (typeof saved[key] === 'boolean') {
          settings[key] = saved[key];
        }
      }
      if (typeof saved.recoverPage !== 'boolean' &&
          (typeof saved.recoverPlayer === 'boolean' ||
           typeof saved.recoverPageComponents === 'boolean')) {
        settings.recoverPage =
          saved.recoverPlayer === true || saved.recoverPageComponents === true;
      }
    } catch (error) {
      log('Could not load settings', error, 'error');
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
    } catch (error) {
      log('Could not save settings', error, 'error');
    }
  }

  function isEnabled(key) {
    return settings[key] === true;
  }

  function updateSettingsMenu() {
    if (!state.settingsMenu) {
      return;
    }

    for (const { key } of SETTINGS) {
      const toggle = state.settingsMenu.querySelector(`[data-setting="${key}"]`);
      if (toggle) {
        toggle.setAttribute('aria-checked', String(isEnabled(key)));
        toggle.classList.toggle('enhanced-setting-toggle-on', isEnabled(key));
      }
    }
  }

  function applySettings() {
    log('Applying settings', { ...settings });
    const root = document.documentElement;
    root.classList.toggle('enhanced-volume-enabled', isEnabled('volume'));
    root.classList.toggle('enhanced-branding-hidden', isEnabled('hideBranding'));
    root.classList.toggle('enhanced-watched-percent-enabled', isEnabled('watchedPercent'));

    if (!isEnabled('autoQuality') && state.qualityTimer) {
      clearTimeout(state.qualityTimer);
      state.qualityTimer = null;
    } else if (isEnabled('autoQuality')) {
      scheduleMaxQuality();
    }

    if (!isEnabled('watchedPercent')) {
      document.querySelector('.enhanced-watched-percent')?.remove();
      state.watchedPercent = null;
    }

    if (!isEnabled('volume')) {
      document.querySelector('.enhanced-volume-value')?.remove();
      state.volumeIndicator?.remove();
      state.volumeIndicator = null;
    } else {
      updateVolumeDisplay();
      if (state.lastVideo) {
        applyVolumeRound(true);
      }
    }

    if (!isEnabled('recoverPage')) {
      state.recoveryStalledSince = 0;
      state.recoveryInProgress = false;
      state.recoveryAwaitingProgress = false;
      state.recoveryTargetTime = null;
      state.recoveryVideoId = null;
    }

    updateSettingsMenu();
    scheduleScan();
  }

  function positionSettingsMenu() {
    if (!state.settingsButton || !state.settingsMenu) {
      return;
    }
    const bounds = state.settingsButton.getBoundingClientRect();
    state.settingsMenu.style.top = `${Math.min(bounds.bottom + 8, innerHeight - 80)}px`;
    state.settingsMenu.style.right = `${Math.max(12, innerWidth - bounds.right)}px`;
  }

  function toggleSettingsMenu(force) {
    if (!state.settingsMenu) {
      return;
    }
    const open = typeof force === 'boolean'
      ? force
      : !state.settingsMenu.classList.contains('enhanced-settings-open');
    state.settingsMenu.classList.toggle('enhanced-settings-open', open);
    state.settingsButton?.setAttribute('aria-expanded', String(open));
    if (open) {
      positionSettingsMenu();
      updateSettingsMenu();
    }
    log(open ? 'Settings menu opened' : 'Settings menu closed');
  }

  function handleSettingsKeyboard(event) {
    if ((event.type !== 'keydown' && event.type !== 'keyup') ||
        (event.key !== ' ' && event.key !== 'Spacebar') ||
        event.ctrlKey || event.altKey || event.metaKey) {
      return;
    }

    const target = event.composedPath().find((element) =>
      element instanceof Element && element.matches('.enhanced-setting-toggle')
    );
    if (!target) {
      return;
    }

    event.preventDefault();
    event.stopImmediatePropagation();
    if (event.type === 'keydown' && !event.repeat) {
      target.click();
    }
  }

  function addSettingsButton() {
    const avatar = document.querySelector(
      'ytd-masthead #avatar-btn, ytd-masthead #buttons #avatar-btn, #masthead #avatar-btn'
    );
    if (!avatar || !avatar.parentElement) {
      return;
    }

    if (!state.settingsButton || !state.settingsButton.isConnected) {
      const button = document.createElement('button');
      button.className = 'enhanced-settings-button';
      button.type = 'button';
      button.title = 'Настройки Enhanced YouTube';
      button.setAttribute('aria-label', 'Настройки Enhanced YouTube');
      button.setAttribute('aria-haspopup', 'true');
      button.setAttribute('aria-expanded', 'false');
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      icon.setAttribute('viewBox', '0 0 24 24');
      icon.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M19.14 12.94a7.5 7.5 0 0 0 0-1.88l2.03-1.58a.5.5 0 0 0 .12-.64l-1.92-3.32a.5.5 0 0 0-.6-.22l-2.39.96a7.3 7.3 0 0 0-1.63-.94l-.36-2.54a.5.5 0 0 0-.5-.42h-3.84a.5.5 0 0 0-.5.42l-.36 2.54c-.59.23-1.14.55-1.63.94l-2.39-.96a.5.5 0 0 0-.6.22L2.55 8.84a.5.5 0 0 0 .12.64l2.03 1.58a7.5 7.5 0 0 0 0 1.88l-2.03 1.58a.5.5 0 0 0-.12.64l1.92 3.32a.5.5 0 0 0 .6.22l2.39-.96c.49.39 1.04.71 1.63.94l.36 2.54a.5.5 0 0 0 .5.42h3.84a.5.5 0 0 0 .5-.42l.36-2.54c.59-.23 1.14-.55 1.63-.94l2.39.96a.5.5 0 0 0 .6-.22l1.92-3.32a.5.5 0 0 0-.12-.64l-2.03-1.58ZM12 15.5a3.5 3.5 0 1 1 0-7 3.5 3.5 0 0 1 0 7Z');
      icon.appendChild(path);
      button.appendChild(icon);
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        toggleSettingsMenu();
      });
      avatar.parentElement.insertBefore(button, avatar);
      state.settingsButton = button;
      log('Added settings button to YouTube header');
    }

    if (!state.settingsMenu) {
      const menu = document.createElement('section');
      menu.className = 'enhanced-settings-menu';
      menu.setAttribute('aria-label', 'Настройки Enhanced YouTube');

      const heading = document.createElement('div');
      heading.className = 'enhanced-settings-heading';
      heading.textContent = 'Настройки';
      menu.appendChild(heading);

      for (const { key, title, description } of SETTINGS) {
        const row = document.createElement('div');
        row.className = 'enhanced-settings-row';

        const copy = document.createElement('div');
        copy.className = 'enhanced-settings-copy';
        const label = document.createElement('div');
        label.className = 'enhanced-settings-title';
        label.textContent = title;
        const detail = document.createElement('div');
        detail.className = 'enhanced-settings-description';
        detail.textContent = description;
        copy.append(label, detail);

        const toggle = document.createElement('button');
        toggle.className = 'enhanced-setting-toggle';
        toggle.type = 'button';
        toggle.setAttribute('role', 'switch');
        toggle.setAttribute('data-setting', key);
        toggle.setAttribute('aria-label', title);
        toggle.addEventListener('click', () => {
          const enabled = !isEnabled(key);
          if (key === 'debugLogging' && enabled) {
            settings[key] = enabled;
            log('Setting changed', { key, enabled });
          } else {
            log('Setting changed', { key, enabled });
            settings[key] = enabled;
          }
          saveSettings();
          applySettings();
        });

        row.append(copy, toggle);
        menu.appendChild(row);
      }

      document.body.appendChild(menu);
      state.settingsMenu = menu;
      log('Created settings menu');
    }
  }

  loadSettings();
  log('Userscript started', {
    url: location.href,
    settings: { ...settings },
    loadedInBackground,
  });

  function clamp(value, min, max) {
    return Math.max(min, Math.min(max, value));
  }

  function roundToNearest(value, step) {
    return Math.round(value / step) * step;
  }

  function getVideoElement() {
    return document.querySelector('video.html5-main-video, video') || null;
  }

  function getPlayer() {
    return document.getElementById('movie_player') || null;
  }

  function isPictureInPictureActive() {
    const videoPip = 'pictureInPictureElement' in document && !!document.pictureInPictureElement;
    const documentPip = 'documentPictureInPicture' in window &&
      !!window.documentPictureInPicture?.window;
    return videoPip || documentPip;
  }

  function isPlayerInMiniPlayer() {
    const player = getPlayer();
    return !!player && (
      player.classList.contains('ytp-mini-player') ||
      player.classList.contains('ytp-player-minimized') ||
      document.body.classList.contains('efyt-mini-player')
    );
  }

  function isPlaylistPage() {
    return /[?&]list=/.test(location.search);
  }

  function isShortsPage() {
    return location.pathname.startsWith('/shorts/');
  }

  function allowManualPlay(event) {
    if (!event.isTrusted) {
      return;
    }

    const target = event.target;
    if (target instanceof Element && target.closest('#movie_player, #player, .html5-video-container')) {
      if (!state.manualPlayAllowed) {
        log('Manual playback allowed after trusted user input', { event: event.type });
      }
      state.manualPlayAllowed = true;
    }
  }

  function getCurrentVideoKey() {
    return new URL(location.href).searchParams.get('v') || location.pathname;
  }

  function getPlaybackIdentity() {
    if (location.hostname !== 'www.youtube.com' &&
        location.hostname !== 'youtube.com' &&
        location.hostname !== 'm.youtube.com') {
      return null;
    }

    const url = new URL(location.href);
    const videoId = url.pathname === '/watch'
      ? url.searchParams.get('v')
      : url.pathname.match(/^\/(?:shorts|live)\/([^/?]+)/)?.[1];
    return videoId || null;
  }

  function getPlayerVideoId() {
    const player = getPlayer();
    if (!player || typeof player.getVideoData !== 'function') {
      return null;
    }
    try {
      return player.getVideoData()?.video_id || null;
    } catch (error) {
      log('Could not read player video identity', error, 'error');
      return null;
    }
  }

  function readSavedPlaybackPosition(identity) {
    try {
      const saved = JSON.parse(sessionStorage.getItem(PLAYBACK_POSITION_KEY) || 'null');
      if (saved && saved.videoId === identity &&
          Number.isFinite(saved.time) && saved.time >= 0) {
        log('Found saved playback position', {
          videoId: identity,
          time: saved.time,
          paused: saved.paused === true,
        });
        return {
          time: saved.time,
          paused: saved.paused === true,
          playbackRate: Number.isFinite(saved.playbackRate) && saved.playbackRate > 0
            ? saved.playbackRate
            : 1,
        };
      }

      if (saved) {
        log('Discarding saved position for a different video', {
          savedVideoId: saved.videoId,
          currentVideoId: identity,
        }, 'warn');
        sessionStorage.removeItem(PLAYBACK_POSITION_KEY);
      }
    } catch (error) {
      log('Could not read saved playback position', error, 'error');
    }
    return null;
  }

  function startPlaybackPositionSession(identity) {
    state.playbackIdentity = identity;
    state.savedPlaybackPosition = null;
    state.positionRestorePending = false;
    state.positionRestoreAttempts = 0;
    state.lastPositionSaveAt = 0;
    state.lastPositionLogAt = 0;
    clearTimeout(state.positionRestoreTimer);
    clearTimeout(state.positionRestoreSettleTimer);
    state.positionRestoreTimer = null;
    state.positionRestoreSettleTimer = null;

    if (!identity) {
      try {
        sessionStorage.removeItem(PLAYBACK_POSITION_KEY);
      } catch (error) {
        log('Could not clear saved playback position', error, 'error');
      }
      return;
    }

    state.savedPlaybackPosition = readSavedPlaybackPosition(identity);
    state.positionRestorePending = !!state.savedPlaybackPosition;
    log('Started playback-position session', {
      videoId: identity,
      restorationPending: state.positionRestorePending,
    });
  }

  function savePlaybackPosition(video, exactTime = null, force = false) {
    if (!state.playbackIdentity ||
        state.positionRestorePending ||
        state.positionRestoreSettleTimer ||
        state.recoveryInProgress ||
        !video ||
        !Number.isFinite(video.currentTime)) {
      return;
    }

    const now = Date.now();
    if (!force && now - state.lastPositionSaveAt < 1000) {
      return;
    }

    if (getPlaybackIdentity() !== state.playbackIdentity ||
        getPlayerVideoId() !== state.playbackIdentity) {
      return;
    }

    const time = exactTime === null ? video.currentTime : exactTime;
    if (!Number.isFinite(time) || time < 0) {
      return;
    }

    const record = {
      videoId: state.playbackIdentity,
      time,
      paused: video.paused,
      playbackRate: Number(video.playbackRate) > 0 ? video.playbackRate : 1,
    };
    try {
      sessionStorage.setItem(PLAYBACK_POSITION_KEY, JSON.stringify(record));
      state.lastPositionSaveAt = now;
      if (force || now - state.lastPositionLogAt >= 10000) {
        state.lastPositionLogAt = now;
        log('Saved playback position', {
          videoId: record.videoId,
          time: Number(record.time.toFixed(2)),
          paused: record.paused,
          playbackRate: record.playbackRate,
          forced: force,
        });
      }
    } catch (error) {
      log('Could not save playback position', error, 'error');
    }
  }

  function finishPlaybackPositionRestore(video) {
    if (!state.positionRestoreSettleTimer) {
      return;
    }

    clearTimeout(state.positionRestoreSettleTimer);
    state.positionRestoreSettleTimer = null;
    state.savedPlaybackPosition = null;
    savePlaybackPosition(video, null, true);
  }

  function restorePlaybackPosition(video) {
    const saved = state.savedPlaybackPosition;
    if (!state.positionRestorePending || !saved ||
        state.playbackIdentity !== getPlaybackIdentity()) {
      return;
    }

    const player = getPlayer();
    if (!player || getPlayerVideoId() !== state.playbackIdentity ||
        !Number.isFinite(video.duration) || video.duration <= 0 ||
        video.readyState < HTMLMediaElement.HAVE_METADATA) {
      state.positionRestoreAttempts += 1;
      if (state.positionRestoreAttempts === 1) {
        log('Playback-position restore is waiting for the player', {
          videoId: state.playbackIdentity,
          playerVideoId: getPlayerVideoId(),
          readyState: video.readyState,
          duration: Number.isFinite(video.duration) ? video.duration : null,
        });
      }
      if (state.positionRestoreAttempts < 8) {
        state.positionRestoreTimer = setTimeout(() => {
          state.positionRestoreTimer = null;
          restorePlaybackPosition(video);
        }, 1000);
      } else {
        log('Saved position was not restored because the player did not become ready', {
          attempts: state.positionRestoreAttempts,
          videoId: state.playbackIdentity,
        }, 'warn');
        state.positionRestorePending = false;
        state.savedPlaybackPosition = null;
      }
      return;
    }

    state.positionRestoreAttempts = 0;
    const target = clamp(saved.time, 0, video.duration);
    state.positionRestorePending = false;
    state.positionRestoreSettleTimer = setTimeout(() => {
      state.positionRestoreSettleTimer = null;
      state.savedPlaybackPosition = null;
      savePlaybackPosition(video, null, true);
    }, 1200);

    try {
      if (typeof player.seekTo === 'function') {
        player.seekTo(target, true);
      } else {
        video.currentTime = target;
      }
      if (typeof player.setPlaybackRate === 'function') {
        player.setPlaybackRate(saved.playbackRate);
      }
      video.playbackRate = saved.playbackRate;
      if (saved.paused && typeof player.pauseVideo === 'function') {
        player.pauseVideo();
      }
      log('Restored playback position', {
        videoId: state.playbackIdentity,
        time: Number(target.toFixed(2)),
        paused: saved.paused,
        playbackRate: saved.playbackRate,
      });
    } catch (error) {
      clearTimeout(state.positionRestoreSettleTimer);
      state.positionRestoreSettleTimer = null;
      state.positionRestorePending = true;
      state.positionRestoreAttempts += 1;
      log('Failed to restore playback position', error, 'error');
      if (state.positionRestoreAttempts < 8) {
        state.positionRestoreTimer = setTimeout(() => {
          state.positionRestoreTimer = null;
          restorePlaybackPosition(video);
        }, 1000);
      } else {
        state.positionRestorePending = false;
        state.savedPlaybackPosition = null;
      }
    }
  }

  function schedulePlaybackPositionRestore(video, delay = 0) {
    if (!state.positionRestorePending) {
      return;
    }
    clearTimeout(state.positionRestoreTimer);
    state.positionRestoreTimer = setTimeout(() => {
      state.positionRestoreTimer = null;
      restorePlaybackPosition(video);
    }, delay);
  }

  function recordManualQualitySelection(event) {
    const target = event.target;
    if (!(target instanceof Element)) {
      return;
    }

    const menuItem = target.closest('.ytp-menuitem, [role="menuitem"]');
    if (!menuItem || !menuItem.closest('.ytp-settings-menu, .ytp-panel-menu, .ytp-menu')) {
      return;
    }

    const label = (menuItem.textContent || menuItem.getAttribute('aria-label') || '').trim();
    if (/^(auto|automatic|autom[aá]tica|\d{3,4}p)/i.test(label)) {
      state.qualityManuallySet = true;
      log('Automatic quality disabled for this video after manual selection', { selection: label });
    }
  }

  function installVolumeInterceptor() {
    if (window.__enhancedYtVolumePatched) {
      return;
    }

    const mediaProto = window.HTMLMediaElement && HTMLMediaElement.prototype;
    if (!mediaProto) {
      return;
    }

    const descriptor = Object.getOwnPropertyDescriptor(mediaProto, 'volume');
    if (!descriptor || !descriptor.configurable) {
      return;
    }

    Object.defineProperty(mediaProto, 'volume', {
      configurable: true,
      get() {
        if (descriptor.get) {
          return descriptor.get.call(this);
        }
        return this.__enhancedVolume ?? 0;
      },
      set(value) {
        const numeric = Number(value);
        if (!Number.isFinite(numeric)) {
          return;
        }

        const adjusted = isEnabled('volume')
          ? clamp(roundToNearest(numeric * 100, 5), 0, 100) / 100
          : numeric;
        if (descriptor.set) {
          descriptor.set.call(this, adjusted);
        } else {
          this.__enhancedVolume = adjusted;
        }
      },
    });

    window.__enhancedYtVolumePatched = true;
    log('Installed video-volume interceptor');
  }

  function getVolumePercent(video) {
    if (!video || typeof video.volume !== 'number') {
      return null;
    }
    return clamp(Math.round(video.volume * 100), 0, 100);
  }

  function applyVolumeRound(force) {
    if (!isEnabled('volume')) {
      return;
    }

    const video = getVideoElement();
    if (!video || typeof video.volume !== 'number') {
      return;
    }

    const player = getPlayer();
    const playerVolume = player && typeof player.getVolume === 'function'
      ? Number(player.getVolume())
      : NaN;
    const percent = Number.isFinite(playerVolume)
      ? clamp(Math.round(playerVolume), 0, 100)
      : getVolumePercent(video);
    if (percent === null) {
      return;
    }

    const roundedPercent = clamp(roundToNearest(percent, 5), 0, 100);
    const target = roundedPercent / 100;
    if (force || percent !== roundedPercent) {
      state.volumeLock = true;
      if (player && typeof player.setVolume === 'function') {
        player.setVolume(roundedPercent);
      } else {
        video.volume = target;
      }
      if (state.lastLoggedVolume !== roundedPercent) {
        state.lastLoggedVolume = roundedPercent;
        log('Rounded volume', { from: percent, to: roundedPercent });
      }
      setTimeout(() => {
        state.volumeLock = false;
      }, 0);
    }
  }

  function bindVolumeEvents(video) {
    if (!video || video.dataset.volumePatched === 'true') {
      return;
    }

    video.dataset.volumePatched = 'true';
    video.addEventListener('volumechange', () => {
      if (isEnabled('volume') && !state.volumeLock) {
        applyVolumeRound(false);
      }
      const currentVolume = getVolumePercent(video);
      if (currentVolume !== null && state.lastLoggedVolume !== currentVolume) {
        state.lastLoggedVolume = currentVolume;
        log('Volume changed through YouTube player', { volume: currentVolume });
      }
      updateVolumeDisplay(video);
    });
    updateVolumeDisplay(video);
  }

  function setVolumePercent(percent, source = 'slider') {
    if (!isEnabled('volume')) {
      return;
    }

    const video = getVideoElement();
    if (!video) {
      return;
    }

    const rounded = clamp(roundToNearest(percent, 5), 0, 100);
    const player = getPlayer();
    if (player && typeof player.setVolume === 'function') {
      player.setVolume(rounded);
    } else {
      video.volume = rounded / 100;
    }

    if (state.lastLoggedVolume !== rounded) {
      state.lastLoggedVolume = rounded;
      log('Volume changed', { volume: rounded, source });
    }
    updateVolumeDisplay(video, rounded);
    return rounded;
  }

  function updateVolumeDisplay(video = getVideoElement(), knownVolume = null) {
    const button = document.querySelector('.ytp-mute-button');
    if (!button || !video) {
      return;
    }

    let display = button.querySelector('.enhanced-volume-value');
    if (!isEnabled('volume')) {
      display?.remove();
      return;
    }

    if (!display) {
      display = document.createElement('span');
      display.className = 'enhanced-volume-value';
      display.setAttribute('aria-hidden', 'true');
      const icon = button.querySelector('svg');
      if (icon) {
        icon.replaceWith(display);
      } else {
        button.appendChild(display);
      }
    }

    const player = getPlayer();
    const playerVolume = player && typeof player.getVolume === 'function'
      ? Number(player.getVolume())
      : NaN;
    const percent = knownVolume !== null
      ? clamp(Math.round(knownVolume), 0, 100)
      : video.muted
      ? 0
      : Number.isFinite(playerVolume)
        ? clamp(Math.round(playerVolume), 0, 100)
        : Math.round(clamp(video.volume, 0, 1) * 100);
    const text = `${percent}%`;
    if (display.textContent !== text) {
      display.textContent = text;
    }
    const timeText = document.querySelector('.ytp-time-current');
    if (timeText) {
      const timeStyle = getComputedStyle(timeText);
      display.style.fontFamily = timeStyle.fontFamily;
      display.style.fontSize = timeStyle.fontSize;
      display.style.fontWeight = timeStyle.fontWeight;
      display.style.fontStyle = timeStyle.fontStyle;
      display.style.letterSpacing = timeStyle.letterSpacing;
      display.style.lineHeight = timeStyle.lineHeight;
      display.style.textShadow = timeStyle.textShadow;
      display.style.webkitTextStroke = timeStyle.webkitTextStroke;
    }
    button.title = `Volume ${percent}%`;
    state.volumeButton = button;
  }

  function updateWatchedPercent(video = getVideoElement()) {
    if (!isEnabled('watchedPercent')) {
      document.querySelector('.enhanced-watched-percent')?.remove();
      return;
    }

    const timeDisplay = document.querySelector('.ytp-time-display');
    if (!timeDisplay || !video || !Number.isFinite(video.duration) || video.duration <= 0) {
      return;
    }

    let display = timeDisplay.querySelector('.enhanced-watched-percent');
    if (!display) {
      display = document.createElement('span');
      display.className = 'enhanced-watched-percent';
    }
    const timeContents = timeDisplay.querySelector('.ytp-time-contents');
    const target = timeContents || timeDisplay;
    if (display.parentElement !== target) {
      target.appendChild(display);
    }

    const percent = clamp(Math.round(video.currentTime / video.duration * 100), 0, 100);
    const text = ` · ${percent}%`;
    if (display.textContent !== text) {
      display.textContent = text;
    }
    state.watchedPercent = display;
  }

  function hideEnhancedBitrateOption() {
    if (!isEnabled('hideEnhancedBitrate')) {
      return;
    }

    document.querySelectorAll('.ytp-panel-menu .ytp-premium-label').forEach((label) => {
      const item = label.closest('.ytp-menuitem');
      if (item) {
        const labelText = label.textContent?.trim() || 'Enhanced bitrate';
        item.remove();
        log('Removed Enhanced Bitrate quality option', { label: labelText });
      }
    });
  }

  function getAvailableQualityLevels() {
    const player = getPlayer();
    if (!player || typeof player.getAvailableQualityLevels !== 'function') {
      return [];
    }

    const levels = player.getAvailableQualityLevels();
    return Array.isArray(levels) ? levels : [];
  }

  function getQualityRank(level) {
    const rankTable = {
      tiny: 0,
      small: 1,
      medium: 2,
      large: 3,
      hd720: 4,
      hd1080: 5,
      hd1440: 6,
      hd2160: 7,
      '4320p': 8,
    };

    const normalized = String(level || '').toLowerCase();
    return rankTable[normalized] ?? -1;
  }

  function applyMaxQuality() {
    if (!isEnabled('autoQuality')) {
      return;
    }

    if (state.qualityManuallySet) {
      return;
    }

    const player = getPlayer();
    if (!player) {
      return;
    }

    const levels = getAvailableQualityLevels();
    if (levels.length === 0) {
      return;
    }

    const best = levels.find((level) => getQualityRank(level) >= 0);
    if (!best) {
      return;
    }

    if (state.lastLoggedQuality !== best) {
      state.lastLoggedQuality = best;
      log('Applying maximum available quality', { quality: best, available: levels });
    }
    if (typeof player.setPlaybackQuality === 'function') {
      player.setPlaybackQuality(best);
    }

    if (typeof player.setPlaybackQualityRange === 'function') {
      player.setPlaybackQualityRange(best, best);
    }

    try {
      const now = Date.now();
      localStorage.setItem('yt-player-quality', JSON.stringify({
        data: JSON.stringify({ quality: best, previousQuality: best }),
        creation: now,
        expiration: now + 31104000000,
      }));
    } catch (error) {
      log('Could not save maximum quality preference', error, 'warn');
    }
  }

  function scheduleMaxQuality() {
    if (!isEnabled('autoQuality')) {
      return;
    }

    if (state.qualityTimer) {
      clearTimeout(state.qualityTimer);
    }

    let attempts = 0;
    const tryQuality = () => {
      attempts += 1;
      applyMaxQuality();
      if (attempts < 8) {
        state.qualityTimer = setTimeout(tryQuality, 1000);
      } else {
        state.qualityTimer = null;
      }
    };

    state.qualityTimer = setTimeout(tryQuality, 500);
  }

  function getLikeButton() {
    const selectors = [
      'button[aria-label*="Like" i]',
      'button[aria-label*="Нравится" i]',
      'ytd-toggle-button-renderer[aria-label*="Like" i] button',
      'ytd-toggle-button-renderer[aria-label*="Нравится" i] button',
    ];

    for (const selector of selectors) {
      const button = document.querySelector(selector);
      if (button) {
        return button;
      }
    }

    return null;
  }

  function isLikeActive(button) {
    if (!button) {
      return false;
    }

    if (button.getAttribute('aria-pressed') === 'true') {
      return true;
    }

    const label = (button.getAttribute('aria-label') || '').toLowerCase();
    return label.includes('не нравится') || label.includes('dislike');
  }

  function getSubscriptionButton() {
    const button = document.querySelector('ytd-subscribe-button-renderer button, .subscribe-button, yt-formatted-string + button');
    return button || null;
  }

  function isSubscribed() {
    const renderer = document.querySelector('ytd-subscribe-button-renderer');
    if (renderer && renderer.getAttribute('subscribed') === 'true') {
      return true;
    }

    const button = getSubscriptionButton();
    if (!button) {
      return false;
    }

    const label = (button.getAttribute('aria-label') || button.textContent || '').toLowerCase();
    return /подписан|subscribed/.test(label);
  }

  function autoLikeByProgress(video) {
    if (!isEnabled('autoLike') || isShortsPage()) {
      return;
    }

    if (!video || !Number.isFinite(video.duration) || video.duration <= 0) {
      return;
    }

    if (!Number.isFinite(state.watchedSeconds) || state.watchedSeconds < 0) {
      return;
    }

    const threshold = isSubscribed() ? 0.15 : 0.5;
    if (state.watchedSeconds / video.duration >= threshold && !state.autoLikeDone) {
      const button = getLikeButton();
      if (button && !isLikeActive(button)) {
        button.click();
        state.autoLikeDone = true;
        log('Automatically liked video', {
          videoId: getPlaybackIdentity(),
          watchedSeconds: Number(state.watchedSeconds.toFixed(1)),
          duration: Number(video.duration.toFixed(1)),
          threshold: `${Math.round(threshold * 100)}%`,
          subscribed: threshold === 0.15,
        });
      }
    }
  }

  function resetWatchProgress(video, seedAtCurrentPosition) {
    state.watchedSeconds = video && seedAtCurrentPosition && Number.isFinite(video.currentTime)
      ? Math.max(0, video.currentTime)
      : 0;
    state.lastWatchedTime = video && Number.isFinite(video.currentTime) ? video.currentTime : 0;
    state.lastWatchTick = performance.now();
    state.watchProgressSeeded = seedAtCurrentPosition;
    state.videoSeeking = false;
  }

  function trackWatchProgress() {
    const video = getVideoElement();
    checkForNetworkStall(video);
    if (!video || !Number.isFinite(video.duration) || video.duration <= 0) {
      return;
    }

    const now = performance.now();
    const currentTime = video.currentTime;
    if (!state.watchProgressSeeded) {
      resetWatchProgress(video, true);
      autoLikeByProgress(video);
      savePlaybackPosition(video);
      return;
    }

    const wallElapsed = Math.max(0, (now - state.lastWatchTick) / 1000);
    const playbackDelta = currentTime - state.lastWatchedTime;
    const maxExpectedDelta = wallElapsed * Math.max(video.playbackRate || 1, 0) + 0.75;

    if (!video.paused && !state.videoSeeking &&
        playbackDelta > 0 && playbackDelta <= maxExpectedDelta) {
      state.watchedSeconds = Math.min(video.duration, state.watchedSeconds + playbackDelta);
    }

    state.lastWatchedTime = currentTime;
    state.lastWatchTick = now;
    autoLikeByProgress(video);
    savePlaybackPosition(video);
  }

  function isVideoAdShowing() {
    const player = getPlayer();
    return !!document.querySelector('.ad-showing, .ad-interrupting, .ytp-ad-player-overlay') ||
      !!player?.classList.contains('ad-showing');
  }

  function resetNetworkStallState(video) {
    state.recoveryLastPosition = video && Number.isFinite(video.currentTime)
      ? video.currentTime
      : null;
    state.recoveryStalledSince = 0;
  }

  function checkForNetworkStall(video) {
    if (!isEnabled('recoverPage')) {
      resetNetworkStallState(null);
      return;
    }

    const now = performance.now();
    if (now - state.recoveryLastCheck < 750) {
      return;
    }
    state.recoveryLastCheck = now;

    if (state.recoveryAwaitingProgress) {
      const currentVideoId = getPlayerVideoId();
      if (getPlaybackIdentity() !== state.recoveryVideoId) {
        state.recoveryAwaitingProgress = false;
        state.recoveryInProgress = false;
        state.recoveryTargetTime = null;
        state.recoveryVideoId = null;
        resetNetworkStallState(video);
      } else if (currentVideoId && currentVideoId !== state.recoveryVideoId) {
        return;
      } else if (video &&
          Number.isFinite(video.currentTime) &&
          video.currentTime >= state.recoveryTargetTime + 0.5 &&
          video.readyState >= HTMLMediaElement.HAVE_FUTURE_DATA) {
        const recoveredVideoId = state.recoveryVideoId;
        state.recoveryAwaitingProgress = false;
        state.recoveryInProgress = false;
        state.recoveryTargetTime = null;
        state.recoveryVideoId = null;
        state.recoveryLastAttempt = 0;
        resetNetworkStallState(video);
        savePlaybackPosition(video, null, true);
        log('Video playback recovered after player restart', {
          videoId: recoveredVideoId,
          time: Number(video.currentTime.toFixed(2)),
        });
      } else {
        return;
      }
    }

    if (!video || !Number.isFinite(video.duration) || video.duration <= 0 ||
        video.paused || video.ended || state.videoSeeking || isVideoAdShowing()) {
      resetNetworkStallState(video);
      return;
    }

    const currentTime = video.currentTime;
    if (!state.recoveryHasProgressed) {
      state.recoveryLastPosition = currentTime;
      state.recoveryStalledSince = 0;
      return;
    }

    if (state.recoveryLastPosition === null) {
      state.recoveryLastPosition = currentTime;
      return;
    }

    const moved = Math.abs(currentTime - state.recoveryLastPosition) >= 0.05;
    state.recoveryLastPosition = currentTime;
    if (moved) {
      state.recoveryStalledSince = 0;
      return;
    }

    let bufferedAhead = 0;
    for (let index = 0; index < video.buffered.length; index += 1) {
      if (video.buffered.start(index) <= currentTime &&
          video.buffered.end(index) >= currentTime) {
        bufferedAhead = Math.max(0, video.buffered.end(index) - currentTime);
        break;
      }
    }

    const hasNetworkStall =
      video.readyState < HTMLMediaElement.HAVE_FUTURE_DATA &&
      bufferedAhead < 0.1;
    if (!hasNetworkStall) {
      state.recoveryStalledSince = 0;
      return;
    }

    if (!state.recoveryStalledSince) {
      state.recoveryStalledSince = now;
      log('Possible network stall detected; waiting before recovery', {
        videoId: getPlaybackIdentity(),
        time: Number(currentTime.toFixed(2)),
        readyState: video.readyState,
        bufferedAhead: Number(bufferedAhead.toFixed(2)),
      }, 'warn');
      return;
    }

    if (now - state.recoveryStalledSince >= 6000) {
      restartVideoPlayer(video);
    }
  }

  function restartVideoPlayer(video) {
    const player = getPlayer();
    if (state.recoveryInProgress ||
        state.recoveryAwaitingProgress ||
        (state.recoveryLastAttempt > 0 &&
         performance.now() - state.recoveryLastAttempt < 15000) ||
        !player ||
        typeof player.getCurrentTime !== 'function' ||
        typeof player.getVideoData !== 'function' ||
        typeof player.loadVideoById !== 'function') {
      return;
    }

    try {
      const data = player.getVideoData();
      const videoId = data && data.video_id;
      const playerTime = Number(player.getCurrentTime());
      const time = Number.isFinite(video.currentTime) ? video.currentTime : playerTime;
      if (!videoId || videoId !== getPlaybackIdentity() ||
          !Number.isFinite(time) || time < 0) {
        return;
      }

      const wasPlaying = !video.paused && !video.ended;
      const playbackRate = Number(video.playbackRate) > 0 ? video.playbackRate : 1;
      savePlaybackPosition(video, time, true);
      state.recoveryInProgress = true;
      state.recoveryAwaitingProgress = true;
      state.recoveryTargetTime = time;
      state.recoveryVideoId = videoId;
      state.recoveryLastAttempt = performance.now();
      state.recoveryStalledSince = 0;

      player.loadVideoById({
        videoId,
        startSeconds: Math.max(0, time),
      });

      if (typeof player.setPlaybackRate === 'function') {
        player.setPlaybackRate(playbackRate);
      }
      video.playbackRate = playbackRate;

      if (!wasPlaying && typeof player.pauseVideo === 'function') {
        player.pauseVideo();
      }
      log('Restarted video player after network stall', {
        videoId,
        time: Number(time.toFixed(2)),
        playbackRate,
        wasPlaying,
      });
    } catch (error) {
      state.recoveryInProgress = false;
      state.recoveryAwaitingProgress = false;
      state.recoveryTargetTime = null;
      state.recoveryVideoId = null;
      log('Failed to restart video player', error, 'error');
    }
  }

  function getRecoverableComponentRequest(input, init) {
    if (!isEnabled('recoverPage') ||
        location.pathname !== '/watch' ||
        (typeof input !== 'string' && !(input instanceof URL)) ||
        typeof init?.body !== 'string' ||
        String(init.method || 'GET').toUpperCase() !== 'POST') {
      return null;
    }

    let url;
    let payload;
    try {
      url = new URL(String(input), location.href);
      payload = JSON.parse(init.body);
    } catch {
      return null;
    }

    if (!/\/youtubei\/v\d+\/next$/.test(url.pathname) ||
        (!payload.continuation && !payload.videoId)) {
      return null;
    }

    return {
      key: `${url.pathname}|${payload.continuation || ''}|${payload.videoId || ''}`,
    };
  }

  function isRetryableComponentResponse(response) {
    return response.status === 408 || response.status >= 500;
  }

  function setComponentRequestBackoff(key) {
    const now = Date.now();
    for (const [requestKey, expiresAt] of state.componentRequestBackoff) {
      if (expiresAt <= now) {
        state.componentRequestBackoff.delete(requestKey);
      }
    }
    if (state.componentRequestBackoff.size >= 64) {
      const oldestKey = state.componentRequestBackoff.keys().next().value;
      state.componentRequestBackoff.delete(oldestKey);
    }
    state.componentRequestBackoff.set(key, now + 30000);
  }

  async function fetchComponentRequestWithRetry(nativeFetch, context, input, init, key) {
    const maxRetries = 2;
    const timeoutMs = 12000;
    const retryDelays = [750, 2000];
    let retries = 0;
    const callerSignal = init.signal;

    while (true) {
      if (callerSignal?.aborted) {
        throw new DOMException('The operation was aborted.', 'AbortError');
      }

      const controller = new AbortController();
      let timedOut = false;
      const forwardAbort = () => controller.abort();
      callerSignal?.addEventListener('abort', forwardAbort, { once: true });
      const timeout = setTimeout(() => {
        timedOut = true;
        controller.abort();
      }, timeoutMs);

      try {
        const response = await nativeFetch.call(context, input, {
          ...init,
          signal: controller.signal,
        });
        clearTimeout(timeout);
        callerSignal?.removeEventListener('abort', forwardAbort);

        if (!isRetryableComponentResponse(response)) {
          state.componentRequestBackoff.delete(key);
          if (retries > 0) {
            log('Comments/recommendations request recovered', {
              endpoint: new URL(String(input), location.href).pathname,
              retries,
              status: response.status,
            });
          }
          return response;
        }

        if (!isEnabled('recoverPage') || retries >= maxRetries) {
          setComponentRequestBackoff(key);
          log('Comments/recommendations request failed; retry limit reached', {
            endpoint: new URL(String(input), location.href).pathname,
            retries,
            status: response.status,
            backoffMs: 30000,
          }, 'warn');
          return response;
        }

        if (response.body && !response.bodyUsed) {
          try {
            await response.body.cancel();
          } catch (error) {
            log('Could not cancel failed component response', error, 'warn');
          }
        }
      } catch (error) {
        clearTimeout(timeout);
        callerSignal?.removeEventListener('abort', forwardAbort);
        if (callerSignal?.aborted || (!timedOut && error?.name !== 'TypeError' && error?.name !== 'AbortError')) {
          throw error;
        }
        if (!isEnabled('recoverPage') || retries >= maxRetries) {
          setComponentRequestBackoff(key);
          log('Comments/recommendations request failed; retry limit reached', {
            endpoint: new URL(String(input), location.href).pathname,
            retries,
            error: error?.name || 'Unknown error',
            timedOut,
            backoffMs: 30000,
          }, 'warn');
          throw error;
        }
      }

      retries += 1;
      log('Retrying comments/recommendations request', {
        endpoint: new URL(String(input), location.href).pathname,
        retry: retries,
        maxRetries,
        timedOut,
      }, 'warn');
      await new Promise((resolve) => setTimeout(resolve, retryDelays[retries - 1]));
    }
  }

  function installComponentRequestRecovery() {
    if (window.__enhancedYtComponentFetchWrapper ||
        typeof window.fetch !== 'function') {
      return;
    }

    const nativeFetch = window.fetch;
    const wrappedFetch = function enhancedComponentFetch(input, init) {
      const request = getRecoverableComponentRequest(input, init);
      if (!request || Date.now() < (state.componentRequestBackoff.get(request.key) || 0)) {
        return nativeFetch.call(this, input, init);
      }

      return fetchComponentRequestWithRetry(nativeFetch, this, input, init, request.key);
    };

    window.fetch = wrappedFetch;
    window.__enhancedYtComponentFetchWrapper = wrappedFetch;
    log('Installed comments/recommendations request recovery');
  }

  function scheduleVolumeSliderSnap(event) {
    if (!isEnabled('volume')) {
      return;
    }

    const sliderInPath = event.composedPath().some((target) =>
      target instanceof Element &&
      (target.matches('.ytp-volume-slider') || target.closest('.ytp-volume-slider'))
    );
    if (!sliderInPath) {
      return;
    }
    if ((event.type === 'pointermove' || event.type === 'mousemove') && event.buttons === 0) {
      return;
    }

    if (state.volumeSnapFrame !== null) {
      return;
    }

    state.volumeSnapFrame = requestAnimationFrame(() => {
      state.volumeSnapFrame = null;
      const slider = document.querySelector('.ytp-volume-slider');
      const sliderValue = slider?.querySelector('[aria-valuenow]') || slider;
      const rawSliderPercent = sliderValue?.getAttribute('aria-valuenow');
      const player = getPlayer();
      const sliderPercent = rawSliderPercent !== null && rawSliderPercent !== ''
        ? Number(rawSliderPercent)
        : NaN;
      const playerPercent = player && typeof player.getVolume === 'function'
        ? Number(player.getVolume())
        : NaN;
      const value = Number.isFinite(sliderPercent) ? sliderPercent : playerPercent;
      if (Number.isFinite(value)) {
        setVolumePercent(value);
      }
    });
  }

  function handleDoubleClick(event) {
    if (!isEnabled('disableDoubleClick')) {
      return;
    }

    const target = event.target;
    const videoArea = target instanceof Element ? target.closest('.html5-video-container') : null;
    const controls = target instanceof Element ? target.closest('.ytp-chrome-controls, .ytp-panel, .ytp-popup') : null;
    if (videoArea && !controls) {
      event.preventDefault();
      event.stopImmediatePropagation();
      log('Blocked double-click fullscreen behavior');
    }
  }

  function handleVolumeKey(event) {
    if (!isEnabled('volume') || isShortsPage()) {
      return;
    }

    if (event.key !== 'ArrowUp' && event.key !== 'ArrowDown') {
      return;
    }

    const video = getVideoElement();
    if (!video) {
      return;
    }

    event.preventDefault();
    event.stopImmediatePropagation();
    const currentPercent = video.muted
      ? 0
      : Math.round(clamp(video.volume, 0, 1) * 100);
    const updatedPercent = setVolumePercent(
      currentPercent + (event.key === 'ArrowUp' ? 5 : -5),
      'keyboard'
    );
    showVolumeIndicator(updatedPercent / 100);
  }

  function showVolumeIndicator(volume) {
    if (!state.volumeIndicator) {
      const indicator = document.createElement('div');
      indicator.className = 'enhanced-volume-indicator';
      indicator.setAttribute('aria-live', 'polite');
      document.body.appendChild(indicator);
      state.volumeIndicator = indicator;
    }

    const player = getPlayer() || getVideoElement();
    if (player) {
      const bounds = player.getBoundingClientRect();
      state.volumeIndicator.style.left = `${bounds.left + bounds.width / 2}px`;
      state.volumeIndicator.style.top = `${bounds.top + bounds.height / 2}px`;
    }

    const percent = Math.round(clamp(volume, 0, 1) * 100);
    state.volumeIndicator.textContent = `Volume ${percent}%`;
    state.volumeIndicator.classList.add('enhanced-volume-indicator-visible');

    if (state.volumeIndicatorTimer) {
      clearTimeout(state.volumeIndicatorTimer);
    }
    state.volumeIndicatorTimer = setTimeout(() => {
      state.volumeIndicator?.classList.remove('enhanced-volume-indicator-visible');
    }, 1200);
  }

  function isDigitKey(key) {
    return /^[0-9]$/.test(key);
  }

  function preventDigitSeek(event) {
    if (!isEnabled('digitSeek')) {
      return;
    }

    if (!isDigitKey(event.key) && !/^Numpad[0-9]$/.test(event.code)) {
      return;
    }

    if (event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) {
      event.stopImmediatePropagation();
      return;
    }

    let activeElement = document.activeElement;
    while (activeElement?.shadowRoot?.activeElement) {
      activeElement = activeElement.shadowRoot.activeElement;
    }

    const path = event.composedPath();
    const focusedTextEntry = activeElement instanceof HTMLElement &&
      (activeElement.isContentEditable ||
       activeElement.matches('input, textarea, select, [role="textbox"]') ||
       activeElement.closest('[contenteditable="true"], [role="textbox"]'));
    const eventTargetsTextEntry = path.some((target) =>
      target instanceof HTMLElement &&
      (target.isContentEditable ||
       target.matches('input, textarea, select, [role="textbox"]') ||
       target.closest('[contenteditable="true"], [role="textbox"]'))
    );
    if (focusedTextEntry || eventTargetsTextEntry) {
      return;
    }

    event.preventDefault();
    event.stopImmediatePropagation();
    log('Blocked digit-based video seek', {
      key: event.key,
      code: event.code,
    });
  }

  async function copyScreenshot() {
    if (!isEnabled('screenshot')) {
      return;
    }

    const video = getVideoElement();
    if (!video || !video.videoWidth || !video.videoHeight) {
      return;
    }

    const canvas = document.createElement('canvas');
    canvas.width = video.videoWidth;
    canvas.height = video.videoHeight;
    const context = canvas.getContext('2d');
    if (!context) {
      return;
    }

    context.drawImage(video, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
    if (!blob || !navigator.clipboard || !window.ClipboardItem) {
      return;
    }

    await navigator.clipboard.write([new ClipboardItem({ 'image/png': blob })]);
    log('Copied video screenshot to clipboard', {
      width: canvas.width,
      height: canvas.height,
      time: Number(video.currentTime.toFixed(2)),
    });
  }

  function addScreenshotButton() {
    const controls = document.querySelector('.ytp-right-controls');
    if (!controls) {
      return;
    }

    if (!isEnabled('screenshot')) {
      state.screenshotButton?.remove();
      state.screenshotButton = null;
    } else if (!state.screenshotButton || !state.screenshotButton.isConnected) {
      const button = document.createElement('button');
      button.className = 'ytp-button enhanced-screenshot-button';
      button.type = 'button';
      button.title = 'screenshot';
      button.setAttribute('aria-label', 'screenshot');
      const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
      icon.setAttribute('viewBox', '0 0 24 24');
      icon.setAttribute('aria-hidden', 'true');
      const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
      path.setAttribute('d', 'M9 3 7.5 5H5a2 2 0 0 0-2 2v10a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2.5L15 3H9Zm3 13.5A4.5 4.5 0 1 1 12 7a4.5 4.5 0 0 1 0 9.5Zm0-2A2.5 2.5 0 1 0 12 9a2.5 2.5 0 0 0 0 5.5Z');
      icon.appendChild(path);
      button.appendChild(icon);
      button.addEventListener('click', (event) => {
        event.stopPropagation();
        copyScreenshot().catch((error) => log('Failed to copy screenshot', error, 'error'));
      });
      controls.prepend(button);
      state.screenshotButton = button;
      log('Added screenshot button');
    }

    addPictureInPictureButton(controls);
  }

  function addPictureInPictureButton(controls) {
    if (!isEnabled('pip')) {
      state.pipButton?.remove();
      state.pipButton = null;
      return;
    }

    if (state.pipButton && state.pipButton.isConnected) {
      return;
    }

    const button = document.createElement('button');
    button.className = 'ytp-button enhanced-pip-button';
    button.type = 'button';
    button.title = 'Picture-in-Picture';
    button.setAttribute('aria-label', 'Picture-in-Picture');

    const icon = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    icon.setAttribute('viewBox', '0 0 24 24');
    icon.setAttribute('aria-hidden', 'true');
    const path = document.createElementNS('http://www.w3.org/2000/svg', 'path');
    path.setAttribute('d', 'M19 7h-8a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2h8a2 2 0 0 0 2-2V9a2 2 0 0 0-2-2Zm0 8h-8V9h8v6ZM5 5h14v1h2V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v12a2 2 0 0 0 2 2h5v-2H5V5Z');
    icon.appendChild(path);
    button.appendChild(icon);

    button.addEventListener('click', async (event) => {
      event.stopPropagation();
      const video = getVideoElement();
      if (!video) {
        return;
      }

      try {
        if (document.pictureInPictureElement === video) {
          await document.exitPictureInPicture();
          log('Exited browser Picture-in-Picture');
        } else if (document.pictureInPictureEnabled && video.requestPictureInPicture) {
          await video.requestPictureInPicture();
          log('Entered browser Picture-in-Picture');
        } else {
          throw new Error('Native Picture-in-Picture is unavailable for this video/browser.');
        }
      } catch (error) {
        log('Failed to toggle browser Picture-in-Picture', error, 'error');
      }
    });

    if (state.screenshotButton && state.screenshotButton.isConnected) {
      state.screenshotButton.after(button);
    } else {
      controls.prepend(button);
    }
    state.pipButton = button;
    log('Added Picture-in-Picture button');
  }

  function installBackgroundAutoplayGuard() {
    if (!window.HTMLVideoElement) {
      return;
    }

    if (HTMLVideoElement.prototype.play === window.__enhancedYtAutoplayWrapper) {
      return;
    }

    const originalPlay = HTMLVideoElement.prototype.play;
    if (typeof originalPlay !== 'function') {
      return;
    }

    state.autoplayGuardOriginalPlay = originalPlay;
    const enhancedPlay = function enhancedPlay() {
      const isWatchOrChannel = location.pathname === '/watch' ||
        location.pathname === '/channel' ||
        /^\/(v|clip|live)\//.test(location.pathname) ||
        /^\/@[^/]+\/live/.test(location.pathname);

      if (isEnabled('backgroundAutoplay') &&
          loadedInBackground &&
          isWatchOrChannel &&
          !isPlayerInMiniPlayer() &&
          !isPlaylistPage() &&
          !state.manualPlayAllowed &&
          !isPictureInPictureActive()) {
        this.pause();
        if (Date.now() - state.lastAutoplayBlockLogAt >= 5000) {
          state.lastAutoplayBlockLogAt = Date.now();
          log('Blocked autoplay in background-loaded tab', {
            videoId: getPlaybackIdentity(),
            path: location.pathname,
          }, 'warn');
        }
        return Promise.reject(new DOMException('Background autoplay blocked', 'NotAllowedError'));
      }

      return state.autoplayGuardOriginalPlay.call(this);
    };

    HTMLVideoElement.prototype.play = enhancedPlay;
    window.__enhancedYtAutoplayWrapper = enhancedPlay;
    window.__enhancedYtAutoplayPatched = true;
    log('Installed background autoplay guard', { loadedInBackground });
  }

  function bindVideo(video) {
    if (!video || state.lastVideo === video) {
      return;
    }

    state.lastVideo = video;
    state.autoLikeDone = false;
    state.lastLoggedVolume = null;
    state.lastLoggedQuality = null;
    const preservingRecovery = state.recoveryAwaitingProgress &&
      getPlaybackIdentity() === state.recoveryVideoId;
    if (!preservingRecovery) {
      state.recoveryInProgress = false;
      state.recoveryAwaitingProgress = false;
      state.recoveryTargetTime = null;
      state.recoveryVideoId = null;
      state.recoveryLastAttempt = 0;
      state.recoveryHasProgressed = false;
    }
    resetNetworkStallState(video);
    log('Bound video element', {
      videoId: getPlaybackIdentity(),
      duration: Number.isFinite(video.duration) ? Number(video.duration.toFixed(2)) : null,
      readyState: video.readyState,
    });

    bindVolumeEvents(video);
    applyVolumeRound(true);
    resetNetworkStallState(video);
    if (isEnabled('autoQuality')) {
      scheduleMaxQuality();
    }

    video.addEventListener('loadedmetadata', () => {
      log('Video metadata loaded', {
        videoId: getPlaybackIdentity(),
        duration: Number.isFinite(video.duration) ? Number(video.duration.toFixed(2)) : null,
        readyState: video.readyState,
      });
      if (!state.watchProgressSeeded) {
        resetWatchProgress(video, true);
      }
      applyVolumeRound(true);
      if (isEnabled('autoQuality')) {
        scheduleMaxQuality();
      }
      state.autoLikeDone = false;
      schedulePlaybackPositionRestore(video);
    });

    video.addEventListener('timeupdate', () => {
      if (!video.paused && !state.videoSeeking &&
          Number.isFinite(state.recoveryLastPosition) &&
          video.currentTime > state.recoveryLastPosition + 0.05) {
        state.recoveryHasProgressed = true;
      }
      trackWatchProgress();
      updateWatchedPercent(video);
      savePlaybackPosition(video);
    });

    video.addEventListener('durationchange', () => updateWatchedPercent(video));
    video.addEventListener('seeking', () => {
      log('Video seek started', {
        videoId: getPlaybackIdentity(),
        from: Number(video.currentTime.toFixed(2)),
      });
      state.videoSeeking = true;
      state.lastWatchedTime = video.currentTime;
      state.lastWatchTick = performance.now();
    });
    video.addEventListener('seeked', () => {
      state.videoSeeking = false;
      state.lastWatchedTime = video.currentTime;
      state.lastWatchTick = performance.now();
      log('Video seek completed', {
        videoId: getPlaybackIdentity(),
        time: Number(video.currentTime.toFixed(2)),
      });
      resetNetworkStallState(video);
      if (state.positionRestorePending) {
        schedulePlaybackPositionRestore(video);
      } else {
        finishPlaybackPositionRestore(video);
        savePlaybackPosition(video, null, true);
      }
    });
    video.addEventListener('pause', () => {
      log('Video paused', { time: Number(video.currentTime.toFixed(2)) });
      savePlaybackPosition(video, null, true);
    });
    video.addEventListener('playing', () => {
      log('Video playback started or resumed', {
        time: Number(video.currentTime.toFixed(2)),
        playbackRate: video.playbackRate,
      });
      resetNetworkStallState(video);
      schedulePlaybackPositionRestore(video);
      savePlaybackPosition(video, null, true);
    });
    video.addEventListener('ratechange', () => {
      log('Playback speed changed', { playbackRate: video.playbackRate });
      savePlaybackPosition(video, null, true);
    });
    video.addEventListener('waiting', () => {
      if (!video.paused && !isVideoAdShowing()) {
        state.recoveryStalledSince ||= performance.now();
        log('Video waiting for data', {
          time: Number(video.currentTime.toFixed(2)),
          readyState: video.readyState,
        }, 'warn');
      }
    });
    video.addEventListener('stalled', () => {
      if (!video.paused && !isVideoAdShowing()) {
        state.recoveryStalledSince ||= performance.now();
        log('Video network stalled event', {
          time: Number(video.currentTime.toFixed(2)),
          readyState: video.readyState,
        }, 'warn');
      }
    });
    video.addEventListener('canplay', () => {
      if (!state.recoveryInProgress) {
        resetNetworkStallState(video);
      }
    });

    if (video.readyState >= HTMLMediaElement.HAVE_METADATA && !state.watchProgressSeeded) {
      resetWatchProgress(video, true);
    }
    if (video.readyState >= HTMLMediaElement.HAVE_METADATA) {
      schedulePlaybackPositionRestore(video);
    }

  }

  function hideBrandingImage() {
    const css = `
      .enhanced-branding-hidden .ytp-branding-img,
      .enhanced-branding-hidden img.ytp-branding-img,
      .enhanced-branding-hidden .ytp-branding-img-container,
      .enhanced-branding-hidden [class*="branding-img"],
      .enhanced-branding-hidden .ytp-branding {
        display: none !important;
        visibility: hidden !important;
        opacity: 0 !important;
        pointer-events: none !important;
      }
      .enhanced-settings-button {
        width: 40px;
        height: 40px;
        margin: 0 8px;
        padding: 8px;
        border: 0;
        border-radius: 50%;
        background: transparent;
        color: var(--yt-spec-text-primary, #f1f1f1);
        cursor: pointer;
        display: inline-flex;
        align-items: center;
        justify-content: center;
        vertical-align: middle;
      }
      .enhanced-settings-button:hover,
      .enhanced-settings-button[aria-expanded="true"] {
        background: var(--yt-spec-10-percent-layer, rgba(255,255,255,.1));
      }
      .enhanced-settings-button svg {
        width: 24px;
        height: 24px;
        fill: currentColor;
      }
      .enhanced-settings-menu {
        display: none;
        position: fixed;
        z-index: 2147483647;
        width: min(390px, calc(100vw - 24px));
        max-height: min(75vh, 680px);
        overflow: auto;
        box-sizing: border-box;
        padding: 8px 0;
        border: 1px solid rgba(255,255,255,.08);
        border-radius: 12px;
        background: #212121;
        color: #f1f1f1;
        box-shadow: 0 4px 16px rgba(0,0,0,.4);
        font: 14px Roboto, Arial, sans-serif;
      }
      .enhanced-settings-menu.enhanced-settings-open {
        display: block;
      }
      .enhanced-settings-heading {
        padding: 12px 16px 10px;
        border-bottom: 1px solid rgba(255,255,255,.12);
        font-size: 16px;
        font-weight: 500;
      }
      .enhanced-settings-row {
        min-height: 56px;
        padding: 10px 16px;
        display: flex;
        align-items: center;
        gap: 16px;
      }
      .enhanced-settings-row:hover {
        background: rgba(255,255,255,.06);
      }
      .enhanced-settings-copy {
        flex: 1;
        min-width: 0;
      }
      .enhanced-settings-title {
        line-height: 20px;
        font-weight: 500;
      }
      .enhanced-settings-description {
        margin-top: 2px;
        color: #aaa;
        font-size: 12px;
        line-height: 16px;
      }
      .enhanced-setting-toggle {
        position: relative;
        width: 36px;
        min-width: 36px;
        height: 14px;
        padding: 0;
        border: 0;
        border-radius: 8px;
        background: #606060;
        cursor: pointer;
      }
      .enhanced-setting-toggle::after {
        content: "";
        position: absolute;
        top: -3px;
        left: 0;
        width: 20px;
        height: 20px;
        border-radius: 50%;
        background: #aaa;
        box-shadow: 0 1px 3px rgba(0,0,0,.5);
        transition: left 120ms ease, background 120ms ease;
      }
      .enhanced-setting-toggle.enhanced-setting-toggle-on {
        background: rgba(62,166,255,.45);
      }
      .enhanced-setting-toggle.enhanced-setting-toggle-on::after {
        left: 16px;
        background: #3ea6ff;
      }
      .enhanced-screenshot-button {
        width: 48px !important;
        min-width: 48px !important;
        height: 100% !important;
        box-sizing: border-box !important;
        padding: 0 !important;
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        vertical-align: middle !important;
      }
      .enhanced-screenshot-button svg {
        width: 24px;
        height: 24px;
        fill: currentColor;
        display: block;
        flex: 0 0 24px;
      }
      .enhanced-pip-button {
        width: 48px !important;
        min-width: 48px !important;
        height: 100% !important;
        padding: 0 !important;
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
      }
      .enhanced-pip-button svg {
        width: 24px;
        height: 24px;
        fill: currentColor;
        display: block;
      }
      .enhanced-volume-enabled .ytp-mute-button {
        width: max-content !important;
        min-width: 42px !important;
        max-width: none !important;
        height: 40px !important;
        flex: 0 0 auto !important;
        display: inline-flex !important;
        align-items: center !important;
        justify-content: center !important;
        transform: translateY(-8px) !important;
      }
      .enhanced-volume-enabled .ytp-mute-button svg {
        display: none !important;
      }
      .enhanced-volume-enabled .ytp-volume-area {
        flex: 0 0 auto !important;
        overflow: visible !important;
      }
      .enhanced-volume-enabled .ytp-mute-button .enhanced-volume-value {
        display: inline-flex !important;
        width: max-content !important;
        min-width: 42px !important;
        height: 100% !important;
        box-sizing: border-box !important;
        padding: 0 4px !important;
        color: #fff !important;
        -webkit-text-fill-color: #fff !important;
        align-items: center !important;
        justify-content: center !important;
        text-align: center;
        white-space: nowrap;
        vertical-align: middle;
      }
      .ytp-time-current,
      .ytp-time-separator,
      .ytp-time-duration {
        display: inline-block;
        transform: translateY(1px);
      }
      .enhanced-watched-percent-enabled .enhanced-watched-percent {
        display: inline-block;
        margin-left: 4px;
        font: inherit;
        line-height: inherit;
        color: inherit;
        white-space: nowrap;
        transform: translateY(1px);
      }
      .enhanced-volume-indicator {
        position: fixed;
        z-index: 2147483647;
        transform: translate(-50%, calc(-50% + 8px));
        padding: 8px 14px;
        border-radius: 3px;
        background: rgba(0, 0, 0, 0.55);
        color: #fff;
        font: 14px Arial, sans-serif;
        opacity: 0;
        pointer-events: none;
        transition: opacity 120ms ease, transform 120ms ease;
      }
      .enhanced-volume-indicator-visible {
        opacity: 1;
        transform: translate(-50%, -50%);
      }
    `;

    if (typeof GM_addStyle === 'function') {
      GM_addStyle(css);
      log('Installed branding-hiding and interface styles');
      log('Injected userscript styles with GM_addStyle');
      return;
    }

    const style = document.createElement('style');
    style.textContent = css;
    (document.head || document.documentElement).appendChild(style);
    log('Installed branding-hiding and interface styles');
    log('Injected userscript styles');
  }

  function scanForVideo() {
    const currentKey = getCurrentVideoKey();
    const video = getVideoElement();
    if (state.videoKey !== currentKey) {
      const previousKey = state.videoKey;
      state.videoKey = currentKey;
      log('Detected video or SPA navigation change', {
        from: previousKey,
        to: currentKey,
        videoId: getPlaybackIdentity(),
      });
      startPlaybackPositionSession(getPlaybackIdentity());
      state.qualityManuallySet = false;
      state.autoLikeDone = false;
      state.lastLoggedVolume = null;
      state.lastLoggedQuality = null;
      resetWatchProgress(
        video,
        !!video && video.readyState >= HTMLMediaElement.HAVE_METADATA
      );
      resetNetworkStallState(video);
      state.recoveryHasProgressed = false;
    }

    if (video) {
      bindVideo(video);
      updateVolumeDisplay(video);
      updateWatchedPercent(video);
    }
    addScreenshotButton();
    addSettingsButton();
    hideEnhancedBitrateOption();
  }

  function scheduleScan() {
    if (state.scanTimer !== null) {
      return;
    }

    state.scanTimer = setTimeout(() => {
      state.scanTimer = null;
      scanForVideo();
      installBackgroundAutoplayGuard();
    }, 250);
  }

  function isRelevantScanMutation(mutation) {
    const changedTarget = mutation.target instanceof Element
      ? mutation.target
      : mutation.target.parentElement;
    if (changedTarget?.closest(SCAN_MUTATION_TARGET_SELECTOR)) {
      return true;
    }

    for (const node of mutation.addedNodes) {
      if (node instanceof Element && node.matches(SCAN_MUTATION_ADDED_SELECTOR)) {
        return true;
      }
    }
    return false;
  }

  function startObserver() {
    if (state.observed) {
      return;
    }

    state.observed = true;
    scanForVideo();

    const observer = new MutationObserver((mutations) => {
      if (mutations.some(isRelevantScanMutation)) {
        scheduleScan();
      }
    });

    observer.observe(document.body || document.documentElement, {
      childList: true,
      subtree: true,
    });
    log('Started filtered YouTube DOM observer');

    document.addEventListener('yt-navigate-finish', () => {
      log('Received YouTube SPA navigation-finished event', { url: location.href });
      scheduleScan();
    });
    document.addEventListener('yt-page-data-updated', () => {
      log('Received YouTube page-data-updated event', { url: location.href });
      scheduleScan();
    });
    document.addEventListener('DOMContentLoaded', scheduleScan, { once: true });

    setInterval(() => {
      installBackgroundAutoplayGuard();
    }, 2000);
    setInterval(trackWatchProgress, 250);
    window.addEventListener('pagehide', () => {
      log('Page hiding; forcing playback-position save', {
        videoId: getPlaybackIdentity(),
      });
      savePlaybackPosition(getVideoElement(), null, true);
    });
  }

  installVolumeInterceptor();
  installBackgroundAutoplayGuard();
  installComponentRequestRecovery();
  hideBrandingImage();
  applySettings();
  startObserver();

  document.addEventListener('pointerdown', allowManualPlay, { capture: true, passive: true });
  document.addEventListener('click', allowManualPlay, { capture: true, passive: true });
  document.addEventListener('keydown', allowManualPlay, { capture: true, passive: true });
  document.addEventListener('click', recordManualQualitySelection, { capture: true });
  document.addEventListener('input', scheduleVolumeSliderSnap, { capture: true });
  document.addEventListener('pointerup', scheduleVolumeSliderSnap, { capture: true });
  document.addEventListener('mouseup', scheduleVolumeSliderSnap, { capture: true });
  document.addEventListener('pointermove', scheduleVolumeSliderSnap, { capture: true, passive: true });
  document.addEventListener('mousemove', scheduleVolumeSliderSnap, { capture: true, passive: true });
  document.addEventListener('dblclick', handleDoubleClick, { capture: true });
  document.addEventListener('keydown', handleVolumeKey, { capture: true });
  document.addEventListener('keydown', preventDigitSeek, { capture: true });
  window.addEventListener('keydown', handleSettingsKeyboard, { capture: true });
  window.addEventListener('keyup', handleSettingsKeyboard, { capture: true });
  document.addEventListener('pointerdown', (event) => {
    const path = event.composedPath();
    if (!path.includes(state.settingsButton) && !path.includes(state.settingsMenu)) {
      toggleSettingsMenu(false);
    }
  }, { capture: true });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') {
      toggleSettingsMenu(false);
    }
  }, { capture: true });
  window.addEventListener('resize', positionSettingsMenu);
  window.addEventListener('scroll', positionSettingsMenu, true);

  if (document.readyState === 'complete' || document.readyState === 'interactive') {
    scanForVideo();
  }

  window.addEventListener('load', () => {
    setTimeout(() => {
      scanForVideo();
      applyVolumeRound(true);
      scheduleMaxQuality();
    }, 400);
  });
})();
