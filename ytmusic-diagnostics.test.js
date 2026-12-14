const {test,mock}=require('node:test'),assert=require('node:assert/strict');
const Module=require('node:module'),load=Module._load;
Module._load=function(req,...a){return req==='electron'?{contextBridge:{executeInMainWorld(){throw new Error('must not run outside YouTube')}},ipcRenderer:{}}:load.call(this,req,...a)};
const {ytDiagnostics}=require('./ytmusic-preload');Module._load=load;
class FakeMedia{constructor(o={}){Object.assign(this,{currentTime:61.4,duration:200,ended:false,readyState:4,muted:false},o)}}
function page({prompt=null,ad=false,failure=null,player=null,widevine=null}={}){
 const lines=[],env=[],handlers={},actions={};
 globalThis.window=globalThis;globalThis.HTMLMediaElement=FakeMedia;
 globalThis.__sixDiag={log:l=>{const o=JSON.parse(l);(o.what==='environment'?env:lines).push(o)}};
 globalThis.document={visibilityState:'hidden',addEventListener:(t,h)=>{(handlers[t]??=[]).push(h)},
  querySelector:sel=>sel==='.ad-showing'?(ad?{}:null):sel==='ytmusic-you-there-renderer'?prompt:sel==='yt-player-error-message-renderer,.ytp-error'?failure:sel==='#movie_player'?player:null};
 globalThis.navigator={userAgent:'Mozilla/5.0 Test',userAgentData:{brands:[{brand:'Chromium',version:'148'},{brand:'Electron',version:'44'}]},webdriver:false,languages:['en-US','ms'],mediaSession:{setActionHandler:(a,h)=>{actions[a]=h}},...(widevine?{requestMediaKeySystemAccess:widevine}:{})};
 return {lines,env,fire:(t,target)=>handlers[t]?.forEach(h=>h({target})),actions};
}
const cleanup=()=>{for(const k of ['window','HTMLMediaElement','__sixDiag','document','navigator'])delete globalThis[k]};
test('a pause is logged with the state of the player, and who caused it',()=>{
 mock.timers.enable({apis:['setInterval']});const p=page();try{
  ytDiagnostics();p.fire('pause',new FakeMedia());
  assert.deepEqual({...p.lines[0]},{what:'pause',vis:'hidden',time:61,of:200,ended:false,ready:4,muted:false,ad:false,youThere:false,byUser:false});
  p.fire('pointerdown');p.fire('pause',new FakeMedia());assert.equal(p.lines[1].byUser,true);
  p.fire('ended',new FakeMedia({ended:true}));p.fire('error',new FakeMedia());assert.deepEqual(p.lines.map(l=>l.what),['pause','pause','ended','error']);
  p.fire('pause',{});assert.equal(p.lines.length,4); // not a media element
 }finally{mock.timers.reset();cleanup()}
});
test('a pause requested by a media key or headset is logged and still handled',()=>{
 mock.timers.enable({apis:['setInterval']});const p=page();try{
  ytDiagnostics();let handled=0;
  navigator.mediaSession.setActionHandler('pause',()=>{handled++});navigator.mediaSession.setActionHandler('play',()=>{});
  p.actions.pause();assert.equal(handled,1);assert.equal(p.lines.at(-1).what,'media control asked to pause');assert.equal(typeof p.actions.play,'function');
 }finally{mock.timers.reset();cleanup()}
});
test('the Continue watching prompt is answered once, and only with a matching button',()=>{
 mock.timers.enable({apis:['setInterval']});
 try{
  let clicks=0;const yes={textContent:' Yes ',getAttribute:()=>null,click:()=>clicks++},no={textContent:'Settings',getAttribute:()=>null,click:()=>assert.fail('wrong button')};
  const prompt={querySelectorAll:()=>[no,yes]};
  const p=page({prompt});ytDiagnostics();
  mock.timers.tick(4000);mock.timers.tick(4000);
  assert.equal(clicks,2);assert.equal(p.lines.filter(l=>l.what==='answered the Continue watching prompt').length,1);
 }finally{mock.timers.reset();cleanup()}
 mock.timers.enable({apis:['setInterval']});
 try{
  const p=page({prompt:{querySelectorAll:()=>[{textContent:'Settings',getAttribute:()=>null,click:()=>assert.fail('wrong button')}]}});ytDiagnostics();
  mock.timers.tick(4000);assert.equal(p.lines[0].what,'Continue watching prompt shown, no button found');
 }finally{mock.timers.reset();cleanup()}
});
test('YouTube\'s own error screen is noted once, with its text and where Learn more goes',()=>{
 mock.timers.enable({apis:['setInterval']});
 try{
  let shown=true;
  const failure={textContent:'  Something went wrong.\n Refresh or try again later.   Learn more ',checkVisibility:()=>shown,querySelector:()=>({href:'https://support.google.com/youtube/answer/12345?hl=en'})};
  const p=page({failure});ytDiagnostics();
  mock.timers.tick(4000);mock.timers.tick(4000);
  const logged=p.lines.filter(l=>l.what==='YouTube showed a player error');
  assert.equal(logged.length,1);assert.equal(logged[0].text,'Something went wrong. Refresh or try again later. Learn more');assert.equal(logged[0].learnMore,'support.google.com/youtube/answer/12345');
  shown=false;mock.timers.tick(4000);shown=true;mock.timers.tick(4000);      // gone, then back: noted again
  assert.equal(p.lines.filter(l=>l.what==='YouTube showed a player error').length,2);
 }finally{mock.timers.reset();cleanup()}
});
test('the ad remover only runs when Six was started with the ad switch on',()=>{
 const {ytAdsRequested}=require('./ytmusic-preload');
 assert.equal(ytAdsRequested(['electron','app','--six-yt-ads=1']),true);
 assert.equal(ytAdsRequested(['electron','app']),false);assert.equal(ytAdsRequested(undefined),false);assert.equal(ytAdsRequested(['--six-yt-ads=0']),false);
});
test('the gentle skipper mutes and speeds up an ad, clicks Skip, and puts sound and speed back afterwards',()=>{
 mock.timers.enable({apis:['setInterval']});
 const {ytAdSkipper,ytSkipRequested}=require('./ytmusic-preload');
 try{
  const video={muted:false,playbackRate:1};let skips=0,adOn=true;
  const skip={click:()=>skips++};
  globalThis.document={querySelector:sel=>sel==='.ad-showing'?(adOn?{querySelector:()=>video}:null):/ytp-skip-ad-button/.test(sel)?skip:null};
  ytAdSkipper();
  mock.timers.tick(300);assert.equal(video.muted,true);assert.equal(video.playbackRate,16);assert.equal(skips,1);
  adOn=false;mock.timers.tick(300);assert.equal(video.muted,false);assert.equal(video.playbackRate,1);
  video.muted=true;adOn=true;mock.timers.tick(300);adOn=false;mock.timers.tick(300);assert.equal(video.muted,true);  // a mute you chose stays
  assert.equal(ytSkipRequested(['x','--six-yt-skip=1']),true);assert.equal(ytSkipRequested(['x']),false);
 }finally{mock.timers.reset();delete globalThis.document}
});
test('what the page can see about the browser is logged once at start',()=>{
 mock.timers.enable({apis:['setInterval']});
 try{const p=page();ytDiagnostics();
  assert.equal(p.env.length,1);assert.equal(p.env[0].ua,'Mozilla/5.0 Test');assert.equal(p.env[0].brands,'Chromium 148, Electron 44');
  assert.equal(p.env[0].webdriver,false);assert.equal(p.env[0].languages,'en-US,ms');assert.equal(p.lines.length,0);
 }finally{mock.timers.reset();cleanup()}
});
test('the player\'s own reason and error events are logged, and whether Widevine is available',async()=>{
 mock.timers.enable({apis:['setInterval']});
 try{
  const handlers={};
  const player={addEventListener:(n,h)=>{handlers[n]=h},getPlayerResponse:()=>({playabilityStatus:{status:'ERROR',reason:'Something went wrong'}}),getPlayerState:()=>-1};
  const failure={textContent:'Something went wrong',checkVisibility:()=>true,querySelector:()=>null};
  const p=page({failure,player,widevine:async()=>({})});ytDiagnostics();
  mock.timers.tick(4000);handlers.onError(150);await Promise.resolve();await Promise.resolve();
  assert.ok(p.lines.some(l=>l.what==='player onError'&&l.code===150));
  const st=p.lines.find(l=>l.what==='player state at the error');assert.equal(st.status,'ERROR');assert.equal(st.reason,'Something went wrong');assert.equal(st.state,-1);
  assert.ok(p.lines.some(l=>l.what==='widevine available'));
 }finally{mock.timers.reset();cleanup()}
 mock.timers.enable({apis:['setInterval']});
 try{
  const p=page({widevine:async()=>{throw new Error('not supported')}});ytDiagnostics();await Promise.resolve();await Promise.resolve();await Promise.resolve();
  assert.ok(p.lines.some(l=>l.what==='widevine unavailable'&&/not supported/.test(l.error)));
 }finally{mock.timers.reset();cleanup()}
});
test('the untouched mode is asked for by its own argument and is the only one that leaves the page alone',()=>{
 const {ytCleanRequested}=require('./ytmusic-preload');
 assert.equal(ytCleanRequested(['electron','app','--six-yt-clean=1']),true);
 assert.equal(ytCleanRequested(['electron','app','--six-yt-ads=1']),false);assert.equal(ytCleanRequested(undefined),false);
});
