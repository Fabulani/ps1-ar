import * as THREE from 'three';
import { DEFAULT_FACE_DETAIL, PS1_FACES, type Ps1Face } from './ps1Face';
import { ATLAS_OVERSCAN, atlasBakeVertices, posteriseByte, uvToClip, type AtlasBakeVertices } from './atlasMath';
import bakeVert from '../render/shaders/atlasBake.vert.glsl?raw';
import bakeFrag from '../render/shaders/atlasBake.frag.glsl?raw';

export const ATLAS_SIZES = [64, 128, 256] as const;
export const DEFAULT_ATLAS_SIZE = 128;
/** Colour (bytes) of atlas texels no triangle covers: a neutral skin tone, posterised like everything else. */
const CLEAR_BYTES = [128, 115, 107] as const;

/**
 * The face texture atlas: a small RGBA8 render target (NearestFilter, no mips, NoColorSpace, display-space values)
 * holding the camera pixels under the face, laid out in the planar front-unwrap UV space (src/face/planarUv.ts).
 * Re-baked whenever a new tracking result arrives: the decimated mesh is drawn with gl_Position = uv * 2 - 1 and samples
 * the camera texture at each vertex' video position, so the face texture is the live camera image, flattened. The bake
 * can posterise the colours to N levels per channel. The 3D mesh then reads the atlas back nearest-sampled.
 */
export class FaceAtlas {
  private target: THREE.WebGLRenderTarget;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); // unused by the shader, required by render()
  private readonly material: THREE.RawShaderMaterial;
  private geometry!: THREE.BufferGeometry;
  private videoAttr!: THREE.BufferAttribute;
  private vertices!: AtlasBakeVertices;
  private readonly mesh: THREE.Mesh;
  private readonly clear = new THREE.Color();
  private _bakes = 0;
  private _levels = 256;

  constructor(
    private _size: number = DEFAULT_ATLAS_SIZE,
    private _face: Ps1Face = PS1_FACES[DEFAULT_FACE_DETAIL],
  ) {
    this.target = this.createTarget(_size);
    this.material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: bakeVert,
      fragmentShader: bakeFrag,
      uniforms: { tSource: { value: null }, uLevels: { value: this._levels } },
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
    });
    this.buildGeometry();
    this.mesh = new THREE.Mesh(this.geometry, this.material);
    this.mesh.frustumCulled = false;
    this.scene.add(this.mesh);
  }

  /** The topology being baked. */
  get face(): Ps1Face {
    return this._face;
  }

  /** The bake geometry (for tests: it is replaced, and the old one disposed, when the topology changes). */
  get bakeGeometry(): THREE.BufferGeometry {
    return this.geometry;
  }

  /** Levels per channel the bake quantises to (256 = no posterise). */
  get levels(): number {
    return this._levels;
  }

  /** Posterise the baked colours to `levels` per channel (256 = off); takes effect at the next bake. */
  setLevels(levels: number): void {
    this._levels = levels;
    this.material.uniforms.uLevels!.value = levels;
  }

  /** Switch topology: rebuilds the bake geometry (the old GPU buffers are disposed); the contents are stale until the next bake. */
  setFace(face: Ps1Face): void {
    if (face === this._face) return;
    this._face = face;
    const old = this.geometry;
    this.buildGeometry();
    this.mesh.geometry = this.geometry;
    old.dispose();
  }

  get texture(): THREE.Texture {
    return this.target.texture;
  }

  get size(): number {
    return this._size;
  }

  /** Atlas bakes so far. */
  get bakes(): number {
    return this._bakes;
  }

  /** Read the atlas back as RGBA bytes (row 0 = bottom row, v = 0); for tests and debugging. */
  read(renderer: THREE.WebGLRenderer): Uint8Array {
    const out = new Uint8Array(this._size * this._size * 4);
    renderer.readRenderTargetPixels(this.target, 0, 0, this._size, this._size, out);
    return out;
  }

  /** Change the resolution (64 / 128 / 256); the contents are lost until the next bake. */
  setSize(size: number): void {
    if (size === this._size) return;
    this._size = size;
    this.target.setSize(size, size);
    this._bakes = 0;
  }

  /**
   * Render the atlas from the camera texture. `videoUv` holds the texture coordinates (2 per vertex, see
   * videoTexCoords) of the mesh vertices. Leaves the renderer's target, clear colour and autoClear as they were.
   */
  bake(renderer: THREE.WebGLRenderer, source: THREE.Texture, videoUv: ArrayLike<number>): void {
    atlasBakeVertices(this._face.uvs, videoUv, ATLAS_OVERSCAN, this.vertices);
    const position = this.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < this._face.vertexCount; i++) {
      position.setXY(i, this.vertices.clip[i * 2]!, this.vertices.clip[i * 2 + 1]!);
    }
    position.needsUpdate = true;
    (this.videoAttr.array as Float32Array).set(this.vertices.video);
    this.videoAttr.needsUpdate = true;
    this.material.uniforms.tSource!.value = source;

    const previousTarget = renderer.getRenderTarget();
    const previousColor = renderer.getClearColor(new THREE.Color());
    const previousAlpha = renderer.getClearAlpha();
    renderer.setRenderTarget(this.target);
    const [r, g, b] = CLEAR_BYTES.map((v) => posteriseByte(v, this._levels) / 255) as [number, number, number];
    renderer.setClearColor(this.clear.setRGB(r, g, b, THREE.LinearSRGBColorSpace), 1);
    renderer.clear();
    renderer.render(this.scene, this.camera);
    renderer.setRenderTarget(previousTarget);
    renderer.setClearColor(previousColor, previousAlpha);
    this._bakes++;
  }

  dispose(): void {
    this.target.dispose();
    this.geometry.dispose();
    this.material.dispose();
  }

  private buildGeometry(): void {
    const face = this._face;
    const n = face.vertexCount;
    this.vertices = { clip: new Float32Array(n * 2), video: new Float32Array(n * 2) };
    const position = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const [x, y] = uvToClip(face.uvs[i * 2]!, face.uvs[i * 2 + 1]!);
      position[i * 3] = x;
      position[i * 3 + 1] = y;
    }
    this.geometry = new THREE.BufferGeometry();
    this.geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    this.videoAttr = new THREE.BufferAttribute(new Float32Array(n * 2), 2);
    this.videoAttr.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('aVideoUv', this.videoAttr);
    this.geometry.setIndex(new THREE.BufferAttribute(Uint16Array.from(face.indices), 1));
  }

  private createTarget(size: number): THREE.WebGLRenderTarget {
    const t = new THREE.WebGLRenderTarget(size, size, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      generateMipmaps: false,
      depthBuffer: false,
      stencilBuffer: false,
    });
    t.texture.colorSpace = THREE.NoColorSpace;
    return t;
  }
}
