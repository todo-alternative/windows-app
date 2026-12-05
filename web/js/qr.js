// QR codes, to show a setup code for a phone's camera to read.
//
// Only what that needs: text as bytes (UTF-8), the lowest level of error
// correction (the code is read off a screen, not a creased label, and lower
// correction means fewer and larger squares), and any size, 1 to 40. Written
// here because the app takes no third-party code; it follows ISO/IEC 18004,
// and android-app's tests read its codes back with the decoder its scanner
// uses (test/qr-vectors.json).

// For error correction level L, by version (1 to 40): the error correction
// bytes in each block, and the number of blocks.
const EC_BYTES = [7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30];
const BLOCKS = [1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25];

const sizeOf = (version) => version * 4 + 17;

// Where the centres of the alignment patterns go, along either axis.
function alignmentPositions(version) {
  if (version === 1) return [];
  const count = Math.floor(version / 7) + 2;
  const step = version === 32 ? 26 : Math.ceil((version * 4 + 4) / (count * 2 - 2)) * 2;
  const positions = [6];
  for (let pos = sizeOf(version) - 7; positions.length < count; pos -= step) positions.splice(1, 0, pos);
  return positions;
}

// Bytes a code of this version holds, data and error correction together.
function totalBytes(version) {
  let modules = (16 * version + 128) * version + 64;
  if (version >= 2) {
    const align = Math.floor(version / 7) + 2;
    modules -= (25 * align - 10) * align - 55;
    if (version >= 7) modules -= 36;
  }
  return Math.floor(modules / 8);
}

const dataBytes = (version) => totalBytes(version) - EC_BYTES[version - 1] * BLOCKS[version - 1];

// The bytes a code holds after the mode and length: how much text fits.
export const qrCapacity = (version) => dataBytes(version) - (version < 10 ? 2 : 3);

// ---- Reed-Solomon error correction, over GF(256) with polynomial 0x11D

function multiply(x, y) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((y >>> i) & 1) * x;
  }
  return z;
}

function divisor(degree) {
  const result = new Uint8Array(degree);
  result[degree - 1] = 1;
  let root = 1;
  for (let i = 0; i < degree; i++) {
    for (let j = 0; j < degree; j++) {
      result[j] = multiply(result[j], root);
      if (j + 1 < degree) result[j] ^= result[j + 1];
    }
    root = multiply(root, 2);
  }
  return result;
}

function remainder(data, div) {
  const result = new Uint8Array(div.length);
  for (const b of data) {
    const factor = b ^ result[0];
    result.copyWithin(0, 1);
    result[result.length - 1] = 0;
    for (let i = 0; i < div.length; i++) result[i] ^= multiply(div[i], factor);
  }
  return result;
}

// ---- the bytes of a code

// Mode, length, the text, and padding: exactly the data bytes of `version`.
function dataFor(bytes, version) {
  const capacity = dataBytes(version);
  const bits = [];
  const push = (value, length) => { for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1); };
  push(4, 4); // byte mode
  push(bytes.length, version < 10 ? 8 : 16);
  for (const b of bytes) push(b, 8);
  push(0, Math.min(4, capacity * 8 - bits.length));
  push(0, (8 - (bits.length % 8)) % 8);
  const out = new Uint8Array(capacity);
  for (let i = 0; i < bits.length; i++) out[i >>> 3] |= bits[i] << (7 - (i & 7));
  for (let i = bits.length / 8, pad = 0xec; i < capacity; i++, pad ^= 0xec ^ 0x11) out[i] = pad;
  return out;
}

// Split into blocks, each with its error correction, and interleaved.
function withErrorCorrection(data, version) {
  const blocks = BLOCKS[version - 1];
  const ecLength = EC_BYTES[version - 1];
  const total = totalBytes(version);
  const short = blocks - (total % blocks);
  const shortData = Math.floor(total / blocks) - ecLength;
  const div = divisor(ecLength);
  const parts = [];
  for (let i = 0, at = 0; i < blocks; i++) {
    const part = data.subarray(at, at + shortData + (i < short ? 0 : 1));
    at += part.length;
    parts.push({ data: part, ec: remainder(part, div) });
  }
  const out = [];
  for (let i = 0; i <= shortData; i++) for (const p of parts) if (i < p.data.length) out.push(p.data[i]);
  for (let i = 0; i < ecLength; i++) for (const p of parts) out.push(p.ec[i]);
  return out;
}

// ---- drawing

function draw(version, codewords) {
  const size = sizeOf(version);
  const dark = Array.from({ length: size }, () => new Uint8Array(size));
  const fixed = Array.from({ length: size }, () => new Uint8Array(size));
  const set = (x, y, on) => { dark[y][x] = on ? 1 : 0; fixed[y][x] = 1; };

  // Timing patterns.
  for (let i = 0; i < size; i++) {
    set(6, i, i % 2 === 0);
    set(i, 6, i % 2 === 0);
  }
  // Finder patterns, with their light surrounds.
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]]) {
    for (let dy = -4; dy <= 4; dy++) {
      for (let dx = -4; dx <= 4; dx++) {
        const x = cx + dx;
        const y = cy + dy;
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        if (x >= 0 && x < size && y >= 0 && y < size) set(x, y, ring !== 2 && ring !== 4);
      }
    }
  }
  // Alignment patterns, except where the finders are.
  const align = alignmentPositions(version);
  const last = align.length - 1;
  align.forEach((cy, i) => align.forEach((cx, j) => {
    if ((i === 0 && j === 0) || (i === 0 && j === last) || (i === last && j === 0)) return;
    for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) set(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
  }));
  // The version, twice, from version 7.
  if (version >= 7) {
    let rem = version;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const bits = (version << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      set(a, b, (bits >>> i) & 1);
      set(b, a, (bits >>> i) & 1);
    }
  }
  // Room for the format, drawn once the mask is chosen.
  const format = (mask) => {
    const data = (1 << 3) | mask; // level L is 01
    let rem = data;
    for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
    const bits = ((data << 10) | rem) ^ 0x5412;
    const bit = (i) => (bits >>> i) & 1;
    for (let i = 0; i <= 5; i++) set(8, i, bit(i));
    set(8, 7, bit(6));
    set(8, 8, bit(7));
    set(7, 8, bit(8));
    for (let i = 9; i < 15; i++) set(14 - i, 8, bit(i));
    for (let i = 0; i < 8; i++) set(size - 1 - i, 8, bit(i));
    for (let i = 8; i < 15; i++) set(8, size - 15 + i, bit(i));
    set(8, size - 8, 1);
  };
  format(0);

  // The data, in a zigzag from the bottom right, two columns at a time.
  let i = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let vert = 0; vert < size; vert++) {
      for (let j = 0; j < 2; j++) {
        const x = right - j;
        const y = ((right + 1) & 2) === 0 ? size - 1 - vert : vert;
        if (fixed[y][x]) continue;
        if (i < codewords.length * 8) dark[y][x] = (codewords[i >>> 3] >>> (7 - (i & 7))) & 1;
        i++;
      }
    }
  }
  return { size, dark, fixed, format };
}

const MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

function applyMask({ size, dark, fixed }, mask) {
  for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y][x] && MASKS[mask](x, y)) dark[y][x] ^= 1;
}

// How hard the pattern is for a reader, by the standard's four rules: lower is better.
function penalty({ size, dark }) {
  let total = 0;
  const line = (at) => {
    let run = 0;
    let colour = -1;
    let history = 0;
    for (let i = 0; i < size; i++) {
      const c = at(i);
      if (c === colour) {
        run++;
        if (run === 5) total += 3;
        else if (run > 5) total++;
      } else {
        colour = c;
        run = 1;
      }
      // A finder look-alike: dark light dark-dark-dark light dark, with four light on one side.
      history = ((history << 1) | c) & 0x7ff;
      if (i >= 10 && (history === 0x05d || history === 0x5d0)) total += 40;
    }
  };
  for (let y = 0; y < size; y++) line((x) => dark[y][x]);
  for (let x = 0; x < size; x++) line((y) => dark[y][x]);
  let count = 0;
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      count += dark[y][x];
      if (x + 1 < size && y + 1 < size && dark[y][x] === dark[y][x + 1] && dark[y][x] === dark[y + 1][x] && dark[y][x] === dark[y + 1][x + 1]) total += 3;
    }
  }
  total += Math.floor(Math.abs(count * 20 - size * size * 10) / (size * size)) * 10;
  return total;
}

// The code for a text, as { version, size, dark }: dark[y][x] is 1 for a dark
// square. Throws a RangeError if the text is too long for any QR code.
export function qrCode(text) {
  const bytes = new TextEncoder().encode(text);
  let version = 1;
  while (version <= 40 && qrCapacity(version) < bytes.length) version++;
  if (version > 40) throw new RangeError('Too long for a QR code');
  const code = draw(version, withErrorCorrection(dataFor(bytes, version), version));
  let best = 0;
  let least = Infinity;
  for (let mask = 0; mask < 8; mask++) {
    applyMask(code, mask);
    code.format(mask);
    const p = penalty(code);
    if (p < least) {
      least = p;
      best = mask;
    }
    applyMask(code, mask); // undo
  }
  applyMask(code, best);
  code.format(best);
  return { version, size: code.size, dark: code.dark };
}

// The code as an SVG image: always dark on light, whatever the page's
// colours, with the light margin readers need.
export function qrSvg(text, { margin = 4 } = {}) {
  const { size, dark } = qrCode(text);
  const full = size + margin * 2;
  let path = '';
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      if (!dark[y][x]) continue;
      let run = 1;
      while (x + run < size && dark[y][x + run]) run++;
      path += `M${x + margin} ${y + margin}h${run}v1h-${run}z`;
      x += run - 1;
    }
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${full} ${full}" shape-rendering="crispEdges"><rect width="${full}" height="${full}" fill="#fff"/><path fill="#000" d="${path}"/></svg>`;
}
