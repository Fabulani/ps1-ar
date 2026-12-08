import * as THREE from 'three';
import type { HeadDebug } from '../debug';
import type { ModelView } from '../render/ModelView';
import type { FaceRig } from './FaceRig';
import { HeadModel } from './HeadModel';
import { hairColour, skinColourFromAtlas, type Rgb } from './headColours';
import { skinRefreshDue, type SkinRead } from './skinRefresh';

/**
 * The live head in the model view: builds the {@link HeadModel}, shows it in `modelView` and, through the view's frame
 * hooks (which run only while the model is drawn), feeds it the tracker's face, keeps its atlas and shading in step with the
 * face mesh's, and refreshes its skin colour from the baked atlas (a GPU readback, so at most once a second and only after a
 * new bake).
 */
export class HeadRig {
  readonly head: HeadModel;

  private readonly hook = (timeMs: number): void => this.frame(timeMs);
  private lastFaceMs = -1;
  private atlasTexture: THREE.Texture | null = null;
  private atlasSize = 0;
  private flat: boolean | null = null;
  private lighting: boolean | null = null;
  private skinRead: SkinRead = { atMs: -Infinity, bakes: 0 };
  private _skin: Rgb | null = null;
  private disposed = false;

  constructor(
    private readonly rig: FaceRig,
    private readonly renderer: THREE.WebGLRenderer,
    private readonly modelView: ModelView,
    mirror = true,
  ) {
    const atlas = rig.mesh.atlas;
    this.head = new HeadModel({ atlas: atlas.texture, atlasSize: atlas.size, mirror });
    this.atlasTexture = atlas.texture;
    this.atlasSize = atlas.size;
    // The head turns about the middle of the skull, which is the origin: orbit that, not the (lower) bounding-box centre.
    modelView.setModel(this.head.object3d, this.head.radius, new THREE.Vector3());
    modelView.frameHooks.push(this.hook);
  }

  get debug(): HeadDebug {
    const head = this.head;
    const skin = (): Rgb | null => this._skin;
    return {
      get triangles() {
        return head.stats.triangles;
      },
      get vertices() {
        return head.stats.vertices;
      },
      get visible() {
        return head.stats.visible;
      },
      get skin() {
        const s = skin();
        return s ? ([s[0], s[1], s[2]] as [number, number, number]) : null;
      },
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    const i = this.modelView.frameHooks.indexOf(this.hook);
    if (i >= 0) this.modelView.frameHooks.splice(i, 1);
    this.head.dispose();
  }

  private frame(timeMs: number): void {
    if (this.disposed) return;
    const { rig, head } = this;
    const face = rig.face;
    if (face && face.timestampMs !== this.lastFaceMs) {
      this.lastFaceMs = face.timestampMs;
      head.update(face);
    }

    const atlas = rig.mesh.atlas;
    if (atlas.texture !== this.atlasTexture || atlas.size !== this.atlasSize) {
      this.atlasTexture = atlas.texture;
      this.atlasSize = atlas.size;
      head.setAtlas(atlas.texture, atlas.size);
    }

    const { flatShading, lighting } = rig.options;
    if (flatShading !== this.flat) {
      this.flat = flatShading;
      head.setFlatShading(flatShading);
    }
    if (lighting !== this.lighting) {
      this.lighting = lighting;
      head.setLighting(lighting);
    }

    if (skinRefreshDue(timeMs, atlas.bakes, this.skinRead)) {
      this.skinRead = { atMs: timeMs, bakes: atlas.bakes };
      this._skin = skinColourFromAtlas(atlas.read(this.renderer), atlas.size);
      head.setColours(this._skin, hairColour());
    }
  }
}
