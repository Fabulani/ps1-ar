import type GUI from 'lil-gui';

export interface PerfPanelOptions {
  /** The overlay checkbox's starting value. */
  overlay: boolean;
  /** Seconds per run (labels the buttons). */
  benchSeconds: number;
}

export interface PerfPanelHandlers {
  onOverlay(on: boolean): void;
  run(): void;
  runVariants(): void;
  cancel(): void;
}

export interface PerfPanel {
  readonly folder: GUI;
  /** Show the overlay checkbox as `on` without calling `onOverlay`. */
  setOverlay(on: boolean): void;
  /** The read-only progress display. */
  setProgress(text: string): void;
}

/** The "perf" folder of the control panel: overlay checkbox, run buttons, cancel and a read-only progress line. */
export function addPerfControls(gui: GUI, options: PerfPanelOptions, handlers: PerfPanelHandlers): PerfPanel {
  const folder = gui.addFolder('perf');
  const state = { overlay: options.overlay, progress: 'idle' };
  const secs = Number.isInteger(options.benchSeconds) ? String(options.benchSeconds) : options.benchSeconds.toFixed(1);
  const total = options.benchSeconds * 4;
  const totalText = Number.isInteger(total) ? String(total) : total.toFixed(1);
  const overlay = folder.add(state, 'overlay').name('T overlay').onChange((on: boolean) => handlers.onOverlay(on));
  folder.add({ run: () => handlers.run() }, 'run').name(`run ${secs} s`);
  folder.add({ runVariants: () => handlers.runVariants() }, 'runVariants').name(`run variants (${totalText} s)`);
  folder.add({ cancel: () => handlers.cancel() }, 'cancel').name('cancel');
  const progress = folder.add(state, 'progress').name('progress').disable();
  progress.domElement.querySelector('input')?.setAttribute('readonly', '');
  folder.close();
  return {
    folder,
    setOverlay(on: boolean) {
      state.overlay = on;
      overlay.updateDisplay();
    },
    setProgress(text: string) {
      if (state.progress === text) return;
      state.progress = text;
      progress.updateDisplay();
    },
  };
}
