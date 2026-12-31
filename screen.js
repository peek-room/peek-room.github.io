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
