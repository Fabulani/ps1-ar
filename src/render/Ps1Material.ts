import * as THREE from 'three';
import type { PsxParts } from '../psx/parts';
import { DEFAULT_LIGHT } from './ps1Math';
import ps1Vert from './shaders/ps1.vert.glsl?raw';
import ps1Frag from './shaders/ps1.frag.glsl?raw';

/**
 * The PS1 surface material: vertex snap to the low-res pixel grid, affine texture mapping, nearest atlas sampling
 * and optional Gouraud lighting. A RawShaderMaterial, so it bypasses three's colour-space chunks and writes the
 * atlas' display-space colour straight into the low-res target (see the colour-space comment in Ps1Pipeline.ts).
 * Reference maths: src/render/ps1Math.ts.
 */
export class Ps1Material extends THREE.RawShaderMaterial {
  constructor() {
    super({
      glslVersion: THREE.GLSL3,
      vertexShader: ps1Vert,
      fragmentShader: ps1Frag,
      uniforms: {
        tAtlas: { value: null },
        uAtlasSize: { value: 1 },
        uLowSize: { value: new THREE.Vector2(1, 1) },
        uSnap: { value: 0 },
        uAffine: { value: 0 },
        uLighting: { value: 1 },
        uFlat: { value: 0 },
        uLightDir: { value: new THREE.Vector3(...DEFAULT_LIGHT.toLight) },
        uAmbient: { value: DEFAULT_LIGHT.ambient },
        uFullLit: { value: DEFAULT_LIGHT.fullLit },
      },
      side: THREE.FrontSide,
      depthTest: true,
      depthWrite: true,
    });
  }

  /** Set the atlas texture (any size x size RGBA8, nearest-sampled by texelFetch regardless of its filters). */
  setAtlas(texture: THREE.Texture | null, size: number): void {
    this.uniforms.tAtlas!.value = texture;
    this.uniforms.uAtlasSize!.value = size;
  }

  /** Follow the pipeline's look: snap and affine from the parts, the low-res target size for the snap grid. */
  sync(parts: Pick<PsxParts, 'vertexSnap' | 'affine'>, lowResSize: THREE.Vector2): void {
    this.uniforms.uLowSize!.value.copy(lowResSize);
    this.uniforms.uSnap!.value = parts.vertexSnap ? 1 : 0;
    this.uniforms.uAffine!.value = parts.affine;
  }

  setLighting(on: boolean): void {
    this.uniforms.uLighting!.value = on ? 1 : 0;
  }

  /** Flat shading: the light term comes from each triangle's own normal instead of the interpolated vertex light. */
  setFlat(on: boolean): void {
    this.uniforms.uFlat!.value = on ? 1 : 0;
  }
}
