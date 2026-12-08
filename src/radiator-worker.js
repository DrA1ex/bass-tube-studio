import {analyzePhysicalRadiators} from './physical-audio.js';

self.onmessage = ({data: {id, design, modes, settings}}) => {
 try {
  const result = analyzePhysicalRadiators(design, modes, settings);
  self.postMessage({id, result});
 } catch (error) {
  self.postMessage({id, error: error.message});
 }
};
