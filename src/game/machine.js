import { PARTS, partAABB, rotDims, overlapsCell, partQuat, partAxisX, aabbDims } from '../parts/defs.js';

let nextId = 1;
export function resetIds() { nextId = 1; }
export function setNextId(v) { nextId = Math.max(nextId, v | 0); }

export class Machine {
  constructor() { this.parts = []; this.name = 'machine'; }

  add(type, pos, rot = 0, props = {}, orient = null) {
    const p = { id: nextId++, type, pos: [...pos], rot: rot & 3, props: { ...props } };
    if (orient) {
      if (orient.q) p.q = [...orient.q];
      if (orient.tilt) p.tilt = [...orient.tilt];
    }
    this.parts.push(p);
    return p;
  }
  remove(ids) {
    const s = new Set(ids);
    this.parts = this.parts.filter(p => !s.has(p.id));
  }
  get(id) { return this.parts.find(p => p.id === id); }
  clear() { this.parts = []; }

  clone() {
    const m = new Machine();
    m.name = this.name;
    m.parts = this.parts.map(p => ({
      ...p, pos: [...p.pos], props: { ...p.props },
      q: p.q ? [...p.q] : undefined, tilt: p.tilt ? [...p.tilt] : undefined,
    }));
    return m;
  }

  // ---------- spatial queries ----------
  // contact between two parts: {axis, gapDir, center:[..], overlap} or null
  contact(a, b) {
    const A = partAABB(a), B = partAABB(b);
    let best = null;
    // contact = touching along exactly one axis, overlapping on the other two
    for (let ax = 0; ax < 3; ax++) {
      const ca = (A.min[ax] + A.max[ax]) / 2, cb = (B.min[ax] + B.max[ax]) / 2;
      const ha = (A.max[ax] - A.min[ax]) / 2, hb = (B.max[ax] - B.min[ax]) / 2;
      const d = Math.abs(cb - ca);
      if (Math.abs(d - (ha + hb)) > 0.08) continue; // not touching on this axis
      const t1 = (ax + 1) % 3, t2 = (ax + 2) % 3;
      const ov1 = Math.min(A.max[t1], B.max[t1]) - Math.max(A.min[t1], B.min[t1]);
      const ov2 = Math.min(A.max[t2], B.max[t2]) - Math.max(A.min[t2], B.min[t2]);
      if (ov1 <= 0.05 || ov2 <= 0.05) continue;
      // contact point = center of overlap region on the tangent axes, at touching plane
      const c1 = (Math.max(A.min[t1], B.min[t1]) + Math.min(A.max[t1], B.max[t1])) / 2;
      const c2 = (Math.max(A.min[t2], B.min[t2]) + Math.min(A.max[t2], B.max[t2])) / 2;
      const touch = ca < cb ? (ca + ha + cb - hb) / 2 : (cb + hb + ca - ha) / 2;
      const pt = [0, 0, 0];
      pt[ax] = touch; pt[t1] = c1; pt[t2] = c2;
      const score = Math.min(ov1, ov2);
      if (!best || score > best.overlap) best = { axis: ax, point: pt, overlap: score, dir: cb > ca ? 1 : -1 };
    }
    return best;
  }

  // orient may be: yaw index (legacy) | {q:[..]} | {tilt:[rx,rz]} | part-like {rot,q,tilt}
  _orientDims(type, orient) {
    const def = PARTS[type];
    if (orient && typeof orient === 'object' && (orient.q || orient.tilt)) {
      return aabbDims(def.cells, partQuat({ rot: 0, ...orient }));
    }
    return rotDims(def.cells, (typeof orient === 'number' ? orient : orient?.rot) || 0);
  }

  collidesWith(pos, orient, type, ignoreId = -1) {
    const def = PARTS[type];
    const dims = this._orientDims(type, orient);
    const box = {
      min: [pos[0] - dims[0] / 2, pos[1] - dims[1] / 2, pos[2] - dims[2] / 2],
      max: [pos[0] + dims[0] / 2, pos[1] + dims[1] / 2, pos[2] + dims[2] / 2],
    };
    for (const p of this.parts) {
      if (p.id === ignoreId) continue;
      if (overlapsCell(box, partAABB(p), -0.001)) return true;
    }
    return false;
  }

  // local +X axis (axle/joint axis) in cell space — full 3D via quaternion
  static localAxisX(part) {
    return partAxisX(part);
  }

  // Build the physics plan: bodies (fixed-connected groups) + revolute joints.
  // Returns { groups:[{parts:[id..]}], joints:[{a:groupIdx,b:groupIdx,anchor:[..],axis:[..],kind,owner}] }
  buildPlan() {
    const n = this.parts.length;
    const parent = [...Array(n).keys()];
    const find = i => { while (parent[i] !== i) { parent[i] = parent[parent[i]]; i = parent[i]; } return i; };
    const uni = (a, b) => { parent[find(a)] = find(b); };

    const joints = [];
    const contacts = [];
    for (let i = 0; i < n; i++) for (let j = i + 1; j < n; j++) {
      const c = this.contact(this.parts[i], this.parts[j]);
      if (c) contacts.push({ i, j, ...c });
    }

    const defOf = i => PARTS[this.parts[i].type];

    for (const c of contacts) {
      const A = this.parts[c.i], B = this.parts[c.j];
      const dA = defOf(c.i), dB = defOf(c.j);
      // joint axis of each part = its local +X in cell space
      const axA = Machine.localAxisX(A); // THREE.Vector3
      const axB = Machine.localAxisX(B);
      // does contact normal align with either part's joint axis?
      const matchA = (dA.wheelR || dA.jointAxis) && Math.abs(axA.getComponent(c.axis)) > 0.9;
      const matchB = (dB.wheelR || dB.jointAxis) && Math.abs(axB.getComponent(c.axis)) > 0.9;

      if (matchA || matchB) {
        // joint. axis = the joint part's local X in cell space.
        // prismatic parts slide along the axis; revolute parts rotate about it.
        const owner = matchA ? A : B;
        const other = matchA ? B : A;
        const ownerDef = matchA ? dA : dB;
        const av = matchA ? axA : axB;
        const axis = [av.x, av.y, av.z];
        const kind = ownerDef.spherical ? 'spherical' : ownerDef.prismatic ? 'prismatic' : 'revolute';
        // For wheels the rotation axis must pass through the wheel center —
        // the contact centroid sits off the axle and would make the wheel wobble.
        const anchor = (dA.wheelR || dB.wheelR) ? [...owner.pos] : c.point;
        joints.push({
          kind, i: c.i, j: c.j,
          anchor, axis,
          owner: owner.id, otherId: other.id,
          powered: !!(dA.powered || dB.powered),
          wheel: !!(dA.wheelR || dB.wheelR),
        });
      } else if (dA.wheelR || dB.wheelR) {
        // wheel touched on a non-axle face: no joint, no merge — pure physical contact
        continue;
      } else {
        uni(c.i, c.j);
      }
    }

    // groups
    const gmap = new Map();
    const groups = [];
    for (let i = 0; i < n; i++) {
      const r = find(i);
      if (!gmap.has(r)) { gmap.set(r, groups.length); groups.push([]); }
      groups[gmap.get(r)].push(i);
    }
    const partGroup = new Array(n);
    groups.forEach((g, gi) => g.forEach(pi => partGroup[pi] = gi));

    // resolve joint endpoints to groups; merge duplicates (same body pair + same axis)
    // into a single joint at the averaged anchor — multiple block contacts must not
    // create over-constrained parallel joints.
    const merged = new Map();
    for (const j of joints) {
      const ga = partGroup[j.i], gb = partGroup[j.j];
      if (ga === gb) continue;
      const key = [Math.min(ga, gb), Math.max(ga, gb), j.kind, j.axis.map(v => v.toFixed(2)).join(',')].join('|');
      const cur = merged.get(key);
      if (cur) {
        cur.anchor = cur.anchor.map((v, k) => v + j.anchor[k]);
        cur.count++;
        cur.wheel = cur.wheel || j.wheel;
        cur.powered = cur.powered || j.powered;
      } else {
        merged.set(key, { a: ga, b: gb, anchor: [...j.anchor], axis: j.axis, kind: j.kind, powered: j.powered, wheel: j.wheel, ownerId: j.owner, count: 1 });
      }
    }
    const out = [...merged.values()].map(j => ({
      a: j.a, b: j.b,
      anchor: j.anchor.map(v => v / j.count),
      axis: j.axis, kind: j.kind, powered: j.powered, wheel: j.wheel, ownerId: j.ownerId,
    }));
    return { groups, joints: out, partGroup };
  }

  stats() {
    let mass = 0;
    for (const p of this.parts) mass += PARTS[p.type].mass;
    // center of mass in cell units
    const com = [0, 0, 0];
    for (const p of this.parts) {
      const m = PARTS[p.type].mass;
      for (let i = 0; i < 3; i++) com[i] += p.pos[i] * m;
    }
    mass = mass || 1;
    for (let i = 0; i < 3; i++) com[i] /= mass;
    return { count: this.parts.length, mass, com };
  }

  // ---------- serialization ----------
  serialize() {
    return JSON.stringify({
      v: 1, name: this.name,
      parts: this.parts.map(p => {
        const o = { t: p.type, p: p.pos, r: p.rot, pr: p.props };
        if (p.q) o.q = p.q;
        if (p.tilt) o.tilt = p.tilt;
        return o;
      }),
    });
  }
  static deserialize(json) {
    let d;
    try { d = JSON.parse(json); } catch { return null; }
    if (!d || !Array.isArray(d.parts)) return null;
    const m = new Machine();
    m.name = d.name || 'machine';
    nextId = 1;
    for (const q of d.parts) {
      if (!PARTS[q.t] || !Array.isArray(q.p) || q.p.length !== 3) return null;
      if (!Number.isFinite(q.p[0]) || Math.abs(q.p[0]) > 500) return null;
      const part = {
        id: nextId++, type: q.t, pos: [+q.p[0], +q.p[1], +q.p[2]],
        rot: ((q.r | 0) % 4 + 4) % 4, props: { ...(q.pr || {}) },
      };
      if (Array.isArray(q.q) && q.q.length === 4) part.q = q.q.map(Number);
      if (Array.isArray(q.tilt) && q.tilt.length === 2) part.tilt = q.tilt.map(Number);
      m.parts.push(part);
    }
    return m;
  }
}
