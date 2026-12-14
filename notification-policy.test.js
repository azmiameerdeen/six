const {test}=require('node:test'),assert=require('node:assert/strict');
const {notificationsAllowed,audioMuted,browserUserAgent,popupAllowed,authUserAgent,isGoogleAuth,sanitizeAuthHeaders}=require('./notification-policy');
test('per-service notification setting and global pause work independently',()=>{
 let s={_notifications:{teams:false}};assert.equal(notificationsAllowed(s,'teams'),false);assert.equal(notificationsAllowed(s,'whatsapp'),true);
 s._quiet=true;assert.equal(notificationsAllowed(s,'whatsapp'),false);s._quiet=false;assert.equal(notificationsAllowed(s,'teams'),false);
});
test('service audio and global mute',()=>{assert.equal(audioMuted({_muted:{teams:true}},'teams'),true);assert.equal(audioMuted({_muteAll:true},'whatsapp'),true);assert.equal(audioMuted({},'teams'),false)});
test('Microsoft login can open a blank popup and federated HTTPS sign-in',()=>{
 assert.equal(popupAllowed('about:blank','https://teams.microsoft.com/v2/'),true);
 assert.equal(popupAllowed('https://login.example.org','https://login.microsoftonline.com/'),true);
 for(const url of ['javascript:alert(1)','file:///etc/passwd','http://login.example.org'])assert.equal(popupAllowed(url,'https://teams.microsoft.com'),false);
 assert.equal(popupAllowed('about:blank','https://evil.example'),false);
});
test('browser identifier is consistent across services and sign-in popups',()=>assert.equal(browserUserAgent('Mozilla/5.0 Chrome/144.0.0.0 six-messenger/0.1.0 Electron/44.0 Safari/537.36'),'Mozilla/5.0 Chrome/144.0.0.0 Safari/537.36'));
test('Google auth requests use dedicated clean browser user agent without sec-ch-ua client hints',()=>{
 assert.equal(isGoogleAuth('https://accounts.google.com/InteractiveLogin'),true);
 assert.equal(isGoogleAuth('https://accounts.youtube.com/accounts/SetSID'),true);
 assert.equal(isGoogleAuth('https://www.google.com/search'),false);
 const sample={'User-Agent':'Chrome/152','Sec-CH-UA':'Chromium','sec-ch-ua-platform':'Linux','Accept':'*/*'};
 const sanitized=sanitizeAuthHeaders('https://accounts.google.com/v3/signin',sample);
 assert.equal(sanitized['User-Agent'],authUserAgent);
 assert.equal('Sec-CH-UA' in sanitized,false);
 assert.equal('sec-ch-ua-platform' in sanitized,false);
 assert.equal(sanitized['Accept'],'*/*');
});
test('Chrome-style client hint headers are built from the browser brands and added only when missing, on HTTPS',()=>{
 const {clientHintsFromBrands,addClientHints}=require('./notification-policy');
 const hints=clientHintsFromBrands([{brand:'Not?A_Brand',version:'24'},{brand:'Chromium',version:'152'}]);
 assert.deepEqual(hints,{'sec-ch-ua':'"Not?A_Brand";v="24", "Chromium";v="152"','sec-ch-ua-mobile':'?0','sec-ch-ua-platform':'"Linux"'});
 assert.equal(clientHintsFromBrands([]),null);assert.equal(clientHintsFromBrands(undefined),null);
 assert.equal(clientHintsFromBrands([{brand:'Bad"; x="y',version:'1'}]),null);assert.equal(clientHintsFromBrands([{brand:'Chromium',version:'1;2'}]),null);
 const base={'User-Agent':'x'};
 assert.deepEqual(addClientHints('https://music.youtube.com/',base,hints),{...base,...hints});
 assert.equal(addClientHints('http://music.youtube.com/',base,hints),base);          // not on plain HTTP
 assert.equal(addClientHints('https://a.example/',base,null),base);
 const have={'Sec-CH-UA':'"Chromium";v="1"'};assert.equal(addClientHints('https://a.example/',have,hints),have);   // never overrides what is sent
 // Google sign-in still strips them afterwards
 const {sanitizeAuthHeaders}=require('./notification-policy');
 assert.equal(Object.keys(sanitizeAuthHeaders('https://accounts.google.com/x',addClientHints('https://accounts.google.com/x',base,hints))).some(k=>/^sec-ch-ua/i.test(k)),false);
});
