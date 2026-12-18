// Opens a site as its own plain window ("app window": no tabs, no address bar) in an installed Chromium-based
// browser, for sites that cannot work inside Six. Passkeys on a phone are the example: Brave and Chrome draw the
// "use your phone" QR step themselves, Electron does not.
const fs=require('node:fs'),path=require('node:path'),{spawn}=require('node:child_process');

// In order of preference. Each name is looked for in every folder of PATH and in the usual install folders.
const BROWSERS=[
 {label:'Brave',names:['brave-origin-stable','brave-browser','brave-browser-stable','brave'],extra:{'/opt/brave.com/brave-origin':['brave-origin']}},
 {label:'Chrome',names:['google-chrome-stable','google-chrome']},
 {label:'Chromium',names:['chromium','chromium-browser']},
];
const EXTRA_DIRS=['/usr/bin','/usr/local/bin','/snap/bin','/opt/brave.com/brave-origin'];

function findAppBrowser(env=process.env,exists=fs.existsSync){
 const dirs=[...(env.PATH||'').split(':').filter(Boolean),...EXTRA_DIRS];
 for(const b of BROWSERS){
  const hit=dirs.flatMap(dir=>[...b.names,...((b.extra&&b.extra[dir])||[])].map(n=>path.join(dir,n))).find(p=>exists(p));
  if(hit)return {path:hit,label:b.label};
 }
 return null;
}

// Only web addresses are ever handed to a browser.
function appWindowArgs(url){
 const u=new URL(url);
 if(!/^https?:$/.test(u.protocol))throw new Error('not a web address');
 return ['--app='+u.href];
}

// Starts the window; returns false when no suitable browser is installed (the caller can use the default one).
function launchAppWindow(url,{env=process.env,exists=fs.existsSync,start=spawn}={}){
 const found=findAppBrowser(env,exists);
 if(!found)return false;
 const clean={...env};
 for(const k of Object.keys(clean))if(/^ELECTRON_|^NODE_OPTIONS$|^CHROME_DESKTOP$/.test(k))delete clean[k];   // not for another program
 try{
  const child=start(found.path,appWindowArgs(url),{detached:true,stdio:'ignore',env:clean});
  if(child&&typeof child.on==='function')child.on('error',()=>{});
  if(child&&typeof child.unref==='function')child.unref();
  return true;
 }catch{return false}
}

module.exports={findAppBrowser,appWindowArgs,launchAppWindow};
