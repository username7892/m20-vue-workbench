import test from 'node:test'
import assert from 'node:assert/strict'
import { previewXYZ } from './m20MapPreview.js'
function fixture() {
  const header = 'FIELDS intensity z x y\nSIZE 4 4 4 4\nTYPE F F F F\nCOUNT 1 1 1 1\nPOINTS 2\nDATA binary\n'
  return Buffer.concat([Buffer.from(header), Buffer.from(new Float32Array([3,4,2,1,1,NaN,3,5]).buffer)])
}
test('XYZ extracts coordinates by field, drops non-finite values and rejects incomplete PCD', () => {
  const xyz = previewXYZ(fixture())
  assert.deepEqual([0,4,8].map(i => xyz.readFloatLE(i)), [2,1,4])
  assert.equal(xyz.length, 12)
  assert.equal(previewXYZ(fixture().subarray(0,-1)), null)
  assert.equal(previewXYZ(Buffer.from('DATA binary\n')), null)
})
