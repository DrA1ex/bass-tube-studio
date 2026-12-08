import {mkdir, cp, rm} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
await rm(root + 'dist', {recursive: true, force: true});
await mkdir(root + 'dist');
for (const path of ['index.html', 'src', 'examples', 'LICENSE']) {
 await cp(root + path, root + 'dist/' + path, {recursive: true});
}
console.log('Static build: dist/');
