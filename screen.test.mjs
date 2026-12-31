import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

const window = {};
runInNewContext(readFileSync(new URL('screen.js', import.meta.url), 'utf8'), { window });
const { createMeter } = window.PeekScreen;

test('Non-reporting playback counter uses measured inbound rate and preserves stalls', () => {
  const video = { getVideoPlaybackQuality: () => ({totalVideoFrames:0, droppedVideoFrames:0}) };
  const meter = createMeter(video, true);
  const report = n => new Map([['v',{id:'v',type:'inbound-rtp',mediaType:'video',framesDecoded:n}]]);
  meter.sample(report(12), 0);
  const sample = meter.sample(report(102), 2000);
  assert.equal(sample.fps, 45);
  assert.equal(sample.fallback, true);
  assert.equal(meter.sample(report(102), 4000).fps, 0);
  video.paused = true;
  assert.equal(meter.sample(report(222), 6000).fps, 0);
});

test('Presented frames override inbound rate and stop cancels callback', () => {
  let callback, cancelled;
  const meter = createMeter({
    requestVideoFrameCallback(fn) { callback = fn; return 4; },
    cancelVideoFrameCallback(id) { cancelled = id; }
  }, true);
  const stats = new Map([['v',{id:'v',type:'inbound-rtp',kind:'video',framesPerSecond:60}]]);
  callback(0,{presentedFrames:1});
  meter.sample(stats,0);
  callback(2000,{presentedFrames:61});
  assert.equal(meter.sample(stats,2000).fps,30);
  meter.stop();
  assert.equal(cancelled,4);
});

test('Only raise a lower explicit sender cap, preserving bitrate and resolution', async () => {
  let writes = 0;
  const params = {encodings:[{maxFramerate:30,maxBitrate:6500000}], degradationPreference:'maintain-resolution'};
  const sender = {getParameters:()=>params,setParameters:()=>writes++};
  await window.PeekScreen.tuneSender(sender,{frameRate:60});
  await window.PeekScreen.tuneSender(sender,{frameRate:60});
  assert.equal(writes,1);
  assert.equal(params.encodings[0].maxFramerate,60);
  assert.equal(params.encodings[0].maxBitrate,6500000);
  assert.equal(params.degradationPreference,'maintain-resolution');
});

test('Prefer efficient H264, use smooth VP8 on software encoders, tolerate missing probes', async () => {
  const { chooseCodec, presets } = window.PeekScreen;
  const probe = hardware => ({encodingInfo: async ({video}) => ({
    supported:true, smooth:true, powerEfficient:hardware && video.contentType === 'video/H264'
  })});
  assert.equal(await chooseCodec(probe(true), presets.auto60),'h264');
  assert.equal(await chooseCodec(probe(false), presets.auto60),'vp8');
  assert.equal(await chooseCodec(null, presets.auto60),'h264');
});

test('Adaptive mode has a scale floor, waits before restoring, ignores low source FPS', async () => {
  const params = {encodings:[{}]};
  const scales=[];
  const update=window.PeekScreen.adaptiveSender({
    getParameters:()=>params, setParameters:p=>scales.push(p.encodings[0].scaleResolutionDownBy)
  },1080);
  for(let i=0;i<4;i++)await update({capture:24,fps:24,limitation:'none'});
  assert.equal(scales.length,0);
  for(let i=0;i<6;i++)await update({capture:60,fps:29,limitation:'bandwidth',frameHeight:i<2?866:720});
  assert.deepEqual(scales,[866/720]);
  for(let i=0;i<19;i++)await update({capture:60,fps:58,limitation:'none'});
  assert.equal(scales.length,1);
  await update({capture:60,fps:58,limitation:'none'});
  assert.deepEqual(scales,[866/720,1]);
});
