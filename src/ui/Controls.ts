import GUI from 'lil-gui';
import { PRESETS, PRESET_NAMES, togglePart, type PresetName, type PsxParts } from '../psx/parts';
import { keyAction } from './keys';

export type PresetChoice = PresetName | 'CUSTOM';

export interface Controls {
  readonly gui: GUI;
  /** Replace all parts (updates the panel and calls onChange). */
  set(parts: PsxParts, preset: PresetChoice): void;
  dispose(): void;
}

interface ControlsOptions {
  parts: PsxParts;
  preset: PresetChoice;
  onChange(parts: PsxParts): void;
}

function isTypingTarget(t: EventTarget | null): boolean {
  return t instanceof HTMLElement && (t.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(t.tagName));
}

/** lil-gui panel (collapsed and compact on phones) plus desktop keyboard shortcuts. */
export function createControls(opts: ControlsOptions): Controls {
  const compact = Math.min(window.innerWidth, window.innerHeight) < 600;
  const gui = new GUI({ title: 'PS1 look (1-4, P N D C V A)', width: compact ? 200 : 260 });
  gui.domElement.style.top = 'env(safe-area-inset-top, 0px)';
  gui.domElement.style.right = 'max(8px, env(safe-area-inset-right, 0px))';
  if (compact) {
    gui.domElement.style.setProperty('--font-size', '11px');
    gui.domElement.style.setProperty('--widget-height', '20px');
    gui.close();
  }

  const ui = { preset: opts.preset as PresetChoice, ...opts.parts };
  let applying = false;

  const read = (): PsxParts => ({
    pixelate: ui.pixelate, rows: ui.rows, nearest: ui.nearest, dither: ui.dither,
    colorReduce: ui.colorReduce, colorLevels: ui.colorLevels, vertexSnap: ui.vertexSnap, affine: ui.affine,
  });

  const edited = () => {
    if (applying) return;
    ui.preset = 'CUSTOM';
    presetCtl.updateDisplay();
    opts.onChange(read());
  };

  const presetCtl = gui.add(ui, 'preset', [...PRESET_NAMES, 'CUSTOM']).name('preset').onChange((v: PresetChoice) => {
    if (applying || v === 'CUSTOM') return;
    set({ ...PRESETS[v] }, v);
  });
  gui.add(ui, 'pixelate').name('P pixelate').onChange(edited);
  gui.add(ui, 'rows', 60, 720, 1).name('rows').onChange(edited);
  gui.add(ui, 'nearest').name('N nearest').onChange(edited);
  gui.add(ui, 'dither').name('D dither').onChange(edited);
  gui.add(ui, 'colorReduce').name('C colour levels').onChange(edited);
  gui.add(ui, 'colorLevels', 2, 256, 1).name('levels').onChange(edited);
  gui.add(ui, 'vertexSnap').name('V vertex snap').onChange(edited);
  gui.add(ui, 'affine', 0, 1, 0.01).name('A affine').onChange(edited);

  function set(parts: PsxParts, preset: PresetChoice): void {
    applying = true;
    Object.assign(ui, parts, { preset });
    for (const c of gui.controllersRecursive()) c.updateDisplay();
    applying = false;
    opts.onChange(read());
  }

  const onKey = (e: KeyboardEvent) => {
    if (e.repeat || e.ctrlKey || e.metaKey || e.altKey || isTypingTarget(e.target)) return;
    const action = keyAction(e.key);
    if (!action) return;
    if (action.type === 'preset') set({ ...PRESETS[action.name] }, action.name);
    else set(togglePart(read(), action.part), 'CUSTOM');
  };
  window.addEventListener('keydown', onKey);

  return {
    gui,
    set,
    dispose() {
      window.removeEventListener('keydown', onKey);
      gui.destroy();
    },
  };
}
