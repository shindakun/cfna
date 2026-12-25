import { handleRequest, transferables } from './engineHandler';
import type { EngineRequest, EngineResponse } from './engineProtocol';

/** The entry point of the engine worker. */

/** The part of the worker scope that this file uses. The project types cover the page only. */
interface WorkerScope {
  onmessage: ((event: MessageEvent<EngineRequest>) => void) | null;
  postMessage(message: EngineResponse, transfer: ArrayBuffer[]): void;
}

const scope = globalThis as unknown as WorkerScope;

scope.onmessage = ({ data }) => {
  void handleRequest(data).then((response) => {
    scope.postMessage(response, transferables(response));
  });
};
