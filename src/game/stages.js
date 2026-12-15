import * as THREE from 'three';

// Campaign stages & sandbox environments.
// goal types: 'reach' | 'deliver' | 'switches'
// zone: {x,z,r,y?} cylinder trigger (y optional -> infinite column)
// props: dynamic props spawned with sim: {kind:'crate'|'cargo'|'switch', pos:[x,y,z], size, color}

const V = (x, y, z) => new THREE.Vector3(x, y, z);

export const STAGES = [
  {
    id: 's1', name: 'はじめての走行', biome: 'greenland',
    desc: '木ブロックと車輪で機械を作り、ゴール地点へ到達しよう。',
    hint: 'パレットからパーツを選び、クリックで配置。Q/Eで回転、車輪は側面同士を接続。',
    spawn: { pos: [0, 0.5, 0], yaw: 0 },
    goal: { type: 'reach', zone: { x: 26, z: -14, r: 4 }, time: 60 },
    preset: [
      // シャーシ: 4枚のデッキ (y=1, z=-1.5..1.5 で連続)
      ['wood_block', [0, 1, -1.5], 0], ['wood_block', [0, 1, -0.5], 0],
      ['wood_block', [0, 1, 0.5], 0], ['wood_block', [0, 1, 1.5], 0],
      // ノーズ (前方に1枚追加)
      ['wood_block', [0, 1, 2.5], 0],
      // 座席 (デッキ上面 y=1.5 に接地)
      ['seat', [0, 2.25, -0.5], 0],
      // キャビン/ルーフ (座席上面 y=3.0 に接地)
      ['wood_block', [0, 3.5, -0.5], 0],
      // バッテリー (前方デッキ上)
      ['battery_s', [0, 2, 1.5], 0],
      // 4輪: 駆動輪を前後アクスルに (内側面 x=±0.5 がシャーシ側面に接続)
      ['drive_wheel_s', [-0.75, 0.8, -1.5], 0], ['drive_wheel_s', [0.75, 0.8, -1.5], 0],
      ['drive_wheel_s', [-0.75, 0.8, 1.5], 0], ['drive_wheel_s', [0.75, 0.8, 1.5], 0],
    ],
  },
  {
    id: 's2', name: '坂道の向こうへ', biome: 'greenland',
    desc: 'うねる地形を越えて旗に到達。重心を意識しよう。',
    hint: '重いパーツを低く、バランスよく。坂では惰性で飛び出しに注意。',
    spawn: { pos: [0, 0.5, 0], yaw: 0 },
    goal: { type: 'reach', zone: { x: -34, z: 30, r: 4.5 }, time: 90 },
  },
  {
    id: 's3', name: 'クレート運び', biome: 'greenland',
    desc: '金色のカーゴを機械に積み、指定地点まで運べ。',
    hint: 'カーゴは機体の上に置かれる。落とさないよう囲いを作ろう。',
    spawn: { pos: [0, 0.5, 0], yaw: 0 },
    goal: { type: 'deliver', zone: { x: 30, z: 20, r: 4 }, time: 120, cargo: true },
  },
  {
    id: 's4', name: '山また山', biome: 'highlands',
    desc: '急斜面の山岳地帯。登坂性能が試される。',
    hint: '大きな車輪と駆動輪の組み合わせが有効。アクチュエーターで脚も作れる。',
    spawn: { pos: [0, 2, 0], yaw: 0 },
    goal: { type: 'reach', zone: { x: 40, z: -35, r: 5 }, time: 150 },
  },
  {
    id: 's5', name: '水路横断', biome: 'wetlands',
    desc: '浅瀬と水路を越えて対岸へ。浮力を利用しよう。',
    hint: 'ポンツーンで浮かべるか、水深の浅いルートを探そう。',
    spawn: { pos: [0, 0.5, 0], yaw: 0 },
    goal: { type: 'reach', zone: { x: 45, z: 10, r: 5 }, time: 150 },
  },
  {
    id: 's6', name: '氷上ドリフト', biome: 'frostland',
    desc: '滑りやすい氷の上で目標へ。制御が難しい。',
    hint: '低速で滑らせるか、駆動輪を増やしてグリップを稼ごう。',
    spawn: { pos: [0, 0.5, 0], yaw: 0 },
    goal: { type: 'reach', zone: { x: -40, z: -30, r: 5 }, time: 150 },
  },
  {
    id: 's7', name: '浮島の渡り', biome: 'skyfrontier',
    desc: '浮遊島の間を渡れ。落ちたら最初から。',
    hint: '飛行系パーツ(プロペラ・気球)か、橋を架けて渡ろう。風に注意。',
    spawn: { pos: [0, 0.5, 0], yaw: 0 },
    goal: { type: 'reach', zone: { x: 55, z: 25, r: 5 }, time: 180 },
  },
  {
    id: 's8', name: '3つのスイッチ', biome: 'greenland',
    desc: '3箇所のスイッチを全て起動させよう。',
    hint: '機械がスイッチに触れると起動。順番は自由 — ルート設計が鍵。',
    spawn: { pos: [0, 0.5, 0], yaw: 0 },
    goal: {
      type: 'switches', time: 200,
      zones: [
        { x: 25, z: -20, r: 3 }, { x: -20, z: 30, r: 3 }, { x: 10, z: 40, r: 3 },
      ],
    },
  },
  {
    id: 's9', name: '重量級カーゴ', biome: 'greenland',
    desc: '大きなカーゴを安定して運べ。制限時間は短い。',
    hint: '重い積荷は車輪を沈ませる。駆動輪を増やし、積荷を車体中央に。',
    spawn: { pos: [0, 0.5, 0], yaw: 0 },
    goal: { type: 'deliver', zone: { x: -35, z: -25, r: 4 }, time: 100, cargo: true },
  },
  {
    id: 's10', name: '崖の架け橋', biome: 'highlands',
    desc: '深い渓谷を渡れ。架橋か飛行か、方法は自由。',
    hint: '梁と板で橋を架けるか、プロペラや気球で空輸しよう。',
    spawn: { pos: [0, 2, 0], yaw: 0 },
    goal: { type: 'reach', zone: { x: 48, z: 38, r: 5 }, time: 180 },
  },
  {
    id: 's11', name: '水上輸送', biome: 'wetlands',
    desc: 'カーゴを対岸まで水上輸送せよ。沈没は許されない。',
    hint: 'ポンツーンや気球で浮力を稼ぐか、浅瀬ルートを慎重に。',
    spawn: { pos: [0, 0.5, 0], yaw: 0 },
    goal: { type: 'deliver', zone: { x: 42, z: -18, r: 5 }, time: 160, cargo: true },
  },
  {
    id: 's12', name: '凍結湖の彼方', biome: 'frostland',
    desc: '氷の湖を突き抜けてゴールへ。摩擦がほとんど無い。',
    hint: '駆動輪を多く積むか、アクチュエーターで脚を作り氷を掻き分けよう。',
    spawn: { pos: [0, 0.5, 0], yaw: 0 },
    goal: { type: 'reach', zone: { x: 30, z: 42, r: 5 }, time: 170 },
  },
  {
    id: 's13', name: '強風の峠', biome: 'skyfrontier',
    desc: '強風に晒された浮島の尾根を越えろ。',
    hint: '風で流される。大きめの機体か、風の向きを利用する設計を。',
    spawn: { pos: [0, 0.5, 0], yaw: 0 },
    goal: { type: 'reach', zone: { x: -48, z: 12, r: 5 }, time: 190 },
  },
  {
    id: 's14', name: '巡回ルート', biome: 'greenland',
    desc: '2箇所のスイッチを往復して起動させよう。',
    hint: '一度に両方は無理。往復できる機動力が必要。',
    spawn: { pos: [0, 0.5, 0], yaw: 0 },
    goal: {
      type: 'switches', time: 180,
      zones: [
        { x: 30, z: 25, r: 3 }, { x: -30, z: -20, r: 3 },
      ],
    },
  },
  {
    id: 's15', name: '最深部への挑戦', biome: 'wetlands',
    desc: '深い水域の底に近いルートを抜け、最後の旗へ。',
    hint: '完全な水没は危険。浮力と車輪のバランスが全て。',
    spawn: { pos: [0, 0.5, 0], yaw: 0 },
    goal: { type: 'reach', zone: { x: -45, z: 35, r: 5 }, time: 200 },
  },
];

export const SANDBOXES = [
  { id: 'sb-green', name: 'グリーンランド平原', biome: 'greenland', desc: '標準的な草原。気軽に試運転。' },
  { id: 'sb-high', name: 'ハイランド試験場', biome: 'highlands', desc: '急斜面と崖。登坂テストに。' },
  { id: 'sb-wet', name: 'ウェットランド水路', biome: 'wetlands', desc: '水深のある湿地。浮力実験。' },
  { id: 'sb-frost', name: 'フロストランド氷原', biome: 'frostland', desc: '低摩擦の雪と氷。' },
  { id: 'sb-sky', name: 'スカイフロンティア', biome: 'skyfrontier', desc: '浮遊島と強風。飛行実験に最適。' },
];

// Build prop spawn list for a stage (world-space positions via terrain height)
export function stageProps(stage, heightFn) {
  const props = [];
  const g = stage.goal || {};
  if (g.cargo) {
    // cargo rests on top of machine — position resolved in main (needs machine bounds)
    props.push({ kind: 'cargo', attachToMachine: true });
  }
  if (g.type === 'switches') {
    for (const z of g.zones) {
      const y = heightFn(z.x, z.z);
      props.push({ kind: 'switch', pos: [z.x, y + 0.4, z.z], size: 0.8, color: 0xffd34a, fixed: true });
    }
  }
  // decorative crates scattered
  const r = (i) => Math.sin(i * 127.1) * 43758.5453 % 1;
  for (let i = 0; i < 4; i++) {
    const x = 15 + i * 9, z = -25 + (i % 2) * 50;
    props.push({ kind: 'crate', pos: [x, heightFn(x, z) + 0.4, z], size: 0.7 + (i % 3) * 0.2, color: 0xa07448 });
  }
  return props;
}
