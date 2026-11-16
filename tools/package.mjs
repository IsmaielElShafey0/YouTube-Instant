// Builds the Chrome Web Store upload: dist/instant-<version>.zip, with manifest.json at the top of the ZIP.
// No dependencies (its own ZIP writer), the same bytes for the same files (fixed timestamps, sorted names).
// Usage: node tools/package.mjs
import { mkdirSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateRawSync } from 'node:zlib';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const src = join(root, 'extension');
const { version, description, name } = JSON.parse(readFileSync(join(src, 'manifest.json'), 'utf8'));

// The store's limits for what its listing takes from the manifest.
if ([...description].length > 132) throw new Error(`manifest description is ${[...description].length} characters, the store allows 132`);
if ([...name].length > 75) throw new Error(`manifest name is ${[...name].length} characters, the store allows 75`);

const CRC = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
const crc32 = (buf) => {
  let c = 0xffffffff;
  for (const b of buf) c = CRC[(c ^ b) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
};

function walk(dir) {
  return readdirSync(dir).sort().flatMap((n) => {
    if (n.startsWith('.')) return [];
    const p = join(dir, n);
    return statSync(p).isDirectory() ? walk(p) : [p];
  });
}

const DOS_TIME = 0, DOS_DATE = ((2026 - 1980) << 9) | (1 << 5) | 1;   // 1 Jan 2026, for repeatable bytes
const parts = [], central = [];
let offset = 0;
const files = walk(src);
for (const file of files) {
  const name8 = Buffer.from(relative(src, file).split(sep).join('/'), 'utf8');
  const data = readFileSync(file), packed = deflateRawSync(data, { level: 9 }), crc = crc32(data);
  const head = Buffer.alloc(30);
  head.writeUInt32LE(0x04034b50, 0); head.writeUInt16LE(20, 4); head.writeUInt16LE(0x0800, 6); head.writeUInt16LE(8, 8);
  head.writeUInt16LE(DOS_TIME, 10); head.writeUInt16LE(DOS_DATE, 12); head.writeUInt32LE(crc, 14);
  head.writeUInt32LE(packed.length, 18); head.writeUInt32LE(data.length, 22); head.writeUInt16LE(name8.length, 26);
  parts.push(head, name8, packed);
  const dir = Buffer.alloc(46);
  dir.writeUInt32LE(0x02014b50, 0); dir.writeUInt16LE(20, 4); dir.writeUInt16LE(20, 6); dir.writeUInt16LE(0x0800, 8); dir.writeUInt16LE(8, 10);
  dir.writeUInt16LE(DOS_TIME, 12); dir.writeUInt16LE(DOS_DATE, 14); dir.writeUInt32LE(crc, 16);
  dir.writeUInt32LE(packed.length, 20); dir.writeUInt32LE(data.length, 24); dir.writeUInt16LE(name8.length, 28); dir.writeUInt32LE(offset, 42);
  central.push(dir, name8);
  offset += head.length + name8.length + packed.length;
}
const cd = Buffer.concat(central);
const end = Buffer.alloc(22);
end.writeUInt32LE(0x06054b50, 0); end.writeUInt16LE(files.length, 8); end.writeUInt16LE(files.length, 10);
end.writeUInt32LE(cd.length, 12); end.writeUInt32LE(offset, 16);

const out = join(root, 'dist', `instant-${version}.zip`);
mkdirSync(dirname(out), { recursive: true });
const zip = Buffer.concat([...parts, cd, end]);
writeFileSync(out, zip);
console.log(`${out}  ${files.length} files  ${(zip.length / 1024).toFixed(0)} KB`);
