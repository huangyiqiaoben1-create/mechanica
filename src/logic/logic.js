import * as THREE from 'three';
import { PARTS, G, aabbDims, partQuat } from '../parts/defs.js';

// ------------------------------------------------------------------
// LogicSystem - wireless signal network for automation.
//
// Signal connections are derived from physical adjacency: two logic
// parts are linked when their cell AABBs touch (same rule as structure
// connectivity). Sensors produce analog values, gates combine them, and
// any powered part whose props.ctrl === 'logic' adopts the output of
// its nearest connected logic neighbour.
//
// All signals are floats; boolean behaviour emerges from 0/1 values.
// ------------------------------------------------------------------

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// ---- sensor evaluators: (sim, pb, part) -> float ----
const SENSOR_FN = {
  distance: (sim, pb) => {
    // distance to nearest stage prop / terrain below -> raycast cheap: use prop bodies + groundY
    let best = 1e9;
    const p = sim.partWorldPosition(pb.part.id, _v);
    for (const pr of sim.props) {
      const t = pr.body.translation();
      const d = Math.hypot(t.x - p.x, t.y - p.y, t.z - p.z) - (pr.radius || 0.5);
      if (d < best) best = d;
    }
    if (sim.groundY != null) best = Math.min(best, Math.max(0, p.y - sim.groundY));
    return clamp(best / 20, 0, 1); // normalized 0..1 over 20 m
  },
  altitude: (sim, pb) => {
    const p = sim.partWorldPosition(pb.part.id, _v);
    return clamp((p.y - (sim.groundY ?? 0)) / 30, 0, 1);
  },
  speed: (sim, pb) => {
    const lv = pb.body.linvel();
    return clamp(Math.hypot(lv.x, lv.y, lv.z) / 15, 0, 1);
  },
  tilt: (sim, pb) => {
    const r = pb.body.rotation();
    const q = new THREE.Quaternion(r.x, r.y, r.z, r.w);
    const up = V(0, 1, 0).applyQuaternion(q);
    return clamp(1 - up.y, 0, 1); // 0 = level, 1 = inverted
  },
  battery: (sim) => sim.chargeMax > 0 ? sim.charge / sim.chargeMax : 0,
  rotation: (sim, pb) => {
    const u = sim.rotors.unit(pb.part.id);
    return u ? clamp(Math.abs(u.rpm) / u.maxRpm, 0, 1) : 0;
  },
  depth: (sim, pb) => {
    if (sim.waterLevel < -900) return 0;
    const p = sim.partWorldPosition(pb.part.id, _v);
    return clamp((sim.waterLevel - p.y) / 10, 0, 1); // 0=surface, 1=10m deep
  },
  contact: (sim, pb) => {
    // crude: true when the part's body is nearly stationary & near ground/water
    const lv = pb.body.linvel();
    const slow = Math.hypot(lv.x, lv.y, lv.z) < 0.15;
    const p = sim.partWorldPosition(pb.part.id, _v);
    const near = sim.groundY != null ? p.y - sim.groundY < 1.2 : true;
    return slow && near ? 1 : 0;
  },
};
const _v = new THREE.Vector3();
const _v2 = new THREE.Vector3();

// ---- gate evaluators: (inputs:number[], part, sim, pb, dt) -> float ----
const GATE_FN = {
  and: (ins) => ins.every(v => v > 0.5) ? 1 : 0,
  or:  (ins) => ins.some(v => v > 0.5) ? 1 : 0,
  not: (ins) => ins[0] > 0.5 ? 0 : 1,
  xor: (ins) => (ins[0] > 0.5) !== (ins[1] > 0.5) ? 1 : 0,
  nand: (ins) => ins.every(v => v > 0.5) ? 0 : 1,
  timer: (ins, part, sim, pb, dt) => {
    // output goes high `onTime` after input rises, low `offTime` after it falls
    const p = part.props || {};
    const onT = p.onTime ?? 1, offT = p.offTime ?? 1;
    part._lt = part._lt || { t: 0, out: 0 };
    const s = ins[0] > 0.5;
    if (s && part._lt.out === 0) part._lt.t += dt; else if (!s && part._lt.out === 1) part._lt.t += dt; else part._lt.t = 0;
    if (part._lt.out === 0 && part._lt.t >= onT) { part._lt.out = 1; part._lt.t = 0; }
    if (part._lt.out === 1 && part._lt.t >= offT) { part._lt.out = 0; part._lt.t = 0; }
    return part._lt.out;
  },
  delay: (ins, part, sim, pb, dt) => {
    const p = part.props || {};
    const d = p.delay ?? 0.5;
    part._lt = part._lt || { buf: [], t: 0 };
    const L = part._lt;
    L.buf.push(ins[0] > 0.5 ? 1 : 0);
    if (L.buf.length > 60) L.buf.shift();
    const n = Math.max(1, Math.round(d * 60));
    return L.buf.length > n ? L.buf[L.buf.length - 1 - n] : 0;
  },
  latch: (ins, part) => {
    // in1 = set, in2 = reset (or single input toggles on rising edge)
    const p = part.props || {};
    part._lt = part._lt || { out: 0, prev: 0 };
    const L = part._lt;
    if (ins.length >= 2) {
      if (ins[0] > 0.5) L.out = 1;
      if (ins[1] > 0.5) L.out = 0;
    } else {
      const s = ins[0] > 0.5;
      if (s && !L.prev) L.out = 1 - L.out;
      L.prev = s;
    }
    return L.out;
  },
  comparator: (ins, part) => {
    // threshold detector on the first input signal
    const p = part.props || {};
    const thr = p.threshold ?? 0.5;
    const mode = p.mode ?? 'gt'; // gt|lt|eq
    const a = ins[0] || 0;
    if (mode === 'lt') return a < thr ? 1 : 0;
    if (mode === 'eq') return Math.abs(a - thr) <= 0.05 ? 1 : 0;
    return a > thr ? 1 : 0;
  },
  pulse: (ins, part, sim, pb, dt) => {
    // emits a 0.2s pulse on rising edge of input
    const p = part.props || {};
    const per = p.period ?? 1;
    part._lt = part._lt || { t: -1, prev: 0 };
    const L = part._lt;
    const s = ins[0] > 0.5;
    if (s && !L.prev) L.t = 0;
    L.prev = s;
    if (L.t >= 0) { L.t += dt; if (L.t > 0.2) L.t = -1; }
    return L.t >= 0 ? 1 : 0;
  },
  oscillator: (ins, part, sim) => {
    // free-running square wave, no input needed
    const p = part.props || {};
    const per = Math.max(0.2, p.period ?? 2);
    return (sim.time % per) < per / 2 ? 1 : 0;
  },
  splitter: (ins) => ins[0] || 0,
  merger: (ins) => clamp(ins.reduce((s, v) => s + (v || 0), 0), 0, 1),
  relay: (ins) => ins[0] > 0.5 ? (ins[1] ?? 1) : 0,
};

export class LogicSystem {
  constructor(sim) { this.sim = sim; this.nodes = []; this._key = -1; }

  // rebuild node list + adjacency when part set changes
  scan() {
    const key = this.sim.partBody.size;
    if (key === this._key && this.nodes.length) return;
    this._key = key;
    this.nodes = [];
    for (const [, pb] of this.sim.partBody) {
      const d = pb.def;
      if (!d.logic) continue;
      const kind = d.logic;
      this.nodes.push({
        pb, part: pb.part, def: d, kind,
        // machine-local AABB for adjacency
        box: this._partBox(pb),
        out: 0, ins: [],
      });
    }
    // adjacency: expanded AABBs touching => wired
    for (const a of this.nodes) {
      for (const b of this.nodes) {
        if (a === b) continue;
        if (this._touch(a.box, b.box)) { a.ins.push(b); b.ins.push(a); }
      }
    }
  }

  _partBox(pb) {
    const dims = aabbDims(pb.def.cells, pb.localQuat);
    const Gm = G;
    return {
      min: [pb.localPos.x - dims[0] * Gm / 2 - 0.05, pb.localPos.y - dims[1] * Gm / 2 - 0.05, pb.localPos.z - dims[2] * Gm / 2 - 0.05],
      max: [pb.localPos.x + dims[0] * Gm / 2 + 0.05, pb.localPos.y + dims[1] * Gm / 2 + 0.05, pb.localPos.z + dims[2] * Gm / 2 + 0.05],
    };
  }
  _touch(a, b) {
    return !(a.min[0] > b.max[0] || b.min[0] > a.max[0] ||
             a.min[1] > b.max[1] || b.min[1] > a.max[1] ||
             a.min[2] > b.max[2] || b.min[2] > a.max[2]);
  }

  // evaluate once per render frame (not per substep)
  update(dt) {
    this.scan();
    if (!this.nodes.length) return;
    // sensors first (they don't depend on gates)
    for (const n of this.nodes) {
      if (SENSOR_FN[n.kind]) n.out = SENSOR_FN[n.kind](this.sim, n.pb, n.part);
    }
    // iterate gates a few times to propagate through chains
    for (let it = 0; it < 4; it++) {
      for (const n of this.nodes) {
        const fn = GATE_FN[n.kind];
        if (!fn) continue;
        const ins = n.ins.map(m => m.out);
        n.out = clamp(fn(ins, n.part, this.sim, n.pb, dt), 0, 1);
      }
    }
    // drive ctrl:'logic' parts from the nearest logic node's output
    // (wireless pickup range ~2.5 m; signals themselves only travel
    //  along physically touching links)
    const RANGE = 2.5;
    for (const [, pb] of this.sim.partBody) {
      if (pb.part.props?.ctrl !== 'logic') { pb.part._logicOut = 0; continue; }
      const p = this.sim.partWorldPosition(pb.part.id, _v);
      // prefer gate outputs over raw sensor signals
      let best = null, bd = RANGE;
      for (const preferGates of [true, false]) {
        for (const n of this.nodes) {
          const isGate = !!GATE_FN[n.kind];
          if (isGate !== preferGates) continue;
          const np = this.sim.partWorldPosition(n.pb.part.id, _v2);
          const d = p.distanceTo(np);
          if (d < bd) { bd = d; best = n; }
        }
        if (best) break;
      }
      pb.part._logicOut = best ? best.out : 0;
    }
  }
}
