// Asks Chromium itself why playback failed, without touching the page: the DevTools "Media" and "Log" domains
// report the media pipeline's own errors (decoder, demuxer, DRM) and the browser's error messages. Nothing here
// runs inside the page and nothing is sent anywhere; lines go to Six's local diagnostics log.
function watchMedia(dbg,say){
 dbg.on('message',(_event,method,params)=>{
  try{
   if(method==='Media.playerErrorsRaised'){
    for(const er of (params&&params.errors)||[])
     say('media error: '+JSON.stringify({type:er.errorType,code:er.code,data:er.data,cause:(er.cause||[]).map(c=>c.code||c.errorType)}).slice(0,500));
   }else if(method==='Media.playerMessagesLogged'){
    for(const m of (params&&params.messages)||[])
     if(m.level==='error'||m.level==='warning')say('media '+m.level+': '+String(m.message).slice(0,300));
   }else if(method==='Log.entryAdded'){
    const en=params&&params.entry;
    if(en&&en.level==='error'&&/network|media|security|other/.test(en.source||'')){
     let host='';try{host=new URL(en.url).hostname}catch{}
     say('browser error ('+en.source+'): '+String(en.text).slice(0,300)+(host?' ['+host+']':''));
    }
   }
  }catch{}
 });
 return Promise.allSettled([dbg.sendCommand('Media.enable'),dbg.sendCommand('Log.enable')]);
}
// Which audio and video formats this build can play through Media Source (what YouTube streams with).
const FORMATS=['audio/mp4; codecs="mp4a.40.2"','audio/mp4; codecs="mp4a.40.5"','audio/webm; codecs="opus"','audio/mp4; codecs="opus"','audio/mp4; codecs="flac"','video/mp4; codecs="avc1.640028"','video/webm; codecs="vp9"','video/webm; codecs="vp09.00.10.08"','video/mp4; codecs="av01.0.05M.08"','video/mp4; codecs="hvc1.1.6.L93.B0"'];
const codecProbe='JSON.stringify('+JSON.stringify(FORMATS)+'.map(t=>t.split("codecs=")[1].replace(/"/g,"")+":"+(MediaSource.isTypeSupported(t)?"y":"n")))';
module.exports={watchMedia,codecProbe};
