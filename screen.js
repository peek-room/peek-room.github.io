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

  // Use presented frames on receivers, including browsers without RTP framesPerSecond.
  function playbackMeter(video) {
    let previous;
    return () => {
      const quality = video.getVideoPlaybackQuality?.();
      if (!quality) return null;
      const frames = quality.totalVideoFrames - quality.droppedVideoFrames;
      const time = performance.now();
      const last = previous;
      previous = { frames, time };
      if (!last || frames < last.frames || time - last.time < 500) return null;
      return Math.round(1000 * (frames - last.frames) / (time - last.time));
    };
  }

  window.PeekScreen = { presets: QUALITY_PRESETS, tune, playbackMeter };
})();
