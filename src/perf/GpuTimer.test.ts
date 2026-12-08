import { describe, expect, it } from 'vitest';
import { GpuTimer, type GpuTimerGl } from './GpuTimer';

const TIME_ELAPSED = 0x88bf;
const DISJOINT = 0x8fbb;
const AVAILABLE = 0x8867;
const RESULT = 0x8866;

interface FakeQuery {
  id: number;
  available: boolean;
  ns: number;
}

function fakeGl(opts: { ext?: boolean } = {}) {
  const calls: string[] = [];
  const created: FakeQuery[] = [];
  const deleted: FakeQuery[] = [];
  const state = { disjoint: false, active: null as FakeQuery | null };
  const gl = {
    QUERY_RESULT_AVAILABLE: AVAILABLE,
    QUERY_RESULT: RESULT,
    getExtension: (name: string) => {
      calls.push(`ext:${name}`);
      return opts.ext === false ? null : { TIME_ELAPSED_EXT: TIME_ELAPSED, GPU_DISJOINT_EXT: DISJOINT };
    },
    createQuery: () => {
      const q = { id: created.length, available: false, ns: 0 };
      created.push(q);
      return q;
    },
    deleteQuery: (q: FakeQuery) => deleted.push(q),
    beginQuery: (target: number, q: FakeQuery) => {
      expect(target).toBe(TIME_ELAPSED);
      expect(state.active, 'queries must not nest').toBeNull();
      state.active = q;
      calls.push(`begin:${q.id}`);
    },
    endQuery: (target: number) => {
      expect(target).toBe(TIME_ELAPSED);
      expect(state.active).not.toBeNull();
      calls.push(`end:${state.active!.id}`);
      state.active = null;
    },
    getQueryParameter: (q: FakeQuery, pname: number) => (pname === AVAILABLE ? q.available : q.ns),
    getParameter: (pname: number) => {
      expect(pname).toBe(DISJOINT);
      const d = state.disjoint;
      state.disjoint = false; // reading clears the flag, as in GL
      return d;
    },
  };
  return { gl: gl as unknown as GpuTimerGl, calls, created, deleted, state };
}

function drain(timer: GpuTimer): Array<[number, number]> {
  const out: Array<[number, number]> = [];
  timer.poll((tag, ms) => out.push([tag, ms]));
  return out;
}

describe('GpuTimer without the extension', () => {
  it('reports the cpu mode and does nothing (no queries, no results)', () => {
    const f = fakeGl({ ext: false });
    const timer = new GpuTimer(f.gl);
    expect(timer.mode).toBe('cpu');
    timer.begin(1);
    timer.end();
    expect(drain(timer)).toEqual([]);
    expect(f.created).toEqual([]);
  });
});

describe('GpuTimer with EXT_disjoint_timer_query_webgl2', () => {
  it('reports the gpu-timer mode', () => {
    expect(new GpuTimer(fakeGl().gl).mode).toBe('gpu-timer');
  });

  it('wraps begin/end in a TIME_ELAPSED query and hands the result back, in ms with its tag, when it is available', () => {
    const f = fakeGl();
    const timer = new GpuTimer(f.gl, 4);
    timer.begin(7);
    timer.end();
    expect(drain(timer)).toEqual([]); // not ready yet: results arrive a few frames late
    f.created[0]!.available = true;
    f.created[0]!.ns = 2_500_000;
    expect(drain(timer)).toEqual([[7, 2.5]]);
    expect(drain(timer)).toEqual([]); // delivered once
  });

  it('delivers in order and stops at the first result that is not ready', () => {
    const f = fakeGl();
    const timer = new GpuTimer(f.gl, 4);
    for (const tag of [1, 2, 3]) {
      timer.begin(tag);
      timer.end();
    }
    f.created[0]!.available = true;
    f.created[0]!.ns = 1e6;
    f.created[2]!.available = true; // frame 3 done, frame 2 not yet
    f.created[2]!.ns = 3e6;
    expect(drain(timer)).toEqual([[1, 1]]);
    f.created[1]!.available = true;
    f.created[1]!.ns = 2e6;
    expect(drain(timer)).toEqual([[2, 2], [3, 3]]);
  });

  it('keeps a small pool: with every query in flight, begin() is skipped until a result frees one', () => {
    const f = fakeGl();
    const timer = new GpuTimer(f.gl, 2);
    for (const tag of [1, 2, 3]) {
      timer.begin(tag);
      timer.end(); // end() after a skipped begin() is a no-op
    }
    expect(f.created.length).toBe(2);
    expect(f.calls.filter((c) => c.startsWith('begin'))).toEqual(['begin:0', 'begin:1']);
    expect(timer.skipped).toBe(1);
    f.created[0]!.available = true;
    f.created[0]!.ns = 1e6;
    expect(drain(timer)).toEqual([[1, 1]]);
    timer.begin(4);
    timer.end();
    expect(f.calls.filter((c) => c.startsWith('begin')).length).toBe(3);
    expect(f.created.length).toBe(2); // the freed query was reused
  });

  it('discards every pending result when the disjoint flag is set, then carries on', () => {
    const f = fakeGl();
    const timer = new GpuTimer(f.gl, 4);
    for (const tag of [1, 2]) {
      timer.begin(tag);
      timer.end();
    }
    f.created[0]!.available = true;
    f.created[0]!.ns = 9e6;
    f.state.disjoint = true;
    expect(drain(timer)).toEqual([]);
    expect(timer.disjoints).toBe(1);
    f.created[1]!.available = true; // arrives after the disjoint event: it was discarded with the rest
    expect(drain(timer)).toEqual([]);
    timer.begin(3);
    timer.end();
    const q = f.created[2] ?? f.created[0]!;
    q.available = true;
    q.ns = 4e6;
    expect(drain(timer)).toEqual([[3, 4]]);
  });

  it('end() without begin() does nothing, and a second begin() while one is open is ignored', () => {
    const f = fakeGl();
    const timer = new GpuTimer(f.gl, 4);
    timer.end();
    timer.begin(1);
    timer.begin(2);
    timer.end();
    expect(f.calls.filter((c) => c.startsWith('begin'))).toEqual(['begin:0']);
    expect(f.calls.filter((c) => c.startsWith('end'))).toEqual(['end:0']);
  });

  it('dispose() deletes its queries', () => {
    const f = fakeGl();
    const timer = new GpuTimer(f.gl, 3);
    timer.begin(1);
    timer.end();
    timer.dispose();
    expect(f.deleted.length).toBe(f.created.length);
    expect(f.created.length).toBeGreaterThan(0);
  });
});
