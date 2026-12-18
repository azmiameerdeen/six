const {contextBridge}=require('electron');
// Inside Six a passkey cannot be used: a phone passkey needs the "use your phone" screen, a security key needs a
// system prompt, and Electron draws neither on Linux, so Microsoft's page just waits for a "security window" that never
// opens. Hide passkey support from Microsoft's sign-in pages, so they offer another way (the Authenticator app, a password)
// instead. Only these pages are touched; Teams itself and every other service are left alone.
const MS_LOGIN=['login.microsoftonline.com','login.live.com','login.microsoft.com','account.live.com','login.windows.net'];

// Self-contained: it runs in the page's own world.
function hidePasskeys(){
 try{delete window.PublicKeyCredential}catch{}
 try{
  const creds=navigator.credentials;
  if(creds)for(const method of ['get','create']){
   const original=creds[method].bind(creds);
   creds[method]=function(options){
    if(options&&options.publicKey)return Promise.reject(new DOMException('Passkeys are not available here.','NotSupportedError'));
    return original(options);
   };
  }
 }catch{}
}

if(typeof location!=='undefined'&&location.protocol==='https:'&&MS_LOGIN.includes(location.hostname)){
 try{contextBridge.executeInMainWorld({func:hidePasskeys})}catch{}
}
if(typeof module!=='undefined')module.exports={hidePasskeys,MS_LOGIN}; // for tests
