const {test}=require('node:test'),assert=require('node:assert/strict');
const Module=require('node:module'),load=Module._load;
Module._load=function(req,...a){return req==='electron'?{contextBridge:{executeInMainWorld(){throw new Error('must not run outside a Microsoft sign-in page')}}}:load.call(this,req,...a)};
const {hidePasskeys,MS_LOGIN}=require('./no-passkeys-preload');Module._load=load;
test('passkey support disappears, but password-style credential requests still pass through',async()=>{
 const seen=[];
 globalThis.window=globalThis;globalThis.PublicKeyCredential=class{};
 globalThis.DOMException=globalThis.DOMException||class extends Error{constructor(m,n){super(m);this.name=n}};
 const creds={get:async o=>{seen.push(['get',o]);return 'original-get'},create:async o=>{seen.push(['create',o]);return 'original-create'}};
 try{
  Object.defineProperty(globalThis,'navigator',{value:{credentials:creds},configurable:true});
  hidePasskeys();
  assert.equal(typeof window.PublicKeyCredential,'undefined');
  await assert.rejects(()=>navigator.credentials.get({publicKey:{challenge:1}}),e=>e.name==='NotSupportedError');
  await assert.rejects(()=>navigator.credentials.create({publicKey:{}}),e=>e.name==='NotSupportedError');
  assert.equal(await navigator.credentials.get({password:true}),'original-get');
  assert.equal(await navigator.credentials.create({password:{}}),'original-create');
  assert.equal(seen.length,2);              // the passkey requests never reached the real API
 }finally{delete globalThis.PublicKeyCredential;delete globalThis.window;delete globalThis.navigator}
});
test('only Microsoft\'s sign-in hosts are covered',()=>{
 for(const h of ['login.microsoftonline.com','login.live.com'])assert.ok(MS_LOGIN.includes(h));
 for(const h of ['teams.microsoft.com','web.whatsapp.com','accounts.google.com','sso.company.example'])assert.equal(MS_LOGIN.includes(h),false,h);
});
