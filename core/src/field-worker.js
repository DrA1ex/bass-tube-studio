import {serializeCoreError, setCoreLanguage} from './messages.js';
import {prepareField} from './acoustic-field.js';
self.onmessage = ({data:{design,traces,language}}) => {
 setCoreLanguage(language);
 try {
  const fields = traces.map(group => group.map(trace => prepareField(design,trace)));
  const buffers = fields.flat(1).flatMap(v => v.frames.flat().map(a => a.buffer));
  self.postMessage({fields},buffers);
 } catch(error) {
  self.postMessage(serializeCoreError(error));
 }
};
