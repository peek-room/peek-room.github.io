(() => {
  'use strict';

  // ==================== SFU (LIVEKIT) CONFIGURATION ====================
  // Cloudflare Worker'ı yayınladıktan sonra linkini buraya yaz (örn: 'https://peekroom-token.kullanici.workers.dev')
  // Boş bırakılırsa otomatik olarak P2P (PeerJS) yedek modunda çalışır.
  const LIVEKIT_TOKEN_ENDPOINT = 'https://peek-room.ahmetemin-codes.workers.dev';

  const PEER_PREFIX = 'peekroom-v1-';
  const ICE_SERVERS = [
    { urls: 'stun:stun.l.google.com:19302' },
    { urls: 'stun:stun1.l.google.com:19302' },
    { urls: 'stun:stun2.l.google.com:19302' },
    { urls: 'stun:stun.cloudflare.com:3478' }
  ];

  const QUALITY_PRESETS = PeekScreen.presets;
  let fastCodec = 'h264';
  PeekScreen.chooseCodec(navigator.mediaCapabilities, QUALITY_PRESETS['1080p60'])
    .then(codec => { fastCodec = codec; });

  function isSfuMode() {
    return Boolean(LIVEKIT_TOKEN_ENDPOINT && window.LivekitClient);
  }

  const AVATAR_COLORS = ['#6366f1', '#10b981', '#f59e0b', '#ec4899', '#06b6d4', '#8b5cf6', '#f97316'];

  // Persistent per-device ID so reconnecting from the same phone/PC replaces old ghost sessions
  function getDeviceClientId() {
    let cid = localStorage.getItem('peekroom_client_id');
    if (!cid) {
      cid = 'dev-' + Math.random().toString(36).slice(2, 10) + Date.now().toString(36);
      localStorage.setItem('peekroom_client_id', cid);
    }
    return cid;
  }

  // ==================== STATE ====================
  const state = {
    lkRoom: null,
    lkScreenTrack: null,
    lkScreenAudioEl: null,
    peer: null,
    myPeerId: null,
    clientId: getDeviceClientId(),
    myName: '',
    isHost: false,
    roomCode: '',
    roomPassword: '',
    hasPassword: false,
    manualLeave: false,
    reconnecting: false,
    heartbeatTimer: null,
    lastSeenMap: new Map(), // Host: peerId -> timestamp

    roomSettings: {
      locked: false,
      hostOnlyShare: false,
      allowGuestDraw: true
    },

    guestConnections: new Map(),
    hostConnection: null,

    participants: new Map(),
    chatHistory: [],
    replyingTo: null,

    // Media
    localScreenStream: null,
    localMicStream: null,
    micEnabled: false,
    pttActive: false,
    pttKey: null,
    activeSharerId: null,
    activeShareMeta: '',
    activeScreenCall: null,
    outgoingScreenCalls: new Map(),
    outgoingMicCalls: new Map(),
    incomingMicAudios: new Map(),

    // Live Stats (Ping / FPS) & Auto-hide controls
    statsTimer: null,
    pseudoFullscreen: false,
    controlsHideTimer: null,
    controlsHidden: false,

    // Drawing (Zero-freeze overlay canvas)
    drawMode: false,
    drawTool: 'pen',
    drawColor: '#ef4444',
    isPointerDown: false,
    lastNormPoint: null,
    lastSendTs: 0,
    penSegments: [],
    laserSegments: [],
    rafId: null,
    canvasDirty: false,

    // Notifications & UI
    soundEnabled: true,
    audioCtx: null,
    unreadCount: 0,
    sidebarOpen: true,
    activeSidebarTab: 'chat'
  };

  // ==================== DOM ELEMENTS ====================
  const el = {
    toastContainer: document.getElementById('toast-container'),
    lobbyView: document.getElementById('lobby-view'),
    roomView: document.getElementById('room-view'),

    tabCreate: document.getElementById('tab-create'),
    tabJoin: document.getElementById('tab-join'),
    createForm: document.getElementById('create-form'),
    joinForm: document.getElementById('join-form'),
    inviteBanner: document.getElementById('invite-banner'),
    lobbyError: document.getElementById('lobby-error'),

    createName: document.getElementById('create-name'),
    createRoomCode: document.getElementById('create-room-code'),
    createPassword: document.getElementById('create-password'),
    btnRegenCode: document.getElementById('btn-regen-code'),
    btnCreateSubmit: document.getElementById('btn-create-submit'),

    joinName: document.getElementById('join-name'),
    joinRoomCode: document.getElementById('join-room-code'),
    joinPassword: document.getElementById('join-password'),
    btnJoinSubmit: document.getElementById('btn-join-submit'),

    roomCodeDisplay: document.getElementById('room-code-display'),
    roomLockBadge: document.getElementById('room-lock-badge'),
    roomClosedBadge: document.getElementById('room-closed-badge'),
    pttBadge: document.getElementById('ptt-badge'),
    connectionDot: document.getElementById('connection-dot'),
    btnCopyLink: document.getElementById('btn-copy-link'),
    btnSoundToggle: document.getElementById('btn-sound-toggle'),
    btnToggleSidebar: document.getElementById('btn-toggle-sidebar'),
    participantCountBadge: document.getElementById('participant-count-badge'),
    unreadBadge: document.getElementById('unread-badge'),
    btnLeaveRoom: document.getElementById('btn-leave-room'),

    stageEmpty: document.getElementById('stage-empty'),
    stageVideoWrapper: document.getElementById('stage-video-wrapper'),
    screenVideo: document.getElementById('screen-video'),
    annotationCanvas: document.getElementById('annotation-canvas'),
    reactionsLayer: document.getElementById('reactions-layer'),
    reactionBar: document.getElementById('reaction-bar'),
    cinemaChatPopups: document.getElementById('cinema-chat-popups'),
    fsChatForm: document.getElementById('fs-chat-form'),
    fsChatInput: document.getElementById('fs-chat-input'),
    presenterName: document.getElementById('presenter-name'),
    streamMeta: document.getElementById('stream-meta'),
    netStatsPill: document.getElementById('net-stats-pill'),
    netStatsDot: document.getElementById('net-stats-dot'),
    netStatsText: document.getElementById('net-stats-text'),
    streamVolumeWrap: document.getElementById('stream-volume-wrap'),
    streamVolume: document.getElementById('stream-volume'),
    btnMuteStream: document.getElementById('btn-mute-stream'),
    btnPip: document.getElementById('btn-pip'),
    btnFullscreen: document.getElementById('btn-fullscreen'),
    btnEmptyShare: document.getElementById('btn-empty-share'),
    btnEmptyCopy: document.getElementById('btn-empty-copy'),

    drawToolbar: document.getElementById('draw-toolbar'),
    toolPen: document.getElementById('tool-pen'),
    toolLaser: document.getElementById('tool-laser'),
    colorSwatches: document.getElementById('color-swatches'),
    btnClearDraw: document.getElementById('btn-clear-draw'),

    btnMic: document.getElementById('btn-mic'),
    btnShareScreen: document.getElementById('btn-share-screen'),
    btnDrawToggle: document.getElementById('btn-draw-toggle'),
    qualitySelect: document.getElementById('quality-select'),
    systemAudioToggle: document.getElementById('system-audio-toggle'),

    roomSidebar: document.getElementById('room-sidebar'),
    sidebarTabChat: document.getElementById('sidebar-tab-chat'),
    sidebarTabPeople: document.getElementById('sidebar-tab-people'),
    chatTabBadge: document.getElementById('chat-tab-badge'),
    peopleTabCount: document.getElementById('people-tab-count'),
    panelChat: document.getElementById('panel-chat'),
    panelPeople: document.getElementById('panel-people'),
    hostControls: document.getElementById('host-controls'),
    optLockRoom: document.getElementById('opt-lock-room'),
    optHostOnlyShare: document.getElementById('opt-host-only-share'),
    optAllowGuestDraw: document.getElementById('opt-allow-guest-draw'),
    chatMessages: document.getElementById('chat-messages'),
    replyPreview: document.getElementById('reply-preview'),
    replyPreviewAuthor: document.getElementById('reply-preview-author'),
    replyPreviewText: document.getElementById('reply-preview-text'),
    btnCancelReply: document.getElementById('btn-cancel-reply'),
    emojiPicker: document.getElementById('emoji-picker'),
    btnEmojiToggle: document.getElementById('btn-emoji-toggle'),
    chatForm: document.getElementById('chat-form'),
    chatInput: document.getElementById('chat-input'),
    participantsList: document.getElementById('participants-list'),
    remoteAudios: document.getElementById('remote-audios')
  };

  const drawCtx = el.annotationCanvas.getContext('2d');

  // ==================== NOTIFICATION SOUNDS (WEB AUDIO API) ====================
  function playNotificationSound(type = 'message') {
    if (!state.soundEnabled) return;
    try {
      const AudioCtx = window.AudioContext || window.webkitAudioContext;
      if (!AudioCtx) return;
      if (!state.audioCtx) state.audioCtx = new AudioCtx();
      if (state.audioCtx.state === 'suspended') {
        state.audioCtx.resume().catch(() => {});
      }

      const ctx = state.audioCtx;
      const now = ctx.currentTime;
      const osc = ctx.createOscillator();
      const gain = ctx.createGain();

      osc.connect(gain);
      gain.connect(ctx.destination);

      if (type === 'message') {
        osc.type = 'sine';
        osc.frequency.setValueAtTime(660, now);
        osc.frequency.setValueAtTime(880, now + 0.08);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.exponentialRampToValueAtTime(0.11, now + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.24);
        osc.start(now);
        osc.stop(now + 0.26);
      } else if (type === 'join') {
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(523.25, now);
        osc.frequency.setValueAtTime(659.25, now + 0.09);
        gain.gain.setValueAtTime(0.001, now);
        gain.gain.exponentialRampToValueAtTime(0.08, now + 0.02);
        gain.gain.exponentialRampToValueAtTime(0.001, now + 0.22);
        osc.start(now);
        osc.stop(now + 0.24);
      }
    } catch {
      // Ignore autoplay errors
    }
  }

  // ==================== HELPERS ====================
  function refreshIcons() {
    if (window.lucide) window.lucide.createIcons();
  }

  function generateRoomCode() {
    const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
    let part1 = '';
    let part2 = '';
    for (let i = 0; i < 3; i++) {
      part1 += chars[Math.floor(Math.random() * chars.length)];
      part2 += chars[Math.floor(Math.random() * chars.length)];
    }
    return `${part1}-${part2}`;
  }

  function normalizeRoomCode(code) {
    return code.trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  }

  function getHostPeerId(roomCode) {
    return PEER_PREFIX + roomCode.replace(/-/g, '').toLowerCase();
  }

  function pickColor(str) {
    let hash = 0;
    for (let i = 0; i < str.length; i++) {
      hash = str.charCodeAt(i) + ((hash << 5) - hash);
    }
    return AVATAR_COLORS[Math.abs(hash) % AVATAR_COLORS.length];
  }

  function getInitials(name) {
    const parts = name.trim().split(/\s+/);
    if (parts.length >= 2) return (parts[0][0] + parts[1][0]).toUpperCase();
    return name.slice(0, 2).toUpperCase();
  }

  function formatTime(ts) {
    return new Date(ts).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  }

  function showToast(message, type = 'info') {
    const toast = document.createElement('div');
    toast.className = `toast ${type}`;
    toast.textContent = message;
    el.toastContainer.appendChild(toast);
    setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(-6px)';
      toast.style.transition = 'all 0.2s ease';
      setTimeout(() => toast.remove(), 220);
    }, 3200);
    return toast;
  }

  function showLobbyError(msg) {
    if (!msg) {
      el.lobbyError.classList.add('hidden');
      el.lobbyError.textContent = '';
      return;
    }
    el.lobbyError.textContent = msg;
    el.lobbyError.classList.remove('hidden');
  }

  function setLobbyLoading(loading) {
    el.btnCreateSubmit.disabled = loading;
    el.btnJoinSubmit.disabled = loading;
    el.btnCreateSubmit.querySelector('span').textContent = loading ? 'Oda kuruluyor...' : 'Odayı Başlat';
    el.btnJoinSubmit.querySelector('span').textContent = loading ? 'Bağlanılıyor...' : 'Odaya Katıl';
  }

  function getInviteUrl() {
    const url = new URL(window.location.href);
    url.search = '';
    url.hash = '';
    url.searchParams.set('room', state.roomCode);
    return url.toString();
  }

  async function copyInviteLink() {
    const link = getInviteUrl();
    try {
      await navigator.clipboard.writeText(link);
      showToast('Davet linki panoya kopyalandı!', 'success');
    } catch {
      window.prompt('Davet linkini kopyalayın:', link);
    }
  }

  function canShareScreen() {
    return state.isHost || !state.roomSettings.hostOnlyShare;
  }

  function canDraw() {
    return state.isHost || state.roomSettings.allowGuestDraw;
  }

  function isTypingInField(target) {
    if (!target) return false;
    const tag = target.tagName;
    return tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || target.isContentEditable;
  }

  // ==================== AUTO-HIDE VIDEO OVERLAY CONTROLS ====================
  function showStageControls(autoHide = true) {
    state.controlsHidden = false;
    el.stageVideoWrapper.classList.remove('controls-hidden');
    clearTimeout(state.controlsHideTimer);
    if (autoHide) {
      state.controlsHideTimer = setTimeout(() => {
        // Keep controls visible while user is typing in fullscreen chat or actively drawing
        if (document.activeElement === el.fsChatInput || state.drawMode) return;
        hideStageControls();
      }, 3500);
    }
  }

  function hideStageControls() {
    if (document.activeElement === el.fsChatInput || state.drawMode) return;
    clearTimeout(state.controlsHideTimer);
    state.controlsHidden = true;
    el.stageVideoWrapper.classList.add('controls-hidden');
  }

  // ==================== MOBILE-FRIENDLY FULLSCREEN ====================
  function isCurrentlyFullscreen() {
    return Boolean(
      document.fullscreenElement ||
      document.webkitFullscreenElement ||
      state.pseudoFullscreen
    );
  }

  function updateFullscreenIcon() {
    const active = isCurrentlyFullscreen();
    el.btnFullscreen.innerHTML = active
      ? '<i data-lucide="minimize"></i>'
      : '<i data-lucide="maximize"></i>';
    refreshIcons();
  }

  async function toggleFullscreen() {
    if (el.stageVideoWrapper.classList.contains('hidden')) return;

    // Exit fullscreen if active
    if (state.pseudoFullscreen) {
      state.pseudoFullscreen = false;
      el.stageVideoWrapper.classList.remove('pseudo-fullscreen');
      screen.orientation?.unlock?.();
      state.canvasDirty = true;
      updateFullscreenIcon();
      return;
    }

    if (document.fullscreenElement || document.webkitFullscreenElement) {
      try {
        if (document.exitFullscreen) await document.exitFullscreen();
        else if (document.webkitExitFullscreen) await document.webkitExitFullscreen();
      } catch {}
      screen.orientation?.unlock?.();
      updateFullscreenIcon();
      return;
    }

    // On iOS (iPhone/iPad — Chrome, Safari, Edge all use WebKit), skip native fullscreen
    // so Apple's native video player never hijacks the screen and hides chat + emoji reactions.
    const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);

    const wrapper = el.stageVideoWrapper;
    if (!isIOS) {
      const reqFs = wrapper.requestFullscreen || wrapper.webkitRequestFullscreen || wrapper.mozRequestFullScreen || wrapper.msRequestFullscreen;
      if (reqFs) {
        try {
          await Promise.race([
            Promise.resolve(reqFs.call(wrapper)).catch(() => {}),
            new Promise((r) => setTimeout(r, 250))
          ]);
          if (document.fullscreenElement || document.webkitFullscreenElement) {
            screen.orientation?.lock?.('landscape').catch(() => {});
            state.canvasDirty = true;
            updateFullscreenIcon();
            return;
          }
        } catch {
          // Fall through to CSS pseudo-fullscreen
        }
      }
    }

    // Guaranteed CSS 100dvh Pseudo-Fullscreen (used on iOS & any browser where native FS doesn't engage)
    state.pseudoFullscreen = true;
    wrapper.classList.add('pseudo-fullscreen');
    state.canvasDirty = true;
    updateFullscreenIcon();
  }

  // ==================== FLOATING EMOJI REACTIONS ====================
  function spawnFloatingReaction(emoji, senderName) {
    if (el.stageVideoWrapper.classList.contains('hidden')) return;
    const item = document.createElement('div');
    item.className = 'floating-reaction';
    const leftPct = 15 + Math.random() * 70;
    item.style.left = `${leftPct}%`;

    const em = document.createElement('span');
    em.className = 'floating-reaction-emoji';
    em.textContent = emoji;

    const name = document.createElement('span');
    name.className = 'floating-reaction-name';
    name.textContent = senderName;

    item.appendChild(em);
    item.appendChild(name);
    el.reactionsLayer.appendChild(item);

    setTimeout(() => item.remove(), 2450);
  }

  function sendReaction(emoji) {
    spawnFloatingReaction(emoji, state.myName);
    sendControlMessage({ type: 'reaction', emoji, senderName: state.myName });
  }

  // ==================== LIVE CONNECTION STATS (PING / FPS) ====================
  let statsMeter, statsToast, publisherStats;
  function startStatsMonitor(isLocalPreview, adapt) {
    stopStatsMonitor();
    el.netStatsPill.classList.remove('hidden');
    const meter = statsMeter = PeekScreen.createMeter(el.screenVideo, !isLocalPreview);
    let busy = false;
    const poll = async () => {
      if (busy) return;
      busy = true;
      let report;
      try {
        const track = state.lkScreenTrack;
        const call = isLocalPreview ? state.outgoingScreenCalls.values().next().value : state.activeScreenCall;
        if (track) report = await track.getRTCStatsReport();
        else if (call?.peerConnection) report = await call.peerConnection.getStats();
      } catch { /* Playback counters are independent of WebRTC availability. */ }
      finally { busy = false; }
      if (statsMeter !== meter) return;
      const sample = meter.sample(report);
      const { fps, ping, detail, fallback, capture, encoded, limitation } = sample;
      const alone = isLocalPreview && (state.lkRoom
        ? state.lkRoom.remoteParticipants.size === 0
        : state.participants.size <= 1);
      if (alone) {
        el.netStatsText.textContent = Number.isFinite(capture)
          ? 'Önizleme • Yakalama ' + Math.round(capture) + ' FPS'
          : 'Yerel Önizleme';
        el.netStatsPill.title = 'Odada yalnızsın. ' + detail;
        el.netStatsDot.className = 'net-dot';
        return;
      }
      if (isLocalPreview && state.lkRoom && Number.isFinite(fps)) {
        adapt?.(sample);
        // Only transient frame counters, sent to current room participants.
        const bytes = new TextEncoder().encode(JSON.stringify({
          type: 'stream_rates', capture, encoded, fps, limitation
        }));
        state.lkRoom.localParticipant.publishData(bytes, { reliable: false }).catch(() => {});
      }
      const rate = fps == null ? '-- FPS' : fps + ' FPS' + (fallback ? ' (alım)' : '');
      const delay = ping != null ? ping + ' ms' : (state.lkRoom ? 'SFU' : '-- ms');
      el.netStatsText.textContent = !report && isLocalPreview ? 'Yerel Önizleme' : rate + ' • ' + delay;
      el.netStatsPill.title = !isLocalPreview && publisherStats && performance.now() - publisherStats.time < 6000
        ? detail + ' • ' + publisherStats.text : detail;
      const bad = ping >= 180 || (fps != null && fps < 12);
      const warn = ping >= 80 || (fps != null && fps < 22);
      el.netStatsDot.className = 'net-dot ' + (bad ? 'bad' : warn ? 'warn' : 'good');
    };
    poll();
    state.statsTimer = setInterval(poll, 2000);
  }

  function stopStatsMonitor() {
    publisherStats = null;
    statsToast?.remove();
    statsToast = null;
    statsMeter?.stop();
    statsMeter = null;
    clearInterval(state.statsTimer);
    state.statsTimer = null;
    el.netStatsPill.classList.add('hidden');
  }

  // ==================== CINEMA MODE BOTTOM-LEFT POPUPS ====================
  function showCinemaChatPopup(msg) {
    if (el.stageVideoWrapper.classList.contains('hidden')) return;

    const popup = document.createElement('div');
    popup.className = 'cinema-popup';

    const author = document.createElement('span');
    author.className = 'cinema-popup-author';
    author.style.color = msg.color || '#a5b4fc';
    author.textContent = msg.senderId === state.myPeerId ? 'Sen:' : `${msg.senderName}:`;

    const text = document.createElement('span');
    text.textContent = msg.text;

    popup.appendChild(author);
    popup.appendChild(text);
    el.cinemaChatPopups.appendChild(popup);

    while (el.cinemaChatPopups.children.length > 3) {
      el.cinemaChatPopups.firstElementChild.remove();
    }

    setTimeout(() => {
      popup.classList.add('fade-out');
      setTimeout(() => popup.remove(), 380);
    }, 4500);
  }

  // ==================== ZERO-FREEZE OVERLAY ANNOTATION ENGINE ====================
  function getVideoRenderRect() {
    const wrapW = el.annotationCanvas.clientWidth;
    const wrapH = el.annotationCanvas.clientHeight;
    const vidW = el.screenVideo.videoWidth || wrapW;
    const vidH = el.screenVideo.videoHeight || wrapH;

    if (!wrapW || !wrapH || !vidW || !vidH) {
      return { x: 0, y: 0, w: wrapW || 1, h: wrapH || 1 };
    }

    const scale = Math.min(wrapW / vidW, wrapH / vidH);
    const drawW = vidW * scale;
    const drawH = vidH * scale;
    return { x: (wrapW - drawW) / 2, y: (wrapH - drawH) / 2, w: drawW, h: drawH };
  }

  function syncCanvasSize() {
    const rect = el.stageVideoWrapper.getBoundingClientRect();
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const targetW = Math.max(1, Math.round(rect.width * dpr));
    const targetH = Math.max(1, Math.round(rect.height * dpr));
    if (el.annotationCanvas.width !== targetW || el.annotationCanvas.height !== targetH) {
      el.annotationCanvas.width = targetW;
      el.annotationCanvas.height = targetH;
      drawCtx.setTransform(dpr, 0, 0, dpr, 0, 0);
      state.canvasDirty = true;
    }
  }

  function startAnnotationRenderLoop() {
    if (state.rafId) return;
    const loop = () => {
      const now = performance.now();
      if (state.laserSegments.length > 0) {
        state.laserSegments = state.laserSegments.filter((s) => now - s.ts < 1400);
        state.canvasDirty = true;
      }

      if (state.canvasDirty) {
        renderAnnotations(now);
        state.canvasDirty = false;
      }

      if (!el.stageVideoWrapper.classList.contains('hidden')) {
        state.rafId = requestAnimationFrame(loop);
      } else {
        state.rafId = null;
      }
    };
    state.rafId = requestAnimationFrame(loop);
  }

  function stopAnnotationRenderLoop() {
    if (state.rafId) {
      cancelAnimationFrame(state.rafId);
      state.rafId = null;
    }
  }

  function renderAnnotations(now) {
    syncCanvasSize();
    const cw = el.annotationCanvas.clientWidth;
    const ch = el.annotationCanvas.clientHeight;
    drawCtx.clearRect(0, 0, cw, ch);

    if (state.penSegments.length === 0 && state.laserSegments.length === 0) return;

    const vRect = getVideoRenderRect();
    drawCtx.lineCap = 'round';
    drawCtx.lineJoin = 'round';

    for (const seg of state.penSegments) {
      drawCtx.globalAlpha = 1;
      drawCtx.strokeStyle = seg.color;
      drawCtx.lineWidth = seg.width;
      drawCtx.beginPath();
      drawCtx.moveTo(vRect.x + seg.x1 * vRect.w, vRect.y + seg.y1 * vRect.h);
      drawCtx.lineTo(vRect.x + seg.x2 * vRect.w, vRect.y + seg.y2 * vRect.h);
      drawCtx.stroke();
    }

    for (const seg of state.laserSegments) {
      const alpha = Math.max(0, 1 - (now - seg.ts) / 1400);
      drawCtx.globalAlpha = alpha;
      drawCtx.strokeStyle = seg.color;
      drawCtx.lineWidth = seg.width + 2;
      drawCtx.shadowColor = seg.color;
      drawCtx.shadowBlur = 10;
      drawCtx.beginPath();
      drawCtx.moveTo(vRect.x + seg.x1 * vRect.w, vRect.y + seg.y1 * vRect.h);
      drawCtx.lineTo(vRect.x + seg.x2 * vRect.w, vRect.y + seg.y2 * vRect.h);
      drawCtx.stroke();
    }

    drawCtx.shadowBlur = 0;
    drawCtx.globalAlpha = 1;
  }

  function addAnnotationSegment(seg) {
    if (seg.tool === 'laser') {
      state.laserSegments.push({ ...seg, ts: performance.now() });
      if (state.laserSegments.length > 400) state.laserSegments.shift();
    } else {
      state.penSegments.push(seg);
      if (state.penSegments.length > 3000) state.penSegments.shift();
    }
    state.canvasDirty = true;
  }

  function clearAnnotations(broadcast = false) {
    state.penSegments = [];
    state.laserSegments = [];
    state.canvasDirty = true;
    if (broadcast) sendControlMessage({ type: 'draw_clear' });
  }

  function pointerToNormalized(e) {
    const rect = el.annotationCanvas.getBoundingClientRect();
    const px = e.clientX - rect.left;
    const py = e.clientY - rect.top;
    const vRect = getVideoRenderRect();
    return {
      x: Math.min(1, Math.max(0, (px - vRect.x) / vRect.w)),
      y: Math.min(1, Math.max(0, (py - vRect.y) / vRect.h))
    };
  }

  function setDrawMode(enabled) {
    if (enabled && !canDraw()) {
      showToast('Oda sahibi katılımcıların çizim yapmasını kapattı.', 'error');
      return;
    }
    if (enabled && el.stageVideoWrapper.classList.contains('hidden')) {
      showToast('Çizim yapmak için önce bir ekran paylaşımı aktif olmalı.', 'info');
      return;
    }
    state.drawMode = enabled;
    el.annotationCanvas.classList.toggle('drawing-active', enabled);
    el.drawToolbar.classList.toggle('hidden', !enabled);
    updateControlButtons();
  }

  // ==================== LOBBY INIT ====================
  function switchLobbyTab(tab) {
    showLobbyError('');
    if (tab === 'create') {
      el.tabCreate.classList.add('active');
      el.tabCreate.setAttribute('aria-selected', 'true');
      el.tabJoin.classList.remove('active');
      el.tabJoin.setAttribute('aria-selected', 'false');
      el.createForm.classList.remove('hidden');
      el.joinForm.classList.add('hidden');
    } else {
      el.tabJoin.classList.add('active');
      el.tabJoin.setAttribute('aria-selected', 'true');
      el.tabCreate.classList.remove('active');
      el.tabCreate.setAttribute('aria-selected', 'false');
      el.joinForm.classList.remove('hidden');
      el.createForm.classList.add('hidden');
    }
  }

  function initFromUrl() {
    el.createRoomCode.value = generateRoomCode();
    const savedName = localStorage.getItem('peekroom_name');
    if (savedName) {
      el.createName.value = savedName;
      el.joinName.value = savedName;
    }

    const params = new URLSearchParams(window.location.search);
    const roomParam = params.get('room');
    const requested = normalizeRoomCode(roomParam || '');
    if (roomParam && !requested) return;
    const saved = PeekGate.savedRoom(requested);
    const code = requested || (saved?.session && isSfuMode() ? saved.roomCode : '');
    if (!code) return;
    el.joinRoomCode.value = code;
    el.inviteBanner.classList.remove('hidden');
    switchLobbyTab('join');
    if (!saved) {
      el.joinName.focus();
      return;
    }
    el.joinName.value = saved.name;
    if (saved.session && isSfuMode()) {
      connectLiveKitRoom(saved.name, saved.roomCode, '', false, saved.session);
    } else if (!saved.hasPassword && !saved.session && !isSfuMode()) {
      joinGuestRoom(saved.name, saved.roomCode, '', false);
    }
  }

  // ==================== PEERJS CREATION ====================
  function createPeerInstance(customId) {
    return new Promise((resolve, reject) => {
      if (typeof Peer === 'undefined') {
        reject(new Error('PeerJS kütüphanesi yüklenemedi. İnternet bağlantınızı kontrol edin.'));
        return;
      }

      const config = { debug: 1, config: { iceServers: ICE_SERVERS } };
      const peer = customId ? new Peer(customId, config) : new Peer(config);
      let settled = false;

      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          peer.destroy();
          reject(new Error('Sinyal sunucusuna bağlanırken zaman aşımı oluştu.'));
        }
      }, 15000);

      peer.on('open', (id) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve({ peer, id });
        }
      });

      peer.on('error', (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          if (err.type === 'unavailable-id') {
            reject(new Error('Bu oda kodu şu anda kullanımda. Farklı bir kod deneyin veya odaya katılın.'));
          } else if (err.type === 'peer-unavailable') {
            reject(new Error('Oda bulunamadı. Oda kodunu kontrol edin veya oda sahibinin odayı başlattığından emin olun.'));
          } else {
            reject(new Error(`Bağlantı hatası: ${err.message || err.type}`));
          }
        } else if (err.type === 'peer-unavailable') {
          showToast('Hedef katılımcıya ulaşılamadı.', 'error');
        }
      });
    });
  }

  function sendControlMessage(payload) {
    if (state.lkRoom) {
      sendSfuData(payload);
      return;
    }
    if (state.isHost) {
      broadcastFromHost(payload);
    } else if (state.hostConnection && state.hostConnection.open) {
      state.hostConnection.send(payload);
    }
  }

  // ==================== LIVEKIT SFU ENGINE ====================
  let gate = null;
  let awaySince = 0, pendingResume = null, resumeTimer, retryCount = 0;
  let connecting = false, hostIdentity = null;

  function retryResume() {
    clearTimeout(resumeTimer);
    if (!pendingResume || connecting || state.lkRoom || state.manualLeave ||
        document.hidden || !navigator.onLine) return;
    const saved = pendingResume;
    pendingResume = null;
    if (PeekGate.savedRoom(saved.roomCode)?.session !== saved.session) return;
    connectLiveKitRoom(saved.name, saved.roomCode, '', false, saved.session);
  }

  function scheduleResume(saved) {
    if (!saved?.session || saved.isHost || retryCount >= 4) return;
    pendingResume = saved;
    clearTimeout(resumeTimer);
    resumeTimer = setTimeout(retryResume, 1000 * 2 ** retryCount++);
  }

  function notifyReturn() {
    if (!state.isHost && hostIdentity && state.lkRoom?.state === 'connected') {
      sendSfuData({ type: 'guest_return' }, [hostIdentity]);
    }
  }

  function presenceNotice(p, action, sound = false) {
    const message = (p.name || 'Katılımcı') + ' ' + action;
    const time = new Date().toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
    addSystemMessage(time + ' • ' + message);
    if (isCurrentlyFullscreen()) showCinemaChatPopup({ senderName: 'Oda', text: message });
    else showToast(message, 'info');
    if (sound) playNotificationSound('join');
    if (state.isHost && (!state.sidebarOpen || state.activeSidebarTab !== 'chat')) {
      state.unreadCount++;
      updateUnreadBadges();
    }
  }

  function sendSfuData(payload, destinationIdentities) {
    if (!state.lkRoom || !state.lkRoom.localParticipant) return;
    try {
      const bytes = new TextEncoder().encode(JSON.stringify(payload));
      const opts = { reliable: true };
      if (Array.isArray(destinationIdentities) && destinationIdentities.length > 0) {
        opts.destinationIdentities = destinationIdentities;
      }
      state.lkRoom.localParticipant.publishData(bytes, opts).catch(() => {});
    } catch {}
  }

  function parseLkMeta(p) {
    try { return JSON.parse(p.metadata || '{}'); } catch { return {}; }
  }

  function syncLiveKitParticipants() {
    if (!state.lkRoom) return;
    const { Track } = window.LivekitClient;
    state.participants.clear();

    const addP = (p) => {
      const meta = parseLkMeta(p);
      const isHost = Boolean(meta.isHost);
      const isSharing = Boolean(p.getTrackPublication(Track.Source.ScreenShare)?.track || p.isScreenShareEnabled);
      state.participants.set(p.identity, {
        id: p.identity,
        clientId: p.identity,
        name: p.name || 'Katılımcı',
        isHost,
        micOn: Boolean(p.isMicrophoneEnabled),
        isSharing,
        color: pickColor((p.name || 'K') + p.identity)
      });
    };

    addP(state.lkRoom.localParticipant);
    for (const p of state.lkRoom.remoteParticipants.values()) addP(p);
    renderParticipants();
  }

  async function connectLiveKitRoom(name, roomCode, password, isHost, session) {
    if (connecting || state.lkRoom) return;
    connecting = true;
    clearTimeout(resumeTimer);
    pendingResume = null;
    if (!session) retryCount = 0;
    setLobbyLoading(true);
    showLobbyError('');
    state.manualLeave = false;
    try {
      const tokenData = await PeekGate.request(LIVEKIT_TOKEN_ENDPOINT, {
        action: session ? 'resume' : isHost ? 'create' : 'join',
        roomCode, name, password, session, clientId: state.clientId
      });
      if (!tokenData.session || !tokenData.token || !tokenData.hostId) {
        throw new Error('Oda servisini güncelleyin.');
      }
      isHost = tokenData.isHost;
      hostIdentity = tokenData.hostId;
      gate = PeekGate.open(LIVEKIT_TOKEN_ENDPOINT, roomCode, tokenData);
      el.createPassword.value = el.joinPassword.value = '';

      const { Room, RoomEvent, Track, AudioPresets } = window.LivekitClient;
      const micAudioPreset = (AudioPresets && AudioPresets.music) || { maxBitrate: 48_000 };
      const room = new Room({
        adaptiveStream: false,
        dynacast: true,
        audioCaptureDefaults: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        },
        publishDefaults: {
          audioPreset: micAudioPreset,
          dtx: false,
          red: true
        }
      });

      state.lkRoom = room;
      state.myPeerId = tokenData.identity || state.clientId;
      state.myName = name;
      state.isHost = isHost;
      state.roomCode = roomCode;
      state.roomPassword = '';
      state.hasPassword = tokenData.hasPassword;
      state.roomSettings = tokenData.settings;

      const seen = new Set();
      const announced = new Map();
      function arrived(p, returned = false) {
        if (room !== state.lkRoom || !p) return;
        syncLiveKitParticipants();
        const previous = announced.get(p.identity);
        if (previous && previous.sid === p.sid &&
            (!returned || Date.now() - previous.time < 1500)) return;
        const again = returned || seen.has(p.identity);
        seen.add(p.identity);
        announced.set(p.identity, { sid: p.sid, time: Date.now() });
        presenceNotice(p, again ? 'odaya geri döndü.' : 'odaya katıldı.', true);
      }
      room.on(RoomEvent.ParticipantConnected, p => arrived(p));

      room.on(RoomEvent.ParticipantDisconnected, (p) => {
        const current = room.remoteParticipants.get(p.identity);
        if (room !== state.lkRoom || (current && current.sid !== p.sid)) return;
        announced.delete(p.identity);
        removeRemoteMicAudio(p.identity);
        syncLiveKitParticipants();
        presenceNotice(p, 'odadan ayrıldı.');
      });

      room.on(RoomEvent.TrackMuted, () => syncLiveKitParticipants());
      room.on(RoomEvent.TrackUnmuted, () => syncLiveKitParticipants());
      room.on(RoomEvent.LocalTrackPublished, () => syncLiveKitParticipants());
      room.on(RoomEvent.LocalTrackUnpublished, () => syncLiveKitParticipants());

      room.on(RoomEvent.TrackSubscribed, (track, publication, participant) => {
        if (state.lkRoom !== room) return;
        if (publication.source === Track.Source.ScreenShare && track.kind === Track.Kind.Video) {
          if (state.roomSettings.hostOnlyShare && participant.identity !== tokenData.hostId) return;
          state.lkScreenTrack = track;
          state.activeSharerId = participant.identity;
          showStageVideo(new MediaStream([track.mediaStreamTrack]), participant.name || 'Katılımcı', 'SFU', false);
          syncLiveKitParticipants();
        } else if (publication.source === Track.Source.ScreenShareAudio && track.kind === Track.Kind.Audio) {
          if (state.lkScreenAudioEl) {
            state.lkScreenAudioEl.remove();
            state.lkScreenAudioEl = null;
          }
          const audioEl = track.attach();
          audioEl.playsInline = true;
          const vol = parseFloat(el.streamVolume.value);
          audioEl.volume = Number.isFinite(vol) ? vol : 1;
          audioEl.muted = vol === 0;
          el.remoteAudios.appendChild(audioEl);
          state.lkScreenAudioEl = audioEl;
          if (state.lkRoom) state.lkRoom.startAudio().catch(() => {});
          audioEl.play().catch(() => {
            armMobileAudioUnlock();
          });
        } else if (publication.source === Track.Source.Microphone && track.kind === Track.Kind.Audio) {
          attachRemoteMicAudio(participant.identity, new MediaStream([track.mediaStreamTrack]));
          syncLiveKitParticipants();
        }
      });

      room.on(RoomEvent.TrackUnsubscribed, (track, publication, participant) => {
        if (state.lkRoom !== room) return;
        if (publication.source === Track.Source.ScreenShare) {
          if (state.activeSharerId === participant.identity) {
            state.lkScreenTrack = null;
            state.activeSharerId = null;
            clearStageVideo();
          }
          syncLiveKitParticipants();
        } else if (publication.source === Track.Source.ScreenShareAudio) {
          if (state.lkScreenAudioEl) {
            state.lkScreenAudioEl.remove();
            state.lkScreenAudioEl = null;
          }
        } else if (publication.source === Track.Source.Microphone) {
          removeRemoteMicAudio(participant.identity);
          syncLiveKitParticipants();
        }
      });

      room.on(RoomEvent.Reconnecting, () => {
        el.connectionDot.classList.remove('online');
        showToast('SFU bağlantısı yenileniyor...', 'info');
      });

      room.on(RoomEvent.Reconnected, () => {
        if (state.lkRoom !== room) return;
        el.connectionDot.classList.add('online');
        showToast('Odaya yeniden bağlanıldı!', 'success');
        syncLiveKitParticipants();
        notifyReturn();
      });

      room.on(RoomEvent.Disconnected, reason => {
        if (state.manualLeave || state.lkRoom !== room || connecting) return;
        const reasons = window.LivekitClient.DisconnectReason || {};
        const replaced = reason != null && reason === reasons.DUPLICATE_IDENTITY;
        const terminal = ['PARTICIPANT_REMOVED', 'ROOM_DELETED', 'ROOM_CLOSED']
          .some(key => reason != null && reason === reasons[key]);
        const saved = PeekGate.savedRoom(roomCode);
        leaveRoom('Oda bağlantısı sonlandı.', terminal);
        if (replaced) {
          sessionStorage.removeItem('peekroom_active_session');
        } else if (!terminal && !isHost) scheduleResume(saved);
      });

      room.on(RoomEvent.DataReceived, (payload, participant) => {
        let data;
        try { data = JSON.parse(new TextDecoder().decode(payload)); } catch { return; }
        if (!data || typeof data !== 'object') return;
        const senderId = participant ? participant.identity : null;

        if (!senderId || room !== state.lkRoom) return;
        const fromHost = senderId === tokenData.hostId;
        if (['sfu_welcome', 'sfu_rejected', 'room_settings', 'force_mute', 'kicked'].includes(data.type) && !fromHost) return;
        if (['draw_segment', 'draw_clear'].includes(data.type) && !fromHost && !state.roomSettings.allowGuestDraw) return;
        switch (data.type) {
          case 'guest_return': {
            if (state.isHost) arrived(participant, true);
            break;
          }
          case 'stream_rates': {
            if (senderId !== state.activeSharerId || state.localScreenStream) return;
            const values = [data.capture, data.encoded, data.fps];
            if (!values.every(n => Number.isFinite(n) && n >= 0 && n <= 500)) return;
            const limit = data.limitation === 'cpu' ? ' (CPU)' :
              data.limitation === 'bandwidth' ? ' (ağ)' : '';
            publisherStats = { time: performance.now(),
              text: 'Yayıncı yakalama/kodlama/gönderim ' + values.map(Math.round).join('/') + ' FPS' + limit };
            break;
          }
          case 'sfu_hello': {
            if (!state.isHost || !senderId) return;
            arrived(participant, !!data.resumed);
            sendSfuData({
              type: 'sfu_welcome',
              hasPassword: state.hasPassword,
              roomSettings: state.roomSettings,
              chatHistory: state.chatHistory.slice(-60),
              penSegments: state.penSegments.slice(-800)
            }, [senderId]);
            break;
          }
          case 'sfu_rejected': {
            leaveRoom(data.message || 'Odaya giriş reddedildi.', true);
            showLobbyError(data.message || 'Odaya giriş reddedildi.');
            break;
          }
          case 'sfu_welcome': {
            state.hasPassword = Boolean(data.hasPassword);
            el.roomLockBadge.classList.toggle('hidden', !state.hasPassword);
            if (data.roomSettings) {
              state.roomSettings = data.roomSettings;
              applyRoomSettingsUI();
            }
            if (Array.isArray(data.penSegments)) {
              state.penSegments = data.penSegments;
              state.canvasDirty = true;
            }
            if (Array.isArray(data.chatHistory) && state.chatHistory.length === 0) {
              for (const msg of data.chatHistory) {
                state.chatHistory.push(msg);
                renderChatMessage(msg, true);
              }
            }
            break;
          }
          case 'chat': {
            if (!data.msg) return;
            state.chatHistory.push(data.msg);
            renderChatMessage(data.msg);
            showCinemaChatPopup(data.msg);
            if (data.msg.senderId !== state.myPeerId) playNotificationSound('message');
            break;
          }
          case 'reaction': {
            if (data.emoji) spawnFloatingReaction(data.emoji, data.senderName || 'Katılımcı');
            break;
          }
          case 'draw_segment': {
            if (data.seg) addAnnotationSegment(data.seg);
            break;
          }
          case 'draw_clear': {
            clearAnnotations(false);
            break;
          }
          case 'room_settings': {
            if (data.roomSettings) {
              state.roomSettings = data.roomSettings;
              applyRoomSettingsUI();
            }
            break;
          }
          case 'force_mute': {
            setMicrophoneEnabled(false, false);
            showToast('Oda sahibi mikrofonunuzu kapattı.', 'info');
            break;
          }
          case 'kicked': {
            leaveRoom(data.message || 'Oda sahibi tarafından odadan çıkarıldınız.', true);
            break;
          }
        }
      });

      await room.connect(tokenData.url, tokenData.token);
      room.startAudio().catch(() => {});

      room.on(RoomEvent.AudioPlaybackStatusChanged, () => {
        if (!room.canPlaybackAudio) {
          armMobileAudioUnlock();
        }
      });

      // Block joining nonexistent / empty rooms and clear stale invite link
      if (!isHost && !room.remoteParticipants.has(tokenData.hostId)) {
        state.manualLeave = !session;
        state.lkRoom = null;
        try { await room.disconnect(); } catch {}
        if (session) scheduleResume(PeekGate.savedRoom(roomCode));
        else clearRoomUrlParam(true);
        showLobbyError('Bu oda bulunamadı veya odada aktif kimse yok.');
        setLobbyLoading(false);
        return;
      }

      PeekGate.remember(name, roomCode, tokenData);
      retryCount = 0;
      awaySince = 0;
      for (const p of room.remoteParticipants.values()) seen.add(p.identity);

      syncLiveKitParticipants();
      enterRoomUI();
      el.connectionDot.classList.add('online');

      if (isHost) {
        addSystemMessage(`"${roomCode}" SFU odası oluşturuldu (Yüksek FPS modu).`);
        showToast('Yüksek FPS SFU odası hazır!', 'success');
      } else {
        sendSfuData({ type: 'sfu_hello', resumed: !!session }, [tokenData.hostId]);
        addSystemMessage(session ? 'Oturumun geri yüklendi.' : `"${roomCode}" SFU odasına katıldın.`);
        showToast(session ? 'Odaya geri döndün.' : 'Odaya bağlandın!', 'success');
      }
    } catch (err) {
      gate?.close(!session);
      gate = null;
      if (session) {
        if ([400, 403, 404].includes(err.status)) {
          PeekGate.forget(roomCode, session);
        } else {
          scheduleResume(PeekGate.savedRoom(roomCode));
        }
      }
      if (state.lkRoom) {
        try { state.lkRoom.disconnect(); } catch {}
        state.lkRoom = null;
      }
      showLobbyError(err.message || 'SFU bağlantısı kurulamadı.');
      setLobbyLoading(false);
    } finally {
      connecting = false;
    }
  }

  // ==================== ENTER / LEAVE ROOM ====================
  let audioUnlockArmed = false;
  function unlockAllRemoteAudio() {
    audioUnlockArmed = false;
    if (el.screenVideo.srcObject && el.screenVideo.paused) el.screenVideo.play().catch(() => {});
    if (state.lkRoom) state.lkRoom.startAudio().catch(() => {});
    if (state.lkScreenAudioEl) {
      const vol = parseFloat(el.streamVolume.value);
      state.lkScreenAudioEl.volume = Number.isFinite(vol) ? vol : 1;
      state.lkScreenAudioEl.muted = vol === 0;
      state.lkScreenAudioEl.play().catch(() => {});
    }
    for (const audio of state.incomingMicAudios.values()) {
      audio.play().catch(() => {});
    }
  }

  function armMobileAudioUnlock() {
    if (audioUnlockArmed) return;
    audioUnlockArmed = true;
    showToast('Sesi açmak için ekrana bir kez dokun', 'info');
    const onGesture = () => {
      document.removeEventListener('touchstart', onGesture, true);
      document.removeEventListener('pointerdown', onGesture, true);
      document.removeEventListener('click', onGesture, true);
      unlockAllRemoteAudio();
    };
    document.addEventListener('touchstart', onGesture, { capture: true, passive: true });
    document.addEventListener('pointerdown', onGesture, { capture: true, passive: true });
    document.addEventListener('click', onGesture, { capture: true });
  }

  function clearRoomUrlParam(clearJoinInput = false) {
    try {
      const url = new URL(window.location.href);
      if (url.searchParams.has('room')) {
        url.searchParams.delete('room');
        window.history.replaceState({}, '', url.toString());
      }
    } catch {}
    el.inviteBanner.classList.add('hidden');
    if (clearJoinInput) el.joinRoomCode.value = '';
  }

  function enterRoomUI() {
    el.lobbyView.classList.add('hidden');
    el.roomView.classList.remove('hidden');
    el.roomCodeDisplay.textContent = state.roomCode;
    el.roomLockBadge.classList.toggle('hidden', !state.hasPassword);
    el.hostControls.classList.toggle('hidden', !state.isHost);

    const url = new URL(window.location.href);
    url.searchParams.set('room', state.roomCode);
    window.history.replaceState({}, '', url.toString());

    applyRoomSettingsUI();
    renderParticipants();
    updateControlButtons();
    refreshIcons();
  }

  function applyRoomSettingsUI() {
    el.roomClosedBadge.classList.toggle('hidden', !state.roomSettings.locked);
    if (state.isHost) {
      el.optLockRoom.checked = state.roomSettings.locked;
      el.optHostOnlyShare.checked = state.roomSettings.hostOnlyShare;
      el.optAllowGuestDraw.checked = state.roomSettings.allowGuestDraw;
    }
    if (!canDraw() && state.drawMode) setDrawMode(false);
    if (!canShareScreen() && state.localScreenStream) {
      stopScreenShare(true);
      showToast('Oda sahibi ekran paylaşımını sadece kendisine sınırlandırdı.', 'info');
    }
    updateControlButtons();
  }

  function leaveRoom(reasonMsg, isManual = true) {
    clearTimeout(resumeTimer);
    pendingResume = null;
    hostIdentity = null;
    gate?.close(isManual);
    gate = null;
    state.roomPassword = '';
    el.createPassword.value = el.joinPassword.value = '';
    state.manualLeave = isManual;
    state.reconnecting = false;
    if (state.heartbeatTimer) {
      clearInterval(state.heartbeatTimer);
      state.heartbeatTimer = null;
    }
    state.lastSeenMap.clear();
    if (isManual) {
      PeekGate.forget(state.roomCode);
    }
    if (state.pseudoFullscreen) toggleFullscreen();
    setDrawMode(false);
    stopAnnotationRenderLoop();
    stopStatsMonitor();
    stopScreenShare(false);
    stopMicrophone(false);
    cancelReply();

    for (const audio of state.incomingMicAudios.values()) {
      audio.srcObject = null;
      audio.remove();
    }
    state.incomingMicAudios.clear();

    if (state.activeScreenCall) {
      state.activeScreenCall.close();
      state.activeScreenCall = null;
    }
    if (state.hostConnection) {
      state.hostConnection.close();
      state.hostConnection = null;
    }
    for (const conn of state.guestConnections.values()) conn.close();
    state.guestConnections.clear();

    if (state.lkScreenAudioEl) {
      state.lkScreenAudioEl.remove();
      state.lkScreenAudioEl = null;
    }
    state.lkScreenTrack = null;
    if (state.lkRoom) {
      try { state.lkRoom.disconnect(); } catch {}
      state.lkRoom = null;
    }
    if (state.peer) {
      state.peer.destroy();
      state.peer = null;
    }

    state.participants.clear();
    state.chatHistory = [];
    state.penSegments = [];
    state.laserSegments = [];
    state.activeSharerId = null;
    state.activeShareMeta = '';
    state.unreadCount = 0;
    state.roomSettings = { locked: false, hostOnlyShare: false, allowGuestDraw: true };

    el.chatMessages.innerHTML = '';
    el.participantsList.innerHTML = '';
    el.cinemaChatPopups.innerHTML = '';
    el.reactionsLayer.innerHTML = '';
    el.emojiPicker.classList.add('hidden');
    clearStageVideo();

    el.roomView.classList.add('hidden');
    el.lobbyView.classList.remove('hidden');
    clearRoomUrlParam(true);
    setLobbyLoading(false);

    if (reasonMsg) showToast(reasonMsg, 'info');
  }

  // ==================== HOST FLOW ====================
  async function startHostRoom(name, roomCode, password) {
    if (isSfuMode()) {
      return connectLiveKitRoom(name, roomCode, password, true);
    }
    setLobbyLoading(true);
    showLobbyError('');

    try {
      const hostId = getHostPeerId(roomCode);
      const { peer, id } = await createPeerInstance(hostId);

      state.peer = peer;
      state.myPeerId = id;
      state.myName = name;
      state.isHost = true;
      state.roomCode = roomCode;
      state.roomPassword = password;
      state.hasPassword = Boolean(password);
      state.roomSettings = { locked: false, hostOnlyShare: false, allowGuestDraw: true };

      state.participants.set(id, {
        id,
        clientId: state.clientId,
        name,
        isHost: true,
        micOn: false,
        isSharing: false,
        color: pickColor(name + id)
      });

      setupCommonPeerHandlers(peer);
      setupHostDataHandlers(peer);
      startHostHeartbeatMonitor();

      enterRoomUI();
      addSystemMessage(`"${roomCode}" odası oluşturuldu. Davet linkini paylaşarak başkalarını çağırabilirsin.`);
      showToast('Özel oda hazır!', 'success');
    } catch (err) {
      showLobbyError(err.message);
      setLobbyLoading(false);
    }
  }

  function setupHostDataHandlers(peer) {
    peer.on('connection', (conn) => {
      let authenticated = false;

      conn.on('data', (data) => {
        if (!data || typeof data !== 'object') return;

        if (!authenticated) {
          if (data.type !== 'auth') return;

          if (state.roomSettings.locked) {
            conn.send({ type: 'auth_error', message: 'Oda sahibi bu odayı yeni girişlere kilitledi.' });
            setTimeout(() => conn.close(), 250);
            return;
          }

          const providedPass = typeof data.password === 'string' ? data.password : '';
          if (state.hasPassword && providedPass !== state.roomPassword) {
            conn.send({ type: 'auth_error', message: 'Oda şifresi hatalı!' });
            setTimeout(() => conn.close(), 250);
            return;
          }

          authenticated = true;
          const guestName = (data.name || 'Misafir').trim().slice(0, 24);
          const guestClientId = typeof data.clientId === 'string' && data.clientId.trim()
            ? data.clientId.trim().slice(0, 48)
            : conn.peer;

          // Deduplicate: if this same phone/PC already had an old ghost connection, evict it cleanly first
          for (const [oldPeerId, oldP] of Array.from(state.participants.entries())) {
            if (!oldP.isHost && oldPeerId !== conn.peer && oldP.clientId && oldP.clientId === guestClientId) {
              const oldConn = state.guestConnections.get(oldPeerId);
              if (oldConn) {
                try { oldConn.close(); } catch {}
              }
              state.guestConnections.delete(oldPeerId);
              state.participants.delete(oldPeerId);
              state.lastSeenMap.delete(oldPeerId);
              cleanupPeerMedia(oldPeerId);
              broadcastFromHost({ type: 'peer_left', peerId: oldPeerId, name: oldP.name }, conn.peer);
            }
          }

          const participant = {
            id: conn.peer,
            clientId: guestClientId,
            name: guestName,
            isHost: false,
            micOn: false,
            isSharing: false,
            color: pickColor(guestName + guestClientId)
          };

          state.guestConnections.set(conn.peer, conn);
          state.participants.set(conn.peer, participant);
          state.lastSeenMap.set(conn.peer, Date.now());

          conn.send({
            type: 'auth_ok',
            roomCode: state.roomCode,
            hasPassword: state.hasPassword,
            roomSettings: state.roomSettings,
            participants: Array.from(state.participants.values()),
            chatHistory: state.chatHistory.slice(-60),
            penSegments: state.penSegments.slice(-800),
            activeSharerId: state.activeSharerId,
            activeShareMeta: state.activeShareMeta
          });

          broadcastFromHost({ type: 'peer_joined', participant }, conn.peer);

          renderParticipants();
          addSystemMessage(`${guestName} odaya katıldı.`);
          showToast(`${guestName} odaya katıldı`, 'info');
          playNotificationSound('join');

          if (state.activeSharerId) {
            if (state.activeSharerId === state.myPeerId && state.localScreenStream) {
              callPeerWithScreen(conn.peer);
            } else {
              const sharerConn = state.guestConnections.get(state.activeSharerId);
              if (sharerConn && sharerConn.open) {
                sharerConn.send({ type: 'request_screen_for', targetPeerId: conn.peer });
              }
            }
          }

          if (state.micEnabled && state.localMicStream) callPeerWithMic(conn.peer);
          for (const [pId, p] of state.participants.entries()) {
            if (p.micOn && pId !== state.myPeerId && pId !== conn.peer) {
              const pConn = state.guestConnections.get(pId);
              if (pConn && pConn.open) {
                pConn.send({ type: 'request_mic_for', targetPeerId: conn.peer });
              }
            }
          }
          return;
        }

        handleHostReceivedMessage(conn.peer, data);
      });

      conn.on('close', () => { if (authenticated) handleGuestDisconnected(conn.peer); });
      conn.on('error', () => { if (authenticated) handleGuestDisconnected(conn.peer); });
    });
  }

  function startHostHeartbeatMonitor() {
    if (state.heartbeatTimer) clearInterval(state.heartbeatTimer);
    state.heartbeatTimer = setInterval(() => {
      if (!state.isHost) return;
      const now = Date.now();
      for (const [peerId, conn] of Array.from(state.guestConnections.entries())) {
        const last = state.lastSeenMap.get(peerId) || now;
        if (now - last > 16000 || !conn.open) {
          try { conn.close(); } catch {}
          handleGuestDisconnected(peerId);
        } else {
          try { conn.send({ type: 'ping' }); } catch {}
        }
      }
    }, 5000);
  }

  function handleHostReceivedMessage(senderId, data) {
    const sender = state.participants.get(senderId);
    if (!sender) return;
    state.lastSeenMap.set(senderId, Date.now());
    if (data.type === 'pong' || data.type === 'ping') return;

    switch (data.type) {
      case 'chat': {
        const text = String(data.text || '').trim().slice(0, 500);
        if (!text) return;
        const replyTo = data.replyTo && typeof data.replyTo === 'object'
          ? {
              senderName: String(data.replyTo.senderName || '').slice(0, 24),
              text: String(data.replyTo.text || '').slice(0, 120)
            }
          : null;
        const msg = {
          id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
          senderId,
          senderName: sender.name,
          color: sender.color,
          text,
          replyTo,
          ts: Date.now()
        };
        state.chatHistory.push(msg);
        renderChatMessage(msg);
        showCinemaChatPopup(msg);
        playNotificationSound('message');
        broadcastFromHost({ type: 'chat', msg });
        break;
      }

      case 'reaction': {
        const emoji = String(data.emoji || '').slice(0, 8);
        if (!emoji) return;
        spawnFloatingReaction(emoji, sender.name);
        broadcastFromHost({ type: 'reaction', emoji, senderName: sender.name }, senderId);
        break;
      }

      case 'draw_segment': {
        if (!state.roomSettings.allowGuestDraw || !data.seg) return;
        addAnnotationSegment(data.seg);
        broadcastFromHost({ type: 'draw_segment', seg: data.seg }, senderId);
        break;
      }

      case 'draw_clear': {
        if (!state.roomSettings.allowGuestDraw) return;
        clearAnnotations(false);
        broadcastFromHost({ type: 'draw_clear' }, senderId);
        break;
      }

      case 'mic_state': {
        sender.micOn = Boolean(data.micOn);
        renderParticipants();
        broadcastFromHost({ type: 'mic_state', peerId: senderId, micOn: sender.micOn });
        break;
      }

      case 'share_started': {
        if (state.roomSettings.hostOnlyShare) return;
        if (state.activeSharerId && state.participants.has(state.activeSharerId)) {
          state.participants.get(state.activeSharerId).isSharing = false;
        }
        if (state.activeSharerId === state.myPeerId && state.localScreenStream) {
          stopScreenShare(false);
        }

        state.activeSharerId = senderId;
        state.activeShareMeta = data.meta || '';
        sender.isSharing = true;
        renderParticipants();
        broadcastFromHost({
          type: 'share_started',
          peerId: senderId,
          name: sender.name,
          meta: state.activeShareMeta
        });
        addSystemMessage(`${sender.name} ekran paylaşmaya başladı.`);
        break;
      }

      case 'share_stopped': {
        if (state.activeSharerId === senderId) {
          state.activeSharerId = null;
          state.activeShareMeta = '';
          sender.isSharing = false;
          clearStageVideo();
          renderParticipants();
          broadcastFromHost({ type: 'share_stopped', peerId: senderId });
          addSystemMessage(`${sender.name} ekran paylaşımını durdurdu.`);
        }
        break;
      }
    }
  }

  function hostKickGuest(peerId) {
    if (!state.isHost) return;
    const p = state.participants.get(peerId);
    if (!p) return;
    if (state.lkRoom) {
      sendSfuData({ type: 'kicked', message: 'Oda sahibi tarafından odadan çıkarıldınız.' }, [peerId]);
      showToast(`${p.name} odadan çıkarıldı.`, 'info');
      return;
    }
    const conn = state.guestConnections.get(peerId);
    if (!conn) return;
    conn.send({ type: 'kicked', message: 'Oda sahibi tarafından odadan çıkarıldınız.' });
    setTimeout(() => {
      conn.close();
      handleGuestDisconnected(peerId);
    }, 150);
    showToast(`${p.name} odadan çıkarıldı.`, 'info');
  }

  function hostMuteGuest(peerId) {
    if (!state.isHost) return;
    const p = state.participants.get(peerId);
    if (!p) return;
    if (state.lkRoom) {
      sendSfuData({ type: 'force_mute' }, [peerId]);
      showToast(`${p.name} susturuldu.`, 'info');
      return;
    }
    const conn = state.guestConnections.get(peerId);
    if (!conn) return;
    conn.send({ type: 'force_mute' });
    showToast(`${p.name} susturuldu.`, 'info');
  }

  async function hostUpdateSettings() {
    if (!state.isHost) return;
    const next = {
      locked: el.optLockRoom.checked,
      hostOnlyShare: el.optHostOnlyShare.checked,
      allowGuestDraw: el.optAllowGuestDraw.checked
    };
    const current = gate;
    if (current) {
      try { await current.update(next); }
      catch (err) {
        if (current === gate) { applyRoomSettingsUI(); showToast(err.message, 'error'); }
        return;
      }
      if (current !== gate) return;
    }
    state.roomSettings = next;
    applyRoomSettingsUI();
    sendControlMessage({ type: 'room_settings', roomSettings: state.roomSettings });
  }

  function handleGuestDisconnected(peerId) {
    const p = state.participants.get(peerId);
    if (!p) return;

    state.guestConnections.delete(peerId);
    state.participants.delete(peerId);
    state.lastSeenMap.delete(peerId);
    cleanupPeerMedia(peerId);

    if (state.activeSharerId === peerId) {
      state.activeSharerId = null;
      state.activeShareMeta = '';
      clearStageVideo();
      broadcastFromHost({ type: 'share_stopped', peerId });
    }

    broadcastFromHost({ type: 'peer_left', peerId, name: p.name });
    renderParticipants();
    addSystemMessage(`${p.name} odadan ayrıldı.`);
  }

  function broadcastFromHost(payload, excludePeerId = null) {
    for (const [peerId, conn] of state.guestConnections.entries()) {
      if (peerId !== excludePeerId && conn.open) conn.send(payload);
    }
  }

  // ==================== GUEST FLOW & AUTO-RECONNECT ====================
  async function joinGuestRoom(name, roomCode, password, isReconnect = false) {
    if (isSfuMode()) {
      return connectLiveKitRoom(name, roomCode, password, false);
    }
    if (!isReconnect) {
      setLobbyLoading(true);
      showLobbyError('');
    }
    state.manualLeave = false;

    try {
      if (state.peer) {
        try { state.peer.destroy(); } catch {}
        state.peer = null;
      }

      const { peer, id } = await createPeerInstance(null);
      state.peer = peer;
      state.myPeerId = id;
      state.myName = name;
      state.isHost = false;
      state.roomCode = roomCode;
      state.roomPassword = password;

      setupCommonPeerHandlers(peer);

      const hostId = getHostPeerId(roomCode);
      const conn = peer.connect(hostId, { reliable: true });
      state.hostConnection = conn;

      let kickedReason = null;

      await new Promise((resolve, reject) => {
        let done = false;
        const timeout = setTimeout(() => {
          if (!done) {
            done = true;
            reject(new Error('Odaya bağlanılamadı. Oda kodunu kontrol edin veya oda sahibinin çevrimiçi olduğundan emin olun.'));
          }
        }, 16000);

        conn.on('open', () => conn.send({ type: 'auth', name, password, clientId: state.clientId }));

        conn.on('data', (data) => {
          if (!data || typeof data !== 'object') return;
          if (!done) {
            if (data.type === 'auth_error') {
              done = true;
              clearTimeout(timeout);
              reject(new Error(data.message || 'Odaya giriş reddedildi.'));
              return;
            }
            if (data.type === 'auth_ok') {
              done = true;
              clearTimeout(timeout);
              handleGuestAuthOk(data, isReconnect);
              resolve();
              return;
            }
          } else {
            if (data.type === 'ping') {
              if (conn.open) conn.send({ type: 'pong' });
              return;
            }
            if (data.type === 'kicked') kickedReason = data.message || 'Odadan çıkarıldınız.';
            handleGuestReceivedMessage(data);
          }
        });

        conn.on('error', (err) => {
          if (!done) {
            done = true;
            clearTimeout(timeout);
            reject(new Error(`Bağlantı hatası: ${err.message || 'Oda bulunamadı.'}`));
          }
        });

        conn.on('close', () => {
          if (!done) {
            done = true;
            clearTimeout(timeout);
            reject(new Error('Oda bağlantısı kapandı.'));
          } else if (kickedReason || state.manualLeave) {
            leaveRoom(kickedReason || 'Odadan ayrıldın.', true);
          } else {
            attemptGuestReconnect();
          }
        });
      });
    } catch (err) {
      if (state.peer) {
        try { state.peer.destroy(); } catch {}
        state.peer = null;
      }
      if (!isReconnect) {
        showLobbyError(err.message);
        setLobbyLoading(false);
      } else {
        throw err;
      }
    }
  }

  async function attemptGuestReconnect() {
    if (state.reconnecting || state.manualLeave || state.isHost) return;
    const savedRaw = sessionStorage.getItem('peekroom_active_session');
    if (!savedRaw) {
      leaveRoom('Oda bağlantısı kapandı.', true);
      return;
    }
    let saved;
    try { saved = JSON.parse(savedRaw); } catch {
      leaveRoom('Oda bağlantısı kapandı.', true);
      return;
    }

    state.reconnecting = true;
    el.connectionDot.classList.remove('online');
    showToast('Bağlantı yenileniyor...', 'info');

    for (let attempt = 1; attempt <= 4; attempt++) {
      if (state.manualLeave) {
        state.reconnecting = false;
        return;
      }
      await new Promise((r) => setTimeout(r, attempt === 1 ? 800 : 2000));
      try {
        await joinGuestRoom(saved.name, saved.roomCode, state.roomPassword, true);
        state.reconnecting = false;
        el.connectionDot.classList.add('online');
        showToast('Odaya yeniden bağlanıldı!', 'success');
        return;
      } catch {
        // Retry next attempt
      }
    }

    state.reconnecting = false;
    leaveRoom('Oda bağlantısı koptu veya oda sahibi kapattı.', true);
  }

  function handleGuestAuthOk(data, isReconnect = false) {
    state.hasPassword = Boolean(data.hasPassword);
    state.roomSettings = data.roomSettings || { locked: false, hostOnlyShare: false, allowGuestDraw: true };
    state.activeSharerId = data.activeSharerId || null;
    state.activeShareMeta = data.activeShareMeta || '';
    state.penSegments = Array.isArray(data.penSegments) ? data.penSegments : [];

    sessionStorage.setItem('peekroom_active_session', JSON.stringify({
      name: state.myName,
      roomCode: state.roomCode,
      hasPassword: state.hasPassword
    }));

    state.participants.clear();
    for (const p of data.participants || []) state.participants.set(p.id, p);

    enterRoomUI();
    el.connectionDot.classList.add('online');

    if (!isReconnect) {
      addSystemMessage(`"${state.roomCode}" odasına katıldın.`);
      for (const msg of data.chatHistory || []) {
        state.chatHistory.push(msg);
        renderChatMessage(msg, true);
      }
      showToast('Odaya bağlandın!', 'success');
    }
  }

  function handleGuestReceivedMessage(data) {
    switch (data.type) {
      case 'peer_joined': {
        state.participants.set(data.participant.id, data.participant);
        renderParticipants();
        addSystemMessage(`${data.participant.name} odaya katıldı.`);
        showToast(`${data.participant.name} odaya katıldı`, 'info');
        playNotificationSound('join');
        break;
      }

      case 'peer_left': {
        state.participants.delete(data.peerId);
        cleanupPeerMedia(data.peerId);
        renderParticipants();
        addSystemMessage(`${data.name} odadan ayrıldı.`);
        break;
      }

      case 'chat': {
        state.chatHistory.push(data.msg);
        renderChatMessage(data.msg);
        showCinemaChatPopup(data.msg);
        if (data.msg.senderId !== state.myPeerId) {
          playNotificationSound('message');
        }
        break;
      }

      case 'reaction': {
        if (data.emoji) spawnFloatingReaction(data.emoji, data.senderName || 'Katılımcı');
        break;
      }

      case 'draw_segment': {
        if (data.seg) addAnnotationSegment(data.seg);
        break;
      }

      case 'draw_clear': {
        clearAnnotations(false);
        break;
      }

      case 'room_settings': {
        if (data.roomSettings) {
          state.roomSettings = data.roomSettings;
          applyRoomSettingsUI();
        }
        break;
      }

      case 'force_mute': {
        if (state.micEnabled && state.localMicStream) {
          setMicrophoneEnabled(false, false);
          showToast('Oda sahibi mikrofonunuzu kapattı.', 'info');
        }
        break;
      }

      case 'mic_state': {
        const p = state.participants.get(data.peerId);
        if (p) {
          p.micOn = Boolean(data.micOn);
          renderParticipants();
        }
        break;
      }

      case 'share_started': {
        for (const p of state.participants.values()) p.isSharing = false;
        if (state.localScreenStream && data.peerId !== state.myPeerId) stopScreenShare(false);
        state.activeSharerId = data.peerId;
        state.activeShareMeta = data.meta || '';
        const sharer = state.participants.get(data.peerId);
        if (sharer) sharer.isSharing = true;
        renderParticipants();
        if (data.peerId !== state.myPeerId) addSystemMessage(`${data.name} ekran paylaşmaya başladı.`);
        break;
      }

      case 'share_stopped': {
        if (state.activeSharerId === data.peerId) {
          const sharer = state.participants.get(data.peerId);
          if (sharer) sharer.isSharing = false;
          state.activeSharerId = null;
          state.activeShareMeta = '';
          clearStageVideo();
          renderParticipants();
          if (sharer && data.peerId !== state.myPeerId) {
            addSystemMessage(`${sharer.name} ekran paylaşımını durdurdu.`);
          }
        }
        break;
      }

      case 'request_screen_for': {
        if (state.localScreenStream && data.targetPeerId) callPeerWithScreen(data.targetPeerId);
        break;
      }

      case 'request_mic_for': {
        if (state.micEnabled && state.localMicStream && data.targetPeerId) callPeerWithMic(data.targetPeerId);
        break;
      }
    }
  }

  // ==================== MEDIA (SCREEN + MIC + PUSH-TO-TALK) ====================
  function setupCommonPeerHandlers(peer) {
    peer.on('call', (call) => {
      const meta = call.metadata || {};
      call.answer();

      call.on('stream', (remoteStream) => {
        if (meta.kind === 'screen') {
          if (state.activeScreenCall && state.activeScreenCall !== call) state.activeScreenCall.close();
          state.activeScreenCall = call;
          const sharer = state.participants.get(call.peer);
          const presenter = meta.name || (sharer ? sharer.name : 'Katılımcı');
          showStageVideo(remoteStream, presenter, meta.quality || state.activeShareMeta, false);
        } else if (meta.kind === 'mic') {
          attachRemoteMicAudio(call.peer, remoteStream);
        }
      });

      call.on('close', () => {
        if (meta.kind === 'screen' && state.activeScreenCall === call) {
          state.activeScreenCall = null;
          if (!state.localScreenStream) clearStageVideo();
        } else if (meta.kind === 'mic') {
          removeRemoteMicAudio(call.peer);
        }
      });
    });
  }

  async function startScreenShare() {
    if (!canShareScreen()) {
      showToast('Bu odada sadece oda sahibi ekran paylaşabilir.', 'error');
      return;
    }
    if (!navigator.mediaDevices || typeof navigator.mediaDevices.getDisplayMedia !== 'function') {
      showToast('Bu mobil tarayıcı ekran paylaşımını desteklemiyor; izleyici olarak katılabilirsin.', 'info');
      return;
    }

    const presetKey = el.qualitySelect.value;
    const preset = QUALITY_PRESETS[presetKey] || QUALITY_PRESETS['720p60'];
    const includeAudio = el.systemAudioToggle.checked;

    // Keep a single encoding and avoid an extra backup stream.
    if (state.lkRoom) {
      try {
        const { Track, AudioPresets } = window.LivekitClient;
        const screenAudioPreset =
          (AudioPresets && AudioPresets.musicHighQuality) || { maxBitrate: 96_000 };
        await state.lkRoom.localParticipant.setScreenShareEnabled(
          true,
          {
            audio: includeAudio
              ? {
                  autoGainControl: false,
                  echoCancellation: false,
                  noiseSuppression: false
                }
              : false,
            systemAudio: includeAudio ? 'include' : 'exclude',
            resolution: { width: preset.width, height: preset.height, frameRate: preset.frameRate },
            contentHint: 'motion'
          },
          {
            videoCodec: preset.frameRate === 60 ? fastCodec : 'h264',
            backupCodec: false,
            simulcast: false,
            degradationPreference: 'maintain-resolution',
            audioPreset: screenAudioPreset,
            dtx: false,
            red: true,
            screenShareEncoding: {
              maxBitrate: preset.bitrate,
              maxFramerate: preset.frameRate,
              priority: 'high'
            }
          }
        );

        const pub = state.lkRoom.localParticipant.getTrackPublication(Track.Source.ScreenShare);
        if (pub && pub.videoTrack) {
          state.lkScreenTrack = pub.videoTrack;
          const screenTrack = pub.videoTrack;
          void PeekScreen.tune(screenTrack.mediaStreamTrack, preset).then(() => {
            if (state.lkScreenTrack === screenTrack) return PeekScreen.tuneSender(screenTrack.sender, preset);
          });
          state.localScreenStream = new MediaStream([pub.videoTrack.mediaStreamTrack]);
          state.activeSharerId = state.myPeerId;
          state.activeShareMeta = `${preset.label} • SFU`;
          pub.videoTrack.mediaStreamTrack.onended = () => stopScreenShare(true);
          const adapt = preset.adaptive ? PeekScreen.adaptiveSender(screenTrack.sender,
            screenTrack.mediaStreamTrack.getSettings().height) : null;
          showStageVideo(state.localScreenStream, `${state.myName} (Sen)`, state.activeShareMeta, true, adapt);
        }
        updateControlButtons();
        syncLiveKitParticipants();
        addSystemMessage('Ekran paylaşımını başlattın (SFU).');
        showToast(`Yüksek FPS paylaşım başladı (${preset.label})`, 'success');
      } catch (err) {
        if (err.name !== 'NotAllowedError') {
          showToast('Ekran paylaşımı başlatılamadı: ' + err.message, 'error');
        }
      }
      return;
    }

    try {
      const stream = await navigator.mediaDevices.getDisplayMedia({
        video: {
          width: { ideal: preset.width },
          height: { ideal: preset.height },
          frameRate: { ideal: preset.frameRate }
        },
        audio: includeAudio
          ? {
              echoCancellation: false,
              noiseSuppression: false,
              autoGainControl: false,
              channelCount: 2,
              sampleRate: 48000,
              sampleSize: 16
            }
          : false
      });

      if (state.localScreenStream) stopScreenShare(false);

      state.localScreenStream = stream;
      state.activeSharerId = state.myPeerId;
      state.activeShareMeta = preset.label;

      const me = state.participants.get(state.myPeerId);
      if (me) me.isSharing = true;

      const videoTrack = stream.getVideoTracks()[0];
      if (videoTrack) {
        void PeekScreen.tune(videoTrack, preset);
        videoTrack.onended = () => stopScreenShare(true);
      }

      showStageVideo(stream, `${state.myName} (Sen)`, preset.label, true);
      updateControlButtons();
      renderParticipants();

      if (state.isHost) {
        for (const p of state.participants.values()) {
          if (p.id !== state.myPeerId) p.isSharing = false;
        }
        broadcastFromHost({
          type: 'share_started',
          peerId: state.myPeerId,
          name: state.myName,
          meta: preset.label
        });
        addSystemMessage('Ekran paylaşımını başlattın.');
      } else if (state.hostConnection && state.hostConnection.open) {
        state.hostConnection.send({ type: 'share_started', meta: preset.label });
        addSystemMessage('Ekran paylaşımını başlattın.');
      }

      for (const peerId of state.participants.keys()) {
        if (peerId !== state.myPeerId) callPeerWithScreen(peerId);
      }

      showToast(`Ekran paylaşımı başladı (${preset.label})`, 'success');
    } catch (err) {
      if (err.name !== 'NotAllowedError') {
        showToast('Ekran paylaşımı başlatılamadı: ' + err.message, 'error');
      }
    }
  }

  function callPeerWithScreen(targetPeerId) {
    if (!state.peer || !state.localScreenStream) return;
    const existing = state.outgoingScreenCalls.get(targetPeerId);
    if (existing) existing.close();

    const call = state.peer.call(targetPeerId, state.localScreenStream, {
      metadata: { kind: 'screen', name: state.myName, quality: state.activeShareMeta }
    });
    if (call) {
      state.outgoingScreenCalls.set(targetPeerId, call);
      // Match the resolution preference used by the LiveKit sender.
      const pc = call.peerConnection;
      if (pc) {
        setTimeout(() => {
          pc.getSenders().forEach((sender) => {
            if (sender.track && sender.track.kind === 'video') {
              try {
                const params = sender.getParameters();
                params.degradationPreference = 'maintain-resolution';
                sender.setParameters(params).catch(() => {});
              } catch {}
            } else if (sender.track && sender.track.kind === 'audio') {
              try {
                const params = sender.getParameters();
                if (params.encodings && params.encodings[0]) {
                  params.encodings[0].maxBitrate = 128000;
                  sender.setParameters(params).catch(() => {});
                }
              } catch {}
            }
          });
        }, 600);
      }
    }
  }

  function stopScreenShare(notify = true) {
    if (state.lkRoom) {
      if (!state.localScreenStream) return;
      state.lkRoom.localParticipant.setScreenShareEnabled(false).catch(() => {});
      state.lkScreenTrack = null;
      state.localScreenStream = null;
      if (state.activeSharerId === state.myPeerId) {
        state.activeSharerId = null;
        state.activeShareMeta = '';
        clearStageVideo();
      }
      updateControlButtons();
      syncLiveKitParticipants();
      if (notify) addSystemMessage('Ekran paylaşımını durdurdun.');
      return;
    }
    if (!state.localScreenStream) return;

    state.localScreenStream.getTracks().forEach((t) => {
      t.onended = null;
      t.stop();
    });
    state.localScreenStream = null;

    for (const call of state.outgoingScreenCalls.values()) call.close();
    state.outgoingScreenCalls.clear();

    const me = state.participants.get(state.myPeerId);
    if (me) me.isSharing = false;

    if (state.activeSharerId === state.myPeerId) {
      state.activeSharerId = null;
      state.activeShareMeta = '';
      clearStageVideo();
    }

    updateControlButtons();
    renderParticipants();

    if (notify) {
      if (state.isHost) {
        broadcastFromHost({ type: 'share_stopped', peerId: state.myPeerId });
      } else if (state.hostConnection && state.hostConnection.open) {
        state.hostConnection.send({ type: 'share_stopped' });
      }
      addSystemMessage('Ekran paylaşımını durdurdun.');
    }
  }

  async function ensureMicStream() {
    if (state.localMicStream) return true;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true,
          sampleRate: 48000,
          channelCount: 1
        },
        video: false
      });
      state.localMicStream = stream;
      for (const peerId of state.participants.keys()) {
        if (peerId !== state.myPeerId) callPeerWithMic(peerId);
      }
      return true;
    } catch (err) {
      showToast('Mikrofon izni alınamadı: ' + err.message, 'error');
      return false;
    }
  }

  async function setMicrophoneEnabled(enabled, announce = true) {
    if (state.lkRoom) {
      try {
        const { AudioPresets } = window.LivekitClient;
        const micAudioPreset = (AudioPresets && AudioPresets.music) || { maxBitrate: 48_000 };
        await state.lkRoom.localParticipant.setMicrophoneEnabled(
          enabled,
          enabled
            ? {
                echoCancellation: true,
                noiseSuppression: true,
                autoGainControl: true
              }
            : undefined,
          enabled
            ? {
                audioPreset: micAudioPreset,
                dtx: false,
                red: true
              }
            : undefined
        );
        state.micEnabled = enabled;
        updateControlButtons();
        syncLiveKitParticipants();
        if (announce) showToast(enabled ? 'Mikrofon açıldı' : 'Mikrofon kapatıldı', enabled ? 'success' : 'info');
        return true;
      } catch (err) {
        showToast('Mikrofon izni alınamadı: ' + err.message, 'error');
        return false;
      }
    }
    if (enabled && !state.localMicStream) {
      const ok = await ensureMicStream();
      if (!ok) return false;
    }
    state.micEnabled = enabled;
    if (state.localMicStream) {
      state.localMicStream.getAudioTracks().forEach((t) => { t.enabled = enabled; });
    }
    const me = state.participants.get(state.myPeerId);
    if (me) me.micOn = enabled;

    if (state.isHost) {
      broadcastFromHost({ type: 'mic_state', peerId: state.myPeerId, micOn: enabled });
    } else if (state.hostConnection && state.hostConnection.open) {
      state.hostConnection.send({ type: 'mic_state', micOn: enabled });
    }

    updateControlButtons();
    renderParticipants();
    if (announce) showToast(enabled ? 'Mikrofon açıldı' : 'Mikrofon kapatıldı', enabled ? 'success' : 'info');
    return true;
  }

  function toggleMicrophone() {
    setMicrophoneEnabled(!state.micEnabled, true);
  }

  function callPeerWithMic(targetPeerId) {
    if (!state.peer || !state.localMicStream) return;
    const existing = state.outgoingMicCalls.get(targetPeerId);
    if (existing) existing.close();

    const call = state.peer.call(targetPeerId, state.localMicStream, {
      metadata: { kind: 'mic', name: state.myName }
    });
    if (call) state.outgoingMicCalls.set(targetPeerId, call);
  }

  function stopMicrophone(notify = false) {
    if (state.localMicStream) {
      state.localMicStream.getTracks().forEach((t) => t.stop());
      state.localMicStream = null;
    }
    state.micEnabled = false;
    state.pttActive = false;
    el.pttBadge.classList.add('hidden');
    for (const call of state.outgoingMicCalls.values()) call.close();
    state.outgoingMicCalls.clear();
    if (notify) updateControlButtons();
  }

  function attachRemoteMicAudio(peerId, stream) {
    removeRemoteMicAudio(peerId);
    const audio = document.createElement('audio');
    audio.autoplay = true;
    audio.playsInline = true;
    audio.srcObject = stream;
    el.remoteAudios.appendChild(audio);
    state.incomingMicAudios.set(peerId, audio);
    audio.play().catch(() => {});
  }

  function removeRemoteMicAudio(peerId) {
    const existing = state.incomingMicAudios.get(peerId);
    if (existing) {
      existing.srcObject = null;
      existing.remove();
      state.incomingMicAudios.delete(peerId);
    }
  }

  function cleanupPeerMedia(peerId) {
    const sc = state.outgoingScreenCalls.get(peerId);
    if (sc) { sc.close(); state.outgoingScreenCalls.delete(peerId); }
    const mc = state.outgoingMicCalls.get(peerId);
    if (mc) { mc.close(); state.outgoingMicCalls.delete(peerId); }
    removeRemoteMicAudio(peerId);
  }

  // ==================== STAGE VIDEO UI ====================
  function showStageVideo(stream, presenterName, metaLabel, isLocalPreview, adapt) {
    el.stageEmpty.classList.add('hidden');
    el.stageVideoWrapper.classList.remove('hidden');
    el.screenVideo.srcObject = stream;
    el.screenVideo.muted = isLocalPreview;
    el.streamVolumeWrap.classList.toggle('hidden', isLocalPreview);
    if (!isLocalPreview) {
      const vol = parseFloat(el.streamVolume.value);
      el.screenVideo.volume = Number.isFinite(vol) ? vol : 1;
      if (state.lkScreenAudioEl) {
        state.lkScreenAudioEl.volume = Number.isFinite(vol) ? vol : 1;
        state.lkScreenAudioEl.muted = vol === 0;
        state.lkScreenAudioEl.play().catch(() => {});
      }
    }

    el.presenterName.textContent = presenterName;
    el.streamMeta.textContent = metaLabel ? `• ${metaLabel}` : '';
    el.screenVideo.play().catch(err => {
      if (err.name === 'NotAllowedError' && el.screenVideo.srcObject === stream) armMobileAudioUnlock();
    });

    state.canvasDirty = true;
    startAnnotationRenderLoop();
    startStatsMonitor(isLocalPreview, adapt);
    updateFullscreenIcon();
    showStageControls(true);
  }

  function clearStageVideo() {
    if (state.pseudoFullscreen) toggleFullscreen();
    clearTimeout(state.controlsHideTimer);
    state.controlsHidden = false;
    el.stageVideoWrapper.classList.remove('controls-hidden');
    setDrawMode(false);
    stopAnnotationRenderLoop();
    stopStatsMonitor();
    el.screenVideo.srcObject = null;
    el.stageVideoWrapper.classList.add('hidden');
    el.stageEmpty.classList.remove('hidden');
    clearAnnotations(false);
  }

  function updateControlButtons() {
    const micIcon = state.micEnabled ? 'mic' : 'mic-off';
    el.btnMic.classList.toggle('active-mic', state.micEnabled);
    el.btnMic.innerHTML = `<i data-lucide="${micIcon}"></i><span>${state.micEnabled ? 'Mikrofon Açık' : 'Mikrofon'}</span>`;

    const sharing = Boolean(state.localScreenStream);
    el.btnShareScreen.disabled = !sharing && !canShareScreen();
    el.btnEmptyShare.disabled = !canShareScreen();
    el.btnShareScreen.classList.toggle('sharing', sharing);
    el.btnShareScreen.classList.toggle('dock-btn-accent', !sharing);
    el.btnShareScreen.innerHTML = sharing
      ? `<i data-lucide="monitor-off"></i><span>Paylaşımı Durdur</span>`
      : `<i data-lucide="monitor-up"></i><span>Ekran Paylaş</span>`;

    el.btnDrawToggle.disabled = !canDraw();
    el.btnDrawToggle.classList.toggle('active-draw', state.drawMode);
    el.btnDrawToggle.innerHTML = `<i data-lucide="pencil"></i><span>${state.drawMode ? 'Çizim Açık' : 'Çizim'}</span>`;

    el.btnSoundToggle.classList.toggle('muted', !state.soundEnabled);
    el.btnSoundToggle.innerHTML = state.soundEnabled
      ? '<i data-lucide="bell"></i>'
      : '<i data-lucide="bell-off"></i>';

    refreshIcons();
  }

  // ==================== CHAT, REPLY & PARTICIPANTS UI ====================
  function setReplyTarget(msg) {
    state.replyingTo = {
      senderName: msg.senderId === state.myPeerId ? state.myName : msg.senderName,
      text: msg.text.slice(0, 120)
    };
    el.replyPreviewAuthor.textContent = `${state.replyingTo.senderName} yanıtlanıyor`;
    el.replyPreviewText.textContent = state.replyingTo.text;
    el.replyPreview.classList.remove('hidden');
    el.chatInput.focus();
  }

  function cancelReply() {
    state.replyingTo = null;
    el.replyPreview.classList.add('hidden');
  }

  function sendChatMessage(text) {
    const clean = text.trim().slice(0, 500);
    if (!clean) return;
    const replyTo = state.replyingTo ? { ...state.replyingTo } : null;
    cancelReply();

    if (state.lkRoom) {
      const me = state.participants.get(state.myPeerId);
      const msg = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        senderId: state.myPeerId,
        senderName: state.myName,
        color: me ? me.color : '#6366f1',
        text: clean,
        replyTo,
        ts: Date.now()
      };
      state.chatHistory.push(msg);
      renderChatMessage(msg);
      showCinemaChatPopup(msg);
      sendSfuData({ type: 'chat', msg });
      return;
    }
    if (state.isHost) {
      const me = state.participants.get(state.myPeerId);
      const msg = {
        id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
        senderId: state.myPeerId,
        senderName: state.myName,
        color: me ? me.color : '#6366f1',
        text: clean,
        replyTo,
        ts: Date.now()
      };
      state.chatHistory.push(msg);
      renderChatMessage(msg);
      showCinemaChatPopup(msg);
      broadcastFromHost({ type: 'chat', msg });
    } else if (state.hostConnection && state.hostConnection.open) {
      state.hostConnection.send({ type: 'chat', text: clean, replyTo });
    }
  }

  function addSystemMessage(text) {
    const div = document.createElement('div');
    div.className = 'chat-system-msg';
    div.textContent = text;
    el.chatMessages.appendChild(div);
    el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
  }

  function renderTextWithSafeLinks(container, text) {
    const urlRegex = /(https?:\/\/[^\s]+)/g;
    const parts = text.split(urlRegex);
    for (const part of parts) {
      if (/^https?:\/\/[^\s]+$/.test(part)) {
        const a = document.createElement('a');
        a.href = part;
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
        a.textContent = part;
        container.appendChild(a);
      } else {
        container.appendChild(document.createTextNode(part));
      }
    }
  }

  function renderChatMessage(msg, isHistory = false) {
    const isSelf = msg.senderId === state.myPeerId;
    const wrap = document.createElement('div');
    wrap.className = `chat-msg ${isSelf ? 'self' : ''}`;

    const meta = document.createElement('div');
    meta.className = 'chat-msg-meta';

    const author = document.createElement('span');
    author.className = 'chat-msg-author';
    author.textContent = isSelf ? 'Sen' : msg.senderName;

    const time = document.createElement('span');
    time.textContent = formatTime(msg.ts);

    const replyBtn = document.createElement('button');
    replyBtn.type = 'button';
    replyBtn.className = 'btn-reply-msg';
    replyBtn.title = 'Yanıtla';
    replyBtn.innerHTML = '<i data-lucide="reply"></i>';
    replyBtn.addEventListener('click', () => setReplyTarget(msg));

    meta.appendChild(author);
    meta.appendChild(time);
    meta.appendChild(replyBtn);

    const bubble = document.createElement('div');
    bubble.className = 'chat-msg-bubble';

    if (msg.replyTo && msg.replyTo.text) {
      const quote = document.createElement('div');
      quote.className = 'chat-reply-quote';
      const qAuthor = document.createElement('strong');
      qAuthor.textContent = msg.replyTo.senderName || 'Mesaj';
      const qText = document.createElement('span');
      qText.textContent = msg.replyTo.text;
      quote.appendChild(qAuthor);
      quote.appendChild(qText);
      bubble.appendChild(quote);
    }

    const bodySpan = document.createElement('span');
    renderTextWithSafeLinks(bodySpan, msg.text);
    bubble.appendChild(bodySpan);

    wrap.appendChild(meta);
    wrap.appendChild(bubble);
    el.chatMessages.appendChild(wrap);
    el.chatMessages.scrollTop = el.chatMessages.scrollHeight;
    refreshIcons();

    if (!isHistory && !isSelf && (!state.sidebarOpen || state.activeSidebarTab !== 'chat')) {
      state.unreadCount++;
      updateUnreadBadges();
    }
  }

  function updateUnreadBadges() {
    if (state.unreadCount > 0) {
      el.chatTabBadge.textContent = state.unreadCount > 99 ? '99+' : String(state.unreadCount);
      el.chatTabBadge.classList.remove('hidden');
      if (!state.sidebarOpen) el.unreadBadge.classList.remove('hidden');
    } else {
      el.chatTabBadge.classList.add('hidden');
      el.unreadBadge.classList.add('hidden');
    }
  }

  function renderParticipants() {
    const count = state.participants.size;
    el.participantCountBadge.textContent = String(count);
    el.peopleTabCount.textContent = String(count);
    el.participantsList.innerHTML = '';

    const sorted = Array.from(state.participants.values()).sort((a, b) => {
      if (a.isHost !== b.isHost) return a.isHost ? -1 : 1;
      if (a.id === state.myPeerId) return -1;
      if (b.id === state.myPeerId) return 1;
      return a.name.localeCompare(b.name, 'tr');
    });

    for (const p of sorted) {
      const item = document.createElement('div');
      item.className = 'participant-item';

      const left = document.createElement('div');
      left.className = 'participant-left';

      const avatar = document.createElement('div');
      avatar.className = 'avatar';
      avatar.style.background = p.color || '#6366f1';
      avatar.textContent = getInitials(p.name);

      const info = document.createElement('div');
      info.className = 'participant-info';

      const nameEl = document.createElement('div');
      nameEl.className = 'participant-name';
      nameEl.textContent = p.id === state.myPeerId ? `${p.name} (Sen)` : p.name;

      const roleEl = document.createElement('div');
      roleEl.className = 'participant-role';
      if (p.isHost) {
        const hostSpan = document.createElement('span');
        hostSpan.className = 'badge-host';
        hostSpan.textContent = 'Oda Sahibi';
        roleEl.appendChild(hostSpan);
      }
      if (p.isSharing) {
        const shareSpan = document.createElement('span');
        shareSpan.className = 'badge-sharing';
        shareSpan.textContent = p.isHost ? '• Ekran Paylaşıyor' : 'Ekran Paylaşıyor';
        roleEl.appendChild(shareSpan);
      }
      if (!p.isHost && !p.isSharing) roleEl.textContent = 'Katılımcı';

      info.appendChild(nameEl);
      info.appendChild(roleEl);
      left.appendChild(avatar);
      left.appendChild(info);

      const icons = document.createElement('div');
      icons.className = 'participant-icons';
      if (p.isSharing) {
        icons.innerHTML += `<i data-lucide="monitor" class="screen-on" title="Ekran paylaşıyor"></i>`;
      }
      icons.innerHTML += p.micOn
        ? `<i data-lucide="mic" class="mic-on" title="Mikrofon açık"></i>`
        : `<i data-lucide="mic-off" title="Mikrofon kapalı"></i>`;

      if (state.isHost && p.id !== state.myPeerId) {
        if (p.micOn) {
          const muteBtn = document.createElement('button');
          muteBtn.type = 'button';
          muteBtn.className = 'mod-action-btn';
          muteBtn.title = 'Mikrofonu sustur';
          muteBtn.innerHTML = '<i data-lucide="volume-x"></i>';
          muteBtn.addEventListener('click', () => hostMuteGuest(p.id));
          icons.appendChild(muteBtn);
        }
        const kickBtn = document.createElement('button');
        kickBtn.type = 'button';
        kickBtn.className = 'mod-action-btn kick';
        kickBtn.title = 'Odadan çıkar';
        kickBtn.innerHTML = '<i data-lucide="user-x"></i>';
        kickBtn.addEventListener('click', () => hostKickGuest(p.id));
        icons.appendChild(kickBtn);
      }

      item.appendChild(left);
      item.appendChild(icons);
      el.participantsList.appendChild(item);
    }

    refreshIcons();
  }

  // ==================== KEYBOARD SHORTCUTS & PUSH-TO-TALK ====================
  function setupKeyboardShortcuts() {
    window.addEventListener('keydown', async (e) => {
      if (el.roomView.classList.contains('hidden')) return;
      if (isTypingInField(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;

      const key = e.key.toLowerCase();
      if (key === 'm' && !e.repeat) {
        e.preventDefault();
        toggleMicrophone();
      } else if (key === 'f' && !e.repeat) {
        e.preventDefault();
        toggleFullscreen();
      } else if ((key === 'v' || e.code === 'Space') && !e.repeat) {
        e.preventDefault();
        if (!state.micEnabled && !state.pttActive) {
          state.pttActive = true;
          state.pttKey = e.code;
          el.pttBadge.classList.remove('hidden');
          await setMicrophoneEnabled(true, false);
        }
      }
    });

    window.addEventListener('keyup', (e) => {
      if (state.pttActive && e.code === state.pttKey) {
        state.pttActive = false;
        state.pttKey = null;
        el.pttBadge.classList.add('hidden');
        setMicrophoneEnabled(false, false);
      }
    });
  }

  // ==================== EVENT LISTENERS ====================
  function bindEvents() {
    el.netStatsPill.addEventListener('click', () => {
      statsToast?.remove();
      statsToast = showToast(el.netStatsPill.title, 'info');
    });
    el.tabCreate.addEventListener('click', () => switchLobbyTab('create'));
    el.tabJoin.addEventListener('click', () => switchLobbyTab('join'));

    el.btnRegenCode.addEventListener('click', () => {
      el.createRoomCode.value = generateRoomCode();
    });

    el.createForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = el.createName.value.trim();
      const code = normalizeRoomCode(el.createRoomCode.value);
      const pass = el.createPassword.value;
      if (!name || code.length < 3) {
        showLobbyError('Lütfen geçerli bir isim ve en az 3 karakterli oda kodu girin.');
        return;
      }
      localStorage.setItem('peekroom_name', name);
      startHostRoom(name, code, pass);
    });

    el.joinForm.addEventListener('submit', (e) => {
      e.preventDefault();
      const name = el.joinName.value.trim();
      const code = normalizeRoomCode(el.joinRoomCode.value);
      const pass = el.joinPassword.value;
      if (!name || code.length < 3) {
        showLobbyError('Lütfen adınızı ve geçerli bir oda kodunu girin.');
        return;
      }
      localStorage.setItem('peekroom_name', name);
      joinGuestRoom(name, code, pass);
    });

    el.joinRoomCode.addEventListener('input', () => {
      el.inviteBanner.classList.add('hidden');
    });

    el.btnCopyLink.addEventListener('click', copyInviteLink);
    el.btnEmptyCopy.addEventListener('click', copyInviteLink);
    el.btnLeaveRoom.addEventListener('click', () => leaveRoom('Odadan ayrıldın.'));

    el.btnSoundToggle.addEventListener('click', () => {
      state.soundEnabled = !state.soundEnabled;
      updateControlButtons();
      showToast(state.soundEnabled ? 'Bildirim sesleri açıldı' : 'Bildirim sesleri kapatıldı', 'info');
    });

    el.btnShareScreen.addEventListener('click', () => {
      if (state.localScreenStream) stopScreenShare(true);
      else startScreenShare();
    });
    el.btnEmptyShare.addEventListener('click', startScreenShare);
    el.btnMic.addEventListener('click', toggleMicrophone);
    el.btnDrawToggle.addEventListener('click', () => setDrawMode(!state.drawMode));

    // Floating Reactions
    el.reactionBar.addEventListener('click', (e) => {
      const btn = e.target.closest('.react-btn');
      if (!btn) return;
      sendReaction(btn.dataset.emoji);
    });

    // Drawing tools
    el.toolPen.addEventListener('click', () => {
      state.drawTool = 'pen';
      el.toolPen.classList.add('active');
      el.toolLaser.classList.remove('active');
    });
    el.toolLaser.addEventListener('click', () => {
      state.drawTool = 'laser';
      el.toolLaser.classList.add('active');
      el.toolPen.classList.remove('active');
    });
    el.colorSwatches.addEventListener('click', (e) => {
      const btn = e.target.closest('.swatch');
      if (!btn) return;
      state.drawColor = btn.dataset.color;
      el.colorSwatches.querySelectorAll('.swatch').forEach((s) => s.classList.remove('active'));
      btn.classList.add('active');
    });
    el.btnClearDraw.addEventListener('click', () => clearAnnotations(true));

    // Pointer events on overlay canvas
    el.annotationCanvas.addEventListener('pointerdown', (e) => {
      if (!state.drawMode || !canDraw()) return;
      el.annotationCanvas.setPointerCapture(e.pointerId);
      state.isPointerDown = true;
      state.lastNormPoint = pointerToNormalized(e);
      state.lastSendTs = 0;
    });

    el.annotationCanvas.addEventListener('pointermove', (e) => {
      if (!state.isPointerDown || !state.drawMode) return;
      const now = performance.now();
      if (now - state.lastSendTs < 16) return;
      state.lastSendTs = now;

      const nextPt = pointerToNormalized(e);
      const prev = state.lastNormPoint;
      if (!prev) {
        state.lastNormPoint = nextPt;
        return;
      }

      const dx = nextPt.x - prev.x;
      const dy = nextPt.y - prev.y;
      if (dx * dx + dy * dy < 0.000004) return;

      const seg = {
        x1: Number(prev.x.toFixed(4)),
        y1: Number(prev.y.toFixed(4)),
        x2: Number(nextPt.x.toFixed(4)),
        y2: Number(nextPt.y.toFixed(4)),
        color: state.drawColor,
        width: state.drawTool === 'laser' ? 4 : 3,
        tool: state.drawTool
      };

      state.lastNormPoint = nextPt;
      addAnnotationSegment(seg);
      sendControlMessage({ type: 'draw_segment', seg });
    });

    const endDraw = () => {
      state.isPointerDown = false;
      state.lastNormPoint = null;
    };
    el.annotationCanvas.addEventListener('pointerup', endDraw);
    el.annotationCanvas.addEventListener('pointercancel', endDraw);

    window.addEventListener('resize', () => { state.canvasDirty = true; });
    document.addEventListener('fullscreenchange', () => {
      state.canvasDirty = true;
      updateFullscreenIcon();
    });
    document.addEventListener('webkitfullscreenchange', () => {
      state.canvasDirty = true;
      updateFullscreenIcon();
    });
    el.screenVideo.addEventListener('loadedmetadata', () => { state.canvasDirty = true; });

    // Host moderation toggles
    el.optLockRoom.addEventListener('change', hostUpdateSettings);
    el.optHostOnlyShare.addEventListener('change', hostUpdateSettings);
    el.optAllowGuestDraw.addEventListener('change', hostUpdateSettings);

    // Stream volume & fullscreen & PiP
    el.streamVolume.addEventListener('input', () => {
      const val = parseFloat(el.streamVolume.value);
      el.screenVideo.volume = val;
      el.screenVideo.muted = val === 0;
      if (state.lkScreenAudioEl) {
        state.lkScreenAudioEl.volume = val;
        state.lkScreenAudioEl.muted = val === 0;
      }
    });

    el.btnMuteStream.addEventListener('click', () => {
      el.screenVideo.muted = !el.screenVideo.muted;
      if (state.lkScreenAudioEl) {
        state.lkScreenAudioEl.muted = el.screenVideo.muted;
        if (!el.screenVideo.muted) {
          state.lkScreenAudioEl.play().catch(() => {});
          if (state.lkRoom) state.lkRoom.startAudio().catch(() => {});
        }
      }
      el.btnMuteStream.innerHTML = el.screenVideo.muted
        ? '<i data-lucide="volume-x"></i>'
        : '<i data-lucide="volume-2"></i>';
      refreshIcons();
    });

    el.btnFullscreen.addEventListener('click', toggleFullscreen);

    el.btnPip.addEventListener('click', async () => {
      try {
        if (document.pictureInPictureElement) await document.exitPictureInPicture();
        else if (el.screenVideo.requestPictureInPicture) await el.screenVideo.requestPictureInPicture();
      } catch {
        showToast('Resim İçinde Resim bu tarayıcıda desteklenmiyor.', 'info');
      }
    });

    // Sidebar toggle & tabs
    el.btnToggleSidebar.addEventListener('click', () => {
      state.sidebarOpen = !state.sidebarOpen;
      el.roomSidebar.classList.toggle('collapsed', !state.sidebarOpen);
      if (state.sidebarOpen && state.activeSidebarTab === 'chat') {
        state.unreadCount = 0;
        updateUnreadBadges();
      }
    });

    el.sidebarTabChat.addEventListener('click', () => {
      state.activeSidebarTab = 'chat';
      state.unreadCount = 0;
      updateUnreadBadges();
      el.sidebarTabChat.classList.add('active');
      el.sidebarTabPeople.classList.remove('active');
      el.panelChat.classList.remove('hidden');
      el.panelPeople.classList.add('hidden');
    });

    el.sidebarTabPeople.addEventListener('click', () => {
      state.activeSidebarTab = 'people';
      el.sidebarTabPeople.classList.add('active');
      el.sidebarTabChat.classList.remove('active');
      el.panelPeople.classList.remove('hidden');
      el.panelChat.classList.add('hidden');
    });

    // Reply cancel & Emoji Picker
    el.btnCancelReply.addEventListener('click', cancelReply);

    el.btnEmojiToggle.addEventListener('click', (e) => {
      e.stopPropagation();
      el.emojiPicker.classList.toggle('hidden');
    });

    el.emojiPicker.addEventListener('click', (e) => {
      const btn = e.target.closest('.emoji-opt');
      if (!btn) return;
      el.chatInput.value += btn.textContent;
      el.emojiPicker.classList.add('hidden');
      el.chatInput.focus();
    });

    document.addEventListener('click', (e) => {
      if (!el.emojiPicker.contains(e.target) && !el.btnEmojiToggle.contains(e.target)) {
        el.emojiPicker.classList.add('hidden');
      }
    });

    // Chat submit (sidebar + fullscreen quick chat)
    el.chatForm.addEventListener('submit', (e) => {
      e.preventDefault();
      sendChatMessage(el.chatInput.value);
      el.chatInput.value = '';
    });

    el.fsChatForm.addEventListener('submit', (e) => {
      e.preventDefault();
      sendChatMessage(el.fsChatInput.value);
      el.fsChatInput.value = '';
      el.fsChatInput.blur();
      showStageControls(true);
    });

    // Auto-hide stage controls: tap bare video to toggle on touch/click; hover/move mouse on PC only
    el.stageVideoWrapper.addEventListener('click', (e) => {
      if (state.drawMode) return;
      const onControl = e.target.closest('.video-overlay-top, .reaction-bar, .fs-chat-form, .draw-toolbar');
      if (onControl) {
        showStageControls(true);
        return;
      }
      if (state.controlsHidden) {
        showStageControls(true);
      } else {
        hideStageControls();
      }
    });

    let lastMouseRevealTs = 0;
    el.stageVideoWrapper.addEventListener('pointermove', (e) => {
      if (e.pointerType !== 'mouse') return; // PC mouse only, never touch!
      const now = performance.now();
      if (now - lastMouseRevealTs < 200) return;
      lastMouseRevealTs = now;
      showStageControls(true);
    });

    el.stageVideoWrapper.addEventListener('pointerleave', (e) => {
      if (e.pointerType !== 'mouse') return;
      hideStageControls();
    });

    el.fsChatInput.addEventListener('focus', () => showStageControls(false));
    el.fsChatInput.addEventListener('blur', () => showStageControls(true));

    setupKeyboardShortcuts();

    // LiveKit manages its own connection. A missing PeerJS connection is
    // expected in an SFU room, including after backgrounding on mobile.
    const foreground = () => {
      if (document.hidden || state.manualLeave) return;
      if (state.lkRoom) {
        syncLiveKitParticipants();
        if (el.screenVideo.srcObject && el.screenVideo.paused) {
          el.screenVideo.play().catch(armMobileAudioUnlock);
        }
        if (!state.isHost && awaySince && Date.now() - awaySince >= 1500) notifyReturn();
      } else if (pendingResume) {
        retryResume();
      } else if (state.peer && !state.isHost && !state.hostConnection?.open &&
                 !el.roomView.classList.contains('hidden')) {
        attemptGuestReconnect();
      }
      awaySince = 0;
    };
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) awaySince = Date.now();
      else foreground();
    });
    window.addEventListener('pageshow', e => { if (e.persisted) foreground(); });
    window.addEventListener('online', () => { if (pendingResume) retryResume(); });

    window.addEventListener('beforeunload', () => {
      if (state.peer) state.peer.destroy();
    });
  }

  // ==================== BOOT ====================
  document.addEventListener('DOMContentLoaded', () => {
    initFromUrl();
    bindEvents();
    refreshIcons();
  });
})();
