import { verifyBytes } from './crypto';

/** One signature to check. A worker message can carry it. */
export interface SignatureCheck {
  readonly unsigned: Uint8Array;
  readonly signature: Uint8Array;
  readonly publicKey: Uint8Array;
}

/**
 * Checks many signatures and returns one result for each, in the same order. The app can run it in
 * a worker. It must use `verifyInThread` there: all clients must accept the same signatures.
 */
export type SignatureVerifier = (
  checks: readonly SignatureCheck[],
) => readonly boolean[] | Promise<readonly boolean[]>;

/** Checks the signatures on the thread of the caller. */
export const verifyInThread = (checks: readonly SignatureCheck[]): boolean[] =>
  checks.map(({ unsigned, signature, publicKey }) => verifyBytes(unsigned, signature, publicKey));
