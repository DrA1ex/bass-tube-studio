import {serializeCoreError, setCoreLanguage} from './messages.js';
import {fitProfile} from './fit-profile.js';

self.onmessage = ({data}) => {
 setCoreLanguage(data.language);
 try {
  const result = fitProfile(data.design, data.audio, data.measuredHz, data.spectra ?? null, {keepPitch:data.keepPitch});
  self.postMessage({result});
 } catch (error) {
  self.postMessage(serializeCoreError(error, 'calibration.fitFailed'));
 }
};
