import * as THREE from 'three';

// Grid unit: 1 cell = 0.5 m. Part dims are in cell units (floats allowed, multiples of 0.25 recommended).
// Position = center in cell units. Orientation = quaternion (part.q) with legacy yaw index
// part.rot (0..3 = 90° steps around Y) and optional euler tilt part.tilt=[pitch,roll] deg.
// Local axes: +X right, +Y up, +Z forward (seat/propeller "forward" = +Z).

const M = (color, rough = 0.8, metal = 0.05, extra = {}) =>
  new THREE.MeshStandardMaterial({ color, roughness: rough, metalness: metal, ...extra });

function box(w, h, d, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
  return m;
}
function cyl(rt, rb, h, mat, x = 0, y = 0, z = 0, axis = 'y', seg = 14) {
  const m = new THREE.Mesh(new THREE.CylinderGeometry(rt, rb, h, seg), mat);
  if (axis === 'x') m.rotation.z = Math.PI / 2;
  if (axis === 'z') m.rotation.x = Math.PI / 2;
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
  return m;
}
function sph(r, mat, x = 0, y = 0, z = 0) {
  const m = new THREE.Mesh(new THREE.SphereGeometry(r, 14, 10), mat);
  m.position.set(x, y, z); m.castShadow = true; m.receiveShadow = true;
  return m;
}

const WOOD = M(0xa9743f, 0.85), WOOD_D = M(0x8a5a2e, 0.9),
      METAL = M(0x9aa8b8, 0.45, 0.75), METAL_D = M(0x5d6b7a, 0.5, 0.8),
      DARK = M(0x2c3440, 0.7, 0.4), TIRE = M(0x24282e, 0.95),
      ACC = M(0x4fc3f7, 0.4, 0.3), ORANGE = M(0xe08a3c, 0.6),
      GREEN = M(0x66bb6a, 0.7), RED = M(0xd95f4e, 0.6),
      GLASS = M(0xbfe3ff, 0.15, 0.1, { transparent: true, opacity: 0.55 }),
      CREAM = M(0xd8c9a3, 0.8);

// shared prop schemas for flight-control binding (custom control mode)
const CTRL_PROP = {
  label: '操作軸', type: 'select', def: 'auto',
  options: {
    auto: '自動', throttle: 'スロットル', pitch: 'ピッチ', roll: 'ロール',
    yaw: 'ヨー', lift: 'リフト', strafeX: '左右移動', strafeZ: '前後移動',
    logic: '回路', off: 'オフ',
  },
};
const KEY_P = { label: '正キー(カスタム)', type: 'key', def: '' };
const KEY_N = { label: '負キー(カスタム)', type: 'key', def: '' };

// Each mesh is built in cell units then scaled by G at runtime (we bake scale into geometry via group.scale)
export const PARTS = {
  // ---------------- STRUCTURE ----------------
  wood_block: {
    name: '木ブロック', cat: '構造', desc: '基本の木製ブロック', color: '#a9743f',
    cells: [1, 1, 1], mass: 9, friction: 0.9, collider: 'box',
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(0.96, 0.96, 0.96, WOOD));
      g.add(box(0.98, 0.1, 0.98, WOOD_D, 0, 0.3, 0));
      return g;
    },
  },
  wood_beam: {
    name: '木梁', cat: '構造', desc: '長い木製梁 (3セル)', color: '#a9743f',
    cells: [3, 1, 1], mass: 24, friction: 0.9, collider: 'box',
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(2.9, 0.9, 0.9, WOOD));
      g.add(box(2.95, 0.12, 0.95, WOOD_D, 0, 0.28, 0));
      return g;
    },
  },
  metal_block: {
    name: '金属ブロック', cat: '構造', desc: '頑丈な金属ブロック', color: '#9aa8b8',
    cells: [1, 1, 1], mass: 30, friction: 0.7, collider: 'box',
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(0.94, 0.94, 0.94, METAL));
      g.add(box(0.96, 0.08, 0.96, METAL_D, 0, 0.32, 0));
      g.add(box(0.2, 0.2, 0.98, DARK, 0, -0.2, 0));
      return g;
    },
  },
  metal_beam: {
    name: '金属梁', cat: '構造', desc: '長い金属梁 (3セル)', color: '#9aa8b8',
    cells: [1, 1, 3], mass: 42, friction: 0.7, collider: 'box',
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(0.9, 0.9, 2.9, METAL));
      g.add(box(0.92, 0.7, 2.92, METAL_D, 0, 0, 0));
      return g;
    },
  },
  weight_block: {
    name: '錘ブロック', cat: '構造', desc: '非常に重いカウンターウェイト', color: '#4a4038',
    cells: [1, 1, 1], mass: 90, friction: 0.8, collider: 'box',
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(0.95, 0.95, 0.95, M(0x3d3630, 0.6, 0.6)));
      for (let i = 0; i < 3; i++) g.add(box(0.97, 0.1, 0.97, ORANGE, 0, -0.3 + i * 0.3, 0));
      return g;
    },
  },
  wood_panel: {
    name: '木パネル', cat: '構造', desc: '薄い木板 (2×0.5×2)', color: '#b98a4e',
    cells: [2, 0.5, 2], mass: 8, friction: 0.9, collider: 'box',
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(1.94, 0.44, 1.94, WOOD));
      g.add(box(1.96, 0.06, 1.96, WOOD_D, 0, 0.2, 0));
      return g;
    },
  },
  metal_panel: {
    name: '金属パネル', cat: '構造', desc: '薄い金属板 (2×0.5×2)', color: '#aeb9c6',
    cells: [2, 0.5, 2], mass: 18, friction: 0.7, collider: 'box',
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(1.94, 0.44, 1.94, METAL));
      g.add(box(1.96, 0.05, 1.96, METAL_D, 0, 0.2, 0));
      return g;
    },
  },
  glass_panel: {
    name: 'ガラスパネル', cat: '構造', desc: '軽く透明なパネル', color: '#bfe3ff',
    cells: [2, 0.5, 2], mass: 4, friction: 0.4, collider: 'box',
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(1.94, 0.44, 1.94, GLASS));
      g.add(box(1.96, 0.06, 1.96, METAL_D, 0, 0.21, 0));
      return g;
    },
  },

  // ---------------- WHEELS / MOBILITY ----------------
  wheel_s: {
    name: '小車輪', cat: '車輪', desc: '小型の回転車輪 (軸:左右)', color: '#5a4632',
    cells: [0.5, 1.6, 1.6], mass: 6, friction: 1.4, collider: 'wheel', wheelR: 0.8,
    mesh: () => {
      const g = new THREE.Group();
      const tire = cyl(0.78, 0.78, 0.5, TIRE, 0, 0, 0, 'x', 18);
      const rim = cyl(0.4, 0.4, 0.54, WOOD_D, 0, 0, 0, 'x', 12);
      const hub = cyl(0.12, 0.12, 0.6, METAL_D, 0, 0, 0, 'x', 8);
      g.add(tire, rim, hub);
      return g;
    },
  },
  wheel_l: {
    name: '大車輪', cat: '車輪', desc: '大型の回転車輪 (軸:左右)', color: '#4a3a28',
    cells: [0.6, 2.4, 2.4], mass: 16, friction: 1.4, collider: 'wheel', wheelR: 1.2,
    mesh: () => {
      const g = new THREE.Group();
      g.add(cyl(1.16, 1.16, 0.58, TIRE, 0, 0, 0, 'x', 20));
      g.add(cyl(0.62, 0.62, 0.62, WOOD_D, 0, 0, 0, 'x', 14));
      g.add(cyl(0.15, 0.15, 0.7, METAL_D, 0, 0, 0, 'x', 8));
      // spokes hint
      for (let i = 0; i < 4; i++) {
        const s = box(0.1, 2.0, 0.1, WOOD_D, 0, 0, 0);
        s.rotation.x = i * Math.PI / 4;
        g.add(s);
      }
      return g;
    },
  },
  drive_wheel_s: {
    name: '駆動車輪S', cat: '車輪', desc: 'モーター内蔵の駆動車輪', color: '#3e6a8a',
    cells: [0.5, 1.6, 1.6], mass: 9, friction: 1.5, collider: 'wheel', wheelR: 0.8,
    powered: true, power: 2.2, draw: 2,
    props: { dir: { label: '回転方向', type: 'dir' } },
    mesh: () => {
      const g = new THREE.Group();
      g.add(cyl(0.78, 0.78, 0.5, TIRE, 0, 0, 0, 'x', 18));
      g.add(cyl(0.42, 0.42, 0.54, METAL, 0, 0, 0, 'x', 12));
      g.add(cyl(0.14, 0.14, 0.62, ACC, 0, 0, 0, 'x', 8));
      return g;
    },
  },
  drive_wheel_l: {
    name: '駆動車輪L', cat: '車輪', desc: '大型の駆動車輪', color: '#35607c',
    cells: [0.6, 2.4, 2.4], mass: 22, friction: 1.5, collider: 'wheel', wheelR: 1.2,
    powered: true, power: 4.5, draw: 4,
    props: { dir: { label: '回転方向', type: 'dir' } },
    mesh: () => {
      const g = new THREE.Group();
      g.add(cyl(1.16, 1.16, 0.58, TIRE, 0, 0, 0, 'x', 20));
      g.add(cyl(0.64, 0.64, 0.62, METAL, 0, 0, 0, 'x', 14));
      g.add(cyl(0.16, 0.16, 0.72, ACC, 0, 0, 0, 'x', 8));
      for (let i = 0; i < 4; i++) { const s = box(0.12, 2.0, 0.12, METAL_D, 0, 0, 0); s.rotation.x = i * Math.PI / 4; g.add(s); }
      return g;
    },
  },
  actuator: {
    name: 'アクチュエーター', cat: '可動', desc: '回転するヒンジ付きジョイント', color: '#d08a4a',
    cells: [1, 1, 1], mass: 7, friction: 0.8, collider: 'box',
    powered: true, power: 1.6, draw: 1.5,
    jointAxis: true,
    props: { dir: { label: '回転方向', type: 'dir' }, speed: { label: '出力', type: 'range', min: 0.2, max: 3, step: 0.1, def: 1 } },
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(0.9, 0.9, 0.9, M(0x8a5a30, 0.7)));
      g.add(cyl(0.14, 0.14, 1.1, METAL_D, 0, 0, 0, 'x', 10)); // pin along X
      g.add(box(0.94, 0.14, 0.94, ACC, 0, 0.3, 0));
      g.add(box(0.94, 0.14, 0.94, ACC, 0, -0.3, 0));
      return g;
    },
  },
  hinge: {
    name: 'ヒンジ', cat: '可動', desc: '自由に回転するジョイント', color: '#7a8a9a',
    cells: [1, 1, 1], mass: 4, friction: 0.8, collider: 'box',
    jointAxis: true,
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(0.8, 0.8, 0.8, METAL_D));
      g.add(cyl(0.12, 0.12, 1.0, DARK, 0, 0, 0, 'x', 10));
      g.add(sph(0.16, ACC, 0.5, 0, 0));
      g.add(sph(0.16, ACC, -0.5, 0, 0));
      return g;
    },
  },

  slider: {
    name: 'リニアスライダー', cat: '可動', desc: '直線に摺動するリニアジョイント', color: '#c8843c',
    cells: [1, 1, 1], mass: 6, friction: 0.8, collider: 'box',
    powered: true, power: 2.5, draw: 2, jointAxis: true, prismatic: true,
    props: { dir: { label: '伸縮方向', type: 'dir' }, speed: { label: '出力', type: 'range', min: 0.2, max: 3, step: 0.1, def: 1 } },
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(0.9, 0.9, 0.9, M(0x9a6a34, 0.7)));           // housing
      g.add(cyl(0.2, 0.2, 1.1, METAL_D, 0, 0, 0, 'x', 10));  // rod along X
      g.add(box(0.3, 0.3, 0.3, ACC, 0.55, 0, 0));            // tip
      g.add(box(0.94, 0.12, 0.94, ACC, 0, 0.3, 0));
      return g;
    },
  },

  // ---------------- POWER / CONTROL ----------------
  battery_s: {
    name: 'バッテリーS', cat: '動力', desc: '小型バッテリー (容量100)', color: '#4a7a4a',
    cells: [1, 1, 1], mass: 10, friction: 0.8, collider: 'box', battery: 100,
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(0.9, 0.9, 0.9, GREEN));
      g.add(box(0.5, 0.2, 0.5, METAL_D, 0, 0.55, 0));
      g.add(cyl(0.08, 0.08, 0.3, METAL_D, 0.2, 0.7, 0, 'y', 8));
      g.add(cyl(0.08, 0.08, 0.2, RED, -0.15, 0.65, 0.1, 'y', 8));
      return g;
    },
  },
  battery_l: {
    name: 'バッテリーL', cat: '動力', desc: '大容量バッテリー (容量320)', color: '#3a6a3a',
    cells: [2, 1, 1], mass: 30, friction: 0.8, collider: 'box', battery: 320,
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(1.9, 0.9, 0.9, M(0x3d7a3d, 0.7)));
      g.add(box(0.5, 0.2, 0.5, METAL_D, -0.4, 0.55, 0));
      g.add(cyl(0.08, 0.08, 0.3, METAL_D, -0.4, 0.7, 0, 'y', 8));
      g.add(box(1.92, 0.12, 0.92, GREEN, 0, 0.2, 0));
      return g;
    },
  },
  seat: {
    name: '操縦席', cat: '制御', desc: 'プレイヤーが乗るシート (WASD操作)', color: '#8a4a5a',
    cells: [1, 1.5, 1], mass: 12, friction: 0.8, collider: 'box', seat: true,
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(0.9, 0.35, 0.9, DARK, 0, -0.5, 0));          // base
      g.add(box(0.85, 0.7, 0.8, M(0x7a3a4a, 0.7), 0, 0, -0.05)); // cushion
      g.add(box(0.85, 1.0, 0.25, M(0x7a3a4a, 0.7), 0, 0.2, -0.45)); // backrest (faces +Z)
      g.add(cyl(0.05, 0.05, 0.5, METAL_D, 0, -0.1, 0.45, 'y', 8)); // yoke post
      const torus = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.045, 8, 16), METAL_D);
      torus.position.set(0, 0.18, 0.5); torus.rotation.x = Math.PI / 2.4; torus.castShadow = true;
      g.add(torus);
      return g;
    },
  },
  propeller: {
    name: 'プロペラ', cat: '動力', desc: '前方(+Z)に推力を出す', color: '#c8b06a',
    cells: [1.4, 1.4, 0.4], mass: 5, friction: 0.5, collider: 'box',
    powered: true, power: 220, draw: 9, propeller: true,
    rotor: { axis: 'z', maxRpm: 3600 },
    props: {
      throttle: { label: '推力', type: 'range', min: 0, max: 1, step: 0.05, def: 1 },
      drive: { label: '駆動源', type: 'select', def: 'pilot', options: { pilot: '操縦士', shaft: 'シャフト' } },
      ctrl: CTRL_PROP, keyP: KEY_P, keyN: KEY_N,
    },
    mesh: () => {
      const g = new THREE.Group();
      g.add(cyl(0.16, 0.2, 0.5, METAL_D, 0, 0, 0, 'z', 10)); // hub axis Z
      const rotor = new THREE.Group(); rotor.name = 'rotor';
      const b1 = box(1.3, 0.28, 0.06, WOOD, 0, 0.55, 0);
      const b2 = box(1.3, 0.28, 0.06, WOOD, 0, -0.55, 0);
      const b3 = box(0.28, 1.3, 0.06, WOOD_D, 0.55, 0, 0);
      const b4 = box(0.28, 1.3, 0.06, WOOD_D, -0.55, 0, 0);
      [b1, b2, b3, b4].forEach(b => { b.rotation.z = b === b1 || b === b2 ? 0.35 : -0.35; rotor.add(b); });
      g.add(rotor);
      return g;
    },
  },
  lift_fan: {
    name: 'リフトファン', cat: '浮遊', desc: '上方(+Y)に推力を出すファン', color: '#7a9ac8',
    cells: [1.4, 0.4, 1.4], mass: 6, friction: 0.5, collider: 'box',
    powered: true, power: 300, draw: 12, liftFan: true, thrustY: true,
    rotor: { axis: 'y', maxRpm: 3200 },
    props: {
      throttle: { label: '推力', type: 'range', min: 0, max: 1, step: 0.05, def: 1 },
      ctrl: CTRL_PROP, keyP: KEY_P, keyN: KEY_N,
    },
    mesh: () => {
      const g = new THREE.Group();
      g.add(cyl(0.18, 0.22, 0.5, METAL_D, 0, 0, 0, 'y', 10)); // hub axis Y
      const rotor = new THREE.Group(); rotor.name = 'rotor';
      const b1 = box(1.3, 0.06, 0.3, WOOD, 0, 0.22, 0);
      const b2 = box(1.3, 0.06, 0.3, WOOD_D, 0, -0.22, 0);
      const b3 = box(0.3, 0.06, 1.3, WOOD, 0.22, 0, 0);
      const b4 = box(0.3, 0.06, 1.3, WOOD_D, -0.22, 0, 0);
      [b1, b2, b3, b4].forEach(b => { b.rotation.y = (b === b1 || b === b2) ? 0.3 : -0.3; rotor.add(b); });
      g.add(rotor);
      g.add(box(1.5, 0.08, 1.5, M(0x3a4a5a, 0.6), 0, -0.28, 0)); // guard ring base
      return g;
    },
  },
  pontoon: {
    name: 'ポンツーン', cat: '浮遊', desc: '水に浮く浮力体', color: '#3a6a8a',
    cells: [2, 0.5, 1], mass: 6, friction: 0.6, collider: 'box', buoyant: 2.2,
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(1.94, 0.44, 0.94, M(0x3a6a8a, 0.6)));
      g.add(box(1.96, 0.1, 0.96, ORANGE, 0, 0.18, 0));
      return g;
    },
  },
  balloon: {
    name: '気球', cat: '浮遊', desc: '受動的な浮力を持つ気球ユニット', color: '#d8a0b0',
    cells: [1.5, 1.5, 1.5], mass: 3, friction: 0.4, collider: 'box',
    lift: 260,
    mesh: () => {
      const g = new THREE.Group();
      const b = sph(0.72, M(0xd88aa0, 0.5)); b.scale.y = 1.15; g.add(b);
      g.add(box(0.5, 0.3, 0.5, METAL_D, 0, -0.8, 0));
      return g;
    },
  },

  // ---------------- STRUCTURE (extra) ----------------
  wood_frame: {
    name: '木フレーム', cat: '構造', desc: '骨組み状の木フレーム (1×2×1)', color: '#8a5a2e',
    cells: [1, 2, 1], mass: 11, friction: 0.85, collider: 'box',
    mesh: () => {
      const g = new THREE.Group();
      const pm = WOOD_D;
      g.add(box(0.14, 1.94, 0.14, pm, -0.44, 0, -0.44)); g.add(box(0.14, 1.94, 0.14, pm, 0.44, 0, -0.44));
      g.add(box(0.14, 1.94, 0.14, pm, -0.44, 0, 0.44)); g.add(box(0.14, 1.94, 0.14, pm, 0.44, 0, 0.44));
      g.add(box(0.96, 0.14, 0.14, pm, 0, 0.44, -0.44)); g.add(box(0.96, 0.14, 0.14, pm, 0, -0.44, -0.44));
      g.add(box(0.96, 0.14, 0.14, pm, 0, 0.44, 0.44)); g.add(box(0.96, 0.14, 0.14, pm, 0, -0.44, 0.44));
      g.add(box(0.9, 0.14, 0.14, WOOD, 0, 0.9, 0)); g.add(box(0.9, 0.14, 0.14, WOOD, 0, -0.9, 0));
      return g;
    },
  },
  metal_frame: {
    name: '金属フレーム', cat: '構造', desc: '骨組み状の金属フレーム (1×2×1)', color: '#6a7a8a',
    cells: [1, 2, 1], mass: 22, friction: 0.7, collider: 'box',
    mesh: () => {
      const g = new THREE.Group();
      const pm = METAL_D;
      g.add(box(0.12, 1.94, 0.12, pm, -0.44, 0, -0.44)); g.add(box(0.12, 1.94, 0.12, pm, 0.44, 0, -0.44));
      g.add(box(0.12, 1.94, 0.12, pm, -0.44, 0, 0.44)); g.add(box(0.12, 1.94, 0.12, pm, 0.44, 0, 0.44));
      g.add(box(0.96, 0.12, 0.12, pm, 0, 0.44, -0.44)); g.add(box(0.96, 0.12, 0.12, pm, 0, -0.44, -0.44));
      g.add(box(0.96, 0.12, 0.12, pm, 0, 0.44, 0.44)); g.add(box(0.96, 0.12, 0.12, pm, 0, -0.44, 0.44));
      g.add(box(0.9, 0.12, 0.12, METAL, 0, 0.9, 0)); g.add(box(0.9, 0.12, 0.12, METAL, 0, -0.9, 0));
      return g;
    },
  },
  deck_large: {
    name: '大型デッキ', cat: '構造', desc: '広い木製デッキ (4×0.5×4)', color: '#b98a4e',
    cells: [4, 0.5, 4], mass: 42, friction: 0.9, collider: 'box',
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(3.94, 0.44, 3.94, WOOD));
      for (let i = -1; i <= 1; i++) g.add(box(3.96, 0.06, 0.3, WOOD_D, 0, 0.22, i * 1.2));
      g.add(box(3.96, 0.3, 0.24, WOOD_D, 0, -0.1, -1.85)); g.add(box(3.96, 0.3, 0.24, WOOD_D, 0, -0.1, 1.85));
      return g;
    },
  },
  tower_block: {
    name: '塔ブロック', cat: '構造', desc: '背の高い木ブロック (1×3×1)', color: '#96602f',
    cells: [1, 3, 1], mass: 27, friction: 0.9, collider: 'box',
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(0.94, 2.94, 0.94, WOOD));
      g.add(box(0.96, 0.1, 0.96, WOOD_D, 0, 0.9, 0)); g.add(box(0.96, 0.1, 0.96, WOOD_D, 0, -0.9, 0));
      g.add(box(0.98, 0.14, 0.98, METAL_D, 0, 1.4, 0));
      return g;
    },
  },
  counterweight: {
    name: '大型錘', cat: '構造', desc: '超重量カウンターウェイト (2×2×2)', color: '#35302a',
    cells: [2, 2, 2], mass: 210, friction: 0.85, collider: 'box',
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(1.94, 1.94, 1.94, M(0x35302a, 0.55, 0.7)));
      g.add(box(1.96, 0.16, 1.96, ORANGE, 0, 0.6, 0)); g.add(box(1.96, 0.16, 1.96, ORANGE, 0, -0.6, 0));
      g.add(box(0.4, 0.4, 2.0, METAL_D, 0, 0, 0));
      return g;
    },
  },
  wood_beam_l: {
    name: '長大梁', cat: '構造', desc: '非常に長い木梁 (5×1×1)', color: '#8a5a2e',
    cells: [5, 1, 1], mass: 40, friction: 0.85, collider: 'box',
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(4.9, 0.9, 0.9, WOOD));
      g.add(box(4.95, 0.12, 0.95, WOOD_D, 0, 0.28, 0));
      return g;
    },
  },
  metal_beam_l: {
    name: '長大金属梁', cat: '構造', desc: '非常に長い金属梁 (1×1×5)', color: '#6a7a8a',
    cells: [1, 1, 5], mass: 72, friction: 0.7, collider: 'box',
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(0.9, 0.9, 4.9, METAL));
      g.add(box(0.92, 0.7, 4.92, METAL_D, 0, 0, 0));
      return g;
    },
  },
  wood_plank: {
    name: '木板', cat: '構造', desc: '薄い長板 (3×0.4×1)', color: '#c49a63',
    cells: [3, 0.4, 1], mass: 10, friction: 0.9, collider: 'box',
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(2.94, 0.36, 0.94, WOOD));
      g.add(box(2.96, 0.06, 0.96, WOOD_D, 0, 0.16, 0));
      return g;
    },
  },

  // ---------------- WHEELS (extra) ----------------
  wheel_xs: {
    name: '小径車輪', cat: '車輪', desc: '小径の回転車輪 (軸:左右)', color: '#6a5844',
    cells: [0.4, 1.2, 1.2], mass: 3, friction: 1.3, collider: 'wheel', wheelR: 0.6,
    mesh: () => {
      const g = new THREE.Group();
      g.add(cyl(0.56, 0.56, 0.38, TIRE, 0, 0, 0, 'x', 16));
      g.add(cyl(0.3, 0.3, 0.42, METAL_D, 0, 0, 0, 'x', 10));
      return g;
    },
  },
  drive_wheel_xs: {
    name: '駆動車輪XS', cat: '車輪', desc: '小型駆動車輪', color: '#3e6a8a',
    cells: [0.4, 1.2, 1.2], mass: 5, friction: 1.4, collider: 'wheel', wheelR: 0.6,
    powered: true, power: 1.6, draw: 1.5,
    props: { dir: { label: '回転方向', type: 'dir' } },
    mesh: () => {
      const g = new THREE.Group();
      g.add(cyl(0.56, 0.56, 0.38, TIRE, 0, 0, 0, 'x', 16));
      g.add(cyl(0.3, 0.3, 0.42, METAL, 0, 0, 0, 'x', 10));
      g.add(cyl(0.1, 0.1, 0.46, ACC, 0, 0, 0, 'x', 8));
      return g;
    },
  },
  drive_wheel_xl: {
    name: '駆動車輪XL', cat: '車輪', desc: '超大型駆動車輪', color: '#2e4a5c',
    cells: [0.7, 3, 3], mass: 32, friction: 1.5, collider: 'wheel', wheelR: 1.5,
    powered: true, power: 6.5, draw: 6,
    props: { dir: { label: '回転方向', type: 'dir' } },
    mesh: () => {
      const g = new THREE.Group();
      g.add(cyl(1.44, 1.44, 0.66, TIRE, 0, 0, 0, 'x', 22));
      g.add(cyl(0.78, 0.78, 0.7, METAL, 0, 0, 0, 'x', 14));
      g.add(cyl(0.18, 0.18, 0.8, ACC, 0, 0, 0, 'x', 8));
      for (let i = 0; i < 6; i++) { const s = box(0.14, 2.6, 0.14, METAL_D, 0, 0, 0); s.rotation.x = i * Math.PI / 6; g.add(s); }
      return g;
    },
  },

  // ---------------- MOVABLE (extra) ----------------
  hinge_l: {
    name: '大型ヒンジ', cat: '可動', desc: '頑丈な大型ヒンジ', color: '#5a6a7a',
    cells: [1.5, 1.5, 1.5], mass: 9, friction: 0.8, collider: 'box',
    jointAxis: true,
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(1.4, 1.4, 1.4, METAL_D));
      g.add(cyl(0.18, 0.18, 1.7, DARK, 0, 0, 0, 'x', 12));
      g.add(sph(0.22, ACC, 0.75, 0, 0)); g.add(sph(0.22, ACC, -0.75, 0, 0));
      return g;
    },
  },
  actuator_l: {
    name: '大型アクチュエーター', cat: '可動', desc: '高出力の回転アクチュエーター', color: '#b06a2e',
    cells: [1.5, 1.5, 1.5], mass: 14, friction: 0.8, collider: 'box',
    powered: true, power: 3.2, draw: 3, jointAxis: true,
    props: { dir: { label: '回転方向', type: 'dir' }, speed: { label: '出力', type: 'range', min: 0.2, max: 3, step: 0.1, def: 1 } },
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(1.3, 1.3, 1.3, M(0x8a4a24, 0.7)));
      g.add(cyl(0.2, 0.2, 1.6, METAL_D, 0, 0, 0, 'x', 12));
      g.add(box(1.36, 0.18, 1.36, ACC, 0, 0.45, 0));
      g.add(box(1.36, 0.18, 1.36, ACC, 0, -0.45, 0));
      return g;
    },
  },
  pivot: {
    name: '自在継手', cat: '可動', desc: 'あらゆる方向に回るボールジョイント', color: '#8a7a5a',
    cells: [1, 1, 1], mass: 5, friction: 0.8, collider: 'box',
    jointAxis: true, spherical: true,
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(0.85, 0.85, 0.85, M(0x6a5a42, 0.7)));
      g.add(sph(0.3, METAL_D, 0, 0, 0));
      g.add(cyl(0.1, 0.1, 1.0, DARK, 0, 0, 0, 'x', 8));
      return g;
    },
  },
  winch: {
    name: 'ウインチ', cat: '可動', desc: '小型のリニアウインチ', color: '#7a6a4a',
    cells: [1, 1, 1], mass: 7, friction: 0.8, collider: 'box',
    powered: true, power: 1.8, draw: 1.5, jointAxis: true, prismatic: true,
    props: { dir: { label: '巻取方向', type: 'dir' }, speed: { label: '出力', type: 'range', min: 0.2, max: 3, step: 0.1, def: 1 } },
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(0.9, 0.9, 0.9, M(0x6a5a3a, 0.75)));
      g.add(cyl(0.22, 0.22, 0.9, METAL_D, 0, 0, 0, 'x', 12));
      g.add(cyl(0.3, 0.3, 0.2, ORANGE, 0.35, 0, 0, 'x', 12));
      return g;
    },
  },

  // ---------------- POWER (extra) ----------------
  solar_panel: {
    name: 'ソーラーパネル', cat: '動力', desc: '発電してバッテリーを充電', color: '#2a4a6a',
    cells: [2, 0.3, 2], mass: 9, friction: 0.6, collider: 'box',
    solar: 1.6,
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(1.94, 0.24, 1.94, M(0x1c3a5a, 0.35, 0.6, { emissive: 0x0a2a4a, emissiveIntensity: 0.6 })));
      for (let i = -1; i <= 1; i++) {
        g.add(box(1.96, 0.26, 0.05, METAL_D, 0, 0, i * 0.62));
        g.add(box(0.05, 0.26, 1.96, METAL_D, i * 0.62, 0, 0));
      }
      return g;
    },
  },
  propeller_l: {
    name: '大型プロペラ', cat: '動力', desc: '大推力プロペラ', color: '#a8944a',
    cells: [2, 2, 0.5], mass: 9, friction: 0.5, collider: 'box',
    powered: true, power: 420, draw: 15, propeller: true,
    rotor: { axis: 'z', maxRpm: 2800 },
    props: {
      throttle: { label: '推力', type: 'range', min: 0, max: 1, step: 0.05, def: 1 },
      drive: { label: '駆動源', type: 'select', def: 'pilot', options: { pilot: '操縦士', shaft: 'シャフト' } },
      ctrl: CTRL_PROP, keyP: KEY_P, keyN: KEY_N,
    },
    mesh: () => {
      const g = new THREE.Group();
      g.add(cyl(0.2, 0.26, 0.6, METAL_D, 0, 0, 0, 'z', 12));
      const rotor = new THREE.Group(); rotor.name = 'rotor';
      const b1 = box(1.9, 0.4, 0.08, WOOD, 0, 0.8, 0); const b2 = box(1.9, 0.4, 0.08, WOOD_D, 0, -0.8, 0);
      const b3 = box(0.4, 1.9, 0.08, WOOD, 0.8, 0, 0); const b4 = box(0.4, 1.9, 0.08, WOOD_D, -0.8, 0, 0);
      [b1, b2, b3, b4].forEach(b => { b.rotation.z = (b === b1 || b === b2) ? 0.3 : -0.3; rotor.add(b); });
      g.add(rotor);
      return g;
    },
  },
  battery_xl: {
    name: 'バッテリーXL', cat: '動力', desc: '超大容量バッテリー (容量600)', color: '#2e5a2e',
    cells: [2, 1.5, 2], mass: 55, friction: 0.8, collider: 'box', battery: 600,
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(1.9, 1.4, 1.9, M(0x2e6a2e, 0.7)));
      g.add(box(0.5, 0.2, 0.5, METAL_D, -0.4, 0.85, 0));
      g.add(cyl(0.1, 0.1, 0.35, METAL_D, -0.4, 1.05, 0, 'y', 8));
      g.add(cyl(0.1, 0.1, 0.25, RED, 0.2, 1.0, 0.2, 'y', 8));
      g.add(box(1.92, 0.14, 1.92, GREEN, 0, 0.3, 0));
      return g;
    },
  },
  flywheel: {
    name: 'フライホイール', cat: '動力', desc: '回転エネルギーを蓄える重い輪', color: '#5a5a66',
    cells: [1.6, 1.6, 0.5], mass: 45, friction: 0.7, collider: 'box',
    jointAxis: true,
    mesh: () => {
      const g = new THREE.Group();
      g.add(cyl(0.75, 0.75, 0.45, M(0x4a4a55, 0.4, 0.8), 0, 0, 0, 'x', 20));
      g.add(cyl(0.2, 0.2, 0.55, METAL_D, 0, 0, 0, 'x', 10));
      for (let i = 0; i < 4; i++) { const s = box(0.08, 1.3, 0.08, METAL_D, 0, 0, 0); s.rotation.x = i * Math.PI / 4; g.add(s); }
      return g;
    },
  },

  // ---------------- CONTROL (extra) ----------------
  seat_sport: {
    name: 'スポーツシート', cat: '制御', desc: '軽量なレーシングシート', color: '#3a5a7a',
    cells: [1, 1.2, 1], mass: 8, friction: 0.8, collider: 'box', seat: true,
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(0.85, 0.3, 0.85, DARK, 0, -0.45, 0));
      g.add(box(0.8, 0.6, 0.75, M(0x3a5a7a, 0.7), 0, 0, -0.05));
      g.add(box(0.8, 0.9, 0.22, M(0x3a5a7a, 0.7), 0, 0.15, -0.42));
      g.add(cyl(0.05, 0.05, 0.45, METAL_D, 0, -0.05, 0.42, 'y', 8));
      const torus = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.04, 8, 16), METAL_D);
      torus.position.set(0, 0.15, 0.47); torus.rotation.x = Math.PI / 2.4; torus.castShadow = true;
      g.add(torus);
      return g;
    },
  },
  seat_passenger: {
    name: '助手席', cat: '制御', desc: '乗員用シート (装飾/重量調整)', color: '#6a5a7a',
    cells: [1, 1.2, 1], mass: 8, friction: 0.8, collider: 'box', seat: true, passiveSeat: true,
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(0.85, 0.3, 0.85, DARK, 0, -0.45, 0));
      g.add(box(0.8, 0.6, 0.75, M(0x6a5a7a, 0.7), 0, 0, -0.05));
      g.add(box(0.8, 0.9, 0.22, M(0x6a5a7a, 0.7), 0, 0.15, -0.42));
      return g;
    },
  },

  // ---------------- FLOAT (extra) ----------------
  pontoon_l: {
    name: '大型ポンツーン', cat: '浮遊', desc: '大きな浮力体', color: '#2e5a7a',
    cells: [3, 0.5, 1.5], mass: 12, friction: 0.6, collider: 'box', buoyant: 3.4,
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(2.94, 0.44, 1.44, M(0x2e5a7a, 0.6)));
      g.add(box(2.96, 0.1, 1.46, ORANGE, 0, 0.18, 0));
      g.add(box(0.3, 0.3, 0.3, METAL_D, -1.2, 0.3, 0)); g.add(box(0.3, 0.3, 0.3, METAL_D, 1.2, 0.3, 0));
      return g;
    },
  },
  pontoon_s: {
    name: '小ポンツーン', cat: '浮遊', desc: '小型の浮力体', color: '#4a7a9a',
    cells: [1.5, 0.4, 0.8], mass: 4, friction: 0.6, collider: 'box', buoyant: 1.7,
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(1.44, 0.36, 0.74, M(0x4a7a9a, 0.6)));
      g.add(box(1.46, 0.08, 0.76, ORANGE, 0, 0.15, 0));
      return g;
    },
  },
  buoy_ball: {
    name: '浮き玉', cat: '浮遊', desc: '球形の浮力ユニット', color: '#d88a4a',
    cells: [1.2, 1.2, 1.2], mass: 5, friction: 0.7, collider: 'box', buoyant: 3.0,
    mesh: () => {
      const g = new THREE.Group();
      g.add(sph(0.58, M(0xd88a4a, 0.55)));
      g.add(box(1.2, 0.14, 1.2, ORANGE, 0, 0, 0));
      g.add(cyl(0.06, 0.06, 0.8, METAL_D, 0, 0.7, 0, 'y', 8));
      return g;
    },
  },
  balloon_l: {
    name: '大型気球', cat: '浮遊', desc: '強力な浮力を持つ大型気球', color: '#c890a8',
    cells: [2, 2, 2], mass: 6, friction: 0.4, collider: 'box',
    lift: 620,
    mesh: () => {
      const g = new THREE.Group();
      const b = sph(0.95, M(0xd88aa0, 0.5)); b.scale.y = 1.15; g.add(b);
      g.add(box(0.6, 0.36, 0.6, METAL_D, 0, -1.05, 0));
      g.add(box(0.62, 0.14, 0.62, ORANGE, 0, -0.9, 0));
      return g;
    },
  },
  life_ring: {
    name: '浮き輪', cat: '浮遊', desc: '軽い救命浮き輪', color: '#e07840',
    cells: [1.2, 1.2, 0.5], mass: 3, friction: 0.7, collider: 'box', buoyant: 1.2,
    mesh: () => {
      const g = new THREE.Group();
      const t = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.18, 10, 20), M(0xe07840, 0.6));
      t.rotation.x = Math.PI / 2; t.castShadow = true; g.add(t);
      return g;
    },
  },

  // ---------------- CARGO ----------------
  cargo_box: {
    name: '貨物箱', cat: '運搬', desc: '運べる木箱 (1×1×1)', color: '#b08050',
    cells: [1, 1, 1], mass: 22, friction: 0.85, collider: 'box', cargo: true,
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(0.94, 0.94, 0.94, M(0xb08050, 0.85)));
      g.add(box(0.96, 0.1, 0.96, WOOD_D, 0, 0, 0));
      g.add(box(0.1, 0.96, 0.1, METAL_D, 0.4, 0, 0.4)); g.add(box(0.1, 0.96, 0.1, METAL_D, -0.4, 0, -0.4));
      return g;
    },
  },
  crate_xl: {
    name: '大型貨物', cat: '運搬', desc: '重い大型貨物 (2×2×2)', color: '#8a6a42',
    cells: [2, 2, 2], mass: 65, friction: 0.85, collider: 'box', cargo: true,
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(1.94, 1.94, 1.94, M(0x8a6a42, 0.85)));
      g.add(box(1.96, 0.14, 1.96, WOOD_D, 0, 0, 0));
      for (const sx of [-0.7, 0.7]) for (const sz of [-0.7, 0.7]) g.add(box(0.12, 1.96, 0.12, METAL_D, sx, 0, sz));
      return g;
    },
  },
  cargo_barrel: {
    name: 'ドラム缶', cat: '運搬', desc: '円筒のドラム缶', color: '#4a7a9a',
    cells: [1, 1.4, 1], mass: 16, friction: 0.7, collider: 'box', cargo: true,
    mesh: () => {
      const g = new THREE.Group();
      g.add(cyl(0.46, 0.46, 1.3, M(0x4a7a9a, 0.5, 0.5), 0, 0, 0, 'y', 16));
      g.add(cyl(0.48, 0.48, 0.1, METAL_D, 0, 0.5, 0, 'y', 16));
      g.add(cyl(0.48, 0.48, 0.1, METAL_D, 0, -0.5, 0, 'y', 16));
      g.add(box(0.9, 0.16, 0.1, ORANGE, 0, 0.2, 0.44));
      return g;
    },
  },
  pipe_segment: {
    name: 'パイプ', cat: '運搬', desc: '運搬用の長いパイプ (2×0.8×0.8)', color: '#6a7a86',
    cells: [2, 0.8, 0.8], mass: 14, friction: 0.7, collider: 'box', cargo: true,
    mesh: () => {
      const g = new THREE.Group();
      g.add(cyl(0.36, 0.36, 1.9, M(0x6a7a86, 0.45, 0.7), 0, 0, 0, 'x', 14));
      g.add(cyl(0.38, 0.38, 0.1, METAL_D, -0.9, 0, 0, 'x', 14)); g.add(cyl(0.38, 0.38, 0.1, METAL_D, 0.9, 0, 0, 'x', 14));
      return g;
    },
  },
  fuel_tank: {
    name: '燃料タンク', cat: '運搬', desc: '燃料を運ぶタンク', color: '#8a4a3a',
    cells: [1.4, 1.6, 1.4], mass: 28, friction: 0.75, collider: 'box', cargo: true,
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(1.3, 1.4, 1.3, M(0x8a4a3a, 0.6, 0.4)));
      g.add(cyl(0.12, 0.12, 0.5, METAL_D, 0, 0.9, 0, 'y', 8));
      g.add(box(1.32, 0.14, 1.32, METAL_D, 0, 0.3, 0));
      return g;
    },
  },

  // ---------------- SENSORS / MISC ----------------
  beacon: {
    name: 'ビーコン', cat: 'センサー', desc: '光る目印ライト', color: '#ffb020',
    cells: [0.5, 1.2, 0.5], mass: 3, friction: 0.7, collider: 'box',
    light: 0xffb040,
    mesh: () => {
      const g = new THREE.Group();
      g.add(cyl(0.08, 0.1, 0.8, METAL_D, 0, -0.2, 0, 'y', 8));
      const lamp = sph(0.26, M(0xffb040, 0.3, 0, { emissive: 0xffa020, emissiveIntensity: 1.6 }));
      lamp.position.y = 0.45; g.add(lamp);
      g.add(cyl(0.3, 0.34, 0.12, METAL_D, 0, 0.28, 0, 'y', 10));
      return g;
    },
  },
  sensor_mast: {
    name: 'センサーマスト', cat: 'センサー', desc: '機体の状態を示すマスト', color: '#7a8a96',
    cells: [0.4, 2, 0.4], mass: 4, friction: 0.7, collider: 'box',
    mesh: () => {
      const g = new THREE.Group();
      g.add(cyl(0.1, 0.14, 1.9, METAL_D, 0, 0, 0, 'y', 8));
      g.add(sph(0.18, M(0x66bb6a, 0.3, 0, { emissive: 0x33aa44, emissiveIntensity: 1.2 }), 0, 1.0, 0));
      g.add(box(0.5, 0.08, 0.5, METAL_D, 0, 0.6, 0));
      return g;
    },
  },
  spot_lamp: {
    name: 'スポットライト', cat: 'センサー', desc: '前方を照らすライト', color: '#c8c8d0',
    cells: [0.8, 0.8, 1.2], mass: 6, friction: 0.7, collider: 'box',
    light: 0xfff2cc,
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(0.7, 0.7, 0.5, METAL_D, 0, 0, -0.3));
      const lens = cyl(0.3, 0.34, 0.2, M(0xfff2cc, 0.2, 0, { emissive: 0xffedb8, emissiveIntensity: 1.4 }), 0, 0, 0.45, 'z', 12);
      g.add(lens);
      g.add(box(0.74, 0.12, 0.54, ORANGE, 0, 0.3, -0.28));
      return g;
    },
  },

  // ---------------- FLIGHT: HOVER ----------------
  lift_fan_s: {
    name: '小型リフトファン', cat: '浮遊', desc: '小型のリフトファン', color: '#6a8ab8',
    cells: [1, 0.3, 1], mass: 4, friction: 0.5, collider: 'box',
    powered: true, power: 150, draw: 6, liftFan: true, thrustY: true,
    rotor: { axis: 'y', maxRpm: 3500 },
    props: { throttle: { label: '推力', type: 'range', min: 0, max: 1, step: 0.05, def: 1 }, ctrl: CTRL_PROP, keyP: KEY_P, keyN: KEY_N },
    mesh: () => {
      const g = new THREE.Group();
      g.add(cyl(0.14, 0.18, 0.4, METAL_D, 0, 0, 0, 'y', 10));
      const rotor = new THREE.Group(); rotor.name = 'rotor';
      const b1 = box(0.9, 0.05, 0.22, WOOD, 0, 0.16, 0), b2 = box(0.9, 0.05, 0.22, WOOD_D, 0, -0.16, 0);
      const b3 = box(0.22, 0.05, 0.9, WOOD, 0.16, 0, 0), b4 = box(0.22, 0.05, 0.9, WOOD_D, -0.16, 0, 0);
      [b1, b2, b3, b4].forEach(b => { b.rotation.y = (b === b1 || b === b2) ? 0.3 : -0.3; rotor.add(b); });
      g.add(rotor);
      g.add(box(1.1, 0.06, 1.1, M(0x3a4a5a, 0.6), 0, -0.22, 0));
      return g;
    },
  },
  lift_fan_l: {
    name: '高性能リフトファン', cat: '浮遊', desc: '大推力のリフトファン', color: '#5a7ac8',
    cells: [1.8, 0.5, 1.8], mass: 10, friction: 0.5, collider: 'box',
    powered: true, power: 560, draw: 20, liftFan: true, thrustY: true,
    rotor: { axis: 'y', maxRpm: 2600 },
    props: { throttle: { label: '推力', type: 'range', min: 0, max: 1, step: 0.05, def: 1 }, ctrl: CTRL_PROP, keyP: KEY_P, keyN: KEY_N },
    mesh: () => {
      const g = new THREE.Group();
      g.add(cyl(0.2, 0.26, 0.55, METAL_D, 0, 0, 0, 'y', 12));
      const rotor = new THREE.Group(); rotor.name = 'rotor';
      const b1 = box(1.7, 0.07, 0.4, WOOD, 0, 0.26, 0), b2 = box(1.7, 0.07, 0.4, WOOD_D, 0, -0.26, 0);
      const b3 = box(0.4, 0.07, 1.7, WOOD, 0.26, 0, 0), b4 = box(0.4, 0.07, 1.7, WOOD_D, -0.26, 0, 0);
      [b1, b2, b3, b4].forEach(b => { b.rotation.y = (b === b1 || b === b2) ? 0.3 : -0.3; rotor.add(b); });
      g.add(rotor);
      g.add(box(1.9, 0.09, 1.9, M(0x3a4a5a, 0.6), 0, -0.32, 0));
      return g;
    },
  },
  h_thruster: {
    name: '水平スラスター', cat: '浮遊', desc: '機体前方(+Z)に水平推力', color: '#4a9ac8',
    cells: [1.2, 0.5, 0.5], mass: 5, friction: 0.5, collider: 'box',
    powered: true, power: 220, draw: 8, thruster: true, thrusterAxis: 'z',
    props: { throttle: { label: '推力', type: 'range', min: 0, max: 1, step: 0.05, def: 1 }, ctrl: CTRL_PROP, keyP: KEY_P, keyN: KEY_N },
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(1.0, 0.44, 0.44, M(0x4a7a9a, 0.55, 0.5)));
      const noz = cyl(0.24, 0.3, 0.3, METAL_D, 0, 0, 0.6, 'z', 12); g.add(noz);
      g.add(box(1.04, 0.1, 0.48, ACC, 0, 0.22, 0));
      return g;
    },
  },
  yaw_thruster: {
    name: 'ヨースラスター', cat: '浮遊', desc: '左右に噴射して機体を回転', color: '#c87a4a',
    cells: [0.5, 0.5, 1.2], mass: 4, friction: 0.5, collider: 'box',
    powered: true, power: 140, draw: 5, thruster: true, thrusterAxis: 'x', yawThruster: true,
    props: { throttle: { label: '推力', type: 'range', min: 0, max: 1, step: 0.05, def: 1 }, ctrl: CTRL_PROP, keyP: KEY_P, keyN: KEY_N },
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(0.44, 0.44, 1.0, M(0x9a5a34, 0.55, 0.5)));
      g.add(cyl(0.22, 0.28, 0.28, METAL_D, 0.55, 0, 0, 'x', 12));
      g.add(cyl(0.22, 0.28, 0.28, METAL_D, -0.55, 0, 0, 'x', 12));
      g.add(box(0.1, 0.48, 0.5, ACC, 0, 0.24, 0));
      return g;
    },
  },
  swivel_fan: {
    name: 'スイベルファン', cat: '浮遊', desc: '傾斜角を調整できるリフトファン', color: '#7ab8c8',
    cells: [1.6, 0.5, 1.6], mass: 8, friction: 0.5, collider: 'box',
    powered: true, power: 340, draw: 13, liftFan: true, thrustY: true,
    rotor: { axis: 'y', maxRpm: 3000 },
    props: {
      throttle: { label: '推力', type: 'range', min: 0, max: 1, step: 0.05, def: 1 },
      tilt: { label: '傾斜角', type: 'range', min: -60, max: 60, step: 5, def: 0 },
      ctrl: CTRL_PROP, keyP: KEY_P, keyN: KEY_N,
    },
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(1.5, 0.4, 1.5, M(0x4a7a8a, 0.55, 0.5)));
      g.add(cyl(0.18, 0.22, 0.5, METAL_D, 0, 0.4, 0, 'y', 10));
      const rotor = new THREE.Group(); rotor.name = 'rotor';
      const b1 = box(1.4, 0.06, 0.32, WOOD, 0, 0.62, 0), b2 = box(1.4, 0.06, 0.32, WOOD_D, 0, 0.18, 0);
      const b3 = box(0.32, 0.06, 1.4, WOOD, 0.62, 0, 0.4), b4 = box(0.32, 0.06, 1.4, WOOD_D, 0.18, 0, 0.4);
      [b1, b2, b3, b4].forEach(b => { b.rotation.y = (b === b1 || b === b2) ? 0.3 : -0.3; rotor.add(b); });
      g.add(rotor);
      return g;
    },
  },

  // ---------------- FLIGHT: AIRCRAFT ----------------
  wing_s: {
    name: '小型翼', cat: '動力', desc: '揚力を生む小型の翼', color: '#8a9ab0',
    cells: [3, 0.3, 1.2], mass: 10, friction: 0.6, collider: 'box',
    wing: { area: 3.6, cl: 1.1 },
    mesh: () => {
      const g = new THREE.Group();
      const w = box(2.94, 0.24, 1.14, M(0x9aa8b8, 0.5, 0.5));
      g.add(w);
      g.add(box(2.96, 0.08, 0.2, METAL_D, 0, 0, 0.5));
      g.add(box(2.96, 0.08, 0.2, METAL_D, 0, 0, -0.5));
      g.add(box(0.3, 0.3, 1.16, ORANGE, -1.2, 0, 0)); g.add(box(0.3, 0.3, 1.16, ORANGE, 1.2, 0, 0));
      return g;
    },
  },
  wing_l: {
    name: '大型翼', cat: '動力', desc: '揚力を生む大型の翼', color: '#7a8aa8',
    cells: [5, 0.3, 1.6], mass: 20, friction: 0.6, collider: 'box',
    wing: { area: 8, cl: 1.2 },
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(4.94, 0.26, 1.54, M(0x8a9ab0, 0.5, 0.5)));
      g.add(box(4.96, 0.1, 0.24, METAL_D, 0, 0, 0.66));
      g.add(box(4.96, 0.1, 0.24, METAL_D, 0, 0, -0.66));
      for (const sx of [-2.2, 0, 2.2]) g.add(box(0.34, 0.32, 1.58, ORANGE, sx, 0, 0));
      return g;
    },
  },
  aileron: {
    name: 'エルロン', cat: '動力', desc: 'ロールを制御する可動翼', color: '#d08a4a',
    cells: [1.6, 0.25, 0.6], mass: 3, friction: 0.6, collider: 'box',
    controlSurface: 'roll', surfaceArea: 1.2,
    props: { deflection: { label: '舵角', type: 'range', min: 0.2, max: 1.5, step: 0.05, def: 1 }, ctrl: CTRL_PROP, keyP: KEY_P, keyN: KEY_N },
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(1.54, 0.2, 0.54, M(0xc8803c, 0.55, 0.4)));
      g.add(box(1.56, 0.06, 0.1, METAL_D, 0, 0, 0.24));
      g.add(cyl(0.05, 0.05, 0.6, METAL_D, 0, 0, -0.3, 'x', 8));
      return g;
    },
  },
  elevator: {
    name: 'エレベーター', cat: '動力', desc: 'ピッチを制御する可動翼', color: '#d0a04a',
    cells: [1.6, 0.25, 0.6], mass: 3, friction: 0.6, collider: 'box',
    controlSurface: 'pitch', surfaceArea: 1.2,
    props: { deflection: { label: '舵角', type: 'range', min: 0.2, max: 1.5, step: 0.05, def: 1 }, ctrl: CTRL_PROP, keyP: KEY_P, keyN: KEY_N },
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(1.54, 0.2, 0.54, M(0xc8a03c, 0.55, 0.4)));
      g.add(box(1.56, 0.06, 0.1, METAL_D, 0, 0, 0.24));
      g.add(cyl(0.05, 0.05, 0.6, METAL_D, 0, 0, -0.3, 'x', 8));
      return g;
    },
  },
  rudder: {
    name: 'ラダー', cat: '動力', desc: 'ヨーを制御する垂直尾翼', color: '#b87a8a',
    cells: [0.4, 1.6, 1.0], mass: 3, friction: 0.6, collider: 'box',
    controlSurface: 'yaw', surfaceArea: 1.0,
    props: { deflection: { label: '舵角', type: 'range', min: 0.2, max: 1.5, step: 0.05, def: 1 }, ctrl: CTRL_PROP, keyP: KEY_P, keyN: KEY_N },
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(0.2, 1.5, 0.9, M(0xa86a7a, 0.6, 0.4)));
      g.add(cyl(0.05, 0.05, 1.0, METAL_D, 0, 1.0, 0, 'y', 8));
      g.add(box(0.24, 0.3, 0.94, ORANGE, 0, -0.6, 0));
      return g;
    },
  },

  // ---------------- FLIGHT: AIRSHIP ----------------
  ballast: {
    name: 'バラスト', cat: '浮遊', desc: '重りで浮力を相殺する錘', color: '#5a5248',
    cells: [1, 1, 1], mass: 60, friction: 0.85, collider: 'box', ballast: 55,
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(0.95, 0.95, 0.95, M(0x4a443c, 0.6, 0.7)));
      g.add(box(0.97, 0.14, 0.97, M(0x6a8aa8, 0.5, 0.4), 0, 0.2, 0));
      return g;
    },
  },
  gas_vent: {
    name: 'ガスベント', cat: '浮遊', desc: 'キーを押している間ガスを放出(降下)', color: '#8ab8d8',
    cells: [0.8, 0.8, 0.8], mass: 4, friction: 0.7, collider: 'box',
    powered: true, power: 1, draw: 1, vent: true,
    props: { ctrl: CTRL_PROP, keyP: KEY_P, keyN: KEY_N },
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(0.7, 0.7, 0.7, M(0x5a8aa8, 0.55, 0.4)));
      g.add(cyl(0.12, 0.16, 0.5, METAL_D, 0, 0.55, 0, 'y', 10));
      g.add(box(0.72, 0.1, 0.72, ACC, 0, 0.1, 0));
      return g;
    },
  },
  balloon_s: {
    name: '小型気球', cat: '浮遊', desc: '小型の浮力気球', color: '#e0a0b8',
    cells: [1.2, 1.2, 1.2], mass: 2, friction: 0.4, collider: 'box',
    lift: 160,
    mesh: () => {
      const g = new THREE.Group();
      const b = sph(0.55, M(0xe08aa8, 0.5)); b.scale.y = 1.15; g.add(b);
      g.add(box(0.4, 0.24, 0.4, METAL_D, 0, -0.62, 0));
      return g;
    },
  },

  // ---------------- FLIGHT: CONTROL ----------------
  fc_unit: {
    name: 'フライトコントローラー', cat: '制御', desc: '姿勢安定・高度維持・空中停止を有効化', color: '#4a8ac8',
    cells: [0.7, 0.5, 0.7], mass: 3, friction: 0.7, collider: 'box',
    flightController: true,
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(0.6, 0.4, 0.6, M(0x3a6aa8, 0.5, 0.5)));
      g.add(box(0.62, 0.1, 0.62, ACC, 0, 0.2, 0));
      g.add(sph(0.08, M(0x66bb6a, 0.3, 0, { emissive: 0x33cc55, emissiveIntensity: 1.4 }), 0, 0.28, 0));
      for (let i = 0; i < 4; i++) g.add(box(0.1, 0.12, 0.1, METAL_D, (i % 2 ? 0.25 : -0.25), -0.26, (i < 2 ? 0.25 : -0.25)));
      return g;
    },
  },
  alt_hold_unit: {
    name: '高度維持コンピューター', cat: '制御', desc: '高度維持(Hキー)を有効化', color: '#8ac84a',
    cells: [0.7, 0.5, 0.7], mass: 3, friction: 0.7, collider: 'box',
    altHold: true,
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(0.6, 0.4, 0.6, M(0x5a8a3a, 0.5, 0.5)));
      g.add(box(0.62, 0.08, 0.62, METAL_D, 0, 0.2, 0));
      g.add(box(0.4, 0.16, 0.05, M(0x222831, 0.3, 0, { emissive: 0x33dd66, emissiveIntensity: 0.9 }), 0, 0.05, 0.31));
      return g;
    },
  },

  // ---------------- POWER TRANSMISSION ----------------
  // shaft/gear are passive rotors: they spin when physically coupled
  // (touching) to a driven rotor — motor -> shaft -> propeller works.
  shaft: {
    name: 'シャフト', cat: '動力', desc: '回転を伝達する軸 (軸:ローカルX)', color: '#8a7a5a',
    cells: [2.2, 0.45, 0.45], mass: 8, friction: 0.7, collider: 'box',
    passive: true,
    rotor: { axis: 'x', maxRpm: 6000 },
    mesh: () => {
      const g = new THREE.Group();
      const rotor = new THREE.Group(); rotor.name = 'rotor';
      rotor.add(cyl(0.14, 0.14, 2.1, METAL, 0, 0, 0, 'x', 10));
      for (const sx of [-0.8, 0, 0.8]) rotor.add(cyl(0.2, 0.2, 0.12, METAL_D, sx, 0, 0, 'x', 10));
      g.add(rotor);
      g.add(cyl(0.08, 0.08, 2.3, METAL_D, 0, 0, 0, 'x', 8));
      return g;
    },
  },
  gear_s: {
    name: '小ギア', cat: '動力', desc: '回転を減速伝達する歯車 (軸:ローカルX)', color: '#9a8a4a',
    cells: [1.2, 1.2, 0.4], mass: 6, friction: 0.7, collider: 'box',
    passive: true,
    rotor: { axis: 'x', maxRpm: 4000, gear: true, teeth: 12 },
    mesh: () => {
      const g = new THREE.Group();
      const rotor = new THREE.Group(); rotor.name = 'rotor';
      rotor.add(cyl(0.5, 0.5, 0.3, M(0xb08a3a, 0.5, 0.7), 0, 0, 0, 'x', 18));
      for (let i = 0; i < 12; i++) {
        const a = i / 12 * Math.PI * 2;
        const t = box(0.12, 0.12, 0.3, M(0xb08a3a, 0.5, 0.7), 0, Math.cos(a) * 0.55, Math.sin(a) * 0.55);
        t.rotation.x = a; rotor.add(t);
      }
      g.add(rotor);
      return g;
    },
  },
  gear_l: {
    name: '大ギア', cat: '動力', desc: '大減速比の歯車 (軸:ローカルX)', color: '#8a7a3a',
    cells: [1.8, 1.8, 0.4], mass: 14, friction: 0.7, collider: 'box',
    passive: true,
    rotor: { axis: 'x', maxRpm: 2500, gear: true, teeth: 24 },
    mesh: () => {
      const g = new THREE.Group();
      const rotor = new THREE.Group(); rotor.name = 'rotor';
      rotor.add(cyl(0.8, 0.8, 0.34, M(0xa07a30, 0.5, 0.7), 0, 0, 0, 'x', 22));
      for (let i = 0; i < 24; i++) {
        const a = i / 24 * Math.PI * 2;
        const t = box(0.12, 0.12, 0.34, M(0xa07a30, 0.5, 0.7), 0, Math.cos(a) * 0.88, Math.sin(a) * 0.88);
        t.rotation.x = a; rotor.add(t);
      }
      g.add(rotor);
      return g;
    },
  },

  // ---------------- SUSPENSION / STEERING ----------------
  shock_absorber: {
    name: 'ショックアブソーバー', cat: '可動', desc: 'ばね+ダンパーの直動サスペンション (軸:ローカルX)', color: '#4a7a5a',
    cells: [1.6, 0.5, 0.5], mass: 5, friction: 0.7, collider: 'box',
    jointAxis: true, prismatic: true,
    suspension: { k: 320, c: 30 },
    props: {
      stiffness: { label: 'ばね剛性', type: 'range', min: 50, max: 1200, step: 10, def: 320 },
      damping: { label: '減衰', type: 'range', min: 0, max: 120, step: 1, def: 30 },
      preload: { label: 'プリロード', type: 'range', min: -0.3, max: 0.3, step: 0.02, def: 0 },
    },
    mesh: () => {
      const g = new THREE.Group();
      g.add(cyl(0.14, 0.14, 1.5, METAL_D, 0, 0, 0, 'x', 10));
      // spring: helix of torus segments approximated by stacked rings
      for (let i = 0; i < 7; i++) {
        const t = new THREE.Mesh(new THREE.TorusGeometry(0.2, 0.035, 6, 12), M(0x66bb6a, 0.5, 0.6));
        t.rotation.y = Math.PI / 2; t.position.x = -0.6 + i * 0.2; g.add(t);
      }
      g.add(cyl(0.1, 0.1, 0.3, METAL, -0.85, 0, 0, 'x', 8));
      g.add(cyl(0.1, 0.1, 0.3, METAL, 0.85, 0, 0, 'x', 8));
      return g;
    },
  },
  steering_servo: {
    name: 'ステアリングサーボ', cat: '可動', desc: '近くの車輪を左右に操舵する', color: '#8a6ac8',
    cells: [0.8, 0.6, 0.8], mass: 6, friction: 0.7, collider: 'box',
    powered: true, power: 1.2, draw: 1.2, steering: true,
    props: { dir: { label: '方向', type: 'dir' }, maxAngle: { label: '最大角(度)', type: 'range', min: 10, max: 60, step: 5, def: 35 } },
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(0.7, 0.5, 0.7, M(0x5a4a8a, 0.5, 0.6)));
      const arm = box(0.08, 0.5, 0.08, METAL_D, 0.3, 0.2, 0); g.add(arm);
      g.add(cyl(0.16, 0.16, 0.2, METAL_D, 0, 0.32, 0, 'y', 10));
      g.add(box(0.72, 0.08, 0.72, ACC, 0, 0.24, 0));
      return g;
    },
  },

  // ---------------- ROTARY MOTORS ----------------
  // rotorMotor: applies reaction torque to its own body around rotor.axis
  // and spins the rotor visual at the commanded RPM fraction.
  rotary_motor_s: {
    name: '小型ロータリーモーター', cat: '動力', desc: '回転トルクを発生するモーター', color: '#7a8a9a',
    cells: [0.8, 0.8, 0.8], mass: 6, friction: 0.7, collider: 'box',
    powered: true, power: 3, draw: 3, rotorMotor: true,
    rotor: { axis: 'x', maxRpm: 6000 },
    props: {
      rpm: { label: '回転指令(-1〜1)', type: 'range', min: -1, max: 1, step: 0.05, def: 0 },
      dir: { label: '方向', type: 'dir' },
    },
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(0.7, 0.7, 0.7, M(0x4a5a6a, 0.5, 0.7)));
      const rotor = new THREE.Group(); rotor.name = 'rotor';
      rotor.add(cyl(0.3, 0.3, 0.1, METAL_D, 0, 0, 0, 'x', 16));
      for (let i = 0; i < 3; i++) { const s = box(0.55, 0.08, 0.08, METAL, 0, 0, 0); s.rotation.x = i * Math.PI / 3; rotor.add(s); }
      g.add(rotor);
      g.add(cyl(0.12, 0.12, 0.9, METAL_D, 0, 0, 0, 'x', 8));
      return g;
    },
  },
  rotary_motor_l: {
    name: '大型ロータリーモーター', cat: '動力', desc: '高トルクのロータリーモーター', color: '#6a7a8a',
    cells: [1.2, 1.2, 1.2], mass: 18, friction: 0.7, collider: 'box',
    powered: true, power: 8, draw: 7, rotorMotor: true,
    rotor: { axis: 'x', maxRpm: 3500 },
    props: {
      rpm: { label: '回転指令(-1〜1)', type: 'range', min: -1, max: 1, step: 0.05, def: 0 },
      dir: { label: '方向', type: 'dir' },
    },
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(1.05, 1.05, 1.05, M(0x3e4e5e, 0.5, 0.75)));
      const rotor = new THREE.Group(); rotor.name = 'rotor';
      rotor.add(cyl(0.45, 0.45, 0.14, METAL_D, 0, 0, 0, 'x', 18));
      for (let i = 0; i < 4; i++) { const s = box(0.85, 0.1, 0.1, METAL, 0, 0, 0); s.rotation.x = i * Math.PI / 4; rotor.add(s); }
      g.add(rotor);
      g.add(cyl(0.16, 0.16, 1.3, METAL_D, 0, 0, 0, 'x', 8));
      return g;
    },
  },
  hrpm_motor: {
    name: '高回転モーター', cat: '動力', desc: '軽量・高RPMのモーター', color: '#9a8a5a',
    cells: [0.7, 0.7, 0.7], mass: 4, friction: 0.7, collider: 'box',
    powered: true, power: 1.5, draw: 2.5, rotorMotor: true,
    rotor: { axis: 'x', maxRpm: 14000 },
    props: {
      rpm: { label: '回転指令(-1〜1)', type: 'range', min: -1, max: 1, step: 0.05, def: 0 },
      dir: { label: '方向', type: 'dir' },
    },
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(0.6, 0.6, 0.6, M(0x6a5a3e, 0.5, 0.7)));
      const rotor = new THREE.Group(); rotor.name = 'rotor';
      rotor.add(cyl(0.26, 0.26, 0.08, METAL_D, 0, 0, 0, 'x', 20));
      g.add(rotor);
      g.add(cyl(0.1, 0.1, 0.8, METAL_D, 0, 0, 0, 'x', 8));
      return g;
    },
  },
  htq_motor: {
    name: '高トルクモーター', cat: '動力', desc: '低速・高トルクのモーター', color: '#5a6a7a',
    cells: [1.4, 1.4, 1.4], mass: 30, friction: 0.7, collider: 'box',
    powered: true, power: 14, draw: 10, rotorMotor: true,
    rotor: { axis: 'x', maxRpm: 1800 },
    props: {
      rpm: { label: '回転指令(-1〜1)', type: 'range', min: -1, max: 1, step: 0.05, def: 0 },
      dir: { label: '方向', type: 'dir' },
    },
    mesh: () => {
      const g = new THREE.Group();
      g.add(box(1.2, 1.2, 1.2, M(0x3a4a5a, 0.55, 0.8)));
      const rotor = new THREE.Group(); rotor.name = 'rotor';
      rotor.add(cyl(0.55, 0.55, 0.18, METAL_D, 0, 0, 0, 'x', 20));
      for (let i = 0; i < 4; i++) { const s = box(1.0, 0.12, 0.12, METAL, 0, 0, 0); s.rotation.x = i * Math.PI / 4; rotor.add(s); }
      g.add(rotor);
      g.add(cyl(0.18, 0.18, 1.5, METAL_D, 0, 0, 0, 'x', 8));
      return g;
    },
  },

  // ---------------- LOGIC / AUTOMATION ----------------
  // logic: kind key consumed by LogicSystem. Adjacent logic parts are
  // auto-wired; powered parts with ctrl:'logic' adopt neighbour output.
  sensor_distance: {
    name: '距離センサー', cat: '回路', desc: '最近接物体までの距離 (0-1)', color: '#4a6a9a',
    cells: [0.6, 0.6, 0.6], mass: 2, friction: 0.7, collider: 'box', logic: 'distance',
    mesh: () => logicMesh(0x4a9adf, '眼'),
  },
  sensor_altitude: {
    name: '高度センサー', cat: '回路', desc: '地面からの高度 (0-1)', color: '#4a9adf',
    cells: [0.6, 0.6, 0.6], mass: 2, friction: 0.7, collider: 'box', logic: 'altitude',
    mesh: () => logicMesh(0x4ab0df, '高'),
  },
  sensor_speed: {
    name: '速度センサー', cat: '回路', desc: '機体速度 (0-1)', color: '#4ac8df',
    cells: [0.6, 0.6, 0.6], mass: 2, friction: 0.7, collider: 'box', logic: 'speed',
    mesh: () => logicMesh(0x4ac8df, '速'),
  },
  sensor_tilt: {
    name: '傾斜センサー', cat: '回路', desc: '機体の傾き (0=水平)', color: '#c8a04a',
    cells: [0.6, 0.6, 0.6], mass: 2, friction: 0.7, collider: 'box', logic: 'tilt',
    mesh: () => logicMesh(0xc8a04a, '傾'),
  },
  sensor_battery: {
    name: 'バッテリーセンサー', cat: '回路', desc: '残量割合 (0-1)', color: '#66bb6a',
    cells: [0.6, 0.6, 0.6], mass: 2, friction: 0.7, collider: 'box', logic: 'battery',
    mesh: () => logicMesh(0x66bb6a, '電'),
  },
  sensor_rotation: {
    name: '回転センサー', cat: '回路', desc: '隣接ローターの回転率 (0-1)', color: '#b06adf',
    cells: [0.6, 0.6, 0.6], mass: 2, friction: 0.7, collider: 'box', logic: 'rotation',
    mesh: () => logicMesh(0xb06adf, '転'),
  },
  sensor_contact: {
    name: '接触センサー', cat: '回路', desc: '静止・接地時に1', color: '#df6a5a',
    cells: [0.6, 0.6, 0.6], mass: 2, friction: 0.7, collider: 'box', logic: 'contact',
    mesh: () => logicMesh(0xdf6a5a, '接'),
  },
  sensor_depth: {
    name: '水深センサー', cat: '回路', desc: '水面からの深さ (0-1)', color: '#4ab8c8',
    cells: [0.6, 0.6, 0.6], mass: 2, friction: 0.7, collider: 'box', logic: 'depth',
    mesh: () => logicMesh(0x4ab8c8, '深'),
  },
  logic_and: {
    name: 'ANDゲート', cat: '回路', desc: '全入力がONで出力ON', color: '#8a8a9a',
    cells: [0.6, 0.5, 0.6], mass: 2, friction: 0.7, collider: 'box', logic: 'and',
    mesh: () => logicMesh(0x9a9ab0, 'AND'),
  },
  logic_or: {
    name: 'ORゲート', cat: '回路', desc: 'いずれかの入力がONで出力ON', color: '#8a8a9a',
    cells: [0.6, 0.5, 0.6], mass: 2, friction: 0.7, collider: 'box', logic: 'or',
    mesh: () => logicMesh(0x9a9ab0, 'OR'),
  },
  logic_not: {
    name: 'NOTゲート', cat: '回路', desc: '入力を反転', color: '#8a8a9a',
    cells: [0.6, 0.5, 0.6], mass: 2, friction: 0.7, collider: 'box', logic: 'not',
    mesh: () => logicMesh(0x9a9ab0, 'NOT'),
  },
  logic_xor: {
    name: 'XORゲート', cat: '回路', desc: '入力が異なる時ON', color: '#8a8a9a',
    cells: [0.6, 0.5, 0.6], mass: 2, friction: 0.7, collider: 'box', logic: 'xor',
    mesh: () => logicMesh(0x9a9ab0, 'XOR'),
  },
  logic_timer: {
    name: 'タイマー', cat: '回路', desc: '入力ON後に遅延して出力', color: '#b08a4a',
    cells: [0.7, 0.5, 0.7], mass: 2, friction: 0.7, collider: 'box', logic: 'timer',
    props: {
      onTime: { label: 'ON遅延(秒)', type: 'range', min: 0, max: 10, step: 0.1, def: 1 },
      offTime: { label: 'OFF遅延(秒)', type: 'range', min: 0, max: 10, step: 0.1, def: 1 },
    },
    mesh: () => logicMesh(0xd0a05a, 'TMR'),
  },
  logic_delay: {
    name: 'ディレイ', cat: '回路', desc: '信号を遅延させる', color: '#b08a4a',
    cells: [0.7, 0.5, 0.7], mass: 2, friction: 0.7, collider: 'box', logic: 'delay',
    props: { delay: { label: '遅延(秒)', type: 'range', min: 0, max: 5, step: 0.1, def: 0.5 } },
    mesh: () => logicMesh(0xd0a05a, 'DLY'),
  },
  logic_latch: {
    name: 'ラッチ', cat: '回路', desc: '入力でON/OFFを保持', color: '#b04a8a',
    cells: [0.6, 0.5, 0.6], mass: 2, friction: 0.7, collider: 'box', logic: 'latch',
    mesh: () => logicMesh(0xd06ab0, 'LAT'),
  },
  logic_comparator: {
    name: 'コンパレーター', cat: '回路', desc: '入力信号を閾値で判定', color: '#4ab0c8',
    cells: [0.7, 0.5, 0.7], mass: 2, friction: 0.7, collider: 'box', logic: 'comparator',
    props: {
      threshold: { label: '閾値', type: 'range', min: 0, max: 1, step: 0.05, def: 0.5 },
      mode: { label: '比較', type: 'select', def: 'gt', options: { gt: 'A > 閾値', lt: 'A < 閾値', eq: 'A ≈ 閾値' } },
    },
    mesh: () => logicMesh(0x4ab0c8, 'CMP'),
  },
  logic_oscillator: {
    name: '発振器', cat: '回路', desc: '一定周期でON/OFFを繰り返す', color: '#c85a8a',
    cells: [0.7, 0.5, 0.7], mass: 2, friction: 0.7, collider: 'box', logic: 'oscillator',
    props: { period: { label: '周期(秒)', type: 'range', min: 0.2, max: 10, step: 0.1, def: 2 } },
    mesh: () => logicMesh(0xe06ab8, 'OSC'),
  },
  logic_pulse: {
    name: 'パルス発生器', cat: '回路', desc: '入力立上りで短パルス出力', color: '#c85a4a',
    cells: [0.7, 0.5, 0.7], mass: 2, friction: 0.7, collider: 'box', logic: 'pulse',
    props: { period: { label: '周期(秒)', type: 'range', min: 0.2, max: 10, step: 0.1, def: 1 } },
    mesh: () => logicMesh(0xe07a5a, 'PLS'),
  },
};

// shared visual for logic parts: dark body + glowing label plate
function logicMesh(color, label) {
  const g = new THREE.Group();
  g.add(box(0.56, 0.44, 0.56, M(0x22262e, 0.6, 0.4)));
  g.add(box(0.58, 0.1, 0.58, M(color, 0.4, 0.2, { emissive: color, emissiveIntensity: 0.55 }), 0, 0.18, 0));
  // port studs on 4 sides
  for (const [x, z] of [[0.3, 0], [-0.3, 0], [0, 0.3], [0, -0.3]]) {
    g.add(cyl(0.05, 0.05, 0.08, METAL_D, x, -0.05, z, 'y', 6));
  }
  return g;
}

export const CATEGORIES = ['構造', '車輪', '可動', '動力', '制御', '浮遊', '運搬', 'センサー', '回路'];
export const G = 0.5; // meters per cell

// rotated cell dims for yaw index (legacy — prefer partQuat + aabbDims)
export function rotDims(cells, rot) {
  const [w, h, d] = cells;
  return (rot % 2 === 1) ? [d, h, w] : [w, h, d];
}

// yaw quaternion for rotation index (0..3) around Y
export function yawQuat(rot) {
  return new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), (rot * Math.PI) / 2);
}

// ---- full-orientation helpers (quaternion-based) ----
const _Y = new THREE.Vector3(0, 1, 0), _X = new THREE.Vector3(1, 0, 0), _Z = new THREE.Vector3(0, 0, 1);

// Full orientation of a part. part.q (quat array [x,y,z,w]) takes precedence;
// legacy part.rot (yaw index 0..3) is converted. Optional euler tilt
// part.tilt = [pitchDeg about local X, rollDeg about local Z].
export function partQuat(part) {
  if (part.q) return new THREE.Quaternion(part.q[0], part.q[1], part.q[2], part.q[3]).normalize();
  const q = yawQuat(part.rot || 0);
  if (part.tilt) {
    const tq = new THREE.Quaternion()
      .setFromAxisAngle(_X, (part.tilt[0] || 0) * Math.PI / 180)
      .multiply(new THREE.Quaternion().setFromAxisAngle(_Z, (part.tilt[1] || 0) * Math.PI / 180));
    return q.multiply(tq);
  }
  return q;
}

// store quaternion back onto part (also derives legacy rot for yaw-dominant poses)
export function setPartQuat(part, q) {
  part.q = [+q.x.toFixed(5), +q.y.toFixed(5), +q.z.toFixed(5), +q.w.toFixed(5)];
  // derive yaw index when orientation is a pure yaw (common case)
  const e = new THREE.Euler().setFromQuaternion(q, 'YXZ');
  const snap = Math.round(e.y / (Math.PI / 2)) * (Math.PI / 2);
  const pureYaw = Math.abs(e.x) < 0.01 && Math.abs(e.z) < 0.01 && Math.abs(((e.y - snap + Math.PI * 3) % (Math.PI * 2)) - Math.PI) < 0.02;
  if (pureYaw) {
    part.rot = ((Math.round(snap / (Math.PI / 2)) % 4) + 4) % 4;
    delete part.tilt;
    delete part.q;
  } else {
    part.tilt = [+((e.x * 180 / Math.PI)).toFixed(1), +((e.z * 180 / Math.PI)).toFixed(1)];
  }
}

// conservative AABB half-extents (cell units) for an oriented part
export function aabbDims(cells, q) {
  const h = [cells[0] / 2, cells[1] / 2, cells[2] / 2];
  // rotation matrix rows from quaternion
  const [x, y, z, w] = [q.x, q.y, q.z, q.w];
  const r00 = 1 - 2 * (y * y + z * z), r01 = 2 * (x * y - z * w), r02 = 2 * (x * z + y * w);
  const r10 = 2 * (x * y + z * w), r11 = 1 - 2 * (x * x + z * z), r12 = 2 * (y * z - x * w);
  const r20 = 2 * (x * z - y * w), r21 = 2 * (y * z + x * w), r22 = 1 - 2 * (x * x + y * y);
  const R = [[r00, r01, r02], [r10, r11, r12], [r20, r21, r22]];
  const out = [0, 0, 0];
  for (let i = 0; i < 3; i++) {
    out[i] = Math.abs(R[i][0]) * h[0] + Math.abs(R[i][1]) * h[1] + Math.abs(R[i][2]) * h[2];
  }
  return [out[0] * 2, out[1] * 2, out[2] * 2];
}

// part AABB in cell units using full orientation (conservative for tilted parts)
export function partAABB(part) {
  const def = PARTS[part.type];
  const dims = part.q || part.tilt ? aabbDims(def.cells, partQuat(part)) : rotDims(def.cells, part.rot || 0);
  const [px, py, pz] = part.pos;
  return {
    min: [px - dims[0] / 2, py - dims[1] / 2, pz - dims[2] / 2],
    max: [px + dims[0] / 2, py + dims[1] / 2, pz + dims[2] / 2],
  };
}

// local +X axis (axle direction for wheels/joints) in cell space, full 3D
export function partAxisX(part) {
  return new THREE.Vector3(1, 0, 0).applyQuaternion(partQuat(part));
}

// part forward (+Z) in cell space
export function partForward(part) {
  return new THREE.Vector3(0, 0, 1).applyQuaternion(partQuat(part));
}

export function overlapsCell(a, b, eps = 0.02) {
  for (let i = 0; i < 3; i++) {
    if (a.min[i] > b.max[i] + eps || b.min[i] > a.max[i] + eps) return false;
  }
  return true;
}

// mesh factory cache — geometries/materials shared, Group cloned per instance
const meshCache = new Map();
export function createPartMesh(type) {
  if (!meshCache.has(type)) meshCache.set(type, PARTS[type].mesh());
  return meshCache.get(type).clone(true);
}
