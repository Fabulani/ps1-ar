/** Refresh rate of the overlay text. */
export const OVERLAY_HZ = 4;

/**
 * The frame-time overlay: a small monospace box at the bottom left (the panel is top left, the model inset top right),
 * refreshed at 4 Hz while visible. It never takes pointer events. `getLines` supplies the text.
 */
export class Overlay {
  readonly element: HTMLPreElement;
  private timer: number | null = null;
  private on = false;

  constructor(
    private readonly getLines: () => string[],
    parent: HTMLElement = document.body,
  ) {
    const el = document.createElement('pre');
    el.dataset.testid = 'perf-overlay';
    el.setAttribute('aria-hidden', 'true');
    Object.assign(el.style, {
      position: 'fixed', left: 'max(8px, env(safe-area-inset-left, 0px))', bottom: 'max(8px, env(safe-area-inset-bottom, 0px))',
      margin: '0', padding: '4px 6px', zIndex: '900', pointerEvents: 'none', display: 'none',
      font: '11px/1.3 ui-monospace, SFMono-Regular, Menlo, Consolas, monospace', color: '#c8ffc8',
      background: 'rgba(16,16,24,0.72)', borderRadius: '3px', whiteSpace: 'pre', userSelect: 'none',
    });
    parent.appendChild(el);
    this.element = el;
  }

  get visible(): boolean {
    return this.on;
  }

  setVisible(on: boolean): void {
    if (on === this.on) return;
    this.on = on;
    this.element.style.display = on ? 'block' : 'none';
    if (on) {
      this.refresh();
      this.timer = window.setInterval(() => this.refresh(), 1000 / OVERLAY_HZ);
    } else if (this.timer !== null) {
      window.clearInterval(this.timer);
      this.timer = null;
    }
  }

  refresh(): void {
    this.element.textContent = this.getLines().join('\n');
  }

  dispose(): void {
    this.setVisible(false);
    this.element.remove();
  }
}
