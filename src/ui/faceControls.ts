import type GUI from 'lil-gui';
import type { FaceOptions } from '../debug';
import { ATLAS_SIZES } from '../face/FaceAtlas';

/** The "face" folder of the control panel; `apply` receives every change. */
export function addFaceControls(gui: GUI, options: FaceOptions, apply: (o: Partial<FaceOptions>) => void): GUI {
  const folder = gui.addFolder('face');
  folder.add(options, 'showMesh').name('show mesh').listen().onChange((v: boolean) => apply({ showMesh: v }));
  folder.add(options, 'lighting').name('lighting').listen().onChange((v: boolean) => apply({ lighting: v }));
  folder.add(options, 'atlasSize', [...ATLAS_SIZES]).name('atlas size').listen().onChange((v: number) => apply({ atlasSize: Number(v) }));
  folder.add(options, 'depthScale', 0, 4, 0.05).name('depth scale').listen().onChange((v: number) => apply({ depthScale: v }));
  folder.add(options, 'smoothing').name('smoothing').listen().onChange((v: boolean) => apply({ smoothing: v }));
  folder.add(options, 'trackingHz', 5, 60, 1).name('tracking Hz').listen().onChange((v: number) => apply({ trackingHz: v }));
  folder.close();
  return folder;
}
