/** Integer and fixed-point helpers. See docs/rules/00-kernel.md section 2. */

/** A fixed-point value v stands for the ratio v / FIXED_ONE. */
export const FIXED_ONE = 10_000;

/**
 * Rounding modes.
 * - floor: to negative infinity.
 * - ceil: to positive infinity.
 * - trunc: to zero.
 * - halfAway: to the nearest integer. A tie goes away from zero.
 * - halfEven: to the nearest integer. A tie goes to the even integer.
 */
export type Rounding = 'floor' | 'ceil' | 'trunc' | 'halfAway' | 'halfEven';

export function assertInt(value: number, name = 'value'): number {
  if (!Number.isSafeInteger(value))
    throw new RangeError(`${name} is not a safe integer: ${value}.`);
  return value;
}

/** a * b. Throws when the exact product is outside the safe integer range. */
export function mulExact(a: number, b: number): number {
  const product = assertInt(a, 'factor') * assertInt(b, 'factor');
  if (!Number.isSafeInteger(product)) throw new RangeError(`Integer overflow: ${a} * ${b}.`);
  // Adding 0 changes -0 to 0.
  return product + 0;
}

/** a + b. Throws when the exact sum is outside the safe integer range. */
export function addExact(a: number, b: number): number {
  const sum = assertInt(a, 'term') + assertInt(b, 'term');
  if (!Number.isSafeInteger(sum)) throw new RangeError(`Integer overflow: ${a} + ${b}.`);
  return sum;
}

/** Integer division with a named rounding mode. */
export function divInt(numerator: number, divisor: number, rounding: Rounding): number {
  assertInt(numerator, 'numerator');
  assertInt(divisor, 'divisor');
  if (divisor === 0) throw new RangeError('Division by zero.');
  const negative = numerator < 0 !== divisor < 0;
  const rest = Math.abs(numerator % divisor);
  const gap = Math.abs(divisor) - rest;
  let size = (Math.abs(numerator) - rest) / Math.abs(divisor);
  if (rest > 0 && roundsAway(rounding, negative, rest, gap, size)) size += 1;
  return (negative ? -size : size) + 0;
}

/** True when a quotient with a remainder rounds away from zero. */
function roundsAway(
  rounding: Rounding,
  negative: boolean,
  rest: number,
  gap: number,
  size: number,
): boolean {
  switch (rounding) {
    case 'floor':
      return negative;
    case 'ceil':
      return !negative;
    case 'trunc':
      return false;
    case 'halfAway':
      return rest >= gap;
    case 'halfEven':
      return rest > gap || (rest === gap && size % 2 === 1);
  }
}

/** a * b / divisor. Throws when a * b is outside the safe integer range. */
export function mulDiv(a: number, b: number, divisor: number, rounding: Rounding): number {
  return divInt(mulExact(a, b), divisor, rounding);
}

/** The fixed-point value of the ratio numerator / divisor. */
export function toFixedPoint(numerator: number, divisor: number, rounding: Rounding): number {
  return mulDiv(numerator, FIXED_ONE, divisor, rounding);
}

/** Multiplies an integer, or a fixed-point value, by a fixed-point ratio. */
export function mulFixed(value: number, ratio: number, rounding: Rounding): number {
  return mulDiv(value, ratio, FIXED_ONE, rounding);
}

/** `percent` hundredths of a value. */
export function percentOf(value: number, percent: number, rounding: Rounding): number {
  return mulDiv(value, percent, 100, rounding);
}

export function clamp(value: number, min: number, max: number): number {
  if (min > max) throw new RangeError(`Bad clamp range: ${min} to ${max}.`);
  return value < min ? min : value > max ? max : value;
}
