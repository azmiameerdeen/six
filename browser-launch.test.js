const {test}=require('node:test'),assert=require('node:assert/strict');
const {findAppBrowser,appWindowArgs,launchAppWindow}=require('./browser-launch');
const has=(...files)=>f=>files.includes(f);
test('Brave is preferred, then Chrome, then Chromium; nothing found gives null',()=>{
 const env={PATH:'/usr/bin:/home/u/bin'};
 assert.deepEqual(findAppBrowser(env,has('/usr/bin/brave-origin-stable','/usr/bin/google-chrome')),{path:'/usr/bin/brave-origin-stable',label:'Brave'});
 assert.deepEqual(findAppBrowser(env,has('/usr/bin/google-chrome-stable','/usr/bin/chromium')),{path:'/usr/bin/google-chrome-stable',label:'Chrome'});
 assert.deepEqual(findAppBrowser(env,has('/snap/bin/chromium')),{path:'/snap/bin/chromium',label:'Chromium'});
 assert.deepEqual(findAppBrowser({PATH:'/home/u/bin'},has('/home/u/bin/brave-browser')),{path:'/home/u/bin/brave-browser',label:'Brave'});   // folders on PATH count
 assert.deepEqual(findAppBrowser({},has('/opt/brave.com/brave-origin/brave-origin')),{path:'/opt/brave.com/brave-origin/brave-origin',label:'Brave'});
 assert.equal(findAppBrowser(env,()=>false),null);
});
test('only web addresses become an app window',()=>{
 assert.deepEqual(appWindowArgs('https://teams.microsoft.com/v2/'),['--app=https://teams.microsoft.com/v2/']);
 for(const u of ['file:///etc/passwd','javascript:alert(1)','nonsense','ftp://x.y/'])assert.throws(()=>appWindowArgs(u),u);
});
test('launching starts the browser detached with a clean environment, and reports when there is none',()=>{
 const calls=[];const start=(bin,args,opts)=>{calls.push({bin,args,opts});return {on(){},unref(){calls.at(-1).unref=true}}};
 const env={PATH:'/usr/bin',ELECTRON_RUN_AS_NODE:'1',NODE_OPTIONS:'--x',CHROME_DESKTOP:'a.desktop',HOME:'/home/u',WAYLAND_DISPLAY:'wayland-0'};
 assert.equal(launchAppWindow('https://teams.microsoft.com/v2/',{env,exists:has('/usr/bin/brave-origin-stable'),start}),true);
 assert.equal(calls.length,1);assert.equal(calls[0].bin,'/usr/bin/brave-origin-stable');assert.deepEqual(calls[0].args,['--app=https://teams.microsoft.com/v2/']);
 assert.equal(calls[0].opts.detached,true);assert.equal(calls[0].unref,true);
 assert.deepEqual(Object.keys(calls[0].opts.env).sort(),['HOME','PATH','WAYLAND_DISPLAY']);     // display and home kept, Electron's variables dropped
 assert.equal(launchAppWindow('https://teams.microsoft.com/v2/',{env,exists:()=>false,start}),false);
 assert.equal(launchAppWindow('file:///etc/passwd',{env,exists:has('/usr/bin/brave-origin-stable'),start}),false);assert.equal(calls.length,1);   // never launched for a non-web address
});
