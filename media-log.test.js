const {test}=require('node:test'),assert=require('node:assert/strict');
const {EventEmitter}=require('node:events');
const {watchMedia,codecProbe}=require('./media-log');
function fakeDebugger(){const d=new EventEmitter();d.sent=[];d.sendCommand=async c=>{d.sent.push(c);return {}};return d}
test('Media and Log events become short lines; only errors and warnings are kept; URLs lose their query',async()=>{
 const d=fakeDebugger(),said=[];await watchMedia(d,t=>said.push(t));
 assert.deepEqual(d.sent,['Media.enable','Log.enable']);
 d.emit('message',{},'Media.playerErrorsRaised',{errors:[{errorType:'pipeline_error',code:7,data:{decoder:'x'},cause:[{code:3}]}]});
 d.emit('message',{},'Media.playerMessagesLogged',{messages:[{level:'info',message:'ignore me'},{level:'error',message:'DEMUXER_ERROR_COULD_NOT_PARSE'},{level:'warning',message:'late audio'}]});
 d.emit('message',{},'Log.entryAdded',{entry:{level:'error',source:'network',text:'Failed to load resource',url:'https://rr1.googlevideo.com/videoplayback?secret=1'}});
 d.emit('message',{},'Log.entryAdded',{entry:{level:'info',source:'network',text:'fine'}});
 d.emit('message',{},'Log.entryAdded',{entry:{level:'error',source:'javascript',text:'a script error'}});
 d.emit('message',{},'Something.else',{});d.emit('message',{},'Media.playerErrorsRaised',undefined);
 assert.deepEqual(said,[
  'media error: {"type":"pipeline_error","code":7,"data":{"decoder":"x"},"cause":[3]}',
  'media error: DEMUXER_ERROR_COULD_NOT_PARSE','media warning: late audio',
  'browser error (network): Failed to load resource [rr1.googlevideo.com]']);
});
test('the format probe reports yes or no for each format',()=>{
 const out=JSON.parse(new Function('MediaSource','return '+codecProbe)({isTypeSupported:t=>/opus|vp9/.test(t)}));
 assert.ok(out.includes('opus:y'));assert.ok(out.includes('mp4a.40.2:n'));assert.ok(out.includes('vp9:y'));assert.equal(out.length,10);
});
