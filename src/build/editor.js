import * as THREE from 'three';
import { PARTS, G, partAABB, rotDims, overlapsCell, createPartMesh, partQuat, setPartQuat, aabbDims } from '../parts/defs.js';
import { Machine, setNextId } from '../game/machine.js';
import { clamp } from '../core/utils.js';

const SNAP = 0.25;          // cells (0.125 m)
const SNAP_M = SNAP * G;
const tmpV = new THREE.Vector3();
const _v2 = new THREE.Vector3();

export class Editor {
  constructor(scene, camera, input, terrainHeight) {
    this.scene = scene; this.camera = camera; this.input = input;
    this.terrainHeight = terrainHeight;
    this.machine = new Machine();
    this.selectedType = 'wood_block';
    this.ghostRot = 0;
    this.ghostTilt = [0, 0]; // [pitchDeg(local X), rollDeg(local Z)]
    this.ghostPos = [0, 1, 0];
    this.snapEnabled = true;
    this.selected = new Set();
    this.clipboard = [];
    this.undoStack = []; this.redoStack = [];
    this.drag = null;         // {ids, startPos, curDelta}
    this.moveDrag = null;     // dragging selected part
    this.mode = 'place';      // 'place' | 'select' | 'move'
    this.onMode = null;       // (mode) => void
    this._marquee = null;     // {x0,y0,x1,y1,div} screen-space selection rect
    this._clickPlace = false;
    this.onStats = null;      // callback(stats)
    this.onToast = null;
    this._jointLines = null;
    this._markers = new THREE.Group();
    scene.add(this._markers);

    // ghost mesh
    this.ghost = new THREE.Group();
    this.ghostMat = new THREE.MeshBasicMaterial({ color: 0x66bb6a, transparent: true, opacity: 0.45, depthWrite: false });
    this.ghost.add(this._rebuildGhost());
    this.scene.add(this.ghost);

    // selection box (world-space)
    this._selBox3 = null;

    this.raycaster = new THREE.Raycaster();
    this.groundPlane = new THREE.Plane(V(0, 1, 0), 0);
    this._planeHit = new THREE.Vector3();
    this._ndc = new THREE.Vector2();
    this._jointDirty = true;
  }

  _rebuildGhost() {
    const g = new THREE.Group();
    while (this.ghost.children.length) this.ghost.remove(this.ghost.children[0]);
    const src = createPartMesh(this.selectedType);
    src.traverse(o => {
      if (o.isMesh) {
        o.material = this.ghostMat;
        o.castShadow = o.receiveShadow = false;
      }
    });
    g.add(src);
    g.scale.setScalar(G);
    return g;
  }

  setType(type) {
    this.selectedType = type;
    this.ghost.children = [];
    this.ghost.add(this._rebuildGhost());
  }

  setMode(m) {
    if (this.mode === m) return;
    this.mode = m;
    this.moveDrag = null;
    this._endMarquee();
    if (m !== 'place') this.ghost.visible = false;
    if (this.onMode) this.onMode(m);
  }

  // ---------- history ----------
  _pushHistory() {
    this.undoStack.push(this.machine.serialize());
    if (this.undoStack.length > 100) this.undoStack.shift();
    this.redoStack = [];
  }
  undo() {
    if (!this.undoStack.length) return;
    this.redoStack.push(this.machine.serialize());
    this.machine = Machine.deserialize(this.undoStack.pop()) || new Machine();
    this._rebuildAll(); this.selected.clear();
  }
  redo() {
    if (!this.redoStack.length) return;
    this.undoStack.push(this.machine.serialize());
    this.machine = Machine.deserialize(this.redoStack.pop()) || new Machine();
    this._rebuildAll(); this.selected.clear();
  }

  _rebuildAll() {
    // remove old part meshes
    for (const [, mesh] of this.meshById) this.scene.remove(mesh);
    this.meshById.clear();
    for (const p of this.machine.parts) this._addMesh(p);
    this._jointDirty = true;
    this._emitStats();
  }

  // ---------- meshes ----------
  meshById = new Map();
  _addMesh(part) {
    const mesh = createPartMesh(part.type);
    mesh.scale.setScalar(G);
    mesh.userData.partId = part.id;
    this._applyPartTransform(mesh, part);
    this.scene.add(mesh);
    this.meshById.set(part.id, mesh);
  }
  _applyPartTransform(mesh, part) {
    mesh.position.set(part.pos[0] * G, part.pos[1] * G, part.pos[2] * G);
    mesh.quaternion.copy(partQuat(part));
  }

  // orientation descriptor for ghost (part-like object)
  _ghostOrient() { return { rot: this.ghostRot, tilt: this.ghostTilt }; }

  loadMachine(machine) {
    this.machine = machine.clone();
    resetIdCounter(machine);
    this._rebuildAll();
    this.undoStack = []; this.redoStack = []; this.selected.clear();
    this.clipboard = [];
  }
  serialize() { return this.machine.serialize(); }

  _emitStats() {
    if (this.onStats) {
      const s = this.machine.stats();
      s.warnings = this._lastWarnings || [];
      this.onStats(s);
    }
  }

  // ---------- picking ----------
  _mouseNDC() {
    const r = this.scene.renderer ? this.scene.renderer.domElement.getBoundingClientRect() : { left: 0, top: 0, width: innerWidth, height: innerHeight };
    this._ndc.set((this.input.mouse.x / r.width) * 2 - 1, -(this.input.mouse.y / r.height) * 2 + 1);
    return this._ndc;
  }

  _pickPart() {
    this.raycaster.setFromCamera(this._mouseNDC(), this.camera);
    const meshes = [...this.meshById.values()];
    const hits = this.raycaster.intersectObjects(meshes, true);
    if (!hits.length) return null;
    let o = hits[0].object;
    while (o && !o.userData.partId) o = o.parent;
    return o ? o.userData.partId : null;
  }

  // raycast part meshes -> dominant face under cursor.
  // Returns {point, axis, sign, coord} where coord = the hit part's collider
  // face position along `axis` (cell units) — exact flush, immune to
  // visual-vs-collider size differences.
  _pickFace() {
    this.raycaster.setFromCamera(this._mouseNDC(), this.camera);
    const meshes = [...this.meshById.values()];
    if (!meshes.length) return null;
    const hits = this.raycaster.intersectObjects(meshes, true);
    if (!hits.length || !hits[0].face) return null;
    const h = hits[0];
    // resolve part id (mesh may be a child of the part group)
    let o = h.object, partId = null;
    while (o) { if (o.userData.partId != null) { partId = o.userData.partId; break; } o = o.parent; }
    const n = h.face.normal.clone().transformDirection(h.object.matrixWorld);
    const ax = Math.abs(n.x) > Math.abs(n.y) && Math.abs(n.x) > Math.abs(n.z) ? 0
      : Math.abs(n.y) > Math.abs(n.z) ? 1 : 2;
    const s = [n.x, n.y, n.z][ax] >= 0 ? 1 : -1;
    let coord = null;
    const part = partId != null ? this.machine.get(partId) : null;
    if (part) {
      const b = partAABB(part);
      coord = s > 0 ? b.max[ax] : b.min[ax];
    }
    return { point: h.point, axis: ax, sign: s, coord };
  }

  _groundHit() {
    this.raycaster.setFromCamera(this._mouseNDC(), this.camera);
    // intersect terrain mesh + part meshes for accurate Y
    const targets = [this.scene.getObjectByName('terrain'), ...this.meshById.values()].filter(Boolean);
    const hits = this.raycaster.intersectObjects(targets, true);
    if (hits.length) return hits[0].point.clone();
    // fallback: horizontal plane at ghost height
    this.groundPlane.constant = -(this.ghostPos[1] * G);
    const p = this.raycaster.ray.intersectPlane(this.groundPlane, tmpV);
    return p ? p.clone() : null;
  }

  // ---------- ghost ----------
  _snap(v) { return Math.round(v / SNAP) * SNAP; }

  _updateGhost() {
    if (this.mode !== 'place') {
      this.ghost.visible = false;
      while (this._markers.children.length) this._markers.remove(this._markers.children[0]);
      return;
    }
    const def = PARTS[this.selectedType];
    const hit = this._groundHit();
    if (!hit) { this.ghost.visible = false; return; }
    const orient = this._ghostOrient();
    const dims = this.machine._orientDims(this.selectedType, orient);
    // base position: XZ snapped, Y so bottom rests on hit surface
    let px = this._snap(hit.x / G), pz = this._snap(hit.z / G);
    let py = this._snap((hit.y + dims[1] / 2 * G) / G);
    // fine adjust
    if (this.input.down('BracketLeft')) py -= SNAP;
    if (this.input.down('BracketRight')) py += SNAP;
    let pos = [px, py, pz];

    // face-attach: when cursor is over an existing part's face, place the ghost
    // flush against that face instead of overlapping the block
    if (this.snapEnabled) {
      const fh = this._pickFace();
      if (fh) {
        const hd = dims.map(d => d / 2);
        const hp = [fh.point.x / G, fh.point.y / G, fh.point.z / G];
        for (let a = 0; a < 3; a++) {
          if (a === fh.axis) {
            // flush against the hit part's collider face (+ tiny standoff)
            const face = fh.coord != null ? fh.coord : hp[a];
            pos[a] = face + fh.sign * (hd[a] + 0.01);
          } else pos[a] = this._snap(hp[a]);
        }
      }
    }

    // face-snap to neighbors
    if (this.snapEnabled) pos = this._faceSnap(this.selectedType, pos, orient);

    // validity
    const valid = !this.machine.collidesWith(pos, orient, this.selectedType) &&
      Math.abs(pos[0]) < 110 && Math.abs(pos[2]) < 110 && pos[1] > -8 && pos[1] < 80;
    this.ghostPos = pos;
    this.ghost.visible = true;
    this.ghost.position.set(pos[0] * G, pos[1] * G, pos[2] * G);
    this.ghost.quaternion.copy(partQuat({ rot: this.ghostRot, tilt: this.ghostTilt }));
    this.ghostMat.color.setHex(valid ? 0x66bb6a : 0xef5350);
    this.ghostMat.opacity = 0.4;

    // connection markers
    this._updateMarkers(def, pos, orient, valid);
  }

  // snap pos so the part face-flush touches a neighbor, if within snap range
  _faceSnap(type, pos, orient) {
    const dims = this.machine._orientDims(type, orient);
    let best = null;
    for (const p of this.machine.parts) {
      const pb = partAABB(p);
      const nb = {
        min: [pos[0] - dims[0] / 2, pos[1] - dims[1] / 2, pos[2] - dims[2] / 2],
        max: [pos[0] + dims[0] / 2, pos[1] + dims[1] / 2, pos[2] + dims[2] / 2],
      };
      for (let ax = 0; ax < 3; ax++) {
        const t1 = (ax + 1) % 3, t2 = (ax + 2) % 3;
        const ov1 = Math.min(pb.max[t1], nb.max[t1]) - Math.max(pb.min[t1], nb.min[t1]);
        const ov2 = Math.min(pb.max[t2], nb.max[t2]) - Math.max(pb.min[t2], nb.min[t2]);
        if (ov1 <= 0.05 || ov2 <= 0.05) continue; // needs overlap on tangent axes
        // gap along ax (positive = separated)
        let gap, dir;
        if (pb.max[ax] <= nb.min[ax]) { gap = nb.min[ax] - pb.max[ax]; dir = 1; }   // neighbor is on +ax side -> move -ax? we move ghost toward neighbor: -dir? see below
        else if (nb.max[ax] <= pb.min[ax]) { gap = pb.min[ax] - nb.max[ax]; dir = -1; }
        else continue; // overlapping or interpenetrating on ax
        if (gap > 0.9) continue; // too far to snap
        // ghost on +ax side of neighbor → move -ax by gap; below → move +ax
        const move = (pb.max[ax] <= nb.min[ax]) ? -gap : gap;
        const cost = gap;
        if (!best || cost < best.cost) {
          const d = [0, 0, 0]; d[ax] = move;
          best = { delta: d, cost };
        }
      }
    }
    if (best) return [pos[0] + best.delta[0], pos[1] + best.delta[1], pos[2] + best.delta[2]];
    return pos;
  }

  _updateMarkers(def, pos, orient, valid) {
    // clear
    while (this._markers.children.length) this._markers.remove(this._markers.children[0]);
    if (!this.snapEnabled) return;
    const tempPart = { id: -1, type: this.selectedType, pos, ...orient, props: {} };
    const contacts = [];
    for (const p of this.machine.parts) {
      const c = this.machine.contact(tempPart, p);
      if (c) contacts.push(c);
    }
    const geo = new THREE.OctahedronGeometry(0.09);
    for (const c of contacts) {
      const m = new THREE.Mesh(geo, new THREE.MeshBasicMaterial({ color: valid ? 0x66bb6a : 0xef5350 }));
      m.position.set(c.point[0] * G, c.point[1] * G, c.point[2] * G);
      this._markers.add(m);
    }
  }

  // joint link lines for whole machine (recompute when dirty)
  _updateJointLines() {
    if (!this._jointDirty) return;
    this._jointDirty = false;
    if (this._jointLines) { this.scene.remove(this._jointLines); this._jointLines = null; }
    const plan = this.machine.buildPlan();
    const g = new THREE.Group();
    const partPos = new Map(this.machine.parts.map(p => [p.id, p.pos]));
    // fixed links: faint lines between contacting parts (approx: draw at contact points)
    const lineMat = new THREE.LineBasicMaterial({ color: 0x3a5a7a, transparent: true, opacity: 0.35 });
    const revMat = new THREE.LineBasicMaterial({ color: 0xe08a3c, transparent: true, opacity: 0.8 });
    const ptsFixed = [], ptsRev = [];
    for (let i = 0; i < this.machine.parts.length; i++) for (let j = i + 1; j < this.machine.parts.length; j++) {
      const c = this.machine.contact(this.machine.parts[i], this.machine.parts[j]);
      if (!c) continue;
      const isJoint = (PARTS[this.machine.parts[i].type].wheelR || PARTS[this.machine.parts[i].type].jointAxis ||
        PARTS[this.machine.parts[j].type].wheelR || PARTS[this.machine.parts[j].type].jointAxis) &&
        this._contactIsJointAxis(this.machine.parts[i], this.machine.parts[j], c);
      const a = this.machine.parts[i].pos, b = this.machine.parts[j].pos;
      const arr = isJoint ? ptsRev : ptsFixed;
      arr.push(a[0] * G, a[1] * G, a[2] * G, c.point[0] * G, c.point[1] * G, c.point[2] * G);
      arr.push(c.point[0] * G, c.point[1] * G, c.point[2] * G, b[0] * G, b[1] * G, b[2] * G);
    }
    if (ptsFixed.length) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(ptsFixed, 3));
      g.add(new THREE.LineSegments(geo, lineMat));
    }
    if (ptsRev.length) {
      const geo = new THREE.BufferGeometry();
      geo.setAttribute('position', new THREE.Float32BufferAttribute(ptsRev, 3));
      g.add(new THREE.LineSegments(geo, revMat));
    }
    this._jointLines = g;
    this.scene.add(g);
  }

  _contactIsJointAxis(a, b, c) {
    // does contact axis match either part's local X?
    const ax = Machine.localAxisX(a);
    if ((PARTS[a.type].wheelR || PARTS[a.type].jointAxis) && Math.abs(ax.getComponent(c.axis)) > 0.9) return true;
    const bx = Machine.localAxisX(b);
    if ((PARTS[b.type].wheelR || PARTS[b.type].jointAxis) && Math.abs(bx.getComponent(c.axis)) > 0.9) return true;
    return false;
  }

  // ---------- actions ----------
  placeGhost() {
    if (this.machine.parts.length >= 400) { this.onToast && this.onToast('パーツ数の上限(400)に達しました', 'warn'); return false; }
    const def = PARTS[this.selectedType];
    const pos = [...this.ghostPos];
    const orient = this._ghostOrient();
    const valid = !this.machine.collidesWith(pos, orient, this.selectedType) &&
      Math.abs(pos[0]) < 110 && Math.abs(pos[2]) < 110 && pos[1] > -8 && pos[1] < 80;
    if (!valid) { this.onToast && this.onToast('ここには配置できません', 'err'); return false; }
    this._pushHistory();
    const p = this.machine.add(this.selectedType, pos, this.ghostRot, {}, orient);
    this._addMesh(p);
    this._jointDirty = true;
    this._emitStats();
    return true;
  }

  deleteSelected() {
    if (!this.selected.size) return;
    this._pushHistory();
    this.machine.remove([...this.selected]);
    for (const id of this.selected) { const m = this.meshById.get(id); if (m) this.scene.remove(m); this.meshById.delete(id); }
    this.selected.clear();
    this._jointDirty = true; this._emitStats();
  }

  duplicateSelected() {
    if (!this.selected.size) return;
    this._pushHistory();
    const src = this.machine.parts.filter(p => this.selected.has(p.id));
    const newIds = [];
    for (const p of src) {
      const np = [p.pos[0] + 1, p.pos[1], p.pos[2] + 1];
      const npart = this.machine.add(p.type, np, p.rot, { ...p.props }, { q: p.q, tilt: p.tilt });
      if (!this.machine.collidesWith(np, npart, p.type, npart.id)) {
        this._addMesh(npart); newIds.push(npart.id);
      } else this.machine.remove([npart.id]);
    }
    if (newIds.length) this.selected = new Set(newIds);
    this._jointDirty = true; this._emitStats();
  }

  // rotate selected parts about their centroid by `deg` around world axis `axis`
  // (default: yaw). Falls back to rotating ghost when nothing selected.
  rotateSelected(dir = 1, axis = null, deg = 90) {
    if (this.selected.size) {
      const sel = this.machine.parts.filter(p => this.selected.has(p.id));
      const angle = (dir * deg * Math.PI) / 180;
      const dq = new THREE.Quaternion().setFromAxisAngle(
        axis || new THREE.Vector3(0, 1, 0), angle);
      // centroid (cell units)
      const c = [0, 0, 0];
      sel.forEach(p => p.pos.forEach((v, i) => c[i] += v / sel.length));
      const cv = new THREE.Vector3(c[0], c[1], c[2]);

      // compute candidate transforms; commit only non-colliding ones
      const moves = [];
      for (const p of sel) {
        const rel = new THREE.Vector3(p.pos[0], p.pos[1], p.pos[2]).sub(cv).applyQuaternion(dq).add(cv);
        const nq = dq.clone().multiply(partQuat(p));
        const orient = { q: [nq.x, nq.y, nq.z, nq.w] };
        const np = [rel.x, rel.y, rel.z];
        if (!this.machine.collidesWith(np, orient, p.type, p.id)) moves.push([p, np, nq]);
      }
      if (!moves.length) return;
      this._pushHistory();
      for (const [p, np, nq] of moves) {
        p.pos = np;
        setPartQuat(p, nq);
        const mesh = this.meshById.get(p.id);
        if (mesh) this._applyPartTransform(mesh, p);
      }
      this._jointDirty = true; this._emitStats();
    } else {
      // rotate ghost: yaw for Y axis, tilt for X/Z
      if (!axis || axis.y) this.ghostRot = (this.ghostRot + dir + 4) & 3;
      const step = dir * deg;
      this.ghostTilt[0] = (this.ghostTilt[0] + (axis ? axis.x : 0) * step + 360) % 360;
      this.ghostTilt[1] = (this.ghostTilt[1] + (axis ? axis.z : 0) * step + 360) % 360;
    }
  }

  nudgeSelected(dx, dy, dz) {
    if (!this.selected.size) return;
    // compute all moves first; only commit if something actually moves
    const moves = [];
    for (const p of this.machine.parts) {
      if (!this.selected.has(p.id)) continue;
      const np = [p.pos[0] + dx, p.pos[1] + dy, p.pos[2] + dz];
      if (JSON.stringify(np) !== JSON.stringify(p.pos) && !this.machine.collidesWith(np, p, p.type, p.id))
        moves.push([p, np]);
    }
    if (!moves.length) return;
    this._pushHistory();
    for (const [p, np] of moves) {
      p.pos = np;
      this._applyPartTransform(this.meshById.get(p.id), p);
    }
    this._jointDirty = true; this._emitStats();
  }

  copySelected() {
    const sel = this.machine.parts.filter(p => this.selected.has(p.id));
    if (!sel.length) return;
    const min = [1e9, 1e9, 1e9];
    sel.forEach(p => p.pos.forEach((v, i) => min[i] = Math.min(min[i], v)));
    this.clipboard = sel.map(p => ({
      type: p.type, rot: p.rot, props: { ...p.props },
      q: p.q ? [...p.q] : undefined, tilt: p.tilt ? [...p.tilt] : undefined,
      rel: [p.pos[0] - min[0], p.pos[1] - min[1], p.pos[2] - min[2]],
    }));
    this.onToast && this.onToast(`${sel.length} パーツをコピー`, 'ok');
  }

  pasteClipboard() {
    if (!this.clipboard.length) return;
    this._pushHistory();
    // paste offset: near ghost or +2 cells
    const off = [this.ghostPos[0] + 1, this.ghostPos[1], this.ghostPos[2] + 1];
    const newIds = [];
    for (const c of this.clipboard) {
      const np = [c.rel[0] + off[0], c.rel[1] + off[1], c.rel[2] + off[2]];
      const p = this.machine.add(c.type, np, c.rot, { ...c.props }, { q: c.q, tilt: c.tilt });
      if (!this.machine.collidesWith(np, p, c.type, p.id)) {
        this._addMesh(p); newIds.push(p.id);
      } else this.machine.remove([p.id]);
    }
    this.selected = new Set(newIds);
    this._jointDirty = true; this._emitStats();
  }

  // ---------- per-frame ----------
  update(dt) {
    const inp = this.input;
    // camera-relative? just screen axes: arrows pan ghost? No—ghost follows mouse.

    // rotate ghost / selected: Q/E yaw, Z/X pitch(X), C/V roll(Z)
    const ctrl = inp.down('ControlLeft') || inp.down('ControlRight');
    const AX = tmpV.set(1, 0, 0), AZ = _v2.set(0, 0, 1);
    if (inp.hit('KeyQ')) this.rotateSelected(1);
    if (inp.hit('KeyE')) this.rotateSelected(-1);
    if (!ctrl) {
      if (inp.hit('KeyZ')) this.rotateSelected(-1, AX, 90);
      if (inp.hit('KeyX')) this.rotateSelected(1, AX, 90);
      if (inp.hit('KeyC')) this.rotateSelected(-1, AZ, 90);
      if (inp.hit('KeyV')) this.rotateSelected(1, AZ, 90);
    }
    // mode switching: 1=select 2=place 3=move
    if (inp.hit('Digit1')) this.setMode('select');
    if (inp.hit('Digit2')) this.setMode('place');
    if (inp.hit('Digit3')) this.setMode('move');
    // nudge selected with arrows (fine) — shift for bigger
    const step = inp.down('ShiftLeft') || inp.down('ShiftRight') ? 1 : SNAP;
    if (this.selected.size) {
      if (inp.hit('ArrowLeft')) this.nudgeSelected(-step, 0, 0);
      if (inp.hit('ArrowRight')) this.nudgeSelected(step, 0, 0);
      if (inp.hit('ArrowUp')) this.nudgeSelected(0, 0, -step);
      if (inp.hit('ArrowDown')) this.nudgeSelected(0, 0, step);
      if (inp.hit('PageUp')) this.nudgeSelected(0, step, 0);
      if (inp.hit('PageDown')) this.nudgeSelected(0, -step, 0);
    }

    this._updateGhost();
    this._updateJointLines();
    this._updateSelectionBox();

    // mouse interactions
    if (inp.mouse.pressedBtn === 0 && inp.mouse.lmb) {
      // potential drag-orbit handled by camera module; here handle click vs drag on mouseup
    }
    if (inp.hit('Delete') || inp.hit('Backspace')) this.deleteSelected();
    if (inp.hit('KeyD') && (inp.down('ControlLeft') || inp.down('ControlRight'))) this.duplicateSelected();
    if (inp.hit('KeyC') && (inp.down('ControlLeft') || inp.down('ControlRight'))) this.copySelected();
    if (inp.hit('KeyV') && (inp.down('ControlLeft') || inp.down('ControlRight'))) this.pasteClipboard();
  }

  // ---------- mouse modes ----------
  onMouseDown(btn) {
    if (btn !== 0) return;
    const shift = this.input.down('ShiftLeft') || this.input.down('ShiftRight');

    if (this.mode === 'place') {
      // always allow placement attempt — face-attach keeps the ghost flush
      // against whatever is under the cursor, and validity is checked on drop
      this._clickPlace = true;
      return;
    }

    const id = this._pickPart();
    if (this.mode === 'select') {
      if (id != null) {
        if (shift) { if (this.selected.has(id)) this.selected.delete(id); else this.selected.add(id); }
        else this.selected = new Set([id]);
        this._emitStats();
      } else {
        // start screen-space marquee
        const m = this.input.mouse;
        const div = document.createElement('div');
        div.className = 'marquee';
        div.style.display = 'block';
        (document.getElementById('app') || document.body).appendChild(div);
        this._marquee = { x0: m.x, y0: m.y, x1: m.x, y1: m.y, div };
        this._updateMarqueeDiv();
      }
      return;
    }

    // move mode: click part -> (re)select + drag; empty -> nothing
    if (id != null) {
      if (shift) {
        if (this.selected.has(id)) this.selected.delete(id); else this.selected.add(id);
      } else if (!this.selected.has(id)) {
        this.selected = new Set([id]);
      }
      this.moveDrag = { id, start: this._groundHit(), moved: false, origPos: null };
    }
  }

  onMouseUp(btn, wasDrag) {
    if (btn !== 0) return;
    if (this.mode === 'place') {
      if (this._clickPlace && !wasDrag) {
        this._updateGhost(); // refresh ghost pos at the exact click pixel
        this.placeGhost();
      }
      this._clickPlace = false;
      return;
    }
    if (this.mode === 'select') {
      if (this._marquee) this._finishMarquee();
      return;
    }
    if (this.moveDrag) {
      const md = this.moveDrag; this.moveDrag = null;
      if (md.moved) { this._jointDirty = true; this._emitStats(); }
    }
  }

  _updateMarqueeDiv() {
    const q = this._marquee; if (!q) return;
    const x = Math.min(q.x0, q.x1), y = Math.min(q.y0, q.y1);
    const w = Math.abs(q.x1 - q.x0), h = Math.abs(q.y1 - q.y0);
    q.div.style.left = x + 'px'; q.div.style.top = y + 'px';
    q.div.style.width = w + 'px'; q.div.style.height = h + 'px';
  }

  _endMarquee() {
    if (this._marquee) { this._marquee.div.remove(); this._marquee = null; }
  }

  _finishMarquee() {
    const q = this._marquee; this._endMarquee();
    if (!q) return;
    const x0 = Math.min(q.x0, q.x1), x1 = Math.max(q.x0, q.x1);
    const y0 = Math.min(q.y0, q.y1), y1 = Math.max(q.y0, q.y1);
    if (x1 - x0 < 6 && y1 - y0 < 6) return; // treat as click, not drag
    const w = innerWidth, h = innerHeight;
    const v = new THREE.Vector3();
    const hit = new Set();
    for (const p of this.machine.parts) {
      v.set(p.pos[0] * G, p.pos[1] * G, p.pos[2] * G).project(this.camera);
      const sx = (v.x * 0.5 + 0.5) * w, sy = (-v.y * 0.5 + 0.5) * h;
      if (sx >= x0 && sx <= x1 && sy >= y0 && sy <= y1) hit.add(p.id);
    }
    const shift = this.input.down('ShiftLeft') || this.input.down('ShiftRight');
    this.selected = shift ? new Set([...this.selected, ...hit]) : hit;
    this._emitStats();
  }

  onMouseMove() {
    if (this._marquee) {
      this._marquee.x1 = this.input.mouse.x;
      this._marquee.y1 = this.input.mouse.y;
      this._updateMarqueeDiv();
      return;
    }
    if (this.mode === 'move' && this.moveDrag) {
      const hit = this._groundHit();
      if (!hit || !this.moveDrag.start) return;
      const dx = hit.x - this.moveDrag.start.x, dz = hit.z - this.moveDrag.start.z;
      const dy = hit.y - this.moveDrag.start.y;
      if (Math.abs(dx) + Math.abs(dy) + Math.abs(dz) > 0.05) {
        if (!this.moveDrag.moved) {
          this.moveDrag.moved = true;
          this._pushHistory();
          // record orig positions of all selected
          this.moveDrag.orig = new Map();
          for (const p of this.machine.parts) if (this.selected.has(p.id)) this.moveDrag.orig.set(p.id, [...p.pos]);
        }
        const ddx = this._snap(dx / G), ddy = this._snap(dy / G), ddz = this._snap(dz / G);
        for (const p of this.machine.parts) {
          if (!this.selected.has(p.id)) continue;
          const o = this.moveDrag.orig.get(p.id);
          const np = [o[0] + ddx, o[1] + ddy, o[2] + ddz];
          if (!this._collidesExcept(np, p, this.selected)) {
            p.pos = np; this._applyPartTransform(this.meshById.get(p.id), p);
          }
        }
      }
    }
  }

  _updateSelectionBox() {
    if (!this.selected.size) { if (this._selBox3) this._selBox3.visible = false; return; }
    let min = [1e9, 1e9, 1e9], max = [-1e9, -1e9, -1e9];
    for (const p of this.machine.parts) {
      if (!this.selected.has(p.id)) continue;
      const b = partAABB(p);
      for (let i = 0; i < 3; i++) { min[i] = Math.min(min[i], b.min[i]); max[i] = Math.max(max[i], b.max[i]); }
    }
    if (!this._selBox3) {
      this._selBox3 = new THREE.Box3Helper(new THREE.Box3(), 0xffd54a);
      this.scene.add(this._selBox3);
    }
    this._selBox3.box.min.set(min[0] * G, min[1] * G, min[2] * G);
    this._selBox3.box.max.set(max[0] * G, max[1] * G, max[2] * G);
    this._selBox3.visible = true;
  }

  _collidesExcept(pos, orient, exceptSet) {
    const type = typeof orient === 'object' && orient.type ? orient.type : this.selectedType;
    const dims = this.machine._orientDims(type, orient);
    const box = {
      min: [pos[0] - dims[0] / 2, pos[1] - dims[1] / 2, pos[2] - dims[2] / 2],
      max: [pos[0] + dims[0] / 2, pos[1] + dims[1] / 2, pos[2] + dims[2] / 2],
    };
    for (const p of this.machine.parts) {
      if (exceptSet.has(p.id)) continue;
      if (overlapsCell(box, partAABB(p), -0.001)) return true;
    }
    return false;
  }

  // COM marker for whole machine
  updateCOMMarker() {
    const st = this.machine.stats();
    if (!this._comMarker) {
      this._comMarker = new THREE.Mesh(new THREE.SphereGeometry(0.12, 12, 8),
        new THREE.MeshBasicMaterial({ color: 0xff5252 }));
      this._comLine = new THREE.Line(
        new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(), new THREE.Vector3()]),
        new THREE.LineBasicMaterial({ color: 0xff5252, transparent: true, opacity: 0.5 }));
      this.scene.add(this._comMarker, this._comLine);
    }
    this._comMarker.position.set(st.com[0] * G, st.com[1] * G, st.com[2] * G);
    const base = new THREE.Vector3(0, this.terrainHeight(0, 0), 0);
    const pos = this._comLine.geometry.attributes.position;
    pos.setXYZ(0, base.x, base.y, base.z);
    pos.setXYZ(1, st.com[0] * G, st.com[1] * G, st.com[2] * G);
    pos.needsUpdate = true;
    this._updateThrustViz(st);
    this._updateWarnings(st);
  }

  // ---------- flight build-mode visualization ----------
  _thrustViz = null;
  _updateThrustViz(stats) {
    if (!this._thrustViz) {
      this._thrustViz = new THREE.Group();
      this.scene.add(this._thrustViz);
    }
    const grp = this._thrustViz;
    while (grp.children.length) grp.remove(grp.children[0]);
    const st = stats || this.machine.stats();
    for (const p of this.machine.parts) {
      const def = PARTS[p.type];
      let axis = null, color = 0x4fc3f7, len = 1;
      if (def.liftFan || def.thrustY) { axis = _v2.set(0, 1, 0); color = 0x4fc3f7; len = 1.6; }
      else if (def.propeller) { axis = _v2.set(0, 0, 1); color = 0xffa040; len = 1.8; }
      else if (def.thruster) {
        const a = def.thrusterAxis || 'z';
        axis = a === 'x' ? _v2.set(1, 0, 0) : a === 'y' ? _v2.set(0, 1, 0) : _v2.set(0, 0, 1);
        color = 0x66bb6a; len = 1.4;
      } else if (def.lift) { axis = _v2.set(0, 1, 0); color = 0xffe08a; len = 2.2; }
      else if (def.wing) { axis = _v2.set(0, 1, 0); color = 0x8ab4ff; len = 1.2; }
      else continue;
      const q = partQuat(p).clone();
      const tilt = p.props?.tilt || 0;
      if (tilt) q.multiply(new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), tilt * Math.PI / 180));
      const dir = axis.clone().applyQuaternion(q).normalize();
      const arrow = new THREE.ArrowHelper(dir, new THREE.Vector3(p.pos[0] * G, p.pos[1] * G, p.pos[2] * G),
        len * (0.6 + Math.min(1, (def.power || def.lift || 100) / 400)), color, 0.25, 0.15);
      grp.add(arrow);
    }
    // machine forward/up axes at COM
    if (this._axisHelpers == null) {
      this._axisHelpers = new THREE.Group();
      this.scene.add(this._axisHelpers);
    }
    const ah = this._axisHelpers;
    while (ah.children.length) ah.remove(ah.children[0]);
    const com = new THREE.Vector3(st.com[0] * G, st.com[1] * G, st.com[2] * G);
    ah.add(new THREE.ArrowHelper(new THREE.Vector3(0, 0, 1), com, 1.6, 0xffd27a, 0.3, 0.18)); // 前方
    ah.add(new THREE.ArrowHelper(new THREE.Vector3(0, 1, 0), com, 1.6, 0x66ff88, 0.3, 0.18)); // 上方向
  }

  _warningsCache = '';
  _updateWarnings(st) {
    // compute flight capability warnings -> appended to stats display
    const warns = [];
    let liftPower = 0, hasBattery = false, hasSeat = false, hasFlightPart = false;
    for (const p of this.machine.parts) {
      const d = PARTS[p.type];
      if (d.liftFan || d.propeller || d.thruster || d.lift || d.wing) hasFlightPart = true;
      if (d.liftFan) liftPower += d.power * (p.props?.throttle ?? 1);
      if (d.battery) hasBattery = true;
      if (d.seat) hasSeat = true;
    }
    if (hasFlightPart) {
      const weight = st.mass * 9.81;
      if (liftPower > 0 && liftPower < weight * 0.85) warns.push('リフト推力が不足している可能性');
      if (liftPower === 0 && !this.machine.parts.some(p => PARTS[p.type].lift)) warns.push('浮上手段がありません');
      if (!hasBattery) warns.push('バッテリーがありません');
      if (!hasSeat) warns.push('操縦席がありません（重心側ボディで制御）');
    }
    const key = warns.join('|');
    if (key !== this._warningsCache) {
      this._warningsCache = key;
      this._lastWarnings = warns;
      this._emitStats();
    }
  }

  clearVisuals() {
    for (const [, m] of this.meshById) this.scene.remove(m);
    this.meshById.clear();
    this._jointDirty = true;
    if (this._jointLines) { this.scene.remove(this._jointLines); this._jointLines = null; }
    if (this._comMarker) { this.scene.remove(this._comMarker, this._comLine); this._comMarker = null; }
    if (this._thrustViz) { this.scene.remove(this._thrustViz); this._thrustViz = null; }
    if (this._axisHelpers) { this.scene.remove(this._axisHelpers); this._axisHelpers = null; }
    if (this._selBox3) { this.scene.remove(this._selBox3); this._selBox3 = null; }
    this.ghost.visible = false;
    if (this._selBox3) this._selBox3.visible = false;
    while (this._markers.children.length) this._markers.remove(this._markers.children[0]);
  }
}

function V(x, y, z) { return new THREE.Vector3(x, y, z); }
function resetIdCounter(machine) {
  let max = 0;
  for (const p of machine.parts) max = Math.max(max, p.id);
  setNextId(max + 1);
}
