/** The part of a WebGL2 context the timer uses (a fake in the unit tests). */
export interface GpuTimerGl {
  readonly QUERY_RESULT: number;
  readonly QUERY_RESULT_AVAILABLE: number;
  getExtension(name: string): unknown;
  createQuery(): unknown;
  deleteQuery(query: unknown): void;
  beginQuery(target: number, query: unknown): void;
  endQuery(target: number): void;
  getQueryParameter(query: unknown, pname: number): unknown;
  getParameter(pname: number): unknown;
}

interface TimerExt {
  readonly TIME_ELAPSED_EXT: number;
  readonly GPU_DISJOINT_EXT: number;
}

function findExtension(gl: GpuTimerGl): TimerExt | null {
  try {
    return (gl.getExtension('EXT_disjoint_timer_query_webgl2') as TimerExt | null) ?? null;
  } catch {
    return null;
  }
}

/** 'gpu-timer': GPU time from EXT_disjoint_timer_query_webgl2. 'cpu': no such extension (Safari), only the CPU time around the submit. */
export type TimerMode = 'gpu-timer' | 'cpu';

export type GpuResultHandler = (tag: number, ms: number) => void;

/**
 * GPU time of the code between {@link begin} and {@link end}, from EXT_disjoint_timer_query_webgl2 (TIME_ELAPSED).
 * Results arrive a few frames late, so {@link poll} (call it once per frame) hands each finished one back with the tag it
 * was begun with. It never blocks (no gl.finish, no waiting on a result), keeps a small pool of queries, and skips a
 * measurement when every query is still in flight. Without the extension `mode` is 'cpu' and everything is a no-op.
 * A disjoint event (GPU_DISJOINT_EXT: power state change, context loss...) makes every pending result unreliable; they
 * are discarded.
 */
export class GpuTimer {
  readonly mode: TimerMode;
  /** begin() calls skipped because every query was in flight. */
  skipped = 0;
  /** Disjoint events seen (their results were discarded). */
  disjoints = 0;

  private readonly ext: TimerExt | null;
  private readonly queries: unknown[] = [];
  private readonly free: unknown[] = [];
  private readonly pending: Array<{ query: unknown; tag: number }> = [];
  private active: { query: unknown; tag: number } | null = null;

  constructor(
    private readonly gl: GpuTimerGl,
    poolSize = 4,
  ) {
    this.ext = findExtension(gl);
    this.mode = this.ext ? 'gpu-timer' : 'cpu';
    if (this.ext) {
      for (let i = 0; i < Math.max(1, poolSize); i++) {
        const q = gl.createQuery();
        this.queries.push(q);
        this.free.push(q);
      }
    }
  }

  /** Start timing; `tag` comes back with the result (use the frame number). Ignored while another span is open or the pool is empty. */
  begin(tag: number): void {
    if (!this.ext || this.active) return;
    const query = this.free.shift();
    if (query === undefined) {
      this.skipped++;
      return;
    }
    this.gl.beginQuery(this.ext.TIME_ELAPSED_EXT, query);
    this.active = { query, tag };
  }

  end(): void {
    if (!this.ext || !this.active) return;
    this.gl.endQuery(this.ext.TIME_ELAPSED_EXT);
    this.pending.push(this.active);
    this.active = null;
  }

  /** Deliver every finished result, oldest first, as `onResult(tag, milliseconds)`. Call once per frame. */
  poll(onResult: GpuResultHandler): void {
    const { ext, gl, pending } = this;
    if (!ext || pending.length === 0) return;
    // Reading the flag also clears it. Anything measured before a disjoint event is not trustworthy.
    if (gl.getParameter(ext.GPU_DISJOINT_EXT)) {
      this.disjoints++;
      for (const p of pending) this.free.push(p.query);
      pending.length = 0;
      return;
    }
    while (pending.length > 0) {
      const head = pending[0]!;
      if (!gl.getQueryParameter(head.query, gl.QUERY_RESULT_AVAILABLE)) break;
      const ns = Number(gl.getQueryParameter(head.query, gl.QUERY_RESULT));
      pending.shift();
      this.free.push(head.query);
      onResult(head.tag, ns / 1e6);
    }
  }

  dispose(): void {
    for (const q of this.queries) this.gl.deleteQuery(q);
    this.queries.length = 0;
    this.free.length = 0;
    this.pending.length = 0;
    this.active = null;
  }
}
