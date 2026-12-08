import { describe, expect, it } from 'vitest';
import { buildCsv, csvFilename, summarize, type CsvMeta, type CsvRun } from './csv';
import type { FrameRecord } from './FrameProbe';

const META: CsvMeta = {
  date: '2026-12-08T10:00:00.000Z',
  userAgent: 'Mozilla/5.0 (Test; "quoted", with comma)\nsecond line',
  screen: '390x844',
  dpr: 3,
  canvasCss: '390x844',
  video: '640x480',
  lowRes: '170x352',
  preset: 'custom-ps1',
  parts: { pixelate: true, rows: 240 },
  face: { trackingHz: 30 },
  delegate: 'CPU',
  timerMode: 'cpu',
  source: 'pattern',
  variant: 'run',
  warmupS: 2,
  durationS: 15,
};

function rec(i: number, o: Partial<FrameRecord> = {}): FrameRecord {
  return { index: i, t: 1000 + i * 16, frameMs: 16, trackMs: null, renderCpuMs: 2, gpuMs: null, detected: false, dropped: false, ...o };
}

const lines = (csv: string): string[] => csv.split('\n').filter((l) => l !== '');
const comments = (csv: string) => lines(csv).filter((l) => l.startsWith('#'));
const data = (csv: string) => lines(csv).filter((l) => !l.startsWith('#'));

describe('summarize', () => {
  it('gives p50 / p95 / mean per metric, fps, tracking fps and the drop count', () => {
    const records = Array.from({ length: 100 }, (_, i) =>
      rec(i, { frameMs: i + 1, renderCpuMs: 1, trackMs: i % 4 === 0 ? 10 : null, detected: i % 4 === 0, dropped: i >= 98, gpuMs: i < 50 ? 2 : null }),
    );
    const s = summarize(records);
    expect(s.frames).toBe(100);
    expect(s.frame.p50).toBe(50);
    expect(s.frame.p95).toBe(95);
    expect(s.frame.mean).toBeCloseTo(50.5);
    expect(s.renderCpu.p50).toBe(1);
    expect(s.track.count).toBe(25);
    expect(s.track.p95).toBe(10);
    expect(s.gpu.count).toBe(50);
    expect(s.fps).toBeCloseTo(1000 / 50.5);
    expect(s.trackingFps).toBeCloseTo(25 / (5050 / 1000)); // 25 detections in the 5.05 s the frames add up to
    expect(s.drops).toBe(2);
    expect(s.dropPct).toBeCloseTo(2);
  });

  it('copes with no frames and with no detections or GPU times', () => {
    const s = summarize([]);
    expect(s.frames).toBe(0);
    expect(s.fps).toBeNaN();
    const t = summarize([rec(0), rec(1)]);
    expect(t.track.count).toBe(0);
    expect(t.track.p50).toBeNaN();
    expect(t.trackingFps).toBe(0);
  });
});

describe('buildCsv, one run', () => {
  const run: CsvRun = { variant: 'run', records: [rec(0), rec(1, { trackMs: 6.5, detected: true, gpuMs: 1.25 }), rec(2, { dropped: true, frameMs: 40 })], lowRes: '170x352', tracking: true, parts: META.parts };
  const csv = buildCsv(META, [run]);

  it('starts with a #-comment metadata header', () => {
    const c = comments(csv);
    expect(lines(csv)[0]!.startsWith('#')).toBe(true);
    const find = (key: string) => c.find((l) => l.startsWith(`# ${key}:`));
    expect(find('date')).toBe('# date: 2026-12-08T10:00:00.000Z');
    expect(find('screen')).toBe('# screen: 390x844');
    expect(find('dpr')).toBe('# dpr: 3');
    expect(find('canvas_css')).toBe('# canvas_css: 390x844');
    expect(find('video')).toBe('# video: 640x480');
    expect(find('low_res')).toBe('# low_res: 170x352');
    expect(find('preset')).toBe('# preset: custom-ps1');
    expect(find('delegate')).toBe('# delegate: CPU');
    expect(find('timer_mode')).toBe('# timer_mode: cpu');
    expect(find('source')).toBe('# source: pattern');
    expect(find('variant')).toBe('# variant: run');
    expect(find('warmup_s')).toBe('# warmup_s: 2');
    expect(find('duration_s')).toBe('# duration_s: 15');
    expect(JSON.parse(find('parts')!.slice('# parts: '.length))).toEqual(META.parts);
    expect(JSON.parse(find('face_options')!.slice('# face_options: '.length))).toEqual(META.face);
  });

  it('keeps the user agent on one line', () => {
    const ua = comments(csv).find((l) => l.startsWith('# user_agent:'))!;
    expect(ua).toContain('Mozilla/5.0 (Test;');
    expect(ua).toContain('second line');
    expect(csv.split('\n').every((l) => l === '' || l.startsWith('#') || !l.includes('Mozilla'))).toBe(true);
  });

  it('then a header row and one row per frame; empty cells for null', () => {
    const rows = data(csv);
    expect(rows[0]).toBe('variant,frame,t_ms,frame_ms,track_ms,render_cpu_ms,gpu_ms,detected,dropped');
    expect(rows.length).toBe(1 + 3);
    expect(rows[1]).toBe('run,0,0.000,16.000,,2.000,,0,0');
    expect(rows[2]).toBe('run,1,16.000,16.000,6.500,2.000,1.250,1,0');
    expect(rows[3]).toBe('run,2,32.000,40.000,,2.000,,0,1');
  });

  it('ends with the summary block: p50/p95 of each metric, fps, tracking fps, drops', () => {
    const c = comments(csv);
    const sum = c.filter((l) => l.startsWith('# summary '));
    expect(sum.length).toBeGreaterThanOrEqual(5);
    expect(c[c.length - 1]!.startsWith('# summary ')).toBe(true);
    expect(sum).toContain('# summary run track_ms p50=6.500 p95=6.500 mean=6.500 n=1');
    expect(sum).toContain('# summary run gpu_ms p50=1.250 p95=1.250 mean=1.250 n=1');
    expect(sum.some((l) => l.startsWith('# summary run frame_ms p50=16.000 p95=40.000'))).toBe(true);
    expect(sum.some((l) => l.startsWith('# summary run render_cpu_ms p50=2.000'))).toBe(true);
    const totals = sum.find((l) => l.includes('fps='))!;
    expect(totals).toMatch(/^# summary run fps=\d+\.\d{2} tracking_fps=\d+\.\d{2} frames=3 drops=1 drop_pct=33\.33$/);
    // the last line is a summary: no data row follows it
    expect(lines(csv).lastIndexOf(sum[sum.length - 1]!)).toBe(lines(csv).length - 1);
  });

  it('writes n/a for metrics without samples', () => {
    const only = buildCsv(META, [{ variant: 'run', records: [rec(0)], lowRes: '1x1', tracking: false, parts: META.parts }]);
    expect(comments(only)).toContain('# summary run track_ms p50=n/a p95=n/a mean=n/a n=0');
    expect(comments(only)).toContain('# summary run gpu_ms p50=n/a p95=n/a mean=n/a n=0');
  });
});

describe('buildCsv, several variants', () => {
  const runs: CsvRun[] = ['rows240-track', 'rows480-notrack'].map((variant, k) => ({
    variant,
    records: [rec(0), rec(1)],
    lowRes: k === 0 ? '170x240' : '340x480',
    tracking: k === 0,
    parts: { ...(META.parts as object), rows: k === 0 ? 240 : 480 },
  }));
  const csv = buildCsv({ ...META, variant: 'variants' }, runs);

  it('has one csv with a variant column, rows of every variant, and one summary block per variant', () => {
    const rows = data(csv);
    expect(rows.length).toBe(1 + 4);
    expect(rows.filter((r) => r.startsWith('rows240-track,')).length).toBe(2);
    expect(rows.filter((r) => r.startsWith('rows480-notrack,')).length).toBe(2);
    const sums = comments(csv).filter((l) => l.startsWith('# summary '));
    expect(sums.filter((l) => l.startsWith('# summary rows240-track ')).length).toBeGreaterThanOrEqual(5);
    expect(sums.filter((l) => l.startsWith('# summary rows480-notrack ')).length).toBeGreaterThanOrEqual(5);
  });

  it('records what differs per variant in the header: low-res size, tracking, parts', () => {
    const c = comments(csv);
    expect(c).toContain('# run rows480-notrack low_res: 340x480');
    expect(c).toContain('# run rows240-track tracking: on');
    expect(c).toContain('# run rows480-notrack tracking: off');
    const parts = c.find((l) => l.startsWith('# run rows480-notrack parts: '))!;
    expect(JSON.parse(parts.slice('# run rows480-notrack parts: '.length))).toMatchObject({ rows: 480 });
  });
});

describe('csvFilename', () => {
  it('is ps1ar-<label>-<utc timestamp>.csv, with nothing about the device', () => {
    const d = new Date(Date.UTC(2026, 11, 8, 9, 5, 7));
    expect(csvFilename('run', d)).toBe('ps1ar-run-20261208T090507Z.csv');
    expect(csvFilename('variants', d)).toBe('ps1ar-variants-20261208T090507Z.csv');
  });
  it('keeps the label filename-safe', () => {
    expect(csvFilename('a b/c', new Date(Date.UTC(2026, 0, 2, 3, 4, 5)))).toBe('ps1ar-a-b-c-20260102T030405Z.csv');
  });
});
