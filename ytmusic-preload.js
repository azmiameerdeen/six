const {contextBridge,ipcRenderer}=require('electron');
// YouTube Music ad removal. Runs in the page before YouTube's own scripts:
// 1. removes ad slots from player data so most ads are never scheduled;
// 2. if an ad still plays, it is muted, run to its end and skipped.
// Self-contained because sandboxed preloads cannot load other local files.
function ytAdShield(){
 const adKeys=['adPlacements','adSlots','playerAds','adBreakHeartbeatParams'];
 function strip(o){
  if(o&&typeof o==='object'){
   for(const k of adKeys)if(k in o)delete o[k];
   if(o.playerResponse&&typeof o.playerResponse==='object')strip(o.playerResponse);
  }
  return o;
 }
 const parse=JSON.parse;
 JSON.parse=function(...args){return strip(parse.apply(this,args))};
 if(typeof Response!=='undefined'){
  const json=Response.prototype.json;
  Response.prototype.json=function(...args){return json.apply(this,args).then(strip)};
 }
 // Player data embedded in the first page load.
 let initial;
 try{Object.defineProperty(window,'ytInitialPlayerResponse',{configurable:true,get:()=>initial,set:v=>{initial=strip(v)}})}catch{}
 // Fallback for ads that still get through.
 // Ads and songs share one <video>, so undo the mute as soon as the ad is gone.
 let mutedVideo=null;
 if(typeof document!=='undefined'&&typeof setInterval!=='undefined')setInterval(()=>{
  const player=document.querySelector('.ad-showing');
  if(!player){if(mutedVideo){mutedVideo.muted=false;mutedVideo=null}return}
  const video=player.querySelector('video');
  if(video){if(!video.muted){video.muted=true;mutedVideo=video}if(isFinite(video.duration)&&video.duration>0)video.currentTime=video.duration}
  document.querySelector('.ytp-ad-skip-button,.ytp-ad-skip-button-modern,.ytp-skip-ad-button')?.click();
 },500);
 return strip;
}
// The gentle option: block nothing and change nothing in YouTube's data. When an ad plays, mute it and run it at
// 16x so it is over in a second or two, and click Skip if one is offered. Ad requests and their reports all
// happen as normal; afterwards the sound and speed are put back.
function ytAdSkipper(){
 let saved=null;
 setInterval(()=>{
  const player=document.querySelector('.ad-showing');
  if(!player){
   if(saved){saved.video.muted=saved.muted;saved.video.playbackRate=saved.rate;saved=null}
   return;
  }
  const video=player.querySelector('video');
  if(!video)return;
  if(!saved)saved={video,muted:video.muted,rate:video.playbackRate||1};
  video.muted=true;video.playbackRate=16;
  document.querySelector('.ytp-skip-ad-button,.ytp-ad-skip-button-modern,.ytp-ad-skip-button')?.click();
 },300);
}
// Records why playback stops, to Six's local diagnostics log (never sent anywhere), and answers YouTube
// Music's "Continue watching?" prompt, which pauses music until it is clicked.
function ytDiagnostics(){
 const send=line=>{try{window.__sixDiag.log(line)}catch{}};
 const log=(what,extra)=>send(JSON.stringify({what,vis:document.visibilityState,...extra}));
 // What the page can see about this browser, once (YouTube may treat an embedded app differently).
 try{
  const brands=(navigator.userAgentData&&navigator.userAgentData.brands||[]).map(b=>b.brand+' '+b.version).join(', ');
  log('environment',{ua:String(navigator.userAgent).slice(0,160),brands,webdriver:navigator.webdriver===true,chromeObject:typeof window.chrome,languages:String((navigator.languages||[]).join(','))});
 }catch{}
 try{
  if(navigator.requestMediaKeySystemAccess)navigator.requestMediaKeySystemAccess('com.widevine.alpha',[{initDataTypes:['cenc'],audioCapabilities:[{contentType:'audio/mp4;codecs="mp4a.40.2"'}]}]).then(()=>log('widevine available',{}),e=>log('widevine unavailable',{error:String(e).slice(0,120)}));
 }catch{}
 let lastInput=0;
 for(const type of ['pointerdown','keydown','wheel'])document.addEventListener(type,()=>{lastInput=Date.now()},true);
 const snapshot=el=>({time:Math.round(el.currentTime||0),of:Math.round(el.duration)||0,ended:!!el.ended,ready:el.readyState,muted:!!el.muted,ad:!!document.querySelector('.ad-showing'),
  youThere:!!document.querySelector('ytmusic-you-there-renderer'),byUser:Date.now()-lastInput<1500});
 for(const type of ['pause','ended','error','stalled'])
  document.addEventListener(type,e=>{if(typeof HTMLMediaElement!=='undefined'&&e.target instanceof HTMLMediaElement)log(type,snapshot(e.target))},true);
 // Pauses asked for from outside the page: media keys, a headset, the desktop's media controls.
 const session=typeof navigator!=='undefined'&&navigator.mediaSession;
 if(session&&typeof session.setActionHandler==='function'){
  const original=session.setActionHandler.bind(session);
  session.setActionHandler=(action,handler)=>original(action,action==='pause'&&typeof handler==='function'?function(...args){log('media control asked to pause',{});return handler.apply(this,args)}:handler);
 }
 let answered=false,errorShown=false;const hooked=new WeakSet();
 if(typeof setInterval!=='undefined')setInterval(()=>{
  // YouTube's own "Something went wrong" screen: note it once, with the text and where its Learn more link goes.
  const failure=document.querySelector('yt-player-error-message-renderer,.ytp-error');
  const visible=failure&&(typeof failure.checkVisibility!=='function'||failure.checkVisibility());
  // The player's own account of the failure (read only), and its error events.
  try{
   const pl=document.querySelector('#movie_player');
   if(pl&&typeof pl.addEventListener==='function'&&!hooked.has(pl)){hooked.add(pl);pl.addEventListener('onError',code=>log('player onError',{code}))}
  }catch{}
  if(visible&&!errorShown){errorShown=true;let why={};try{const pl=document.querySelector('#movie_player');const ps=pl&&pl.getPlayerResponse&&pl.getPlayerResponse().playabilityStatus;if(ps)why={status:ps.status,reason:String(ps.reason||'').slice(0,100)};if(pl&&pl.getPlayerState)why.state=pl.getPlayerState()}catch{}log('player state at the error',why);let more='';try{more=new URL(failure.querySelector('a')?.href||'').hostname+new URL(failure.querySelector('a').href).pathname.slice(0,40)}catch{}log('YouTube showed a player error',{text:(failure.textContent||'').replace(/\s+/g,' ').trim().slice(0,160),learnMore:more})}
  if(!visible)errorShown=false;
  const prompt=document.querySelector('ytmusic-you-there-renderer');
  if(!prompt){answered=false;return}
  const yes=[...prompt.querySelectorAll('button,[role=button]')].find(b=>/yes|continue/i.test(b.textContent||b.getAttribute('aria-label')||''));
  if(!answered){answered=true;log(yes?'answered the Continue watching prompt':'Continue watching prompt shown, no button found',{})}
  if(yes)yes.click();
 },4000);
}
 // Ad removal only runs when Six was asked to start it (the tray switch); everything else here is passive.
function ytAdsRequested(argv){return (argv||[]).includes('--six-yt-ads=1')}
function ytSkipRequested(argv){return (argv||[]).includes('--six-yt-skip=1')}
function ytCleanRequested(argv){return (argv||[]).includes('--six-yt-clean=1')}
if(typeof location!=='undefined'&&location.protocol==='https:'&&['music.youtube.com','www.youtube.com','youtube.com'].includes(location.hostname)&&!ytCleanRequested(typeof process!=='undefined'?process.argv:[])){
 contextBridge.exposeInMainWorld('__sixDiag',{log:line=>{if(typeof line==='string')ipcRenderer.send('six-diag',line.slice(0,400))}});
 const args=typeof process!=='undefined'?process.argv:[];
 if(ytAdsRequested(args))contextBridge.executeInMainWorld({func:ytAdShield});         // blocks and strips (it also skips ads)
 else if(ytSkipRequested(args))contextBridge.executeInMainWorld({func:ytAdSkipper}); // only mutes and speeds up
 contextBridge.executeInMainWorld({func:ytDiagnostics});
}
if(typeof module!=="undefined")module.exports={ytAdShield,ytAdSkipper,ytDiagnostics,ytAdsRequested,ytSkipRequested,ytCleanRequested}; // for tests
