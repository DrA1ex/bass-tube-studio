import {CoreError, coreMessage} from './messages.js';
// Match sustained RMS, then use one common peak limit. Neither segment is
// pitch-shifted here. The caller renders the second at the measured frequency.
export function listeningPair(recorded, rendered, rate, volume) {
 const offset = recorded.length + Math.round(.22*rate);
 const data = new Float32Array(offset+rendered.length);
 let peak = 0;
 for (const [src,start] of [[recorded,0],[rendered,offset]]) {
  const lo = Math.floor(.24*src.length), hi = Math.ceil(.72*src.length);
  let sum = 0;
  for (let i=lo;i<hi;i++) sum += src[i]**2;
  const rms = Math.sqrt(sum/Math.max(1,hi-lo));
  if (rms<1e-8) throw new CoreError('recording.tooQuiet');
  for (let i=0;i<src.length;i++) {
   const fade = Math.min(1,i/(.006*rate),(src.length-1-i)/(.006*rate));
   data[start+i] = fade*src[i]/rms;
   peak = Math.max(peak,Math.abs(data[start+i]));
  }
 }
 const gain = Math.min(.92/peak,.32*volume);
 for (let i=0;i<data.length;i++) data[i]*=gain;
 return {data,cues:[{start:0,end:recorded.length/rate,label:coreMessage('recording.referenceCue')},
  {start:offset/rate,end:data.length/rate,label:coreMessage('recording.modelCue')}]};
}
