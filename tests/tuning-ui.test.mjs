import assert from 'node:assert/strict';
import test from 'node:test';
import {parseMeasuredHz} from '../src/tuning-ui.js';

test('measured pitches accept decimal commas and explicit gaps', () => {
 assert.deepEqual(parseMeasuredHz('60,932\n65,814\n—\n83,495', 4), [60.932, 65.814, null, 83.495]);
 assert.deepEqual(parseMeasuredHz('60.932; 65.814; 71.687', 3), [60.932, 65.814, 71.687]);
 assert.equal(parseMeasuredHz('  ', 3), null);
 assert.throws(() => parseMeasuredHz('60,932\n0', 2), /line 2/);
 assert.throws(() => parseMeasuredHz('60,932\n65,814', 3), /Enter 3/);
});
