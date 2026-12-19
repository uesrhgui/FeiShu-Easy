// Author: JunTroy | Website: https://www.junnote.cn
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDir = path.join(root, 'extension', 'icons');

function createCanvas(width, height) {
  return { width, height, data: new Uint8Array(width * height * 4) };
}

function setPixel(canvas, x, y, color) {
  if (x < 0 || y < 0 || x >= canvas.width || y >= canvas.height) return;
  const offset = (y * canvas.width + x) * 4;
  canvas.data[offset] = color[0];
  canvas.data[offset + 1] = color[1];
  canvas.data[offset + 2] = color[2];
  canvas.data[offset + 3] = color[3] === undefined ? 255 : color[3];
}

function fillRoundedRect(canvas, x, y, width, height, radius, color) {
  const left = x;
  const top = y;
  const right = x + width;
  const bottom = y + height;
  for (let py = Math.floor(top); py < Math.ceil(bottom); py += 1) {
    for (let px = Math.floor(left); px < Math.ceil(right); px += 1) {
      const cx = Math.max(left + radius, Math.min(px + 0.5, right - radius));
      const cy = Math.max(top + radius, Math.min(py + 0.5, bottom - radius));
      const dx = px + 0.5 - cx;
      const dy = py + 0.5 - cy;
      if (dx * dx + dy * dy <= radius * radius) setPixel(canvas, px, py, color);
    }
  }
}

function fillTriangle(canvas, a, b, c, color) {
  const minX = Math.floor(Math.min(a[0], b[0], c[0]));
  const maxX = Math.ceil(Math.max(a[0], b[0], c[0]));
  const minY = Math.floor(Math.min(a[1], b[1], c[1]));
  const maxY = Math.ceil(Math.max(a[1], b[1], c[1]));
  const sign = (p1, p2, p3) => (p1[0] - p3[0]) * (p2[1] - p3[1]) - (p2[0] - p3[0]) * (p1[1] - p3[1]);
  for (let y = minY; y <= maxY; y += 1) {
    for (let x = minX; x <= maxX; x += 1) {
      const p = [x + 0.5, y + 0.5];
      const d1 = sign(p, a, b);
      const d2 = sign(p, b, c);
      const d3 = sign(p, c, a);
      const hasNegative = d1 < 0 || d2 < 0 || d3 < 0;
      const hasPositive = d1 > 0 || d2 > 0 || d3 > 0;
      if (!(hasNegative && hasPositive)) setPixel(canvas, x, y, color);
    }
  }
}

function downsample(source, size) {
  const target = createCanvas(size, size);
  const scale = source.width / size;
  for (let y = 0; y < size; y += 1) {
    for (let x = 0; x < size; x += 1) {
      let r = 0;
      let g = 0;
      let b = 0;
      let a = 0;
      let count = 0;
      const startX = Math.floor(x * scale);
      const endX = Math.ceil((x + 1) * scale);
      const startY = Math.floor(y * scale);
      const endY = Math.ceil((y + 1) * scale);
      for (let sy = startY; sy < endY; sy += 1) {
        for (let sx = startX; sx < endX; sx += 1) {
          const offset = (sy * source.width + sx) * 4;
          r += source.data[offset];
          g += source.data[offset + 1];
          b += source.data[offset + 2];
          a += source.data[offset + 3];
          count += 1;
        }
      }
      const offset = (y * size + x) * 4;
      target.data[offset] = Math.round(r / count);
      target.data[offset + 1] = Math.round(g / count);
      target.data[offset + 2] = Math.round(b / count);
      target.data[offset + 3] = Math.round(a / count);
    }
  }
  return target;
}

const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n += 1) {
  let c = n;
  for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  crcTable[n] = c >>> 0;
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = crcTable[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const typeBuffer = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])), 0);
  return Buffer.concat([length, typeBuffer, data, crc]);
}

function encodePng(canvas) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(canvas.width, 0);
  ihdr.writeUInt32BE(canvas.height, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  const stride = canvas.width * 4;
  const raw = Buffer.alloc((stride + 1) * canvas.height);
  for (let y = 0; y < canvas.height; y += 1) {
    const rowOffset = y * (stride + 1);
    raw[rowOffset] = 0;
    Buffer.from(canvas.data.buffer, canvas.data.byteOffset + y * stride, stride).copy(raw, rowOffset + 1);
  }

  return Buffer.concat([
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

function drawIcon() {
  const canvas = createCanvas(512, 512);
  const coral = [217, 79, 56, 255];
  const paper = [255, 249, 242, 255];
  const fold = [244, 215, 204, 255];
  const ink = [35, 55, 47, 255];
  const mutedInk = [78, 99, 89, 255];

  fillRoundedRect(canvas, 20, 20, 472, 472, 104, coral);
  fillRoundedRect(canvas, 128, 88, 256, 336, 28, paper);
  fillTriangle(canvas, [320, 88], [384, 88], [384, 152], coral);
  fillTriangle(canvas, [320, 88], [384, 152], [320, 152], fold);

  fillRoundedRect(canvas, 176, 204, 142, 26, 13, coral);
  fillRoundedRect(canvas, 176, 258, 116, 22, 11, ink);
  fillRoundedRect(canvas, 176, 306, 146, 22, 11, mutedInk);
  fillRoundedRect(canvas, 176, 354, 94, 22, 11, mutedInk);
  return canvas;
}

const source = drawIcon();
fs.mkdirSync(outputDir, { recursive: true });
for (const size of [16, 32, 48, 128]) {
  const target = downsample(source, size);
  fs.writeFileSync(path.join(outputDir, `icon${size}.png`), encodePng(target));
}
console.log(`Generated icons in ${outputDir}`);
