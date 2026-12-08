import GUI from 'lil-gui';
import { SNAP_ROWS_MAX, SNAP_ROWS_MIN, togglePart, type PsxParts } from '../psx/parts';
import { DEFAULT_PRESET, PRESET_NAMES, PRESETS, type PresetName } from '../psx/presets';
import { keyAction } from './keys';

export interface Controls {
  readonly gui: GUI;
  /** Replace all parts (updates the panel and calls onChange). */
  set(parts: PsxParts): void;
  /** The preset last picked; single controls changed afterwards do not alter it. */
  readonly preset: PresetName;
  /** Pick a preset: the dropdown shows it, its parts are applied and `onPreset` gets it (the face options). */
  setPreset(name: PresetName): void;
  /** Is the model inset on? */
  readonly inset: boolean;
  /** Switch the model inset (the "model inset" checkbox shows it and `onInset` gets it). */
  setInset(on: boolean): void;
  dispose(): void;
}

interface ControlsOptions {
  parts: PsxParts;
  /** The preset the panel starts on (default custom-ps1); `parts` are already its parts, possibly overridden. */
  preset?: PresetName;
  onChange(parts: PsxParts): void;
  /** A preset was picked: apply the rest of what it covers (the face options). */
  onPreset?(name: PresetName): void;
  /** The "model inset" checkbox's starting value (default on). */
  inset?: boolean;
  /** The inset was switched on or off (checkbox or `setInset`). */
  onInset?(on: boolean): void;
  /** Key M: swap the camera and model views. */
  onSwapView?(): void;
  /** Key T: show or hide the performance overlay. */
  onTogglePerf?(): void;
}

function isTypingTarget(t: EventTarget | null): boolean {
  return t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));
}

/** lil-gui panel (collapsed and compact on phones) plus desktop keyboard shortcuts. */
export function createControls(opts: ControlsOptions): Controls {
  const compact = Math.min(window.innerWidth, window.innerHeight) < 600;
  const gui = new GUI({ title: 'PS1 look (P N D C V A M T)', width: compact ? 200 : 260 });
  gui.domElement.style.top = 'env(safe-area-inset-top, 0px)';
  // Top left: the model inset lives in the top right corner of the picture and the panel must not cover it.
  gui.domElement.style.right = 'auto';
  gui.domElement.style.left = 'max(8px, env(safe-area-inset-left, 0px))';
  if (compact) {
    gui.domElement.style.setProperty('--font-size', '11px');
    gui.domElement.style.setProperty('--widget-height', '20px');
    gui.close();
  }

  const ui: PsxParts = { ...opts.parts };
  const insetState = { inset: opts.inset ?? true };
  const presetState: { preset: PresetName } = { preset: opts.preset ?? DEFAULT_PRESET };
  let applying = false;

  const read = (): PsxParts => ({
    pixelate: ui.pixelate, rows: ui.rows, nearest: ui.nearest, dither: ui.dither,
    colorReduce: ui.colorReduce, colorLevels: ui.colorLevels, vertexSnap: ui.vertexSnap,
    snapRows: ui.snapRows, affine: ui.affine,
  });

  const edited = () => {
    if (applying) return;
    opts.onChange(read());
  };

  gui
    .add(presetState, 'preset', [...PRESET_NAMES])
    .name('preset')
    .onChange((v: PresetName) => setPreset(v));
  gui.add(ui, 'pixelate').name('P pixelate').onChange(edited);
  gui.add(ui, 'rows', 60, 720, 1).name('rows').onChange(edited);
  gui.add(ui, 'nearest').name('N nearest').onChange(edited);
  gui.add(ui, 'dither').name('D dither').onChange(edited);
  gui.add(ui, 'colorReduce').name('C colour levels').onChange(edited);
  gui.add(ui, 'colorLevels', 2, 256, 1).name('levels').onChange(edited);
  gui.add(ui, 'vertexSnap').name('V vertex snap').onChange(edited);
  gui.add(ui, 'snapRows', SNAP_ROWS_MIN, SNAP_ROWS_MAX, 1).name('snap grid').onChange(edited);
  gui.add(ui, 'affine', 0, 1, 0.01).name('A affine').onChange(edited);
  const insetController = gui
    .add(insetState, 'inset')
    .name('model inset')
    .onChange((on: boolean) => opts.onInset?.(on));

  function set(parts: PsxParts): void {
    applying = true;
    Object.assign(ui, parts);
    for (const c of gui.controllersRecursive()) c.updateDisplay();
    applying = false;
    opts.onChange(read());
  }

  function setPreset(name: PresetName): void {
    presetState.preset = name;
    set({ ...PRESETS[name].parts });
    opts.onPreset?.(name);
  }

  const onKey = (e: KeyboardEvent) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return;
    const action = keyAction(e.key);
    if (!action) return;
    if (action.type === 'swapView') opts.onSwapView?.();
    else if (action.type === 'togglePerf') opts.onTogglePerf?.();
    else set(togglePart(read(), action.part));
  };
  window.addEventListener('keydown', onKey);

  return {
    gui,
    set,
    get preset() {
      return presetState.preset;
    },
    setPreset,
    get inset() {
      return insetState.inset;
    },
    setInset(on: boolean) {
      if (insetState.inset === on) return;
      insetState.inset = on;
      insetController.updateDisplay();
      opts.onInset?.(on);
    },
    dispose() {
      window.removeEventListener('keydown', onKey);
      gui.destroy();
    },
  };
}
