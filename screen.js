(() => {
  'use strict';
  const QUALITY_PRESETS = {
    '480p30': { width: 854, height: 480, frameRate: 30, bitrate: 1_500_000, label: '480p 30FPS' },
    '720p30': { width: 1280, height: 720, frameRate: 30, bitrate: 2_800_000, label: '720p 30FPS' },
    '720p60': { width: 1280, height: 720, frameRate: 60, bitrate: 4_500_000, label: '720p 60FPS' },
    '1080p30': { width: 1920, height: 1080, frameRate: 30, bitrate: 4_500_000, label: '1080p 30FPS' },
    '1080p60': { width: 1920, height: 1080, frameRate: 60, bitrate: 6_500_000, label: '1080p 60FPS' },
    'auto60': { width: 1920, height: 1080, frameRate: 60, bitrate: 6_500_000, adaptive: true, label: 'Akıcı 60 FPS' }
  };

  // Probe before the share button is clicked, without delaying getDisplayMedia.
  async function chooseCodec(capabilities, preset) {
    if (!capabilities?.encodingInfo) return 'h264';
    const probe = contentType => capabilities.encodingInfo({
      type: 'webrtc', video: { contentType, width: preset.width, height: preset.height,
        bitrate: preset.bitrate, framerate: preset.frameRate }
    });
    try {
      const [h264, vp8] = await Promise.all([probe('video/H264'), probe('video/VP8')]);
      if (h264.supported && h264.powerEfficient && h264.smooth) return 'h264';
      if (vp8.supported && vp8.smooth) return 'vp8';
    } catch { /* Older browsers may not support WebRTC capability probes. */ }
    return 'h264';
  }

  // Only the opt-in adaptive mode may resize the outgoing video. Never use
  // the preview size as the output size and never compound scale factors.
  function adaptiveSender(sender, height) {
    let low = 0, recovered = 0, pending = false, reduced = false;
    let recoverySamples = 20;
    return async ({ fps, capture, limitation, frameHeight }) => {
      if (!sender || pending) return;
      const limited = limitation === 'cpu' || limitation === 'bandwidth';
      const pressure = limited || (capture >= 50 && fps < capture * 0.86);
      low = fps > 0 && fps < 50 && pressure ? low + 1 : 0;
      recovered = fps >= 56 && !limited ? recovered + 1 : 0;
      if (low < 2 && (!reduced || recovered < recoverySamples)) return;
      const restore = recovered >= recoverySamples;
      low = recovered = 0;
      pending = true;
      try {
        const params = sender.getParameters();
        if (params.encodings?.length !== 1) return;
        const enc = params.encodings[0];
        // The selected tab can be shorter than the capture settings at startup.
        const current = enc.scaleResolutionDownBy || 1;
        const sourceHeight = frameHeight ? frameHeight * current : height;
        const scale = restore ? 1 : Math.min(1.5, sourceHeight / 720);
        if (!(scale >= 1) || Math.abs(current - scale) < 0.005) return;
        enc.scaleResolutionDownBy = scale;
        await sender.setParameters(params);
        reduced = !restore;
        if (restore) recoverySamples = Math.min(120, recoverySamples * 2);
      } catch { /* Browsers without dynamic scaling keep the selected preset. */ }
      finally { pending = false; }
    };
  }

  async function tune(track, preset) {
    if ('contentHint' in track) track.contentHint = 'motion';
    const { width, height, frameRate } = preset;
    const rate = { ideal: frameRate, max: frameRate };
    // Apply exact constraints only after the user selects a capture surface.
    // Keep non-widescreen windows uncropped and allow smaller sources.
    const source = track.getSettings?.() || {};
    if (!source.width || !source.height ||
        Math.abs(source.width / source.height - width / height) < 0.01) {
      try {
        await track.applyConstraints({
          width: { exact: width }, height: { exact: height }, frameRate: rate
        });
        return;
      } catch { /* Retry with flexible dimensions below. */ }
    }
    try {
      await track.applyConstraints({
        width: { ideal: width, max: width },
        height: { ideal: height, max: height },
        frameRate: rate
      });
    } catch { /* Retain the browser's initial capture if constraints are unsupported. */ }
  }

  // Some senders retain an earlier frame-rate ceiling after capture starts.
  // Only adjust an explicit lower ceiling on a single screen encoding.
  async function tuneSender(sender, preset) {
    if (!sender?.getParameters) return;
    try {
      const params = sender.getParameters();
      if (params.encodings?.length !== 1) return;
      const encoding = params.encodings[0];
      if (encoding.maxFramerate > 0 && encoding.maxFramerate < preset.frameRate) {
        encoding.maxFramerate = preset.frameRate;
        await sender.setParameters(params);
      }
    } catch { /* Keep the negotiated settings when the browser rejects changes. */ }
  }

  // Keep the playback and RTP counters independent. Some mobile browsers
  // expose a permanent zero for MediaStream video playback quality.
  function createMeter(video, receiver) {
    let last, callback, presented, stopped = false;
    function observe(_, meta) {
      if (stopped) return;
      presented = meta.presentedFrames;
      callback = video.requestVideoFrameCallback(observe);
    }
    if (receiver && video.requestVideoFrameCallback) callback = video.requestVideoFrameCallback(observe);

    function sample(report, now = performance.now()) {
      let rtp, source, ping;
      report?.forEach(r => {
        if (r.type === 'candidate-pair' && r.nominated && r.state === 'succeeded' &&
            Number.isFinite(r.currentRoundTripTime)) ping = Math.round(r.currentRoundTripTime * 1000);
        if ((r.kind || r.mediaType) !== 'video') return;
        if (r.type === 'media-source') source = r;
        if (r.type === (receiver ? 'inbound-rtp' : 'outbound-rtp') && !r.isRemote &&
            (!rtp || (r.framesPerSecond || 0) > (rtp.framesPerSecond || 0))) rtp = r;
      });
      source = report?.get?.(rtp?.mediaSourceId) || source;
      let quality;
      try { if (receiver) quality = video.getVideoPlaybackQuality?.(); } catch {}
      const current = {
        now, id: rtp?.id, presented,
        played: quality?.totalVideoFrames - quality?.droppedVideoFrames,
        decoded: rtp?.framesDecoded, sent: rtp?.framesSent,
        encoded: rtp?.framesEncoded, captured: source?.frames
      };
      function rate(key) {
        if (!last || last.id !== current.id || now - last.now < 500) return null;
        const diff = current[key] - last[key];
        return Number.isFinite(diff) && diff >= 0 ? Math.round(diff * 1000 / (now - last.now)) : null;
      }
      const live = Number.isFinite(rtp?.framesPerSecond) ? Math.round(rtp.framesPerSecond) : null;
      const output = receiver ? rate('decoded') : rate('sent');
      const transport = output > 0 ? output : (live ?? output);
      const played = rate('presented') || rate('played');
      const fps = receiver ? (video.paused ? 0 : played || transport) : transport;
      const size = rtp?.frameWidth ? rtp.frameWidth + '×' + rtp.frameHeight :
        (video.videoWidth ? video.videoWidth + '×' + video.videoHeight : '');
      const reason = { cpu: 'İşlemci sınırı', bandwidth: 'Ağ sınırı', other: 'Diğer sınır' }[rtp?.qualityLimitationReason];
      const capture = rate('captured') ?? source?.framesPerSecond;
      const encoded = rate('encoded');
      const format = n => Number.isFinite(n) ? Math.round(n) + ' FPS' : '—';
      const detail = [size, ...(receiver ?
        ['Oynatma ' + format(played || null), 'Alım ' + format(transport)] :
        ['Yakalama ' + format(capture), 'Kodlama ' + format(encoded), 'Gönderim ' + format(transport), reason]
      )].filter(Boolean).join(' • ');
      last = current;
      return { fps, ping, detail, capture, encoded, frameHeight: rtp?.frameHeight, limitation: rtp?.qualityLimitationReason,
        fallback: receiver && !played && fps > 0 };
    }

    return { sample, stop() {
      stopped = true;
      if (callback != null) video.cancelVideoFrameCallback?.(callback);
    }};
  }

  window.PeekScreen = { presets: QUALITY_PRESETS, tune, tuneSender, createMeter, chooseCodec, adaptiveSender };
})();
