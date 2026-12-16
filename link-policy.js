// Where a link goes. Sign-in has to stay inside Six (identity providers talk to the page that opened them), and
// a service's own pages stay in its tab; every other web link opens in the system's default browser.
// Returns 'inside' (let it load in Six), 'outside' (open in the default browser) or 'block' (not a web link).

// A service's own pages (host or any subdomain of it).
const OWN={
 whatsapp:['web.whatsapp.com'],
 telegram:['web.telegram.org'],
 teams:['teams.microsoft.com','teams.live.com','teams.cloud.microsoft'],
 threads:['threads.com','threads.net'],
 instagram:['instagram.com'],
 discord:['discord.com'],
 duckai:['duck.ai','duckduckgo.com'],
};
// Sign-in pages of identity providers.
const AUTH_HOSTS=['accounts.google.com','accounts.youtube.com','login.microsoftonline.com','login.live.com','login.microsoft.com','account.live.com','login.windows.net','appleid.apple.com'];
// Facebook is only sign-in for these paths (a Facebook page someone shared is an ordinary link).
const FACEBOOK_AUTH_PATH=/^\/(login|dialog|oauth|checkpoint|recover|device)(\b|\/|\.php)|^\/v\d+\.\d+\/dialog\//;
// "Link shim" hosts: the page sends you through them on the way to an outside site.
const SHIMS=['l.facebook.com','lm.facebook.com','l.instagram.com','l.threads.com','l.wl.co','l.messenger.com'];

const inList=(host,list)=>list.some(h=>host===h||host.endsWith('.'+h));
function webURL(url){try{const u=new URL(url);return /^https?:$/.test(u.protocol)?u:null}catch{return null}}
// A close-enough registrable domain: example.com, or example.co.uk when the last two labels look like co.uk.
function siteOf(host){
 const p=host.split('.');
 if(p.length<=2)return host;
 const tld=p[p.length-1],second=p[p.length-2];
 return tld.length===2&&second.length<=3?p.slice(-3).join('.'):p.slice(-2).join('.');
}
function isAuthURL(url){
 const u=webURL(url);if(!u)return false;
 if(inList(u.hostname,AUTH_HOSTS))return true;
 return inList(u.hostname,['facebook.com'])&&FACEBOOK_AUTH_PATH.test(u.pathname);
}

function isOwnURL(service,url){const u=webURL(url);return !!u&&inList(u.hostname,OWN[service]||[])}

function linkDestination(service,url,currentUrl){
 if(url===''||url==='about:blank')return 'inside';        // a window opened blank and filled in afterwards
 const u=webURL(url);
 if(!u)return 'block';                                      // javascript:, file:, data:, blob:, custom schemes
 const host=u.hostname,own=OWN[service]||[];
 if(inList(host,SHIMS))return 'outside';
 if(isAuthURL(url)||inList(host,own))return 'inside';
 const cur=currentUrl&&webURL(currentUrl);
 if(cur){
  if(isAuthURL(currentUrl))return 'inside';                // mid sign-in: it may pass through the company's own identity provider
  if(!inList(cur.hostname,own)&&siteOf(cur.hostname)===siteOf(host))return 'inside';  // moving around inside an identity provider's site
 }
 return 'outside';
}

module.exports={linkDestination,isAuthURL,isOwnURL,siteOf,OWN};
