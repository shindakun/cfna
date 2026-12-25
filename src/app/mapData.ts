import type { MapSource } from '../render/api';
import { equalBytes } from '../proto/index';

/** Loads the theatre map one time and supplies the map of each game to the map view. */

export interface MapFiles {
  /** Paths below the base path. Each has the content hash in the query. */
  readonly bin: string;
  readonly json: string;
}

export interface MapDataPorts {
  readonly base: string;
  readonly files: MapFiles;
  readonly fetch: typeof fetch;
  readonly register: (file: Uint8Array) => Promise<unknown>;
  readonly mapFile: (state: Uint8Array) => Promise<Uint8Array>;
}

export class MapData {
  private readonly ports: MapDataPorts;
  private bin: Promise<Uint8Array> | null = null;
  private json: Promise<unknown> | null = null;
  private registered: Promise<unknown> | null = null;

  constructor(ports: MapDataPorts) {
    this.ports = ports;
  }

  theatre(): Promise<Uint8Array> {
    this.bin ??= this.get(this.ports.files.bin)
      .then((response) => response.arrayBuffer())
      .then((buffer) => new Uint8Array(buffer))
      .catch((error: unknown) => {
        // The next call tries again.
        this.bin = null;
        throw error;
      });
    return this.bin;
  }

  /** The engine gets the map one time. A scenario with its own map does not need this file. */
  async ready(): Promise<void> {
    this.registered ??= this.theatre().then((file) => this.ports.register(file));
    try {
      await this.registered;
    } catch {
      this.registered = null;
    }
  }

  async sourceFor(state: Uint8Array): Promise<MapSource> {
    await this.ready();
    const bin = await this.ports.mapFile(state);
    const theatre = await this.theatre().catch(() => null);
    if (theatre && equalBytes(theatre, bin)) {
      this.json ??= this.get(this.ports.files.json).then((response) => response.json());
      return { bin, json: await this.json };
    }
    const header = new DataView(bin.buffer, bin.byteOffset);
    const json = {
      version: header.getUint16(4, true),
      cols: header.getUint16(6, true),
      rows: header.getUint16(8, true),
      hexKm: 10,
      features: [],
      names: [],
    };
    return { bin, json };
  }

  private async get(path: string): Promise<Response> {
    const response = await this.ports.fetch(this.ports.base + path);
    if (!response.ok) throw new Error(`The map file did not load (HTTP ${response.status}).`);
    return response;
  }
}
