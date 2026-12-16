const {test}=require('node:test'),assert=require('node:assert/strict');
const {linkDestination:go,isAuthURL,isOwnURL,siteOf}=require('./link-policy');
test('a service\'s own pages stay inside; other sites open in the default browser',()=>{
 assert.equal(go('whatsapp','https://web.whatsapp.com/'),'inside');
 assert.equal(go('whatsapp','https://faq.whatsapp.com/123'),'outside');       // help pages are outside links
 assert.equal(go('whatsapp','https://example.com/'),'outside');
 assert.equal(go('teams','https://teams.microsoft.com/l/meetup-join/abc'),'inside');  // joining a meeting stays in Six
 assert.equal(go('teams','https://www.microsoft.com/'),'outside');
 assert.equal(go('instagram','https://www.instagram.com/p/x/'),'inside');
 assert.equal(go('threads','https://www.threads.com/@x'),'inside');
 assert.equal(go('discord','https://discord.com/channels/1/2'),'inside');
 assert.equal(go('duckai','https://duckduckgo.com/?q=x'),'inside');
 assert.equal(go('telegram','https://web.telegram.org/a/'),'inside');
 assert.equal(go('telegram','https://t.me/someone'),'outside');
});
test('link shims always lead outside, and a blank window is allowed to be filled in',()=>{
 for(const u of ['https://l.wl.co/l?u=x','https://l.facebook.com/l.php?u=x','https://l.instagram.com/?u=x'])assert.equal(go('whatsapp',u),'outside',u);
 assert.equal(go('instagram','about:blank'),'inside');assert.equal(go('instagram',''),'inside');
});
test('anything that is not a web link is blocked, never opened',()=>{
 for(const u of ['javascript:alert(1)','file:///etc/passwd','data:text/html,x','blob:https://a/b','mailto:a@b.c','tg://resolve?domain=x','ftp://x.y/z'])assert.equal(go('whatsapp',u),'block',u);
});
test('sign-in pages stay inside from any service; a shared Facebook page does not',()=>{
 for(const u of ['https://accounts.google.com/signin','https://accounts.youtube.com/x','https://login.microsoftonline.com/common/oauth2','https://login.live.com/x','https://appleid.apple.com/auth','https://www.facebook.com/login.php?x','https://www.facebook.com/dialog/oauth?x','https://m.facebook.com/v19.0/dialog/oauth?x'])
  for(const svc of ['whatsapp','instagram','teams'])assert.equal(go(svc,u),'inside',svc+' '+u);
 assert.equal(go('whatsapp','https://www.facebook.com/someone'),'outside');
 assert.equal(go('instagram','https://www.facebook.com/groups/1'),'outside');
 assert.equal(isAuthURL('https://accounts.google.com/x'),true);assert.equal(isAuthURL('https://www.google.com/search?q=x'),false);assert.equal(isAuthURL('nonsense'),false);
});
test('during sign-in the flow may pass through the company\'s own identity provider',()=>{
 assert.equal(go('teams','https://sso.company.example/login','https://login.microsoftonline.com/x'),'inside');   // sent on from Microsoft's page
 assert.equal(go('teams','https://mfa.company.example/step2','https://sso.company.example/step1'),'inside');     // moving around inside that site
 assert.equal(go('teams','https://sso.company.example/login','https://teams.microsoft.com/v2/'),'outside');     // but not out of nowhere from the app's own page
 assert.equal(go('teams','https://other.example/','https://sso.company.example/step1'),'outside');
});
test('own-site and registrable-domain helpers',()=>{
 assert.equal(isOwnURL('whatsapp','https://web.whatsapp.com/x'),true);assert.equal(isOwnURL('whatsapp','https://faq.whatsapp.com/'),false);assert.equal(isOwnURL('x','https://a.example'),false);
 assert.equal(siteOf('sso.company.example'),'company.example');assert.equal(siteOf('a.b.company.co.uk'),'company.co.uk');assert.equal(siteOf('duck.ai'),'duck.ai');assert.equal(siteOf('www.duck.ai'),'duck.ai');
});
