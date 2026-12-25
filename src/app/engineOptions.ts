/** The engine options in the INVITE. The page and the engine worker both read them. */

/** Options of the engine that travel in the INVITE. */
export interface EngineOptions {
  /** The first week is a battle week with 3 windows. */
  readonly battleWeek: boolean;
}

const OPTIONS_VERSION = 1;

export function encodeEngineOptions(options: EngineOptions): Uint8Array {
  return Uint8Array.of(OPTIONS_VERSION, options.battleWeek ? 1 : 0);
}

/** Empty bytes give the default options. */
export function decodeEngineOptions(bytes: Uint8Array): EngineOptions {
  if (bytes.length === 0) return { battleWeek: false };
  const [version, flags = 0] = bytes;
  if (bytes.length !== 2 || version !== OPTIONS_VERSION || flags > 1) {
    throw new Error('This build does not know the engine options of the game.');
  }
  return { battleWeek: flags === 1 };
}
