import * as THREE from 'three';
import { PS1_FACE } from './ps1Face';
import { ATLAS_OVERSCAN, atlasBakeVertices, uvToClip, type AtlasBakeVertices } from './atlasMath';
import bakeVert from '../render/shaders/atlasBake.vert.glsl?raw';
import bakeFrag from '../render/shaders/atlasBake.frag.glsl?raw';

export const ATLAS_SIZES = [64, 128, 256] as const;
export const DEFAULT_ATLAS_SIZE = 128;

/**
 * The face texture atlas: a small RGBA8 render target (NearestFilter, no mips, NoColorSpace, display-space values)
 * holding the camera pixels under the face, laid out in the canonical UV space. Re-baked whenever a new tracking result
 * arrives: the decimated mesh is drawn with gl_Position = uv * 2 - 1 and samples the camera texture at each vertex'
 * video position, so the face texture is the live camera image, flattened. The 3D mesh then reads it back nearest-sampled.
 */
export class FaceAtlas {
  private target: THREE.WebGLRenderTarget;
  private readonly scene = new THREE.Scene();
  private readonly camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1); // unused by the shader, required by render()
  private readonly material: THREE.RawShaderMaterial;
  private readonly geometry = new THREE.BufferGeometry();
  private readonly videoAttr: THREE.BufferAttribute;
  private readonly vertices: AtlasBakeVertices;
  private readonly clear = new THREE.Color().setRGB(0.5, 0.45, 0.42, THREE.LinearSRGBColorSpace);
  private _bakes = 0;

  constructor(private _size: number = DEFAULT_ATLAS_SIZE) {
    this.target = this.createTarget(_size);

    const n = PS1_FACE.vertexCount;
    this.vertices = { clip: new Float32Array(n * 2), video: new Float32Array(n * 2) };
    const position = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) {
      const [x, y] = uvToClip(PS1_FACE.uvs[i * 2]!, PS1_FACE.uvs[i * 2 + 1]!);
      position[i * 3] = x;
      position[i * 3 + 1] = y;
    }
    this.geometry.setAttribute('position', new THREE.BufferAttribute(position, 3));
    this.videoAttr = new THREE.BufferAttribute(new Float32Array(n * 2), 2);
    this.videoAttr.setUsage(THREE.DynamicDrawUsage);
    this.geometry.setAttribute('aVideoUv', this.videoAttr);
    this.geometry.setIndex(new THREE.BufferAttribute(Uint16Array.from(PS1_FACE.indices), 1));

    this.material = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: bakeVert,
      fragmentShader: bakeFrag,
      uniforms: { tSource: { value: null } },
      side: THREE.DoubleSide,
      depthTest: false,
      depthWrite: false,
    });
    const mesh = new THREE.Mesh(this.geometry, this.material);
    mesh.frustumCulled = false;
    this.scene.add(mesh);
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
    atlasBakeVertices(PS1_FACE.uvs, videoUv, ATLAS_OVERSCAN, this.vertices);
    const position = this.geometry.getAttribute('position') as THREE.BufferAttribute;
    for (let i = 0; i < PS1_FACE.vertexCount; i++) {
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
    renderer.setClearColor(this.clear, 1);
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
