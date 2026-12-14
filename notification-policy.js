function notificationsAllowed(settings,id){return !settings._quiet&&settings._notifications?.[id]!==false}
function audioMuted(settings,id){return !!settings._muteAll||!!settings._muted?.[id]}
function browserUserAgent(ua){return ua.replace(/\s(?:Six|six-messenger|Electron)\/\S+/gi,'')}
const authUserAgent='Mozilla/5.0 (X11; Linux x86_64; rv:133.0) Gecko/20100101 Firefox/133.0';
function isGoogleAuth(url){
 try{
  const h=new URL(url).hostname;
  return /(^|\.)accounts\.(google|youtube)\.com$/.test(h);
 }catch{return false}
}
function sanitizeAuthHeaders(url,headers){
 if(!isGoogleAuth(url))return headers;
 const h={...headers,'User-Agent':authUserAgent};
 for(const k of Object.keys(h)){
  if(/^sec-ch-ua/i.test(k))delete h[k];
 }
 return h;
}
// Chrome sends Sec-CH-UA headers on every HTTPS request; this app's network stack was observed sending none, while
// the page itself reports browser brands. Build the same headers from those brands (as navigator.userAgentData gives them).
function clientHintsFromBrands(brands){
 if(!Array.isArray(brands)||!brands.length)return null;
 const ua=brands.filter(b=>b&&typeof b.brand==='string'&&/^[\w ?.;=)(-]+$/.test(b.brand)&&/^[\d.]+$/.test(String(b.version))).map(b=>'"'+b.brand+'";v="'+b.version+'"').join(', ');
 return ua?{'sec-ch-ua':ua,'sec-ch-ua-mobile':'?0','sec-ch-ua-platform':'"Linux"'}:null;
}
function addClientHints(url,headers,hints){
 if(!hints||!/^https:/i.test(url))return headers;
 if(Object.keys(headers).some(k=>/^sec-ch-ua$/i.test(k)))return headers;
 return {...headers,...hints};
}
function popupAllowed(url,openerURL){
 try{
  const opener=new URL(openerURL);
  const trusted=/(^|\.)(microsoftonline\.com|microsoft\.com|live\.com|msauth\.net|msftauth\.net|discord\.com|telegram\.org|whatsapp\.com|facebook\.com|instagram\.com|threads\.com|x\.com|twitter\.com|youtube\.com|google\.com)$/.test(opener.hostname);
  if(!trusted||opener.protocol!=='https:')return false;
  if(url==='about:blank'||url==='')return true;
  return new URL(url).protocol==='https:';
 }catch{return false}
}
module.exports={notificationsAllowed,audioMuted,browserUserAgent,popupAllowed,authUserAgent,isGoogleAuth,sanitizeAuthHeaders,clientHintsFromBrands,addClientHints};
