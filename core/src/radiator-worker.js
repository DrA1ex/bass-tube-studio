import {serializeCoreError, setCoreLanguage} from './messages.js';
import {analyzePhysicalRadiators} from './physical-audio.js';

self.onmessage = ({data: {id, design, modes, settings, language}}) => {
 setCoreLanguage(language);
 try {
  const result = analyzePhysicalRadiators(design, modes, settings);
  self.postMessage({id, result});
 } catch (error) {
  self.postMessage({id, ...serializeCoreError(error)});
 }
};
