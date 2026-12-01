import assert from 'node:assert/strict';
import test from 'node:test';
import { compareScreenshots, decodeScreenshot, encodeScreenshot } from './visual-pixels.ts';

test('visual gate detects one changed pixel, preserves coordinates, and rejects corrupt evidence', () => {
  const rgba = Buffer.from([0, 0, 0, 255, 255, 255, 255, 255, 60, 120, 180, 255, 20, 30, 40, 255]);
  const original = encodeScreenshot({ width: 2, height: 2, rgba });
  assert.deepEqual(decodeScreenshot(original).rgba, rgba);
  assert.equal(compareScreenshots(original, original).changedPixels, 0);
  const changed = Buffer.from(rgba); changed[8] = 180;
  const result = compareScreenshots(original, encodeScreenshot({ width: 2, height: 2, rgba: changed }));
  assert.equal(result.changedPixels, 1);
  assert.equal(result.changedFraction, 0.25);
  assert.deepEqual(Array.from(decodeScreenshot(result.diff).rgba.subarray(8, 12)), [255, 30, 70, 255]);
  const corrupt = Buffer.from(original); corrupt[corrupt.length - 1] ^= 1;
  assert.throws(() => decodeScreenshot(corrupt), /checksum/);
});

test('Chromium-compatible RGB decoding handles independent Sub, Up and Paeth scanlines', () => {
  // Independently encoded 4x3 RGB gradients (Pillow), not this gate's PNG writer.
  for (const [encoded, yStep, channelStep] of [
    ['iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAFElEQVR4nGNk0AgQgQEmZiSAwgEAKxgBeiw5+okAAAAASUVORK5CYII=', 3, 40],
    ['iVBORw0KGgoAAAANSUhEUgAAAAQAAAADCAIAAAA7ljmRAAAAE0lEQVR4nGNk4BKBAxY5OTnsHAA3cgL46okouQAAAABJRU5ErkJggg==', 30, 10],
  ] as const) {
    const decoded = decodeScreenshot(Buffer.from(encoded, 'base64'));
    assert.equal(decoded.width, 4); assert.equal(decoded.height, 3);
    for (let y = 0; y < 3; y++) for (let x = 0; x < 4; x++) {
      for (let channel = 0; channel < 3; channel++) assert.equal(decoded.rgba[(y * 4 + x) * 4 + channel], x * 20 + y * yStep + channel * channelStep);
      assert.equal(decoded.rgba[(y * 4 + x) * 4 + 3], 255);
    }
  }
});
