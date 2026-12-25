import type { MarchMode, Order, SeatId, Side, UnitId } from '../engine/index';
import type { GameSetup, RulesPort, RulesState, SignatureCheck, WindowInput } from '../proto/index';
import type { RouteRequest } from '../ui/planning';
import type {
  EngineCall,
  EngineCalls,
  EngineRequest,
  EngineResponse,
  Position,
} from './engineProtocol';

/** The part of `Worker` that the host uses. A test gives its own object. */
export interface EnginePort {
  onmessage: ((event: MessageEvent<EngineResponse>) => void) | null;
  onerror: ((event: ErrorEvent) => void) | null;
  onmessageerror: ((event: MessageEvent) => void) | null;
  postMessage(message: EngineRequest, transfer: Transferable[]): void;
  terminate(): void;
}

export interface EngineHostPorts {
  readonly createWorker: () => EnginePort;
  /** Loads the engine for the page thread. The host uses it only when the worker fails. */
  readonly loadFallback: () => Promise<(request: EngineRequest) => Promise<EngineResponse>>;
  /** Tells the player that the worker failed. */
  readonly onFallback: (message: string) => void;
}

export const FALLBACK_MESSAGE =
  'The background worker did not start. The rules now run in the page. The page can stop for a moment when a window resolves.';

interface Waiting {
  readonly request: EngineRequest;
  readonly resolve: (value: EngineCalls[EngineCall]['result']) => void;
  readonly reject: (error: Error) => void;
}

/**
 * Sends calls to the engine worker and returns promises. When the worker fails, the host runs the
 * engine in the page and sends the open calls again. The engine is a pure function, so a second
 * run gives the same result.
 */
export class EngineHost {
  private readonly ports: EngineHostPorts;
  private readonly waiting = new Map<number, Waiting>();
  private worker: EnginePort | null = null;
  private fallback: Promise<(request: EngineRequest) => Promise<EngineResponse>> | null = null;
  /** Maps to register again in the fallback. */
  private readonly maps: Uint8Array[] = [];
  private nextId = 1;

  constructor(ports: EngineHostPorts) {
    this.ports = ports;
    try {
      const worker = ports.createWorker();
      worker.onmessage = ({ data }) => {
        this.settle(data);
      };
      worker.onerror = () => {
        this.useFallback();
      };
      worker.onmessageerror = () => {
        this.useFallback();
      };
      this.worker = worker;
    } catch {
      this.useFallback();
    }
  }

  /** Registers a map file one time. The host keeps the bytes for the fallback. */
  registerMap(file: Uint8Array): Promise<Uint8Array> {
    this.maps.push(file);
    const copy = file.slice();
    return this.call('registerMap', copy, [copy.buffer]);
  }

  scenarios(): Promise<EngineCalls['scenarios']['result']> {
    return this.call('scenarios', null);
  }

  resolve(input: WindowInput): Promise<RulesState> {
    return this.call('resolve', input);
  }

  view(state: Uint8Array, side: Side): Promise<EngineCalls['view']['result']> {
    return this.call('view', { state, side });
  }

  mapFile(state: Uint8Array): Promise<Uint8Array> {
    return this.call('mapFile', state);
  }

  encodeOrders(orders: readonly Order[]): Promise<Uint8Array> {
    return this.call('encodeOrders', orders);
  }

  decodeOrders(bytes: Uint8Array): Promise<readonly Order[]> {
    return this.call('decodeOrders', bytes);
  }

  reachable(
    at: Position,
    unit: UnitId,
    mode: MarchMode,
  ): Promise<EngineCalls['reachable']['result']> {
    return this.call('reachable', { at, unit, mode });
  }

  route(at: Position, request: RouteRequest): Promise<EngineCalls['route']['result']> {
    return this.call('route', { at, request });
  }

  review(
    at: Position,
    seat: SeatId,
    orders: readonly Order[],
  ): Promise<EngineCalls['review']['result']> {
    return this.call('review', { at, seat, orders });
  }

  replay(input: WindowInput, side: Side): Promise<EngineCalls['replay']['result']> {
    return this.call('replay', { input, side });
  }

  verify(checks: readonly SignatureCheck[]): Promise<readonly boolean[]> {
    return this.call('verify', checks);
  }

  ending(state: Uint8Array): Promise<EngineCalls['ending']['result']> {
    return this.call('ending', state);
  }

  /** The engine as the mail protocol sees it. */
  rules(): RulesPort {
    return {
      initial: (setup: GameSetup) => this.call('initial', setup),
      resolve: (input) => this.resolve(input),
    };
  }

  private call<K extends EngineCall>(
    call: K,
    argument: EngineCalls[K]['argument'],
    transfer: Transferable[] = [],
  ): Promise<EngineCalls[K]['result']> {
    return new Promise((resolve, reject) => {
      const id = this.nextId++;
      const request = { id, call, argument } as EngineRequest;
      const settle = resolve as Waiting['resolve'];
      this.waiting.set(id, { request, resolve: settle, reject });
      if (this.worker) this.worker.postMessage(request, transfer);
      else void this.runInPage(request);
    });
  }

  private settle(response: EngineResponse): void {
    const waiting = this.waiting.get(response.id);
    if (!waiting) return;
    this.waiting.delete(response.id);
    if (response.ok) waiting.resolve(response.result);
    else waiting.reject(new Error(response.error));
  }

  private useFallback(): void {
    if (this.fallback) return;
    this.worker?.terminate();
    this.worker = null;
    this.ports.onFallback(FALLBACK_MESSAGE);
    this.fallback = this.ports.loadFallback().then(async (handle) => {
      for (const argument of this.maps) await handle({ id: 0, call: 'registerMap', argument });
      return handle;
    });
    for (const { request } of this.waiting.values()) void this.runInPage(request);
  }

  private async runInPage(request: EngineRequest): Promise<void> {
    try {
      const handle = await this.fallback!;
      // The bytes of a map moved to the worker. The host registered its own copy above.
      const argument = request.call === 'registerMap' ? this.maps.at(-1)! : request.argument;
      this.settle(await handle({ ...request, argument } as EngineRequest));
    } catch {
      this.settle({
        id: request.id,
        ok: false,
        error: 'The rules engine did not load. Check the connection and reload the page.',
      });
    }
  }
}
