import type { PatternKind } from '../config';
import type { Facing, FrameSource } from './FrameSource';

/**
 * Procedural FrameSource: lets the app and the e2e tests run without a camera.
 *  - animated: colour gradients + moving shapes
 *  - flat: uniform grey (deterministic input for shader tests)
 *  - ramp: static R/G/B gradients (deterministic input exercising many levels)
 */
export class PatternSource implements FrameSource {
  readonly kind = 'pattern' as const;
  readonly tracked = false;
  readonly element: HTMLCanvasElement;
  readonly facing: Facing = 'none';
  readonly dynamic: boolean;
  private readonly ctx: CanvasRenderingContext2D;
  private drawnStatic = false;

  constructor(
    private readonly pattern: PatternKind,
    private readonly grey = 128,
    readonly width = 640,
    readonly height = 480,
    /** Draw mirrored like the selfie camera (?mirror=1): lets tests cover the mirror path without a camera. */
    readonly mirror = false,
  ) {
    this.element = document.createElement('canvas');
    this.element.width = width;
    this.element.height = height;
    const ctx = this.element.getContext('2d');
    if (!ctx) throw new Error('2D canvas is not available');
    this.ctx = ctx;
    this.dynamic = pattern === 'animated';
    this.update(0);
  }

  update(timeMs: number): void {
    if (this.pattern === 'animated') {
      this.drawAnimated(timeMs / 1000);
    } else if (!this.drawnStatic) {
      if (this.pattern === 'flat') this.drawFlat();
      else this.drawRamp();
      this.drawnStatic = true;
    }
  }

  dispose(): void {
    this.element.width = 1;
    this.element.height = 1;
  }

  private drawFlat(): void {
    const g = this.grey;
    this.ctx.fillStyle = `rgb(${g},${g},${g})`;
    this.ctx.fillRect(0, 0, this.width, this.height);
  }

  private drawRamp(): void {
    const { width: w, height: h } = this;
    const img = this.ctx.createImageData(w, h);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const i = (y * w + x) * 4;
        img.data[i] = Math.round((x / (w - 1)) * 255);
        img.data[i + 1] = Math.round((y / (h - 1)) * 255);
        img.data[i + 2] = Math.round(((x + y) / (w + h - 2)) * 255);
        img.data[i + 3] = 255;
      }
    }
    this.ctx.putImageData(img, 0, 0);
  }

  private drawAnimated(t: number): void {
    const { ctx, width: w, height: h } = this;
    const hue = ctx.createLinearGradient(0, 0, w, 0);
    for (const [stop, color] of [[0, '#ff2030'], [0.33, '#ffd020'], [0.66, '#20d0ff'], [1, '#8020ff']] as const) {
      hue.addColorStop(stop, color);
    }
    ctx.fillStyle = hue;
    ctx.fillRect(0, 0, w, h);
    const shade = ctx.createLinearGradient(0, 0, 0, h);
    shade.addColorStop(0, 'rgba(255,255,255,0.65)');
    shade.addColorStop(0.5, 'rgba(255,255,255,0)');
    shade.addColorStop(1, 'rgba(0,0,0,0.75)');
    ctx.fillStyle = shade;
    ctx.fillRect(0, 0, w, h);

    // Checker strip for visible pixel structure.
    const cell = 32;
    for (let i = 0; i < w / cell; i++) {
      ctx.fillStyle = i % 2 ? '#ffffff' : '#000000';
      ctx.fillRect(i * cell, h - cell, cell, cell);
    }

    // Moving shapes.
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(w * (0.5 + 0.35 * Math.sin(t * 0.9)), h * (0.5 + 0.3 * Math.cos(t * 1.3)), h * 0.12, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#101010';
    ctx.fillRect(w * (0.5 + 0.4 * Math.cos(t * 0.7)) - 40, h * (0.5 + 0.35 * Math.sin(t * 1.1)) - 25, 80, 50);
    ctx.save();
    ctx.translate(w * 0.5, h * 0.5);
    ctx.rotate(t * 0.8);
    ctx.fillStyle = '#ff40c0';
    ctx.beginPath();
    ctx.moveTo(0, -h * 0.18);
    ctx.lineTo(h * 0.15, h * 0.12);
    ctx.lineTo(-h * 0.15, h * 0.12);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }
}
