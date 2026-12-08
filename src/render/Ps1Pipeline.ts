import * as THREE from 'three';
import { effectiveFactor, lowResSize, type PsxParts } from '../psx/parts';
import { levelsFor } from '../psx/ditherQuantise';
import type { FrameSource } from '../input/FrameSource';
import { coverFit } from './coverFit';
import fullscreenVert from './shaders/fullscreen.vert.glsl?raw';
import backgroundFrag from './shaders/background.frag.glsl?raw';
import screenFrag from './shaders/screen.frag.glsl?raw';

/**
 * Two-pass PS1 renderer.
 *
 *  Pass 1 (low-res target, NearestFilter, no mips): the camera frame as a cover-fitted, optionally
 *          mirrored full-screen quad, then `scene3d` / `camera3d` on top (hook for later milestones).
 *          The target is lowResSize = ceil(drawingBuffer / factor); with pixelate off it is full size.
 *  Pass 2 (canvas): sample the target at low-res cell centres, Bayer-dither + quantise per cell.
 *
 * COLOUR SPACE. The whole chain works in display (sRGB-encoded) values and never converts:
 *  - Source textures use NoColorSpace, so the GPU does not linearise them on sampling
 *    (SRGBColorSpace would select an SRGB8_ALPHA8 texture and decode to linear in the shader).
 *  - The low-res target is plain RGBA8 / NoColorSpace and holds those display values as-is.
 *    Linear values in 8 bits would band badly, and the quantiser must see display values anyway.
 *  - Both passes are RawShaderMaterials, which bypass three's colour-space shader chunks, so
 *    tone mapping / output encoding are never applied. renderer.outputColorSpace is set to
 *    LinearSRGBColorSpace (three's "write values untouched") so that any built-in material that
 *    ends up on the canvas is not sRGB-encoded behind our back, and clear colours given as
 *    LinearSRGB RGB are written as-is.
 *  - Quantising therefore happens on the display-space bytes, exactly like the reference.
 *  Later milestones: meshes rendered into the target must also output display-space values
 *  (custom RawShaderMaterial, or colour chunks disabled); three's built-in materials render to a
 *  render target without sRGB encoding, which is what we want only if their colours are authored
 *  in display space.
 */
export class Ps1Pipeline {
  /** Render 3D content here; it is drawn into the low-res target after the background quad. */
  readonly scene3d = new THREE.Scene();
  /** Camera for scene3d; its aspect follows the low-res target. */
  readonly camera3d = new THREE.PerspectiveCamera(50, 1, 0.1, 100);
  /** Low-res target size in pixels, for vertex snapping (live; updated on resize / parts change). */
  readonly lowResSize = new THREE.Vector2(1, 1);

  private _parts: PsxParts;
  private _factor = 1;
  private target: THREE.WebGLRenderTarget;
  private texture: THREE.Texture | null = null;
  private textureW = 0;
  private textureH = 0;
  private readonly drawing = new THREE.Vector2();
  private readonly bgScene = new THREE.Scene();
  private readonly screenScene = new THREE.Scene();
  private readonly quadCamera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  private readonly bgMaterial: THREE.RawShaderMaterial;
  private readonly screenMaterial: THREE.RawShaderMaterial;
  private readonly triangle: THREE.BufferGeometry;
  private readonly clear = new THREE.Color().setRGB(16 / 255, 16 / 255, 24 / 255, THREE.LinearSRGBColorSpace);

  constructor(
    private readonly renderer: THREE.WebGLRenderer,
    private source: FrameSource,
    parts: PsxParts,
  ) {
    this._parts = { ...parts };
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.autoClear = false;

    this.triangle = new THREE.BufferGeometry();
    this.triangle.setAttribute('position', new THREE.BufferAttribute(new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]), 3));

    this.bgMaterial = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: fullscreenVert,
      fragmentShader: backgroundFrag,
      uniforms: {
        tSource: { value: null },
        uUvScale: { value: new THREE.Vector2(1, 1) },
        uMirror: { value: 0 },
      },
      depthTest: false,
      depthWrite: false,
    });
    this.screenMaterial = new THREE.RawShaderMaterial({
      glslVersion: THREE.GLSL3,
      vertexShader: fullscreenVert,
      fragmentShader: screenFrag,
      uniforms: {
        tLow: { value: null },
        uLowSize: { value: new THREE.Vector2(1, 1) },
        uFactor: { value: 1 },
        uNearest: { value: 1 },
        uDither: { value: 1 },
        uLevels: { value: 256 },
        // Vertex-shader inputs, identity for the screen pass.
        uUvScale: { value: new THREE.Vector2(1, 1) },
        uMirror: { value: 0 },
      },
      depthTest: false,
      depthWrite: false,
    });
    for (const [scene, material] of [[this.bgScene, this.bgMaterial], [this.screenScene, this.screenMaterial]] as const) {
      const mesh = new THREE.Mesh(this.triangle, material);
      mesh.frustumCulled = false;
      scene.add(mesh);
    }

    this.target = this.createTarget(1, 1);
    this.layout();
  }

  get parts(): Readonly<PsxParts> {
    return this._parts;
  }

  /** Screen pixels per low-res pixel actually in use (1 when pixelate is off). */
  get factor(): number {
    return this._factor;
  }

  setParts(parts: PsxParts): void {
    this._parts = { ...parts };
    this.layout();
  }

  setSource(source: FrameSource): void {
    this.source = source;
    this.disposeTexture();
  }

  /** Render one frame: pass 1 into the low-res target, pass 2 to the canvas. */
  render(timeMs: number): void {
    const r = this.renderer;
    this.layout();
    this.source.update(timeMs);

    r.setRenderTarget(this.target);
    r.setClearColor(this.clear, 1);
    r.clear();
    if (this.updateSourceTexture()) r.render(this.bgScene, this.quadCamera);
    if (this.scene3d.children.length > 0) {
      r.clearDepth();
      r.render(this.scene3d, this.camera3d);
    }

    r.setRenderTarget(null);
    const { uniforms } = this.screenMaterial;
    uniforms.tLow!.value = this.target.texture;
    uniforms.uLowSize!.value.copy(this.lowResSize);
    uniforms.uFactor!.value = this._factor;
    uniforms.uNearest!.value = this._parts.nearest ? 1 : 0;
    uniforms.uDither!.value = this._parts.dither ? 1 : 0;
    uniforms.uLevels!.value = levelsFor(this._parts.colorReduce, this._parts.colorLevels);
    r.render(this.screenScene, this.quadCamera);
  }

  dispose(): void {
    this.disposeTexture();
    this.target.dispose();
    this.bgMaterial.dispose();
    this.screenMaterial.dispose();
    this.triangle.dispose();
  }

  private createTarget(w: number, h: number): THREE.WebGLRenderTarget {
    const t = new THREE.WebGLRenderTarget(w, h, {
      minFilter: THREE.NearestFilter,
      magFilter: THREE.NearestFilter,
      format: THREE.RGBAFormat,
      type: THREE.UnsignedByteType,
      generateMipmaps: false,
      depthBuffer: true,
      stencilBuffer: false,
    });
    t.texture.colorSpace = THREE.NoColorSpace;
    return t;
  }

  /** Recompute factor and low-res size from the drawing buffer; resize the target when needed. */
  private layout(): void {
    this.renderer.getDrawingBufferSize(this.drawing);
    const sw = Math.max(1, this.drawing.x);
    const sh = Math.max(1, this.drawing.y);
    this._factor = effectiveFactor(this._parts, sh);
    const { width, height } = lowResSize(sw, sh, this._factor);
    this.lowResSize.set(width, height);
    if (this.target.width !== width || this.target.height !== height) this.target.setSize(width, height);
    this.camera3d.aspect = width / height;
    this.camera3d.updateProjectionMatrix();
  }

  /** Make the source texture current and set pass-1 uniforms. Returns false if no frame is available yet. */
  private updateSourceTexture(): boolean {
    const { width, height, element, dynamic, mirror } = this.source;
    if (width <= 0 || height <= 0) return false;
    if (!this.texture || this.textureW !== width || this.textureH !== height) {
      // three cannot resize a texture after first use (rotation changes the video size): recreate.
      this.disposeTexture();
      const tex = element instanceof HTMLVideoElement ? new THREE.VideoTexture(element) : new THREE.CanvasTexture(element);
      tex.colorSpace = THREE.NoColorSpace; // raw display-space bytes, no sRGB decode on sampling
      tex.generateMipmaps = false;
      tex.minFilter = THREE.LinearFilter; // smooth camera downscale; the *low-res* target is what is nearest
      tex.magFilter = THREE.LinearFilter;
      this.texture = tex;
      this.textureW = width;
      this.textureH = height;
    } else if (dynamic) {
      this.texture.needsUpdate = true; // VideoTexture refreshes itself per video frame
    }
    const { uniforms } = this.bgMaterial;
    uniforms.tSource!.value = this.texture;
    const fit = coverFit(width / height, this.lowResSize.x / this.lowResSize.y);
    uniforms.uUvScale!.value.set(fit.x, fit.y);
    uniforms.uMirror!.value = mirror ? 1 : 0;
    return true;
  }

  private disposeTexture(): void {
    this.texture?.dispose();
    this.texture = null;
    this.textureW = 0;
    this.textureH = 0;
  }
}
