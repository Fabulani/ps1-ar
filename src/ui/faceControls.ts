import type GUI from 'lil-gui';
import type { FaceOptions } from '../debug';
import { POSTERISE_MAX, POSTERISE_MIN } from '../face/atlasMath';
import { ATLAS_SIZES } from '../face/FaceAtlas';
import { FACE_DETAILS, type FaceDetail } from '../face/ps1Face';

/** The "face" folder of the control panel; `apply` receives every change. */
export function addFaceControls(gui: GUI, options: FaceOptions, apply: (o: Partial<FaceOptions>) => void): GUI {
  const folder = gui.addFolder('face');
  folder.add(options, 'showMesh').name('show mesh').listen().onChange((v: boolean) => apply({ showMesh: v }));
  folder.add(options, 'detail', [...FACE_DETAILS]).name('detail').listen().onChange((v: FaceDetail) => apply({ detail: v }));
  folder.add(options, 'lighting').name('lighting').listen().onChange((v: boolean) => apply({ lighting: v }));
  folder.add(options, 'flatShading').name('flat shading').listen().onChange((v: boolean) => apply({ flatShading: v }));
  folder.add(options, 'posterise').name('posterise atlas').listen().onChange((v: boolean) => apply({ posterise: v }));
  folder
    .add(options, 'posteriseLevels', POSTERISE_MIN, POSTERISE_MAX, 1)
    .name('posterise levels')
    .listen()
    .onChange((v: number) => apply({ posteriseLevels: v }));
  folder.add(options, 'atlasSize', [...ATLAS_SIZES]).name('atlas size').listen().onChange((v: number) => apply({ atlasSize: Number(v) }));
  folder.add(options, 'depthScale', 0, 4, 0.05).name('depth scale').listen().onChange((v: number) => apply({ depthScale: v }));
  folder.add(options, 'smoothing').name('smoothing').listen().onChange((v: boolean) => apply({ smoothing: v }));
  folder.add(options, 'trackingHz', 5, 60, 1).name('tracking Hz').listen().onChange((v: number) => apply({ trackingHz: v }));
  folder.close();
  return folder;
}
