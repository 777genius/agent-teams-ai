import assert from 'node:assert/strict';
import { deflateSync, inflateSync } from 'node:zlib';

export interface Pixels { width: number; height: number; rgba: Buffer }
const SIGNATURE = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);

/** The bounded, non-interlaced RGB/RGBA PNG format emitted by Chromium CDP. */
export function decodeScreenshot(png: Buffer): Pixels {
  assert(png.subarray(0, 8).equals(SIGNATURE), 'Not a PNG screenshot');
  let width = 0; let height = 0; let channels = 0; let ended = false;
  const compressed: Buffer[] = [];
  for (let offset = 8; offset < png.length;) {
    assert(offset + 12 <= png.length, 'Truncated PNG chunk');
    const length = png.readUInt32BE(offset);
    assert(length <= png.length - offset - 12, 'Truncated PNG payload');
    const type = png.toString('ascii', offset + 4, offset + 8);
    const data = png.subarray(offset + 8, offset + 8 + length);
    assert.equal(crc32(png.subarray(offset + 4, offset + 8 + length)), png.readUInt32BE(offset + 8 + length), 'PNG checksum mismatch');
    if (type === 'IHDR') {
      assert.equal(width, 0, 'Duplicate PNG header');
      assert.equal(length, 13);
      width = data.readUInt32BE(0); height = data.readUInt32BE(4);
      assert(width > 0 && height > 0 && width * height <= 16_000_000, 'Unbounded screenshot');
      assert.equal(data[8], 8, 'Expected eight-bit channels');
      assert(data[9] === 2 || data[9] === 6, 'Expected RGB/RGBA');
      channels = data[9] === 6 ? 4 : 3;
      assert(data[10] === 0 && data[11] === 0 && data[12] === 0, 'Unsupported PNG encoding');
    } else if (type === 'IDAT') compressed.push(data);
    else if (type === 'IEND') { ended = true; break; }
    offset += length + 12;
  }
  assert(width && channels && ended && compressed.length, 'Incomplete screenshot');
  const stride = width * channels;
  const raw = inflateSync(Buffer.concat(compressed), { maxOutputLength: (stride + 1) * height });
  assert.equal(raw.length, (stride + 1) * height);
  const scan = Buffer.alloc(stride * height);
  for (let y = 0; y < height; y++) {
    const filter = raw[y * (stride + 1)]!;
    assert(filter <= 4, 'Unsupported PNG scanline filter');
    for (let x = 0; x < stride; x++) {
      const left = x >= channels ? scan[y * stride + x - channels]! : 0;
      const up = y ? scan[(y - 1) * stride + x]! : 0;
      const diagonal = y && x >= channels ? scan[(y - 1) * stride + x - channels]! : 0;
      const prediction = filter === 1 ? left : filter === 2 ? up : filter === 3 ? Math.floor((left + up) / 2) : filter === 4 ? paeth(left, up, diagonal) : 0;
      scan[y * stride + x] = (raw[y * (stride + 1) + x + 1]! + prediction) & 255;
    }
  }
  const rgba = Buffer.alloc(width * height * 4, 255);
  for (let i = 0; i < width * height; i++) scan.copy(rgba, i * 4, i * channels, (i + 1) * channels);
  return { width, height, rgba };
}

export function compareScreenshots(original: Buffer, embedded: Buffer, channelTolerance = 16): {
  width: number; height: number; changedPixels: number; changedFraction: number; exactChangedPixels: number; maxChannelDelta: number; meanChannelDelta: number; diff: Buffer;
} {
  const a = decodeScreenshot(original); const b = decodeScreenshot(embedded);
  assert.equal(b.width, a.width, 'Pair has different viewport widths');
  assert.equal(b.height, a.height, 'Pair has different viewport heights');
  const diff = Buffer.alloc(a.rgba.length, 255);
  let changedPixels = 0; let exactChangedPixels = 0; let maxChannelDelta = 0; let totalDelta = 0;
  for (let pixel = 0; pixel < a.width * a.height; pixel++) {
    let delta = 0;
    for (let channel = 0; channel < 4; channel++) {
      const value = Math.abs(a.rgba[pixel * 4 + channel]! - b.rgba[pixel * 4 + channel]!);
      delta = Math.max(delta, value); totalDelta += value;
    }
    maxChannelDelta = Math.max(maxChannelDelta, delta);
    if (delta > 0) exactChangedPixels++;
    if (delta > channelTolerance) {
      changedPixels++; diff[pixel * 4] = 255; diff[pixel * 4 + 1] = 30; diff[pixel * 4 + 2] = 70;
    } else {
      const grey = Math.round((a.rgba[pixel * 4]! + a.rgba[pixel * 4 + 1]! + a.rgba[pixel * 4 + 2]!) / 6);
      diff[pixel * 4] = grey; diff[pixel * 4 + 1] = grey; diff[pixel * 4 + 2] = grey;
    }
  }
  return { width: a.width, height: a.height, changedPixels, changedFraction: changedPixels / (a.width * a.height), exactChangedPixels, maxChannelDelta, meanChannelDelta: totalDelta / a.rgba.length, diff: encodeScreenshot({ width: a.width, height: a.height, rgba: diff }) };
}

export function encodeScreenshot({ width, height, rgba }: Pixels): Buffer {
  assert(width > 0 && height > 0 && rgba.length === width * height * 4);
  const header = Buffer.alloc(13);
  header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 6;
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  return Buffer.concat([SIGNATURE, chunk('IHDR', header), chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

function chunk(type: string, data: Buffer): Buffer {
  const result = Buffer.alloc(data.length + 12);
  result.writeUInt32BE(data.length); result.write(type, 4, 4, 'ascii'); data.copy(result, 8);
  result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4);
  return result;
}
function crc32(data: Buffer): number {
  let crc = 0xffffffff;
  for (const byte of data) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0);
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function paeth(left: number, up: number, diagonal: number): number {
  const prediction = left + up - diagonal;
  const a = Math.abs(prediction - left); const b = Math.abs(prediction - up); const c = Math.abs(prediction - diagonal);
  return a <= b && a <= c ? left : b <= c ? up : diagonal;
}
