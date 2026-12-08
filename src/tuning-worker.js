import {t} from './i18n.js';
import {refinePhysicalHoles} from './physical-tuning.js';

self.onmessage = ({data}) => {
 try {
  self.postMessage({result: refinePhysicalHoles(data.design, data.audio, data.options)});
 } catch (error) {
  self.postMessage({error: error?.message || t("Could not calculate a tuning adjustment.")});
 }
};
