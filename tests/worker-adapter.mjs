// Real worker_threads process, with only the browser messaging API adapted.
import {parentPort} from 'node:worker_threads';
globalThis.self={postMessage:(data,transfer=[])=>parentPort.postMessage(data,transfer)};
await import('../src/worker.js');
parentPort.on('message',data=>self.onmessage({data}));
