import {serializeCoreError, setCoreLanguage} from './messages.js';
import {refinePhysicalHoles} from './physical-tuning.js';

self.onmessage = ({data}) => {
 setCoreLanguage(data.language);
 try {
  self.postMessage({result: refinePhysicalHoles(data.design, data.audio, data.options)});
 } catch (error) {
  self.postMessage(serializeCoreError(error, 'tuning.calculationFailed'));
 }
};
