const {components,desktopCapturer,app,BrowserWindow,WebContentsView,ipcMain,shell,dialog,Tray,Menu,nativeImage,session,clipboard,Notification}=require('electron');
const {execFile}=require('node:child_process');
const {checkForUpdate}=require('./electron-update');
const {stageUpdate,pruneOldVersions,readBad}=require('./self-update');
const {measureMemory,describeMemory,availableMB}=require('./memory');
const {watchMedia,codecProbe}=require('./media-log');
const os=require('node:os');
const {notificationsAllowed,audioMuted,browserUserAgent,popupAllowed,authUserAgent,isGoogleAuth,sanitizeAuthHeaders,clientHintsFromBrands,addClientHints}=require('./notification-policy');
const {teamsMediaAllowed,protectedMediaAllowed,clipboardWriteAllowed,persistentStorageAllowed}=require('./media-policy');
const {jumpTelegramLatest}=require('./telegram-latest');
const {makeScreenShareHandler,sourceLabel}=require('./screen-sharing');
const {updateRenderingPriority}=require('./rendering-priority');
const {layoutServiceView,mountServiceView,hideServiceView,showServiceView}=require('./service-views');
const {contentStyle,authStyle}=require('./content-style');
const {applyAdblock}=require('./adblock');
const {contextMenuItems}=require('./context-menu');
const path=require('node:path'),fs=require('node:fs');
const {services,startupServices,sleepCandidates,discardCandidates,nextLowMemory,idleDelays,recentlyAudible,safeURL,alwaysAwake,opensInBrowser}=require('./policy');
app.setName('Six');
// Cap each service's HTTP cache (Chromium otherwise grows it to gigabytes per service).
app.commandLine.appendSwitch('disk-cache-size',String(256*1024*1024));
// Hardware video decode/encode through VA-API (Intel media driver), for calls and videos.
// Turn off with "_hardwareVideo": false in settings.json if video misbehaves.
let hardwareVideo=true;try{hardwareVideo=JSON.parse(fs.readFileSync(path.join(app.getPath('userData'),'settings.json'),'utf8'))._hardwareVideo!==false}catch{}
if(hardwareVideo)app.commandLine.appendSwitch('enable-features','AcceleratedVideoDecodeLinuxGL,AcceleratedVideoDecodeLinuxZeroCopyGL,AcceleratedVideoEncoder,VaapiIgnoreDriverChecks');
// castlabs Electron ships Widevine through a component updater; stock Electron has no `components`.
const widevineReady=app.whenReady().then(()=>components?.whenReady()).catch(err=>console.warn('Six: Widevine unavailable',err));
if(!app.requestSingleInstanceLock()){app.quit()}else{
let lowMemory=false,win,tray,updateInfo=null,updating=false,active=null,quitting=false,settings={},shutdownFlushing=false,shutdownSaved=false,sessions=new Set(),views=new Map(),popups=new Map(),crashes=new Map();
// Write then rename, so a crash or power loss mid-save cannot leave a half-written settings file.
function save(){const file=path.join(app.getPath('userData'),'settings.json');try{fs.writeFileSync(file+'.tmp',JSON.stringify(settings));fs.renameSync(file+'.tmp',file)}catch(err){console.warn('Six: could not save settings',err.message)}}
let memorySample={at:0,total:0,services:{}},memoryBusy=false;
// Measured in the background (reading /proc is not instant); callers get the latest finished sample.
function sampledMemory(){
 if(!memoryBusy&&Date.now()-memorySample.at>=15000){
  memoryBusy=true;
  measureMemory(app.getAppMetrics(),views).then(m=>{memorySample={at:Date.now(),...m}}).catch(()=>{}).finally(()=>{memoryBusy=false});
 }
 return memorySample.total;
}
function syncRenderingPriority(){updateRenderingPriority(views,active,win)}
function state(){if(!win||win.isDestroyed())return;win.webContents.send('state',{active,quiet:!!settings._quiet,muteAll:!!settings._muteAll,services:services.map(s=>({...s,loaded:views.has(s.id),sleeping:!!views.get(s.id)?.sleeping,notifications:notificationsAllowed(settings,s.id),muted:audioMuted(settings,s.id),keepAlive:alwaysAwake.has(s.id)||!!settings[s.id],alwaysAwake:alwaysAwake.has(s.id),memoryMB:memorySample.services[s.id]||0,external:opensInBrowser(s.id,settings)})),memory:sampledMemory()})}
function layout(){for(const e of views.values())layoutServiceView(win,e)}
function release(id){const e=views.get(id);if(!e)return;e.view.webContents.session.flushStorageData();views.delete(id);if(e.attached)win.contentView.removeChildView(e.view);e.view.webContents.close({waitForBeforeUnload:false})}
// Freeze page timers without destroying its renderer or in-memory state.
function setSleeping(id,sleeping){
 const e=views.get(id);if(!e)return Promise.resolve();
 e.lifecycle=(e.lifecycle||Promise.resolve()).then(async()=>{
  const wc=e.view.webContents;
  if(quitting||views.get(id)!==e||wc.isDestroyed())return;
  if(sleeping&&(id===active||alwaysAwake.has(id)||settings[id]||(id==='teams'&&(!e.callMonitorReady||e.callActive||e.sharePickerOpen))||wc.isCurrentlyAudible()||recentlyAudible(e,Date.now())||wc.isLoading()||[...popups.values()].includes(id)))return;
  if(!!e.sleeping===sleeping)return;
  if(!wc.debugger.isAttached()){wc.debugger.attach('1.3');e.lifecycleDebugger=true}
  else if(!e.mediaDebugger)return; // Leave a user-opened developer session alone.
  await wc.debugger.sendCommand('Page.setWebLifecycleState',{state:sleeping?'frozen':'active'});
  e.sleeping=sleeping;e.sleptAt=sleeping?Date.now():0;
  diag(id+(sleeping?' paused after being idle':' resumed'));
  if(!sleeping&&e.lifecycleDebugger){wc.debugger.detach();e.lifecycleDebugger=false}
  state();
 }).catch(()=>{if(!e.view.webContents.isDestroyed())console.warn('Six: could not change '+id+' sleep state')});
 return e.lifecycle;
}
// Record which hosts were blocked per service (adblock-blocked.txt in Six's data folder) to diagnose broken pages.
const blockedHosts=new Map();let blockedWrite=null;
// Small local diagnostics log (~/.config/Six/diagnostics.log): when services pause or close, and YouTube
// Music's own pauses. Trimmed when it passes 200 KB. Nothing is sent anywhere.
function diag(line){
 try{
  const file=path.join(app.getPath('userData'),'diagnostics.log');
  try{if(fs.statSync(file).size>200*1024)fs.writeFileSync(file,fs.readFileSync(file,'utf8').slice(-100*1024))}catch{}
  fs.appendFileSync(file,new Date().toISOString()+' '+String(line).replace(/[\r\n]+/g,' ')+'\n');
 }catch{}
}
// Record the first time a page is refused a permission (once per service, permission and site), to see what breaks.
const deniedSeen=new Set();
function noteDenied(id,permission,url){
 let host='?';try{host=new URL(url).hostname}catch{}
 const key=id+'|'+permission+'|'+host;
 if(deniedSeen.has(key))return;deniedSeen.add(key);
 diag('denied permission '+permission+' for '+id+' ('+host+')');
}
let blockedLogged=0,ytHeadersLogged=false,ytXhrHeadersLogged=false,ytFailuresLogged=0,clientHints=null;
// YouTube Music requests that failed, to see what the "Something went wrong" screen is reacting to.
function noteYtFailure(what,url){
 if(ytFailuresLogged>=100)return;
 try{const u=new URL(url);ytFailuresLogged++;diag('ytmusic request failed ('+what+'): '+u.hostname.replace(/^rr\d+---.*?\.googlevideo\.com$/,'*.googlevideo.com')+u.pathname.slice(0,40))}catch{}
}
function noteBlocked(id,url){let host;try{const u=new URL(url);host=u.hostname;if(id==='ytmusic'&&blockedLogged++<200)diag('blocked request for ytmusic: '+host+u.pathname.slice(0,60))}catch{return}const set=blockedHosts.get(id)||new Set();if(set.has(host))return;set.add(host);blockedHosts.set(id,set);
 blockedWrite??=setTimeout(()=>{blockedWrite=null;try{fs.writeFileSync(path.join(app.getPath('userData'),'adblock-blocked.txt'),[...blockedHosts].map(([sid,hosts])=>sid+': '+[...hosts].sort().join(' ')).join('\n')+'\n')}catch{}},5000);}
// Teams reports call activity; YouTube Music gets ad removal while ad blocking is on (applies when the tab next opens).
// YouTube Music ad removal is a switch that is OFF unless chosen: YouTube answers it with "Something went wrong"
// after about 30 seconds of playback. Blocking ad hosts and the page script both stay out of its way when off.
// Where each service keeps its login and site data. "_ytmusicProfile": 2 (or higher) starts YouTube Music on a fresh,
// empty profile and leaves the old one on disk, untouched.
const partitionFor=id=>'persist:six-'+id+(id==='ytmusic'&&Number(settings._ytmusicProfile)>1?'-'+Number(settings._ytmusicProfile):'');
const ytmusicAdsOn=()=>settings._ytmusicAds===true;
const ytmusicSkipOn=()=>settings._ytmusicAdSkip!==false; // on unless turned off: mutes and fast-forwards ads, blocks nothing
// "Leave the page untouched" (default): no script of Six's runs in YouTube Music's page, no styles are injected and
// the ad options are off. Page scripts can be detected by YouTube's integrity checks, which cut playback after ~30 s.
const ytmusicClean=()=>settings._ytmusicClean!==false;
const ytmusicArgs=()=>ytmusicClean()?['--six-yt-clean=1']:ytmusicAdsOn()?['--six-yt-ads=1']:ytmusicSkipOn()?['--six-yt-skip=1']:[];
const adblockEnabled=id=>settings._adblock!==false&&(id!=='ytmusic'||(ytmusicAdsOn()&&!ytmusicClean()));
function preloadFor(id){if(id==='teams')return path.join(__dirname,'teams-call-preload.js');if(id==='ytmusic')return path.join(__dirname,'ytmusic-preload.js')}
function external(url){if(safeURL(url))shell.openExternal(url)}
function focusService(){const e=views.get(active);if(e&&!e.view.webContents.isDestroyed())e.view.webContents.focus()}
// Electron updates, checked a minute after Six opens and then daily. Six can be installed two ways:
//  - user install (~/.local/share/six): a newer same-major build is downloaded, checked and staged on its
//    own; the launcher switches to it at the next start and rolls back if it fails (six-launcher.sh).
//  - /opt install: asks first, then pkexec runs the root-owned update-electron.sh.
const USER_BASE=path.join(os.homedir(),'.local','share','six');
const USER_ELECTRON=path.join(USER_BASE,'electron');
const USER_LAUNCHER=path.join(os.homedir(),'.local','bin','six');
const OPT_UPDATER='/opt/six-messenger/update-electron.sh';
const electronVersion=process.versions.electron;
const userInstall=()=>app.getAppPath()===path.join(USER_BASE,'app');
const optInstall=()=>app.getAppPath()==='/opt/six-messenger'&&fs.existsSync(OPT_UPDATER);
let stagedElectron=null;
function electronMenuItems(){
 const plain={label:'Electron '+electronVersion.split('+')[0],enabled:false};
 if(userInstall())return [stagedElectron?{label:'Restart Six to use Electron '+stagedElectron,click:restartSix}:plain];
 if(optInstall())return [updateInfo?{label:'Update Electron to '+updateInfo.version+'…',enabled:!updating,click:installElectronUpdate}:plain];
 return [];
}
function restartSix(){quitting=true;app.relaunch({execPath:USER_LAUNCHER,args:process.argv.slice(2)});app.quit()}
async function checkElectronUpdate(){
 if(quitting||settings._electronUpdateCheck===false)return;
 try{
  if(userInstall()){
   const found=await checkForUpdate(electronVersion,fetch,readBad(USER_ELECTRON));
   if(!found||quitting)return;
   const fresh=await stageUpdate({electronDir:USER_ELECTRON,update:found});
   pruneOldVersions(USER_ELECTRON);
   stagedElectron=found.version;refreshControls();
   if(fresh)new Notification({title:'Six: Electron '+found.version+' installed',body:'Six will use it the next time it starts. Use the tray menu to restart now.'}).show();
  }else if(optInstall()){
   const found=await checkForUpdate(electronVersion);
   if(!found||quitting)return;
   updateInfo=found;refreshControls();
   if(settings._electronSkip!==found.version)offerElectronUpdate();
  }
 }catch(err){console.warn('Six: Electron update check failed:',err.message)} // offline or rate-limited: tried again later
}
// Once Six has run for a while, the new Electron is proven; the launcher would otherwise roll it back after a crash.
function confirmElectronTrial(){if(userInstall())try{fs.rmSync(path.join(USER_ELECTRON,'trial'),{force:true})}catch{}}
async function offerElectronUpdate(){
 if(!updateInfo||updating)return;
 if(!win||win.isDestroyed()||!win.isVisible()){
  new Notification({title:'Six: Electron update available',body:'Electron '+updateInfo.version+' is ready to install. Use the Six tray menu to update.'}).show();
  return;
 }
 const {response}=await dialog.showMessageBox(win,{type:'info',title:'Electron update',message:'Electron '+updateInfo.version+' is available',detail:'You have '+electronVersion.split('+')[0]+'. Updating asks for your password, downloads and checks the new version, then restarts Six. Only updates within version '+electronVersion.split('.')[0]+' are offered.',buttons:['Update now','Later','Skip this version'],defaultId:0,cancelId:1});
 if(response===0)installElectronUpdate();
 else if(response===2){settings._electronSkip=updateInfo.version;save()}
}
function installElectronUpdate(){
 if(!updateInfo||updating)return;
 updating=true;refreshControls();
 const version=updateInfo.version;
 new Notification({title:'Updating Electron',body:'Downloading '+version+'. Six restarts when it is done.'}).show();
 execFile('pkexec',[OPT_UPDATER,version],{timeout:20*60*1000},(err,_out,stderr)=>{
  updating=false;
  if(!err){quitting=true;app.relaunch();app.quit();return}
  refreshControls();
  if(err.code===126||err.code===127)return; // password prompt dismissed
  dialog.showMessageBox(win&&!win.isDestroyed()?win:undefined,{type:'error',title:'Electron update failed',message:'Electron '+version+' was not installed',detail:String(stderr||err.message).slice(-600)+'\n\nSix keeps running on '+electronVersion.split('+')[0]+'.'}).catch(()=>{});
 });
}
// "Free memory" on a card: reload a service that is in use or must stay awake (WhatsApp, Telegram, pinned),
// close any other one completely. Calls, meetings and playing music are never interrupted without asking.
async function freeMemory(id){
 const e=views.get(id),s=services.find(x=>x.id===id);
 if(!e||!s||e.view.webContents.isDestroyed())return;
 const parent=win&&!win.isDestroyed()?win:undefined;
 if(id==='teams'&&(e.callActive||e.sharePickerOpen)){
  await dialog.showMessageBox(parent,{type:'info',title:'Teams is busy',message:'Teams is in a call or sharing',detail:'Six will not reload it now. Try again after the call.',buttons:['OK']});
  return;
 }
 if(id==='teams'||id==='discord'||e.view.webContents.isCurrentlyAudible()){
  const {response}=await dialog.showMessageBox(parent,{type:'warning',title:'Free memory',message:'Reload '+s.name+' to free memory?',detail:'Anything in progress there, such as a call, a meeting or music, will stop.',buttons:['Reload','Cancel'],defaultId:1,cancelId:1});
  if(response!==0||views.get(id)!==e)return;
 }
 const keepLoaded=active===id||alwaysAwake.has(id)||!!settings[id];
 diag('freeing memory on request: '+id+(keepLoaded?' reloaded':' closed'));
 if(keepLoaded){e.lastActive=Date.now();e.view.webContents.reload()}else release(id);
 state();
}
function refreshControls(){
 for(const [id,e] of views)e.view.webContents.setAudioMuted(audioMuted(settings,id));
 for(const [popup,id] of popups)if(!popup.isDestroyed())popup.webContents.setAudioMuted(audioMuted(settings,id));
 if(tray)tray.setContextMenu(Menu.buildFromTemplate([
 {label:'Open Six',click:()=>{win.show();win.focus();focusService()}},
 {label:'Pause all notifications',type:'checkbox',checked:!!settings._quiet,click:()=>{settings._quiet=!settings._quiet;save();refreshControls();state()}},
 {label:'Mute all audio',type:'checkbox',checked:!!settings._muteAll,click:()=>{settings._muteAll=!settings._muteAll;save();refreshControls();state()}},
 {label:'Block ads and trackers',type:'checkbox',checked:settings._adblock!==false,click:()=>{settings._adblock=settings._adblock===false;save();for(const s of services)if(views.has(s.id)||sessions.has(session.fromPartition(partitionFor(s.id))))applyAdblock(session.fromPartition(partitionFor(s.id)),adblockEnabled(s.id),url=>noteBlocked(s.id,url));refreshControls()}},
 {label:'YouTube Music: open in my browser',type:'checkbox',checked:opensInBrowser('ytmusic',settings),click:()=>{settings._ytmusicExternal=!opensInBrowser('ytmusic',settings);save();diag('YouTube Music '+(opensInBrowser('ytmusic',settings)?'opens in the browser':'opens inside Six'));if(opensInBrowser('ytmusic',settings)&&views.has('ytmusic')){if(active==='ytmusic'){hideActive();active=null}release('ytmusic')}refreshControls();state()}},
 {label:'YouTube Music: leave the page untouched',type:'checkbox',checked:ytmusicClean(),click:()=>{settings._ytmusicClean=!ytmusicClean();save();diag('YouTube Music page '+(ytmusicClean()?'left untouched':'scripts allowed'));if(sessions.has(session.fromPartition(partitionFor('ytmusic'))))applyAdblock(session.fromPartition(partitionFor('ytmusic')),adblockEnabled('ytmusic'),url=>noteBlocked('ytmusic',url));if(views.has('ytmusic')){if(active==='ytmusic'){hideActive();active=null}release('ytmusic')}refreshControls();state()}},
 {label:'YouTube Music: mute and fast-forward ads',enabled:!ytmusicClean(),type:'checkbox',checked:ytmusicSkipOn(),click:()=>{settings._ytmusicAdSkip=!ytmusicSkipOn();save();diag('YouTube Music ad skipping '+(ytmusicSkipOn()?'turned on':'turned off'));if(views.has('ytmusic')){if(active==='ytmusic'){hideActive();active=null}release('ytmusic')}refreshControls();state()}},
 {label:'YouTube Music: remove ads (can break playback)',enabled:!ytmusicClean(),type:'checkbox',checked:ytmusicAdsOn(),click:()=>{settings._ytmusicAds=!ytmusicAdsOn();save();diag('YouTube Music ad removal '+(ytmusicAdsOn()?'turned on':'turned off'));if(sessions.has(session.fromPartition(partitionFor('ytmusic'))))applyAdblock(session.fromPartition(partitionFor('ytmusic')),adblockEnabled('ytmusic'),url=>noteBlocked('ytmusic',url));if(views.has('ytmusic')){if(active==='ytmusic'){hideActive();active=null}release('ytmusic')}refreshControls();state()}},
 ...electronMenuItems(),
 {type:'separator'},{label:'Quit Six',click:()=>{quitting=true;app.quit()}}]));
}
function configureContents(wc,s,ses){
 // Website content must never act as window chrome.
 // Insert as soon as the new page commits so the scrollbar never flashes during load; dom-ready is a fallback.
 const addStyle=()=>{if(s.id==='ytmusic'&&ytmusicClean())return;wc.insertCSS(contentStyle,{cssOrigin:'user'}).catch(()=>{});if(isGoogleAuth(wc.getURL()))wc.insertCSS(authStyle,{cssOrigin:'user'}).catch(()=>{})};
 wc.on('did-navigate',addStyle);wc.on('dom-ready',addStyle);
 wc.on('context-menu',(_event,params)=>{
  const run={replace:i=>wc.replaceMisspelling(i.word),openLink:()=>external(params.linkURL),copyLink:()=>clipboard.writeText(params.linkURL),copyImage:()=>wc.copyImageAt(params.x,params.y),copyImageURL:()=>clipboard.writeText(params.srcURL),undo:()=>wc.undo(),redo:()=>wc.redo(),cut:()=>wc.cut(),copy:()=>wc.copy(),paste:()=>wc.paste(),pastePlain:()=>wc.pasteAndMatchStyle(),selectAll:()=>wc.selectAll()};
  const items=contextMenuItems(params).map(i=>i.type?i:{label:i.label,enabled:i.enabled!==false,click:i.act?()=>run[i.act](i):undefined});
  if(items.length)Menu.buildFromTemplate(items).popup({window:BrowserWindow.fromWebContents(wc)||win});
 });
 wc.on('unresponsive',()=>console.warn('Six: '+s.id+' renderer unresponsive'));

 wc.setUserAgent(browserUserAgent(wc.getUserAgent()));
 wc.on('did-start-navigation',(_event,url)=>{
  if(isGoogleAuth(url))wc.setUserAgent(authUserAgent);
  else wc.setUserAgent(browserUserAgent(ses.getUserAgent()));
 });
 wc.setAudioMuted(audioMuted(settings,s.id));
 wc.setWindowOpenHandler(({url})=>{
  if(popupAllowed(url,wc.getURL()))return {action:'allow',overrideBrowserWindowOptions:{parent:win,autoHideMenuBar:true,webPreferences:{session:ses,preload:preloadFor(s.id),nodeIntegration:false,contextIsolation:true,sandbox:true}}};
  if(safeURL(url))external(url);
  return {action:'deny'};
 });
 wc.on('did-create-window',popup=>{
  popups.set(popup,s.id);configureContents(popup.webContents,s,ses);
  popup.on('closed',()=>{popups.delete(popup);if(!quitting){win.show();win.focus();focusService()}});
 });
 wc.on('will-navigate',(event,url)=>{if(!safeURL(url)&&url!=='about:blank')event.preventDefault()});
}
function make(s){
 const ses=session.fromPartition(partitionFor(s.id));
 if(!sessions.has(ses)&&!(s.id==='ytmusic'&&ytmusicClean())){
  // Make persistent ("stay until clicked") notifications auto-hide; once per session, never fatal.
  try{
   ses.registerPreloadScript({type:'frame',filePath:path.join(__dirname,'notification-preload.js')});
   ses.registerPreloadScript({type:'service-worker',filePath:path.join(__dirname,'notification-sw-preload.js')});
  }catch(err){console.warn('Six: notification auto-hide unavailable',err.message)}
 }
 sessions.add(ses);
 if(s.id==='teams')ses.setDisplayMediaRequestHandler(makeScreenShareHandler({
  allowed:origin=>teamsMediaAllowed(s.id,'display-capture',origin),
  getSources:options=>desktopCapturer.getSources(options),
  chooseSource:async sources=>{
   const id=await new Promise(resolve=>{
   const picker=Menu.buildFromTemplate([
    {label:'Choose a screen or window to share',enabled:false},
    {type:'separator'},
    ...sources.map((source,index)=>({label:sourceLabel(source,index),click:()=>resolve(source.id)})),
    {type:'separator'},{label:'Cancel',click:()=>resolve(null)}
   ]);
   picker.popup({window:win,callback:()=>resolve(null)});
   });
   if(!id)return null;
   const result=await dialog.showMessageBox(win,{type:'question',title:'Share with Teams',message:'Share this screen or window?',detail:'Including system audio shares sound playing on this laptop, including other apps.',buttons:['Cancel','Share'],defaultId:1,cancelId:0,checkboxLabel:'Include system audio',checkboxChecked:true});
   return result.response===1?{id,shareAudio:result.checkboxChecked}:null;
  },
  onPicking:value=>{const e=views.get(s.id);if(e){e.sharePickerOpen=value;if(!value)e.lastActive=Date.now()}}
 }));
 ses.setUserAgent(browserUserAgent(ses.getUserAgent()));
 ses.webRequest.onBeforeSendHeaders((details,callback)=>{
  let headers=details.requestHeaders;
  if(s.id==='ytmusic'){
   // Header names only (never values) for the first page load and the first background request.
   const first=details.resourceType==='mainFrame'?!ytHeadersLogged:(details.resourceType==='xhr'&&!ytXhrHeadersLogged);
   if(first){if(details.resourceType==='mainFrame')ytHeadersLogged=true;else ytXhrHeadersLogged=true;diag('YouTube Music '+details.resourceType+' request sends headers: '+Object.keys(headers).join(', '))}
   headers=addClientHints(details.url,headers,clientHints);
  }
  callback({requestHeaders:sanitizeAuthHeaders(details.url,headers)});
 });
 if(s.id==='ytmusic'){
  const watched={urls:['*://*.googlevideo.com/*','*://music.youtube.com/youtubei/*']};
  ses.webRequest.onCompleted(watched,d=>{if(d.statusCode>=400)noteYtFailure('HTTP '+d.statusCode,d.url)});
  ses.webRequest.onErrorOccurred(watched,d=>{if(d.error!=='net::ERR_ABORTED')noteYtFailure(d.error,d.url)});
 }
 applyAdblock(ses,adblockEnabled(s.id),url=>noteBlocked(s.id,url));
 ses.setPermissionCheckHandler((_wc,permission,origin,details)=>{
  const from=details?.securityOrigin||origin;
  if(teamsMediaAllowed(s.id,permission,from)||protectedMediaAllowed(s.id,permission,from)||clipboardWriteAllowed(permission,from)||persistentStorageAllowed(s.id,permission,from))return true;
  if(permission==='notifications')return notificationsAllowed(settings,s.id);
  noteDenied(s.id,permission,from);
  return false;
 });
 ses.setPermissionRequestHandler(async(wc,permission,callback,details)=>{
  const from=details.requestingUrl||wc?.getURL();
  if(teamsMediaAllowed(s.id,permission,from)||protectedMediaAllowed(s.id,permission,from)||clipboardWriteAllowed(permission,from)||persistentStorageAllowed(s.id,permission,from))return callback(true);
  if(permission==='notifications')return callback(notificationsAllowed(settings,s.id));
  if(permission==='media'){
   const result=await dialog.showMessageBox(win,{type:'question',buttons:['Deny','Allow'],defaultId:0,cancelId:0,message:s.name+' requests microphone / camera access',detail:'Origin: '+(details.requestingUrl||wc.getURL())});callback(result.response===1);
  }else{noteDenied(s.id,permission,from);callback(false)}
 });
 const view=new WebContentsView({webPreferences:{session:ses,preload:preloadFor(s.id),additionalArguments:s.id==='ytmusic'?ytmusicArgs():[],nodeIntegration:false,contextIsolation:true,sandbox:true,backgroundThrottling:true,webSecurity:true}}),wc=view.webContents;
 configureContents(wc,s,ses);
 wc.on('audio-state-changed',ev=>{const entry=views.get(s.id);if(entry&&ev.audible)entry.audibleAt=Date.now()});
 wc.on('did-start-navigation',(_event,_url,_inPlace,isMainFrame)=>{if(s.id==='teams'&&isMainFrame&&!_inPlace){const e=views.get(s.id);if(e){e.callMonitorReady=false;e.callActive=false}}});
 wc.on('render-process-gone',(_event,details)=>{
  const current=views.get(s.id);if(!current||current.view.webContents!==wc)return; // intentional release
  const wasActive=active===s.id;release(s.id);if(wasActive)active=null;state();
  if(quitting||details?.reason==='clean-exit'||!(wasActive||alwaysAwake.has(s.id)||settings[s.id]))return;
  // Bring crashed always-awake, pinned or open services back, with backoff; give up after 3 crashes in 10 minutes.
  const now=Date.now(),recent=(crashes.get(s.id)||[]).filter(t=>now-t<10*60*1000);recent.push(now);crashes.set(s.id,recent);
  if(recent.length>3){console.warn('Six: '+s.id+' keeps crashing ('+details?.reason+'); not restarting');return}
  setTimeout(()=>{if(quitting||views.has(s.id))return;if(wasActive&&active===null)select(s.id);else{make(s);state()}},2000*recent.length).unref();
 });
 view.setVisible(false);
 const e={view,lastActive:Date.now(),attached:false,visible:false,sleeping:false,callActive:false,callMonitorReady:false};views.set(s.id,e);
 if(s.id==='ytmusic'&&settings._ytmusicMediaLog!==false){ // Chromium's own account of media failures, read from outside the page
  try{let n=0;wc.debugger.attach('1.3');e.mediaDebugger=true;watchMedia(wc.debugger,t=>{if(n++<80)diag(t)})}catch(err){diag('media log unavailable: '+err.message)}
 }
mountServiceView(win,e);(s.id==='ytmusic'?widevineReady:Promise.resolve()).then(()=>{if(!wc.isDestroyed())return wc.loadURL(s.url)}).catch(()=>{});return e;
}
function hideActive(){const e=views.get(active);if(e){e.lastActive=Date.now();hideServiceView(e);syncRenderingPriority()}}
function select(id){const s=services.find(s=>s.id===id);if(!s)return;if(opensInBrowser(id,settings)){external(s.url);return}if(active===id&&views.get(id)?.visible){const e=views.get(id);e.lastActive=Date.now();setSleeping(id,false).then(focusService);return}hideActive();active=id;const e=views.get(id)||make(s);e.lastActive=Date.now();showServiceView(win,e);syncRenderingPriority();setSleeping(id,false).then(()=>{if(active===id&&!e.view.webContents.isDestroyed())e.view.webContents.focus()});state()}
app.on('second-instance',()=>{win?.show();win?.focus()});
app.whenReady().then(()=>{
 try{settings=JSON.parse(fs.readFileSync(path.join(app.getPath('userData'),'settings.json'),'utf8'))}catch{}
 if(!settings._teamsMediaDefaultsV1){settings._muted??={};settings._muted.teams=false;settings._teamsMediaDefaultsV1=true;save()}
 win=new BrowserWindow({width:1280,height:840,minWidth:850,minHeight:580,title:'Six',show:!process.argv.includes('--start-hidden'),frame:false,backgroundColor:'#11171b',icon:path.join(__dirname,'icon.png'),webPreferences:{preload:path.join(__dirname,'preload.js'),nodeIntegration:false,contextIsolation:true,sandbox:true}});
 win.setMenuBarVisibility(false);win.loadFile('index.html');win.on('resize',layout);win.on('focus',focusService);for(const event of ['show','hide','minimize','restore'])win.on(event,syncRenderingPriority);win.on('show',state);win.webContents.on('did-finish-load',state);
 // The browser brands this Chromium reports (the same for every page), used to send Chrome-style client hints.
 win.webContents.once('did-finish-load',()=>{win.webContents.executeJavaScript(codecProbe).then(j=>diag('formats this build can play: '+JSON.parse(j).join(' '))).catch(()=>{})});
 win.webContents.once('did-finish-load',()=>{win.webContents.executeJavaScript('JSON.stringify((navigator.userAgentData&&navigator.userAgentData.brands)||[])').then(j=>{clientHints=clientHintsFromBrands(JSON.parse(j));diag('client hints '+(clientHints?'ready: '+clientHints['sec-ch-ua']:'unavailable'))}).catch(()=>{})});
 win.webContents.once('did-finish-load',()=>{
  select(startupServices[0].id);
  setTimeout(checkElectronUpdate,60000).unref(); // once Six has settled
  setInterval(checkElectronUpdate,24*60*60*1000).unref();
  setInterval(()=>measureMemory(app.getAppMetrics(),views).then(m=>diag(describeMemory(m))).catch(()=>{}),10*60*1000).unref(); // memory history in the diagnostics log
  setTimeout(confirmElectronTrial,20000).unref();
  startupServices.slice(1).forEach((s,i)=>setTimeout(()=>{if(!quitting&&!views.has(s.id)){make(s);state()}},(i+1)*800).unref());
 });
 win.on('close',e=>{if(!quitting){e.preventDefault();win.hide()}});
 tray=new Tray(nativeImage.createFromPath(path.join(__dirname,'icon.png')).resize({width:24,height:24}));tray.setToolTip('Six');refreshControls();tray.on('click',()=>{win.show();win.focus();focusService()});
 ipcMain.on('six-diag',(event,line)=>{ // YouTube Music's own pauses, from its page script
  const e=views.get('ytmusic');
  if(!e||event.sender!==e.view.webContents||typeof line!=='string')return;
  let host;try{host=new URL(event.senderFrame.url).hostname}catch{return}
  if(host==='youtube.com'||host.endsWith('.youtube.com'))diag('ytmusic page: '+line.slice(0,400));
 });
 ipcMain.on('teams-call-status',(event,status)=>{
  const e=views.get('teams');
  if(!e||event.sender!==e.view.webContents)return;
  let origin;try{origin=event.senderFrame.url}catch{return}
  if(!teamsMediaAllowed('teams','media',origin)||typeof status?.active!=='boolean'||typeof status?.ready!=='boolean')return;
  const wasActive=e.callActive;e.callActive=status.active;e.callMonitorReady=status.ready;syncRenderingPriority();
  if(wasActive&&!e.callActive)e.lastActive=Date.now();
  if(e.callActive)setSleeping('teams',false);
 });
 ipcMain.handle('action',(event,{action,id}={})=>{
  if(event.sender!==win.webContents)return;
  const s=services.find(s=>s.id===(id||active));
  if(action==='notifications'&&s){settings._notifications??={};settings._notifications[s.id]=!notificationsAllowed({...settings,_quiet:false},s.id);save();refreshControls()}
  if(action==='mute'&&s){settings._muted??={};settings._muted[s.id]=!settings._muted[s.id];save();refreshControls()}
  if(action==='quiet'){settings._quiet=!settings._quiet;save();refreshControls()}
  if(action==='minimize')win.minimize();
  if(action==='maximize'){if(win.isMaximized())win.unmaximize();else win.maximize()}
  if(action==='close')win.close();
  if(action==='select'&&s){select(s.id);return}
  if(action==='free'&&s){freeMemory(s.id);return}
  if(action==='pin'&&s&&!alwaysAwake.has(id)){settings[id]=!settings[id];save();if(settings[id])setSleeping(id,false)}
  if(action==='sleep'&&s&&id!==active&&!alwaysAwake.has(id))setSleeping(id,true);
  if(action==='latest'&&active==='telegram'){const wc=views.get(active)?.view.webContents;if(wc)wc.executeJavaScript('('+jumpTelegramLatest.toString()+')()',true).catch(()=>{})}
  if(action==='reload'&&active)views.get(active)?.view.webContents.reload();
  if(action==='back'&&active){const wc=views.get(active)?.view.webContents;if(wc?.navigationHistory.canGoBack())wc.navigationHistory.goBack()}
  if(action==='external'&&active)external(views.get(active)?.view.webContents.getURL());
  if(action==='home'){hideActive();active=null}
  state();
 });
 setInterval(()=>{const now=Date.now();const available=availableMB(),was=lowMemory;lowMemory=nextLowMemory(lowMemory,available);if(lowMemory!==was)diag(lowMemory?'memory is low ('+available+' MB available): idle services close sooner':'memory has recovered ('+available+' MB available): normal idle timing');const delays=idleDelays(lowMemory);for(const e of views.values())if(e.view.webContents.isCurrentlyAudible())e.audibleAt=now;const entries=[...views].map(([id,e])=>({id,lastActive:e.lastActive,sleeping:!!e.sleeping,sleptAt:e.sleptAt,keepAlive:!!settings[id]||[...popups.values()].includes(id),callActive:id==='teams'&&(!e.callMonitorReady||e.callActive||e.sharePickerOpen),audible:e.view.webContents.isCurrentlyAudible(),audibleAt:e.audibleAt}));for(const id of sleepCandidates(entries,active,now,delays.sleep))setSleeping(id,true);for(const id of discardCandidates(entries,active,now,delays.discard)){diag(id+' closed after being idle');release(id)}if(win.isVisible())state()},15000).unref(); // no UI updates while hidden in the tray
});
process.on('SIGTERM',()=>{quitting=true;app.quit()});
app.on('before-quit',event=>{
 quitting=true;
 if(shutdownSaved)return;
 event.preventDefault();
 if(shutdownFlushing)return;
 shutdownFlushing=true;
 Promise.allSettled([...sessions].map(async ses=>{ses.flushStorageData();await ses.cookies.flushStore()})).then(results=>{
  if(results.some(r=>r.status==='rejected'))console.warn('Six: a session storage flush failed');
  for(const id of [...views.keys()])release(id);
  shutdownSaved=true;app.quit();
 });
});
}
