(() => {
  'use strict';
  const QUALITY_PRESETS = {
    '480p30': { width: 854, height: 480, frameRate: 30, bitrate: 1_500_000, label: '480p 30FPS' },
    '720p30': { width: 1280, height: 720, frameRate: 30, bitrate: 2_800_000, label: '720p 30FPS' },
    '720p60': { width: 1280, height: 720, frameRate: 60, bitrate: 4_500_000, label: '720p 60FPS' },
    '1080p30': { width: 1920, height: 1080, frameRate: 30, bitrate: 4_500_000, label: '1080p 30FPS' },
    '1080p60': { width: 1920, height: 1080, frameRate: 60, bitrate: 6_500_000, label: '1080p 60FPS' }
  };


  async function tune(track, preset) {
    if ('contentHint' in track) track.contentHint = 'motion';
    try {
      await track.applyConstraints({
        width: { ideal: preset.width, max: preset.width },
        height: { ideal: preset.height, max: preset.height },
        frameRate: { ideal: preset.frameRate, max: preset.frameRate }
      });
    } catch { /* Some mobile browsers only support initial capture constraints. */ }
  }

  window.PeekScreen = { presets: QUALITY_PRESETS, tune };
})();
