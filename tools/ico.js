'use strict';

// Build a Windows .ico from raw RGBA frames made by ffmpeg.
// Usage: bun tools/ico.js out.ico 16:raw16.bin 32:raw32.bin ...

const fs = require('node:fs');

const [outPath, ...specs] = process.argv.slice(2);
if (!outPath || specs.length === 0) {
  console.error('Usage: bun tools/ico.js out.ico SIZE:RAWFILE ...');
  process.exit(2);
}

const images = specs.map((spec) => {
  const index = spec.indexOf(':');
  const size = Number(spec.slice(0, index));
  const file = spec.slice(index + 1);
  const raw = fs.readFileSync(file);
  if (raw.length !== size * size * 4) {
    throw new Error(`${file} is ${raw.length} bytes, expected ${size * size * 4}`);
  }
  return { size, raw };
});

function bitmap(size, rgba) {
  const header = Buffer.alloc(40);
  const maskRow = Math.ceil(size / 32) * 4;
  const maskSize = maskRow * size;
  header.writeUInt32LE(40, 0); // header size
  header.writeInt32LE(size, 4); // width
  header.writeInt32LE(size * 2, 8); // height = image + mask
  header.writeUInt16LE(1, 12); // planes
  header.writeUInt16LE(32, 14); // bits per pixel
  header.writeUInt32LE(0, 16); // no compression
  header.writeUInt32LE(size * size * 4 + maskSize, 20);
  header.writeInt32LE(0, 24);
  header.writeInt32LE(0, 28);
  header.writeUInt32LE(0, 32);
  header.writeUInt32LE(0, 36);

  // ICO pixels are BGRA and stored bottom-up.
  const pixels = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y += 1) {
    const from = y * size * 4;
    const to = (size - 1 - y) * size * 4;
    for (let x = 0; x < size; x += 1) {
      const s = from + x * 4;
      const d = to + x * 4;
      pixels[d] = rgba[s + 2];
      pixels[d + 1] = rgba[s + 1];
      pixels[d + 2] = rgba[s];
      pixels[d + 3] = rgba[s + 3];
    }
  }

  return Buffer.concat([header, pixels, Buffer.alloc(maskSize)]);
}

const payloads = images.map(({ size, raw }) => ({ size, data: bitmap(size, raw) }));

const directory = Buffer.alloc(6);
directory.writeUInt16LE(0, 0);
directory.writeUInt16LE(1, 2);
directory.writeUInt16LE(payloads.length, 4);

const entries = [];
let offset = 6 + payloads.length * 16;
for (const item of payloads) {
  const entry = Buffer.alloc(16);
  entry.writeUInt8(item.size >= 256 ? 0 : item.size, 0);
  entry.writeUInt8(item.size >= 256 ? 0 : item.size, 1);
  entry.writeUInt8(0, 2);
  entry.writeUInt8(0, 3);
  entry.writeUInt16LE(1, 4);
  entry.writeUInt16LE(32, 6);
  entry.writeUInt32LE(item.data.length, 8);
  entry.writeUInt32LE(offset, 12);
  offset += item.data.length;
  entries.push(entry);
}

fs.writeFileSync(
  outPath,
  Buffer.concat([directory, ...entries, ...payloads.map((item) => item.data)])
);
console.log(`wrote ${outPath} with ${payloads.map((p) => p.size).join(', ')}`);
