// Latest-only queue to the worker: while one job runs, only the newest request waits; stale results are dropped.
import type { Input, Result } from '../engine/types';
import type { WorkerRequest, WorkerResponse } from '../worker';

export class EngineClient {
  private worker: Worker;
  private nextId = 1;
  private busy = false;
  private queued: WorkerRequest | null = null;
  private delivered = 0;
  constructor(private onResult: (r: Result, coarse: boolean) => void) {
    this.worker = new Worker(new URL('../worker.ts', import.meta.url), { type: 'module' });
    this.worker.onmessage = (ev: MessageEvent<WorkerResponse>) => {
      this.busy = false;
      if (ev.data.id > this.delivered) {
        this.delivered = ev.data.id;
        this.onResult(ev.data.result, ev.data.coarse);
      }
      if (this.queued) {
        const q = this.queued;
        this.queued = null;
        this.send(q);
      }
    };
    this.worker.onerror = (e) => {
      this.busy = false;
      this.onResult({ ok: false, code: 'worker', message: `Engine error: ${e.message}` }, false);
    };
  }
  request(input: Input, coarse: boolean) {
    const req: WorkerRequest = { id: this.nextId++, input: structuredClone(input), coarse };
    if (this.busy) this.queued = req;
    else this.send(req);
  }
  private send(req: WorkerRequest) {
    this.busy = true;
    this.worker.postMessage(req);
  }
}
