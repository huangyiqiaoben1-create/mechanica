import RAPIER from '@dimforge/rapier3d-compat';
import * as THREE from 'three';
import { PARTS, G, rotDims, partQuat, partAxisX, partForward, aabbDims } from '../parts/defs.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const Q = () => new THREE.Quaternion();

// Fixed physics step
export const PHYS_DT = 1 / 60;

export class Sim {
  constructor() {
    this.world = null;
    this.bodies = [];        // rapier bodies
    this.partBody = new Map(); // partId -> {body, localPos:V3, localQuat:Q, def}
    this.jointMotors = [];   // {joint, bodyA, bodyB, kind, part, axisLocal, dir, power, wheelBody, wheelPart}
    this.props = [];         // stage props {body, mesh, kind, radius}
    this.charge = 0; this.chargeMax = 0;
    this.enginesOn = false;
    this.torqueK = 12;
    this.time = 0;
    this.waterLevel = -999;
    this.terrainFriction = 0.9;
    this._tmpM = new THREE.Matrix4();
    this._tmpV = new THREE.Vector3();
    this._tmpV2 = new THREE.Vector3();
    this._tmpQ = new THREE.Quaternion();
  }

  async init() { await RAPIER.init(); }

  dispose() { if (this.world) { this.world.free(); this.world = null; } this.bodies = []; this.partBody.clear(); this.jointMotors = []; this.props = []; }

  // machine: Machine instance; plan: machine.buildPlan(); spawn: {pos:V3, yaw}
  // terrainMesh: THREE.Mesh used to build trimesh collider; waterLevel
  build(machine, plan, spawn, terrainData, props = []) {
    this.dispose();
    const world = new RAPIER.World({ x: 0, y: -9.81, z: 0 });
    this.world = world;
    world.timestep = PHYS_DT;

    // ---- terrain collider (trimesh) ----
    if (terrainData) {
      const g = terrainData.geometry;
      const pos = g.attributes.position;
      const idx = g.index;
      const verts = new Float32Array(pos.array);
      const indices = idx ? new Uint32Array(idx.array) : null;
      const td = RAPIER.ColliderDesc.trimesh(verts, indices)
        .setFriction(this.terrainFriction).setRestitution(0.05);
      world.createCollider(td);
    }

    // static prop colliders (trees/rocks)
    if (terrainData && terrainData.staticColliders) {
      for (const c of terrainData.staticColliders) {
        if (c.type === 'cyl') {
          world.createCollider(RAPIER.ColliderDesc.cylinder(c.h / 2, c.r).setTranslation(c.x, c.y, c.z).setFriction(0.8));
        } else {
          world.createCollider(RAPIER.ColliderDesc.cuboid(c.hx, c.hy, c.hz).setTranslation(c.x, c.y, c.z).setFriction(0.85));
        }
      }
    }

    // ---- machine bodies ----
    const rootPos = spawn.pos.clone();
    const rootQ = new THREE.Quaternion().setFromAxisAngle(V(0, 1, 0), spawn.yaw || 0);

    // group -> body
    const bodyByGroup = new Array(plan.groups.length).fill(null);
    const bodyMassInfo = [];

    plan.groups.forEach((partIdxs, gi) => {
      const desc = RAPIER.RigidBodyDesc.dynamic()
        .setTranslation(rootPos.x, rootPos.y, rootPos.z)
        .setRotation({ x: rootQ.x, y: rootQ.y, z: rootQ.z, w: rootQ.w })
        .setLinearDamping(0.05).setAngularDamping(0.4)
        .setCanSleep(true);
      const body = world.createRigidBody(desc);
      bodyByGroup[gi] = body;
      this.bodies.push(body);

      for (const pi of partIdxs) {
        const part = machine.parts[pi];
        const def = PARTS[part.type];
        const pq = partQuat(part); // full orientation (yaw + tilt)
        const px = part.pos[0] * G, py = part.pos[1] * G, pz = part.pos[2] * G;

        let cd;
        if (def.collider === 'wheel') {
          const r = def.wheelR * G;
          const w = def.cells[0] * G; // thickness along local X (unrotated)
          // cylinder default axis Y -> rotate so axis = part local +X
          const axisFix = new THREE.Quaternion().setFromAxisAngle(V(0, 0, 1), -Math.PI / 2);
          const rot = pq.clone().multiply(axisFix);
          cd = RAPIER.ColliderDesc.cylinder(w / 2, r * 0.96)
            .setTranslation(px, py, pz)
            .setRotation({ x: rot.x, y: rot.y, z: rot.z, w: rot.w })
            .setMass(def.mass).setFriction(def.friction).setRestitution(0.2);
        } else {
          const dims = def.cells; // full orientation handled by quaternion
          cd = RAPIER.ColliderDesc.cuboid(dims[0] * G / 2, dims[1] * G / 2, dims[2] * G / 2)
            .setTranslation(px, py, pz)
            .setRotation({ x: pq.x, y: pq.y, z: pq.z, w: pq.w })
            .setMass(def.mass).setFriction(def.friction).setRestitution(0.1);
        }
        world.createCollider(cd, body);

        this.partBody.set(part.id, {
          body, part, def,
          localPos: V(px, py, pz),
          localQuat: pq,
          groupIndex: gi,
        });
      }
    });

    // ---- joints ----
    // anchor/axis stored in machine-local space; bodies share initial frame => same local coords
    for (const j of plan.joints) {
      const bA = bodyByGroup[j.a], bB = bodyByGroup[j.b];
      if (!bA || !bB) continue;
      const anchor = { x: j.anchor[0] * G, y: j.anchor[1] * G, z: j.anchor[2] * G };
      const ax = j.axis;
      const jd = j.kind === 'spherical' ? RAPIER.JointData.spherical
        : (RAPIER.JointData[j.kind] || RAPIER.JointData.revolute);
      const data = j.kind === 'spherical'
        ? jd(anchor, { ...anchor })
        : jd(anchor, { ...anchor }, { x: ax[0], y: ax[1], z: ax[2] });
      const joint = world.createImpulseJoint(data, bA, bB, true);

      // find owner part = the specific jointed part (ownerId), fallback to any wheel/joint part
      let ownerInfo = null;
      const candidates = [...plan.groups[j.a], ...plan.groups[j.b]].map(pi => machine.parts[pi]);
      const ownerPart = candidates.find(p => p.id === j.ownerId)
        || candidates.find(p => PARTS[p.type].wheelR || PARTS[p.type].jointAxis);
      if (ownerPart) ownerInfo = { part: ownerPart, def: PARTS[ownerPart.type], pb: this.partBody.get(ownerPart.id) };
      const motor = {
        joint, bA, bB, axisLocal: V(ax[0], ax[1], ax[2]).normalize(),
        anchorLocal: V(anchor.x, anchor.y, anchor.z),
        kind: j.kind, wheel: j.wheel, owner: ownerInfo,
      };
      this.jointMotors.push(motor);
    }

    // ---- stage props ----
    for (const pr of props) this._spawnProp(pr);

    // ---- battery ----
    this.chargeMax = 0;
    for (const [, pb] of this.partBody) if (pb.def.battery) this.chargeMax += pb.def.battery;
    this.charge = this.chargeMax;
    this._machine = machine; this._plan = plan;
    return this;
  }

  _spawnProp(pr) {
    // pr: {kind:'crate'|'target'|'ball', pos:V3, vel?, yaw?, size?, color?}
    let body;
    const pp = Array.isArray(pr.pos) ? { x: pr.pos[0], y: pr.pos[1], z: pr.pos[2] } : pr.pos;
    const rbDesc = pr.fixed
      ? RAPIER.RigidBodyDesc.fixed().setTranslation(pp.x, pp.y, pp.z)
      : RAPIER.RigidBodyDesc.dynamic()
          .setTranslation(pp.x, pp.y, pp.z)
          .setRotation(pr.quat || { x: 0, y: 0, z: 0, w: 1 })
          .setLinearDamping(0.1).setAngularDamping(0.3);
    body = this.world.createRigidBody(rbDesc);
    const s = (pr.size || 0.6);
    this.world.createCollider(
      RAPIER.ColliderDesc.cuboid(s / 2, s / 2, s / 2).setMass(pr.mass || 8).setFriction(0.9),
      body);
    const mesh = new THREE.Mesh(
      new THREE.BoxGeometry(s, s, s),
      new THREE.MeshStandardMaterial({ color: pr.color || 0xb08050, roughness: 0.8 }));
    mesh.castShadow = mesh.receiveShadow = true;
    this.props.push({ body, mesh, kind: pr.kind, radius: s * 0.8, fixed: !!pr.fixed });
    return mesh;
  }

  addPropMesh(mesh) { /* props' meshes added to scene by caller via getPropMeshes */ }
  getPropMeshes() { return this.props.map(p => p.mesh); }

  setTerrainFriction(f) { this.terrainFriction = f; }
  setWaterLevel(y) { this.waterLevel = y; }
  setWind(x, z, strength) { this.wind = strength > 0 ? { x, z, s: strength } : null; }

  // inputs: {throttle:-1..1, steer:-1..1, enginesOn}
  step(dt, input = {}) {
    if (!this.world) return;
    const h = PHYS_DT;
    let acc = dt;
    let steps = 0;
    while (acc >= h && steps < 10) {
      // Rapier does NOT auto-reset external forces — clear before re-applying
      for (const b of this.bodies) { b.resetForces(); b.resetTorques(); }
      this._applyControls(input, h);
      this._applyEnvironment(h);
      this.world.step();
      this.time += h;
      acc -= h; steps++;
    }
    // battery drain (real-time, per sim second approx) + solar trickle
    if (this.chargeMax > 0) {
      for (const [, pb] of this.partBody) {
        if (pb.def.solar) this.charge = Math.min(this.chargeMax, this.charge + pb.def.solar * dt);
      }
    }
    if (input.enginesOn && this.charge > 0) {
      let draw = 0;
      for (const [, pb] of this.partBody) {
        const d = pb.def;
        if (!d.powered || !d.draw) continue;
        const act = 0.25 + 0.75 * Math.abs(input.throttle || 0);
        draw += d.draw * act;
      }
      this.charge = Math.max(0, this.charge - draw * dt * 0.5);
      if (this.charge <= 0) input.enginesOn = false;
    }
    this.enginesOn = !!input.enginesOn;
  }

  _applyControls(input, h) {
    const on = input.enginesOn && this.charge > 0;
    const throttle = on ? (input.throttle || 0) : 0;
    const steer = on ? (input.steer || 0) : 0;

    // classify wheel sides relative to seat (machine-local approx via world positions)
    // precompute seat frame once per call
    let seatPB = null, seatPos = null, seatRight = null, seatFwd = null;
    // prefer a driver seat (non-passive); fall back to any seat
    const seatParts = [...this.partBody.values()].filter(pb => pb.def.seat);
    const driver = seatParts.find(pb => !pb.def.passiveSeat) || seatParts[0];
    if (driver) {
      const pb = driver;
      seatPB = pb;
      const t = pb.body.translation(), r = pb.body.rotation();
      const bq = new THREE.Quaternion(r.x, r.y, r.z, r.w);
      seatPos = this._partWorldPos(pb, t, bq);
      seatRight = V(1, 0, 0).applyQuaternion(pb.localQuat).applyQuaternion(bq);
      seatFwd = V(0, 0, 1).applyQuaternion(pb.localQuat).applyQuaternion(bq);
    }

    for (const m of this.jointMotors) {
      if (m.wheel && m.owner) {
        const pb = m.owner.pb;
        const def = pb.def;
        if (!def.powered || !def.power) continue; // passive wheel = free roller
        const axW = this._axisWorld(pb.body, m.axisLocal);
        // Rolling ω for forward motion is along up × forward. Project that onto
        // the wheel axle — self-corrects for mirrored/backwards wheel mounts and
        // is immune to the wheel's own spin (unlike partFwd·seatFwd which flips).
        let sgn = pb.part.props?.dir === -1 ? -1 : 1;
        if (seatFwd) {
          const roll = V(0, 1, 0).cross(V(seatFwd.x, 0, seatFwd.z).normalize());
          const align = axW.dot(roll);
          if (Math.abs(align) < 0.2) continue; // axle vertical: cannot drive
          sgn *= Math.sign(align);
        }
        // steering: differential by side
        let thr = throttle;
        if (steer !== 0 && seatPos) {
          const wt = this.partWorldPosition(pb.part.id, this._tmpV2);
          const side = Math.sign(V(wt.x - seatPos.x, 0, wt.z - seatPos.z).dot(V(seatRight.x, 0, seatRight.z)));
          thr = throttle + steer * 0.9 * (side >= 0 ? 1 : -1) * Math.abs(throttle);
          thr = Math.max(-1, Math.min(1, thr));
        }
        const tau = thr * def.power * sgn * this.torqueK;
        pb.body.addTorque({ x: axW.x * tau, y: axW.y * tau, z: axW.z * tau }, true);
      } else if (m.owner && m.owner.def.jointAxis && m.owner.def.powered) {
        // actuator: equal & opposite torque on both bodies
        const def = m.owner.def;
        const pprop = m.owner.part.props || {};
        const speed = pprop.speed ?? def.props?.speed?.def ?? 1;
        const sgn = pprop.dir === -1 ? -1 : 1;
        const tau = sgn * speed * def.power * 9;
        const axW2 = this._axisWorld(m.bA, m.axisLocal);
        m.bA.addTorque({ x: -axW2.x * tau, y: -axW2.y * tau, z: -axW2.z * tau }, true);
        m.bB.addTorque({ x: axW2.x * tau, y: axW2.y * tau, z: axW2.z * tau }, true);
      } else if (m.kind === 'prismatic' && m.owner && m.owner.def.powered) {
        // linear actuator: equal & opposite forces along the slide axis,
        // applied at the joint anchor so no parasitic torque is introduced
        const def = m.owner.def;
        const pprop = m.owner.part.props || {};
        const speed = pprop.speed ?? def.props?.speed?.def ?? 1;
        const sgn = pprop.dir === -1 ? -1 : 1;
        const F = sgn * speed * def.power * 30 * this.torqueK;
        const axW3 = this._axisWorld(m.bA, m.axisLocal);
        const aA = this._localToWorld(m.bA, m.anchorLocal);
        const aB = this._localToWorld(m.bB, m.anchorLocal);
        m.bA.addForceAtPoint({ x: -axW3.x * F, y: -axW3.y * F, z: -axW3.z * F }, aA, true);
        m.bB.addForceAtPoint({ x: axW3.x * F, y: axW3.y * F, z: axW3.z * F }, aB, true);
      }
    }

    // balloons: upward lift force at part position
    for (const [, pb] of this.partBody) {
      const def = pb.def;
      if (!def.lift || !on) continue;
      const t = pb.body.translation(), r = pb.body.rotation();
      const bq = new THREE.Quaternion(r.x, r.y, r.z, r.w);
      const p = this._partWorldPos(pb, t, bq);
      pb.body.addForceAtPoint({ x: 0, y: def.lift, z: 0 }, { x: p.x, y: p.y, z: p.z }, true);
    }
    // propellers: thrust along part local +Z
    for (const [, pb] of this.partBody) {
      const def = pb.def;
      if (!def.propeller || !on) continue;
      const thr = seatPB ? Math.abs(input.throttle || 0)
        : (pb.part.props?.throttle ?? def.props?.throttle?.def ?? 1);
      const dirSign = input.throttle < 0 ? -1 : 1;
      const t = pb.body.translation(), r = pb.body.rotation();
      const bq = new THREE.Quaternion(r.x, r.y, r.z, r.w);
      const axis = def.thrustY ? V(0, 1, 0) : V(0, 0, 1);
      const fwd = axis.applyQuaternion(pb.localQuat).applyQuaternion(bq);
      const p = this._partWorldPos(pb, t, bq);
      const F = def.power * thr * dirSign;
      pb.body.addForceAtPoint({ x: fwd.x * F, y: fwd.y * F, z: fwd.z * F }, { x: p.x, y: p.y, z: p.z }, true);
      // spin visual torque
      pb.body.addTorque({ x: fwd.x * 2, y: fwd.y * 2, z: fwd.z * 2 }, true);
    }
  }

  _axisWorld(body, axisLocal) {
    const r = body.rotation();
    const q = new THREE.Quaternion(r.x, r.y, r.z, r.w);
    return axisLocal.clone().applyQuaternion(q);
  }

  // body-local point -> world position
  _localToWorld(body, v) {
    const t = body.translation(), r = body.rotation();
    const q = new THREE.Quaternion(r.x, r.y, r.z, r.w);
    const w = v.clone().applyQuaternion(q);
    return { x: t.x + w.x, y: t.y + w.y, z: t.z + w.z };
  }

  _partWorldPos(pb, bodyT, bodyQ) {
    // world pos = bodyT + bodyQ * localPos
    const lp = pb.localPos.clone().applyQuaternion(bodyQ);
    return V(bodyT.x + lp.x, bodyT.y + lp.y, bodyT.z + lp.z);
  }

  _applyEnvironment(h) {
    // wind: light constant push + turbulence, scaled by exposed area ~ mass^0.4
    if (this.wind) {
      const t = this.time;
      for (const body of this.bodies) {
        const m = Math.max(body.mass(), 1);
        const turb = 0.6 + 0.4 * Math.sin(t * 1.7 + body.translation().x * 0.3 + body.translation().z * 0.2);
        const a = this.wind.s * turb;
        body.addForce({
          x: this.wind.x * a * Math.pow(m, 0.55),
          y: 0,
          z: this.wind.z * a * Math.pow(m, 0.55),
        }, true);
      }
    }
    if (this.waterLevel < -900) return;
    const rho = 1000, g = 9.81;
    const Gm = G; // cell->m
    for (const body of this.bodies) {
      const t = body.translation();
      const r = body.rotation();
      const bq = new THREE.Quaternion(r.x, r.y, r.z, r.w);
      // submerged volume estimate: iterate parts of this body
      let vSub = 0, partCount = 0;
      for (const [pid, pb] of this.partBody) {
        if (pb.body !== body) continue;
        partCount++;
        const dims = aabbDims(pb.def.cells, pb.localQuat);
        const wp = this._partWorldPos(pb, t, bq);
        const hM = dims[1] * Gm;
        const vol = dims[0] * dims[1] * dims[2] * Gm ** 3;
        const buoyMul = pb.def.buoyant || 1;
        const frac = Math.max(0, Math.min(1, (this.waterLevel - (wp.y - hM / 2)) / Math.max(hM, 0.01)));
        vSub += vol * frac * buoyMul;
      }
      if (vSub > 0) {
        const F = rho * g * vSub * 0.001; // scaled (game units)
        body.addForce({ x: 0, y: F, z: 0 }, true);
        // water drag
        const lv = body.linvel();
        body.addForce({ x: -lv.x * 2.2, y: 0, z: -lv.z * 2.2 }, true);
      }
    }
  }

  // world-space position of a part (for sensors/camera)
  partWorldPosition(partId, out = new THREE.Vector3()) {
    const pb = this.partBody.get(partId);
    if (!pb) return out.set(0, 0, 0);
    const t = pb.body.translation(), r = pb.body.rotation();
    const bq = new THREE.Quaternion(r.x, r.y, r.z, r.w);
    return this._partWorldPos(pb, t, bq);
  }

  machineCOM(out = new THREE.Vector3()) {
    // mass-weighted average of part world positions
    let mass = 0; out.set(0, 0, 0);
    for (const [, pb] of this.partBody) {
      const p = this.partWorldPosition(pb.part.id, this._tmpV);
      out.addScaledVector(p, pb.def.mass);
      mass += pb.def.mass;
    }
    if (mass > 0) out.multiplyScalar(1 / mass);
    return out;
  }

  seatWorldInfo() {
    for (const [, pb] of this.partBody) {
      if (!pb.def.seat) continue;
      const t = pb.body.translation(), r = pb.body.rotation();
      const bq = new THREE.Quaternion(r.x, r.y, r.z, r.w);
      const pos = this._partWorldPos(pb, t, bq).add(V(0, 0.6, 0));
      const fwd = V(0, 0, 1).applyQuaternion(pb.localQuat).applyQuaternion(bq);
      const right = V(1, 0, 0).applyQuaternion(pb.localQuat).applyQuaternion(bq);
      const up = V(0, 1, 0).applyQuaternion(pb.localQuat).applyQuaternion(bq);
      return { pos, fwd, right, up, body: pb.body };
    }
    return null;
  }

  // write body transforms into meshes: mesh.matrix = bodyMatrix * localMatrix
  syncMeshes(meshById) {
    if (!this.world) return;
    const m = this._tmpM;
    for (const [pid, pb] of this.partBody) {
      const mesh = meshById.get(pid);
      if (!mesh) continue;
      const t = pb.body.translation(), r = pb.body.rotation();
      const bs = pb.body.scale ? pb.body.scale() : { x: 1, y: 1, z: 1 };
      m.compose(
        V(t.x, t.y, t.z),
        new THREE.Quaternion(r.x, r.y, r.z, r.w),
        V(bs.x, bs.y, bs.z));
      // local part transform: translate(localPos) * localQuat * scale(G)
      const lm = new THREE.Matrix4().compose(pb.localPos, pb.localQuat, V(G, G, G));
      m.multiply(lm);
      mesh.matrixAutoUpdate = false;
      mesh.matrix.copy(m);
      mesh.matrixWorldNeedsUpdate = true;
    }
    for (const p of this.props) {
      const t = p.body.translation(), r = p.body.rotation();
      p.mesh.position.set(t.x, t.y, t.z);
      p.mesh.quaternion.set(r.x, r.y, r.z, r.w);
    }
  }

  allDynamicBodies() { return this.bodies; }
}
