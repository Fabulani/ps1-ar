import * as THREE from 'three';
import '../debug';
import type { MeshTestSpec } from '../debug';
import { ndcToView, projectionTerms } from '../face/faceGeometry';
import { Ps1Material } from '../render/Ps1Material';
import type { Ps1Pipeline } from '../render/Ps1Pipeline';

/**
 * `?test=ps1mesh`: lets the shader pixel tests (tests/e2e/ps1mesh.spec.ts) draw a known mesh with the PS1 material into
 * the low-res target, without a camera. Vertices are given by where they land (NDC) and their clip w; they are placed in
 * view space on the pipeline's camera3d so that the projection reproduces exactly that NDC and w.
 */
export function installMeshTest(pipeline: Ps1Pipeline): void {
  const material = new Ps1Material();
  let mesh: THREE.Mesh | null = null;
  let atlas: THREE.DataTexture | null = null;
  let view: [number, number, number][] = [];

  pipeline.beforeScene.push(() => {
    material.sync(pipeline.parts, pipeline.lowResSize);
  });

  const hide = (): void => {
    if (mesh) {
      pipeline.scene3d.remove(mesh);
      mesh.geometry.dispose();
      mesh = null;
    }
    atlas?.dispose();
    atlas = null;
  };

  window.__ps1mesh = {
    hide,
    get view() {
      return view;
    },
    show(spec: MeshTestSpec): void {
      hide();
      const proj = projectionTerms(pipeline.camera3d.projectionMatrix);
      const positions = new Float32Array(spec.vertices.length * 3);
      const normals = new Float32Array(spec.vertices.length * 3);
      const uvs = new Float32Array(spec.vertices.length * 2);
      view = spec.vertices.map((v) => ndcToView(v.ndc[0], v.ndc[1], v.w, proj));
      spec.vertices.forEach((v, i) => {
        positions.set(view[i]!, i * 3);
        normals.set(v.normal ?? [0, 0, 1], i * 3);
        uvs.set(v.uv, i * 2);
      });
      const geometry = new THREE.BufferGeometry();
      geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
      geometry.setAttribute('normal', new THREE.BufferAttribute(normals, 3));
      geometry.setAttribute('uv', new THREE.BufferAttribute(uvs, 2));
      geometry.setIndex(spec.triangles.flat());

      atlas = new THREE.DataTexture(new Uint8Array(spec.atlasRgba), spec.atlasSize, spec.atlasSize, THREE.RGBAFormat, THREE.UnsignedByteType);
      atlas.colorSpace = THREE.NoColorSpace;
      atlas.minFilter = THREE.NearestFilter;
      atlas.magFilter = THREE.NearestFilter;
      atlas.generateMipmaps = false;
      atlas.needsUpdate = true;
      material.setAtlas(atlas, spec.atlasSize);
      material.setLighting(spec.lighting === true);
      material.setFlat(spec.flat === true);

      mesh = new THREE.Mesh(geometry, material);
      mesh.frustumCulled = false;
      pipeline.scene3d.add(mesh);
    },
  };
}
