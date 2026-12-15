import * as THREE from 'three';
import { makeNoise2D, fbm, rng, clamp } from '../core/utils.js';

// heightfield terrain, shared height function for mesh + gameplay
export const TERRAIN_SIZE = 260;   // meters
export const TERRAIN_RES = 150;    // segments per side

export const BIOMES = {
  greenland: {
    id: 'greenland', name: 'GREENLAND', desc: '草原と森林の平地',
    amp: 7, freq: 0.016, oct: 4, base: 0,
    water: -3.2, waterLevel: -3.2, hasWater: false,
    friction: 0.95, wind: 0.15,
    fog: 0xcfe4f2, fogNear: 120, fogFar: 420,
    sky: 0x87b8dd, sun: 0xfff2dd, sunI: 2.6, hemiI: 0.9,
    grass: 0x5d8f4a, dirt: 0x8a6f4d, rock: 0x7a7f85, sand: 0xc2b083,
    trees: 'mixed', props: 220,
  },
  highlands: {
    id: 'highlands', name: 'HIGHLANDS', desc: '険しい山岳と渓谷',
    amp: 30, freq: 0.011, oct: 5, base: 4,
    water: -999, waterLevel: -999, hasWater: false,
    friction: 0.85, wind: 0.8,
    fog: 0xb9c8d8, fogNear: 100, fogFar: 380,
    sky: 0x9db8cf, sun: 0xffe8c8, sunI: 2.4, hemiI: 0.8,
    grass: 0x6a8a52, dirt: 0x7d6a55, rock: 0x6e6a66, sand: 0xa89a80,
    trees: 'pine', props: 160,
  },
  wetlands: {
    id: 'wetlands', name: 'WETLANDS', desc: '湿地と水路 — 浮力が鍵',
    amp: 4, freq: 0.02, oct: 4, base: 0.5,
    water: 0.4, waterLevel: 0.4, hasWater: true,
    friction: 0.55, wind: 0.3,
    fog: 0xc8d8c0, fogNear: 90, fogFar: 340,
    sky: 0xa8c8b0, sun: 0xf5e8c8, sunI: 2.2, hemiI: 0.85,
    grass: 0x4f7a44, dirt: 0x6e5f45, rock: 0x707a72, sand: 0x9a8f6a,
    trees: 'swamp', props: 200,
  },
  frostland: {
    id: 'frostland', name: 'FROSTLAND', desc: '滑りやすい雪と氷の大地',
    amp: 12, freq: 0.014, oct: 4, base: 2,
    water: -2.5, waterLevel: -2.5, hasWater: true, ice: true,
    friction: 0.35, wind: 1.2,
    fog: 0xd8e4f0, fogNear: 80, fogFar: 320,
    sky: 0xc8d8e8, sun: 0xf0f4ff, sunI: 2.2, hemiI: 0.95,
    grass: 0xe8f0f8, dirt: 0xb8c4d4, rock: 0x8a94a4, sand: 0xdde6f0,
    trees: 'pine', props: 140,
  },
  skyfrontier: {
    id: 'skyfrontier', name: 'SKYFRONTIER', desc: '浮遊する島々と強風',
    amp: 10, freq: 0.03, oct: 3, base: 0, mesa: true,
    water: -999, waterLevel: -999, hasWater: false,
    friction: 0.9, wind: 2.2,
    fog: 0xc0d8f0, fogNear: 140, fogFar: 480,
    sky: 0x8ab8e8, sun: 0xfff0d0, sunI: 2.8, hemiI: 1.0,
    grass: 0x5a9a58, dirt: 0x8a7a5a, rock: 0x8a8f96, sand: 0xc8c0a0,
    trees: 'mixed', props: 120,
  },
};

export function makeHeightFn(biomeId) {
  const b = BIOMES[biomeId] || BIOMES.greenland;
  const n1 = makeNoise2D(biomeId.length * 7 + 3);
  const n2 = makeNoise2D(biomeId.length * 13 + 11);
  const n3 = makeNoise2D(biomeId.length * 29 + 5);
  return function height(x, z) {
    let h = fbm(n1, x * b.freq, z * b.freq, b.oct) * b.amp + b.base;
    if (b.mesa) {
      // quantize into floating plateaus with cliffs
      const q = Math.round(h / 6) * 6;
      const detail = fbm(n2, x * 0.05, z * 0.05, 3) * 1.5;
      h = q + detail;
      // island mask: keep only near "islands" — use second noise as mask
      const mask = fbm(n3, x * 0.018 + 9, z * 0.018 - 4, 3);
      if (mask < -0.15) h = -60 - Math.abs(mask) * 40; // void between islands
      else h += mask * 4;
    } else {
      h += fbm(n2, x * b.freq * 3.1, z * b.freq * 3.1, 3) * b.amp * 0.18;
      // flatten spawn area near origin
      const d = Math.hypot(x, z);
      const flat = clamp((d - 18) / 30, 0, 1);
      const h0 = fbm(n1, 0, 0, b.oct) * b.amp + b.base;
      h = h * flat + h0 * (1 - flat);
    }
    return h;
  };
}

export function buildTerrain(biomeId, scene, quality = 'med') {
  const b = BIOMES[biomeId];
  const height = makeHeightFn(biomeId);
  const res = quality === 'low' ? 90 : quality === 'med' ? 150 : 190;
  const size = TERRAIN_SIZE;
  const seg = res;
  const geo = new THREE.PlaneGeometry(size, size, seg, seg);
  geo.rotateX(-Math.PI / 2);
  const pos = geo.attributes.position;
  const colors = new Float32Array(pos.count * 3);
  const c = new THREE.Color();
  const nVar = makeNoise2D(999);
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), z = pos.getZ(i);
    const h = height(x, z);
    pos.setY(i, h);
    // slope estimate
    const e = 1.5;
    const sx = (height(x + e, z) - height(x - e, z)) / (2 * e);
    const sz = (height(x, z + e) - height(x, z - e)) / (2 * e);
    const slope = Math.sqrt(sx * sx + sz * sz);
    const v = fbm(nVar, x * 0.08, z * 0.08, 3) * 0.5 + 0.5;
    if (h < b.water + 0.3 && b.hasWater) c.setHex(b.sand).lerp(new THREE.Color(b.dirt), v * 0.4);
    else if (slope > 0.9 || h > b.amp * 0.75 + b.base) c.setHex(b.rock).lerp(new THREE.Color(b.dirt), v * 0.3);
    else if (biomeId === 'frostland' || (biomeId === 'skyfrontier' && h > 20)) c.setHex(b.grass).lerp(new THREE.Color(0xffffff), v * 0.5);
    else c.setHex(b.grass).lerp(new THREE.Color(b.dirt), v * 0.45);
    colors[i * 3] = c.r; colors[i * 3 + 1] = c.g; colors[i * 3 + 2] = c.b;
  }
  geo.setAttribute('color', new THREE.BufferAttribute(colors, 3));
  geo.computeVertexNormals();
  const mat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.95, metalness: 0 });
  const mesh = new THREE.Mesh(geo, mat);
  mesh.receiveShadow = true;
  mesh.name = 'terrain';
  scene.add(mesh);

  // water plane
  let waterMesh = null;
  if (b.hasWater) {
    const wgeo = new THREE.PlaneGeometry(size * 1.5, size * 1.5, 1, 1);
    wgeo.rotateX(-Math.PI / 2);
    const wmat = new THREE.MeshStandardMaterial({
      color: b.ice ? 0xcfe4f4 : 0x3a6a8a, transparent: true, opacity: b.ice ? 0.75 : 0.62,
      roughness: b.ice ? 0.15 : 0.25, metalness: 0.05,
    });
    waterMesh = new THREE.Mesh(wgeo, wmat);
    waterMesh.position.y = b.waterLevel;
    waterMesh.receiveShadow = true;
    scene.add(waterMesh);
  }

  // scatter props (trees/rocks) — instanced for perf
  const colliders = [];
  scatterProps(scene, biomeId, b, height, colliders, quality);
  scatterFlora(scene, biomeId, b, height, quality);

  return { mesh, waterMesh, height, biome: b, colliders };
}

function scatterProps(scene, biomeId, b, height, colliders, quality) {
  const count = quality === 'low' ? Math.floor(b.props * 0.4) : quality === 'med' ? Math.floor(b.props * 0.7) : b.props;
  const r = rng(biomeId.charCodeAt(0) * 991 + 7);
  const dummy = new THREE.Object3D();

  // trees: trunk + foliage instanced
  const treeCount = Math.floor(count * (b.trees === 'none' ? 0 : 0.55));
  const trunkGeo = new THREE.CylinderGeometry(0.18, 0.3, 2.2, 6);
  const leafGeo = b.trees === 'pine'
    ? new THREE.ConeGeometry(1.4, 3.4, 7)
    : new THREE.IcosahedronGeometry(1.7, 0);
  const trunkMat = new THREE.MeshStandardMaterial({ color: 0x6e4f30, roughness: 0.95 });
  const leafMat = new THREE.MeshStandardMaterial({
    color: biomeId === 'frostland' ? 0x3a5a48 : biomeId === 'wetlands' ? 0x3f6a3a : 0x3f7a3c,
    roughness: 0.9, flatShading: true,
  });
  const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);
  const leaves = new THREE.InstancedMesh(leafGeo, leafMat, treeCount);
  trunks.castShadow = leaves.castShadow = true;
  let ti = 0;
  for (let i = 0; i < count * 3 && ti < treeCount; i++) {
    const x = (r() - 0.5) * (TERRAIN_SIZE - 30);
    const z = (r() - 0.5) * (TERRAIN_SIZE - 30);
    const h = height(x, z);
    if (b.hasWater && h < b.waterLevel + 0.4) continue;
    if (b.mesa && h < -10) continue;
    if (Math.hypot(x, z) < 14) continue; // keep spawn clear
    const s = 0.7 + r() * 0.9;
    dummy.position.set(x, h + 1.0 * s, z);
    dummy.scale.setScalar(s);
    dummy.rotation.y = r() * Math.PI * 2;
    dummy.updateMatrix();
    trunks.setMatrixAt(ti, dummy.matrix);
    dummy.position.y = h + (b.trees === 'pine' ? 3.4 : 2.6) * s;
    dummy.updateMatrix();
    leaves.setMatrixAt(ti, dummy.matrix);
    colliders.push({ type: 'cyl', x, y: h + 1.5 * s, z, r: 0.5 * s, h: 3 * s });
    ti++;
  }
  trunks.count = leaves.count = ti;
  scene.add(trunks, leaves);

  // rocks
  const rockCount = Math.floor(count * 0.3);
  const rockGeo = new THREE.DodecahedronGeometry(1, 0);
  const rockMat = new THREE.MeshStandardMaterial({ color: b.rock, roughness: 0.95, flatShading: true });
  const rocks = new THREE.InstancedMesh(rockGeo, rockMat, rockCount);
  rocks.castShadow = rocks.receiveShadow = true;
  let ri = 0;
  for (let i = 0; i < count * 3 && ri < rockCount; i++) {
    const x = (r() - 0.5) * (TERRAIN_SIZE - 20);
    const z = (r() - 0.5) * (TERRAIN_SIZE - 20);
    const h = height(x, z);
    if (b.hasWater && h < b.waterLevel) continue;
    if (b.mesa && h < -10) continue;
    if (Math.hypot(x, z) < 12) continue;
    const s = 0.4 + r() * r() * 2.2;
    dummy.position.set(x, h + s * 0.3, z);
    dummy.scale.set(s, s * (0.6 + r() * 0.5), s);
    dummy.rotation.set(r() * 3, r() * 3, r() * 3);
    dummy.updateMatrix();
    rocks.setMatrixAt(ri, dummy.matrix);
    if (s > 0.9) colliders.push({ type: 'box', x, y: h + s * 0.4, z, hx: s * 0.8, hy: s * 0.5, hz: s * 0.8 });
    ri++;
  }
  rocks.count = ri;
  scene.add(rocks);
}

// ground cover: grass tufts, bushes, flowers — purely decorative, no colliders
function scatterFlora(scene, biomeId, b, height, quality) {
  const density = quality === 'low' ? 0.35 : quality === 'med' ? 0.65 : 1;
  const r = rng(biomeId.charCodeAt(0) * 313 + 41);
  const dummy = new THREE.Object3D();
  const spread = TERRAIN_SIZE - 24;

  const place = (count, ok) => {
    const out = [];
    for (let i = 0; i < count * 4 && out.length < count; i++) {
      const x = (r() - 0.5) * spread, z = (r() - 0.5) * spread;
      const h = height(x, z);
      if (ok && !ok(x, z, h)) continue;
      if (Math.hypot(x, z) < 15) continue;
      out.push([x, h, z]);
    }
    return out;
  };
  const dryOk = (x, z, h) => !(b.hasWater && h < b.waterLevel + 0.35) && !(b.mesa && h < -10);

  // grass tufts: small 3-blade cones
  const gCount = Math.floor(900 * density * (b.trees === 'none' ? 0.6 : 1));
  if (gCount > 0) {
    const geo = new THREE.ConeGeometry(0.16, 0.55, 4);
    geo.translate(0, 0.27, 0);
    const mat = new THREE.MeshStandardMaterial({
      color: biomeId === 'frostland' ? 0xdfe8f2 : biomeId === 'wetlands' ? 0x3f6a38 : b.grass,
      roughness: 0.95, flatShading: true,
    });
    const inst = new THREE.InstancedMesh(geo, mat, gCount);
    const spots = place(gCount, dryOk);
    spots.forEach(([x, h, z], i) => {
      dummy.position.set(x, h - 0.03, z);
      dummy.scale.set(0.7 + r() * 0.9, 0.6 + r() * 1.1, 0.7 + r() * 0.9);
      dummy.rotation.set(0, r() * Math.PI * 2, 0);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    });
    inst.count = spots.length;
    inst.receiveShadow = true;
    scene.add(inst);
  }

  // bushes: flattened icosahedra
  const bCount = Math.floor(160 * density);
  if (bCount > 0 && b.trees !== 'none') {
    const geo = new THREE.IcosahedronGeometry(0.55, 0);
    const mat = new THREE.MeshStandardMaterial({
      color: biomeId === 'frostland' ? 0x5a7a68 : biomeId === 'wetlands' ? 0x2f5a30 : 0x3f7038,
      roughness: 0.95, flatShading: true,
    });
    const inst = new THREE.InstancedMesh(geo, mat, bCount);
    inst.castShadow = true;
    const spots = place(bCount, dryOk);
    spots.forEach(([x, h, z], i) => {
      const s = 0.6 + r() * 1.0;
      dummy.position.set(x, h + s * 0.3, z);
      dummy.scale.set(s, s * 0.65, s);
      dummy.rotation.set(0, r() * Math.PI * 2, 0);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
    });
    inst.count = spots.length;
    scene.add(inst);
  }

  // flowers: tiny bright dots on stems (skip frostland/skyfrontier)
  if (biomeId === 'greenland' || biomeId === 'wetlands') {
    const fCount = Math.floor(260 * density);
    const geo = new THREE.SphereGeometry(0.09, 6, 5);
    geo.translate(0, 0.32, 0);
    const cols = [0xe86a8a, 0xf0d060, 0xf0f0f0, 0xb080e8, 0xf09040];
    const mat = new THREE.MeshStandardMaterial({ roughness: 0.7 });
    const inst = new THREE.InstancedMesh(geo, mat, fCount);
    const c = new THREE.Color();
    const spots = place(fCount, dryOk);
    spots.forEach(([x, h, z], i) => {
      dummy.position.set(x, h, z);
      dummy.scale.setScalar(0.7 + r() * 0.8);
      dummy.rotation.set(0, 0, 0);
      dummy.updateMatrix();
      inst.setMatrixAt(i, dummy.matrix);
      inst.setColorAt(i, c.setHex(cols[(r() * cols.length) | 0]));
    });
    inst.count = spots.length;
    if (inst.instanceColor) inst.instanceColor.needsUpdate = true;
    scene.add(inst);
  }
}

export function addPropColliders(world, RAPIER, colliders) {
  for (const c of colliders) {
    if (c.type === 'cyl') {
      world.createCollider(RAPIER.ColliderDesc.cylinder(c.h / 2, c.r).setTranslation(c.x, c.y, c.z).setFriction(0.8));
    } else {
      world.createCollider(RAPIER.ColliderDesc.cuboid(c.hx, c.hy, c.hz).setTranslation(c.x, c.y, c.z).setFriction(0.85));
    }
  }
}

export function setupSky(scene, b) {
  scene.background = new THREE.Color(b.sky);
  scene.fog = new THREE.Fog(b.fog, b.fogNear, b.fogFar);
  const hemi = new THREE.HemisphereLight(0xbfd8ff, 0x4a5a3a, b.hemiI);
  scene.add(hemi);
  const sun = new THREE.DirectionalLight(b.sun, b.sunI);
  sun.position.set(80, 120, 40);
  sun.castShadow = true;
  sun.shadow.mapSize.set(2048, 2048);
  sun.shadow.camera.left = -120; sun.shadow.camera.right = 120;
  sun.shadow.camera.top = 120; sun.shadow.camera.bottom = -120;
  sun.shadow.camera.far = 400;
  sun.shadow.bias = -0.0005;
  scene.add(sun);
  scene.add(sun.target);
  return { hemi, sun };
}
