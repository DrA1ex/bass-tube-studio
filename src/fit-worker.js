import {t} from './i18n.js';
import {fitProfile} from './fit-profile.js';

self.onmessage = ({data}) => {
 try {
  const result = fitProfile(data.design, data.audio, data.measuredHz, data.spectra ?? null, {keepPitch:data.keepPitch});
  self.postMessage({result});
 } catch (error) {
  self.postMessage({error: error?.message || t("Could not fit a profile.")});
 }
};
