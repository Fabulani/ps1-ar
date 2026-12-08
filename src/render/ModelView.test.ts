import { describe, it, expect } from 'vitest';
import * as THREE from 'three';
import { DEFAULT_PARTS } from '../psx/parts';
import { frameDistance, ModelView, ORBIT_DEG_PER_SEC, orbitAngle, orbitPosition, scaledSnapRows } from './ModelView';
import { Ps1Material } from './Ps1Material';

const deg = (d: number) => (d * Math.PI) / 180;

describe('orbitAngle', () => {
  it('turns 20 degrees per second, starting at 0', () => {
    expect(ORBIT_DEG_PER_SEC).toBe(20);
    expect(orbitAngle(0)).toBe(0);
    expect(orbitAngle(1)).toBeCloseTo(deg(20), 12);
    expect(orbitAngle(4.5)).toBeCloseTo(Math.PI / 2, 12);
  });
  it('wraps to [0, 2 pi) after a full turn (18 s) and for negative times', () => {
    expect(orbitAngle(18)).toBeCloseTo(0, 9);
    expect(orbitAngle(19)).toBeCloseTo(deg(20), 9);
    expect(orbitAngle(-1)).toBeCloseTo(deg(340), 9);
    for (const t of [0, 3.3, 17.99, 100, 12345.678, -7]) {
      const a = orbitAngle(t);
      expect(a).toBeGreaterThanOrEqual(0);
      expect(a).toBeLessThan(2 * Math.PI);
    }
  });
  it('takes another speed', () => {
    expect(orbitAngle(2, 90)).toBeCloseTo(Math.PI, 12);
  });
});

describe('frameDistance', () => {
  it('fits the bounding sphere in the narrower field of view', () => {
    const fov = 30;
    const margin = 1.1;
    const square = frameDistance(1, fov, 1, margin);
    expect(square).toBeCloseTo(margin / Math.sin(deg(15)), 9);
    // wide: the vertical fov limits, same as square
    expect(frameDistance(1, fov, 2, margin)).toBeCloseTo(square, 9);
    // tall: the horizontal fov is narrower, so the camera has to be further away
    const tall = frameDistance(1, fov, 0.5, margin);
    expect(tall).toBeGreaterThan(square);
    const halfH = Math.atan(Math.tan(deg(15)) * 0.5);
    expect(tall).toBeCloseTo(margin / Math.sin(halfH), 9);
  });
  it('scales with the radius and ignores a nonsensical input', () => {
    expect(frameDistance(3, 30, 1)).toBeCloseTo(3 * frameDistance(1, 30, 1), 9);
    expect(frameDistance(0, 30, 1)).toBeGreaterThan(0);
    expect(Number.isFinite(frameDistance(1, 30, 0))).toBe(true);
  });
});

describe('orbitPosition', () => {
  it('stays at the distance, around the Y axis through the centre, at the elevation', () => {
    const c = { x: 1, y: 2, z: 3 };
    for (const a of [0, 0.7, Math.PI, 5]) {
      const p = orbitPosition(c, 5, a, deg(10));
      expect(Math.hypot(p.x - c.x, p.y - c.y, p.z - c.z)).toBeCloseTo(5, 9);
      expect(p.y - c.y).toBeCloseTo(5 * Math.sin(deg(10)), 9);
    }
    const p0 = orbitPosition(c, 5, 0, 0);
    expect([p0.x, p0.y, p0.z]).toEqual([1, 2, 8]); // angle 0: in front of the model (+z)
    const p90 = orbitPosition(c, 5, Math.PI / 2, 0);
    expect(p90.x).toBeCloseTo(6, 9);
    expect(p90.z).toBeCloseTo(3, 9);
  });
});

describe('scaledSnapRows', () => {
  it('keeps the snap cell the same size in low-res pixels in a smaller view', () => {
    expect(scaledSnapRows(120, 240, 240)).toBe(120);
    expect(scaledSnapRows(120, 84, 240)).toBe(42);
    expect(scaledSnapRows(240, 21, 60)).toBe(84);
  });
  it('is at least 1 and survives a zero height', () => {
    expect(scaledSnapRows(30, 3, 240)).toBe(1);
    expect(scaledSnapRows(120, 10, 0)).toBe(120);
  });
});

describe('ModelView', () => {
  it('starts with a flat-coloured PS1 placeholder in a dark scene', () => {
    const mv = new ModelView();
    expect(mv.isPlaceholder).toBe(true);
    const meshes: THREE.Mesh[] = [];
    mv.scene.traverse((o) => o instanceof THREE.Mesh && meshes.push(o));
    expect(meshes).toHaveLength(1);
    expect(meshes[0]!.material).toBeInstanceOf(Ps1Material);
    const v = mv.view('full');
    expect(v.scene).toBe(mv.scene);
    expect(v.camera).toBe(mv.camera);
    expect(v.rect).toBe('full');
    expect(v.fit).toBe('rect');
    // display bytes 24, 24, 32 written as they are
    expect(v.clear!.r * 255).toBeCloseTo(24, 6);
    expect(v.clear!.g * 255).toBeCloseTo(24, 6);
    expect(v.clear!.b * 255).toBeCloseTo(32, 6);
    expect(mv.camera.fov).toBeCloseTo(30, 9);
    mv.dispose();
  });

  it('the placeholder has one flat colour per triangle: the three vertices share one atlas texel', () => {
    const mv = new ModelView();
    const mesh = mv.model as THREE.Mesh;
    const uv = mesh.geometry.getAttribute('uv');
    expect(uv.count).toBe(60);
    const texels = new Set<string>();
    for (let t = 0; t < 20; t++) {
      const key = [0, 1, 2].map((k) => `${uv.getX(t * 3 + k)},${uv.getY(t * 3 + k)}`);
      expect(new Set(key).size).toBe(1);
      texels.add(key[0]!);
      expect(uv.getX(t * 3)).toBeGreaterThan(0);
      expect(uv.getX(t * 3)).toBeLessThan(1);
    }
    expect(texels.size).toBe(20);
    mv.dispose();
  });

  it('view(rect) hands out the rect', () => {
    const mv = new ModelView();
    const r = { x: 1, y: 2, w: 3, h: 3 };
    expect(mv.view(r).rect).toEqual(r);
    expect(mv.view('full').rect).toBe('full');
  });

  it('setModel swaps the placeholder for the given object and frames its radius', () => {
    const mv = new ModelView();
    const obj = new THREE.Group();
    obj.add(new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new Ps1Material()));
    mv.setModel(obj, 2);
    expect(mv.isPlaceholder).toBe(false);
    expect(mv.scene.children).toContain(obj);
    const meshes: THREE.Mesh[] = [];
    mv.scene.traverse((o) => o instanceof THREE.Mesh && meshes.push(o));
    expect(meshes).toHaveLength(1); // the placeholder is gone
    mv.update(0, 1);
    expect(mv.camera.position.distanceTo(new THREE.Vector3(0, 0, 0))).toBeCloseTo(frameDistance(2, 30, 1), 6);
    // a second model replaces the first
    const second = new THREE.Group();
    mv.setModel(second, 1);
    expect(mv.scene.children).not.toContain(obj);
    expect(mv.scene.children).toContain(second);
  });

  it('setModel can name the orbit centre (a pivot that is not the bounding-box centre) and keeps it when the object moves', () => {
    const mv = new ModelView();
    const obj = new THREE.Group();
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(1, 4, 1), new Ps1Material());
    mesh.position.y = -3; // the box centre is far below the pivot at the origin
    obj.add(mesh);
    mv.setModel(obj, 2, new THREE.Vector3());
    for (const t of [0, 3000]) {
      mv.update(t, 1);
      const dir = new THREE.Vector3();
      mv.camera.getWorldDirection(dir);
      expect(dir.dot(mv.camera.position.clone().negate().normalize())).toBeCloseTo(1, 9);
      expect(mv.camera.position.length()).toBeCloseTo(frameDistance(2, 30, 1), 6);
    }
    // without it the bounding-box centre (0, -3, 0) is used
    mv.setModel(obj, 2);
    mv.update(0, 1);
    expect(mv.camera.position.distanceTo(new THREE.Vector3(0, -3, 0))).toBeCloseTo(frameDistance(2, 30, 1), 6);
  });

  it('orbits: the camera moves around the centre with time, always looking at it', () => {
    const mv = new ModelView();
    const obj = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new Ps1Material());
    obj.position.set(2, 1, -3);
    mv.setModel(obj, 1);
    const centre = new THREE.Vector3(2, 1, -3);
    const d = frameDistance(1, 30, 1);
    const seen: THREE.Vector3[] = [];
    for (const t of [0, 1000, 4500, 9000]) {
      mv.update(t, 1);
      mv.camera.updateMatrixWorld();
      const p = mv.camera.position.clone();
      seen.push(p);
      expect(p.distanceTo(centre)).toBeCloseTo(d, 6);
      const dir = new THREE.Vector3();
      mv.camera.getWorldDirection(dir);
      expect(dir.dot(centre.clone().sub(p).normalize())).toBeCloseTo(1, 9);
    }
    expect(seen[0]!.distanceTo(seen[1]!)).toBeGreaterThan(0.1);
    // a quarter turn after 4.5 s: the camera is on the x side of the centre
    expect(seen[2]!.x - centre.x).toBeGreaterThan(d * 0.9);
  });

  it('tracks the aspect: camera aspect and framing follow update(time, aspect)', () => {
    const mv = new ModelView();
    mv.update(0, 0.5);
    expect(mv.camera.aspect).toBeCloseTo(0.5, 9);
    const tall = mv.camera.position.length();
    mv.update(0, 2);
    expect(mv.camera.aspect).toBeCloseTo(2, 9);
    expect(mv.camera.position.length()).toBeLessThan(tall);
  });

  it('runs the per-frame hooks with the time', () => {
    const mv = new ModelView();
    const times: number[] = [];
    mv.frameHooks.push((t) => times.push(t));
    mv.update(10, 1);
    mv.update(20, 1);
    expect(times).toEqual([10, 20]);
  });

  it('sync gives the model materials the PS1 parts, with the snap grid scaled to the view', () => {
    const mv = new ModelView();
    const material = new Ps1Material();
    const obj = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), [material, new THREE.MeshBasicMaterial()]);
    mv.setModel(obj, 1);
    const parts = { ...DEFAULT_PARTS, vertexSnap: true, snapRows: 120, affine: 0.5 };
    mv.sync(parts, new THREE.Vector2(400, 240), { w: 400, h: 240 });
    expect(material.uniforms.uSnap!.value).toBe(1);
    expect(material.uniforms.uAffine!.value).toBe(0.5);
    expect(material.uniforms.uSnapSize!.value.toArray()).toEqual([200, 120]); // the aspect of the target
    mv.sync({ ...parts, vertexSnap: false }, new THREE.Vector2(400, 240), { w: 84, h: 84 }); // inset: 84 of 240 rows
    expect(material.uniforms.uSnap!.value).toBe(0);
    expect(material.uniforms.uSnapSize!.value.y).toBe(42);
    expect(material.uniforms.uSnapSize!.value.x).toBe(42); // square view
  });

  it('sync also drives the placeholder material', () => {
    const mv = new ModelView();
    mv.sync({ ...DEFAULT_PARTS, snapRows: 100, vertexSnap: true }, new THREE.Vector2(100, 100), { w: 100, h: 100 });
    let m: Ps1Material | null = null;
    mv.scene.traverse((o) => {
      if (o instanceof THREE.Mesh && o.material instanceof Ps1Material) m = o.material;
    });
    expect(m).not.toBeNull();
    expect((m as unknown as Ps1Material).uniforms.uSnap!.value).toBe(1);
  });
});
