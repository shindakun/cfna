/**
 * Raw DEFLATE64 decoder (ZIP method 9). Node has no built-in one.
 * It differs from DEFLATE in three points: a 64 KiB window, two more distance
 * codes, and length code 285 with 16 extra bits.
 */

const LENGTH_BASE = [
  3, 4, 5, 6, 7, 8, 9, 10, 11, 13, 15, 17, 19, 23, 27, 31, 35, 43, 51, 59, 67, 83, 99, 115, 131,
  163, 195, 227, 3,
];
const LENGTH_EXTRA = [
  0, 0, 0, 0, 0, 0, 0, 0, 1, 1, 1, 1, 2, 2, 2, 2, 3, 3, 3, 3, 4, 4, 4, 4, 5, 5, 5, 5, 16,
];
const CODE_ORDER = [16, 17, 18, 0, 8, 7, 9, 6, 10, 5, 11, 4, 12, 3, 13, 2, 14, 1, 15];

interface Huffman {
  readonly count: Uint16Array;
  readonly symbol: Uint16Array;
}

function huffman(lengths: ArrayLike<number>): Huffman {
  const count = new Uint16Array(16);
  for (let i = 0; i < lengths.length; i++) count[lengths[i]!]!++;
  count[0] = 0;
  const offset = new Uint16Array(16);
  for (let i = 1; i < 16; i++) offset[i] = offset[i - 1]! + count[i - 1]!;
  const symbol = new Uint16Array(lengths.length);
  for (let i = 0; i < lengths.length; i++) {
    const length = lengths[i]!;
    if (length > 0) symbol[offset[length]!++] = i;
  }
  return { count, symbol };
}

/** Decodes the stream. The caller gives the output size from the ZIP directory. */
export function inflate64(input: Uint8Array, outputSize: number): Uint8Array {
  const output = new Uint8Array(outputSize);
  let out = 0;
  let at = 0;
  let hold = 0;
  let held = 0;

  const bits = (need: number): number => {
    while (held < need) {
      const byte = input[at++];
      if (byte === undefined) throw new Error('The DEFLATE64 stream ends too early.');
      hold += byte * 2 ** held;
      held += 8;
    }
    const size = 2 ** need;
    const value = hold % size;
    hold = Math.floor(hold / size);
    held -= need;
    return value;
  };

  const decode = (table: Huffman): number => {
    let code = 0;
    let first = 0;
    let index = 0;
    for (let length = 1; length < 16; length++) {
      code |= bits(1);
      const count = table.count[length]!;
      if (code - count < first) return table.symbol[index + code - first]!;
      index += count;
      first = (first + count) << 1;
      code <<= 1;
    }
    throw new Error('The DEFLATE64 stream has a bad code.');
  };

  const fixedLengths = new Uint8Array(288).fill(8);
  fixedLengths.fill(9, 144, 256).fill(7, 256, 280);

  for (let last = false; !last;) {
    last = bits(1) === 1;
    const type = bits(2);
    if (type === 0) {
      bits(held % 8);
      const size = bits(16);
      if ((size ^ 0xffff) !== bits(16)) throw new Error('The DEFLATE64 stream has a bad block.');
      for (let i = 0; i < size; i++) output[out++] = bits(8);
      continue;
    }
    let literals: Huffman;
    let distances: Huffman;
    if (type === 1) {
      literals = huffman(fixedLengths);
      distances = huffman(new Uint8Array(32).fill(5));
    } else if (type === 2) {
      const literalCount = bits(5) + 257;
      const distanceCount = bits(5) + 1;
      const codeCount = bits(4) + 4;
      const codeLengths = new Uint8Array(19);
      for (let i = 0; i < codeCount; i++) codeLengths[CODE_ORDER[i]!] = bits(3);
      const codes = huffman(codeLengths);
      const lengths = new Uint8Array(literalCount + distanceCount);
      for (let i = 0; i < lengths.length;) {
        const code = decode(codes);
        if (code < 16) {
          lengths[i++] = code;
          continue;
        }
        const value = code === 16 ? lengths[i - 1]! : 0;
        const repeat = code === 16 ? 3 + bits(2) : code === 17 ? 3 + bits(3) : 11 + bits(7);
        lengths.fill(value, i, i + repeat);
        i += repeat;
      }
      literals = huffman(lengths.subarray(0, literalCount));
      distances = huffman(lengths.subarray(literalCount));
    } else {
      throw new Error('The DEFLATE64 stream has a bad block type.');
    }
    for (;;) {
      const code = decode(literals);
      if (code === 256) break;
      if (code < 256) {
        output[out++] = code;
        continue;
      }
      const length = LENGTH_BASE[code - 257]! + bits(LENGTH_EXTRA[code - 257]!);
      const far = decode(distances);
      const extra = far < 2 ? 0 : (far >> 1) - 1;
      const base = far < 4 ? far + 1 : (2 + (far & 1)) * 2 ** extra + 1;
      const distance = base + bits(extra);
      if (distance > out) throw new Error('The DEFLATE64 stream has a bad distance.');
      for (let i = 0; i < length; i++, out++) output[out] = output[out - distance]!;
    }
  }
  if (out !== outputSize) throw new Error(`DEFLATE64 gave ${out} bytes, not ${outputSize}.`);
  return output;
}
