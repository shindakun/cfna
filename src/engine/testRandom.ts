/** A small deterministic generator for test cases only. The rules use rng.ts. */
export function testRandom(seed: number): (min: number, max: number) => number {
  let state = seed >>> 0 || 1;
  return (min, max) => {
    // Marsaglia xorshift, 32 bits.
    state ^= state << 13;
    state ^= state >>> 17;
    state ^= state << 5;
    state >>>= 0;
    return min + (state % (max - min + 1));
  };
}
