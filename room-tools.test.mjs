import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {runInNewContext} from 'node:vm';

const window={};
for (const file of ['room-tools.js','screen.js']) {
  runInNewContext(readFileSync(new URL(file,import.meta.url),'utf8'),{window});
}
const {qualityPolicy, estimateDelay} = window.PeekTools;

test('Quality adapts independently, ignores one-off loss and recovers gradually',()=>{
  const pc=qualityPolicy(),phone=qualityPolicy();
  assert.equal(phone({loss:.09}),false);
  assert.equal(phone({loss:.09}),true);
  assert.equal(pc({ping:75}),false);
  for(let i=0;i<5;i++) assert.equal(phone({ping:95,loss:0}),true);
  assert.equal(phone({ping:95,loss:0}),false);
  for(let i=0;i<8;i++) assert.equal(pc({fps:10}),false);
});

test('Prefer remote capture timing; never display raw RTT as video latency',()=>{
  const viewer={status:1,ping:60,renderMs:40};
  assert.equal(estimateDelay(viewer,null,true),null);
  assert.equal(estimateDelay(viewer,{ping:90,encodeMs:5},true),120);
  assert.equal(estimateDelay(viewer,{encodeMs:5},false),75);
  assert.equal(estimateDelay({...viewer,latency:153},null,true),153);
  assert.equal(estimateDelay({...viewer,status:2,latency:120},null,true),null);
});

test('Stale frame timing expires and playback delay excludes future display times',()=>{
  let callback;
  const meter=window.PeekScreen.createMeter({requestVideoFrameCallback(cb){callback=cb}},true);
  callback(190,{expectedDisplayTime:200,captureTime:70,receiveTime:160,presentedFrames:1});
  const sample=meter.sample(null,300);
  assert.equal(sample.latency,130);
  assert.equal(sample.renderMs,40);
  assert.equal(meter.sample(null,4200).latency,null);
  meter.stop();
});

test('Simulcast tuning leaves the low layer intact',async()=>{
  const params={encodings:[{maxFramerate:20,scaleResolutionDownBy:3},{maxFramerate:30}]};
  const sender={getParameters:()=>params,setParameters:()=>{}};
  await window.PeekScreen.tuneSender(sender,{frameRate:60});
  assert.equal(params.encodings[0].maxFramerate,20);
  assert.equal(params.encodings[1].maxFramerate,60);
  const adjust=window.PeekScreen.adaptiveSender(sender,1080);
  for(let i=0;i<3;i++)await adjust({fps:30,capture:60,limitation:'cpu',frameHeight:i<2?1080:720});
  assert.equal(params.encodings[1].scaleResolutionDownBy,1.5);
  assert.equal(params.encodings[0].scaleResolutionDownBy,3);
});
