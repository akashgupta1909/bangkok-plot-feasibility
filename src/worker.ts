// Web worker: runs compute() off the main thread.
import { compute } from './engine/compute';
import type { Input, Result } from './engine/types';

export interface WorkerRequest { id: number; input: Input; coarse: boolean }
export interface WorkerResponse { id: number; coarse: boolean; result: Result }

self.onmessage = (ev: MessageEvent<WorkerRequest>) => {
  const { id, input, coarse } = ev.data;
  let result: Result;
  try {
    result = compute(input, coarse);
  } catch (e) {
    result = { ok: false, code: 'internal', message: `Computation failed: ${(e as Error).message}` };
  }
  (self as unknown as Worker).postMessage({ id, coarse, result } satisfies WorkerResponse);
};
