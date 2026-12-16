import * as THREE from 'three';
import { PARTS, G } from '../parts/defs.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const lerp = (a, b, t) => a + (b - a) * t;

// Default key bindings per control axis (KeyboardEvent.code)
export const AXIS_KEYS = {
  throttle:  ['KeyW', 'KeyS'],
  pitch:     ['ArrowUp', 'ArrowDown'],
  roll:      ['ArrowLeft', 'ArrowRight'],
  yaw:       ['KeyA', 'KeyD'],
  lift:      ['KeyW', 'KeyS'],
  strafeX:   ['KeyQ', 'KeyE'],
  strafeZ:   ['PageUp', 'PageDown'],
};
export const FLIGHT_MODES = ['simple', 'advanced', 'custom'];
export const FLIGHT_MODE_LABEL = { simple: '簡易', advanced: '詳細', custom: 'カスタム' };

// PID controller with anti-windup
class PID {
  constructor(kp, ki, kd, iMax) {
    this.kp = kp; this.ki = ki; this.kd = kd; this.iMax = iMax;
    this.i = 0; this.prev = 0;
  }
  reset() { this.i = 0; this.prev = 0; }
  update(err, dt) {
    this.i = clamp(this.i + err * dt, -this.iMax, this.iMax);
    const d = (err - this.prev) / Math.max(dt, 1e-4);
    this.prev = err;
    return this.kp * err + this.ki * this.i + this.kd * d;
  }
}

// ------------------------------------------------------------------
// FlightControl - per-test-run flight dynamics manager.
// apply() is called once per physics substep from Sim._applyControls.
// ------------------------------------------------------------------
export class FlightControl {
  constructor(sim) {
    this.sim = sim;
    this.mode = 'simple';
    this.altHold = false;
    this.levelHold = false;
    this.headingHold = false;
    this._altTarget = null;
    this._pidAlt = new PID(1.6, 0.55, 0.35, 300);
    this._scanKey = -1;
    this.effectors = null;
    this.hasFlight = false;
    this.telemetry = null;
    this.flightState = 'ground';
    this._vsmooth = 0;
    this._vent = new Map();      // body -> venting amount 0..1
    this._iP = 0; this._iR = 0;  // attitude PI integrators
  }

  setMode(m) { if (FLIGHT_MODES.includes(m)) this.mode = m; }
  cycleMode() { const i = FLIGHT_MODES.indexOf(this.mode); this.setMode(FLIGHT_MODES[(i + 1) % 3]); }

  // ---------- effector scan ----------
  scan() {
    const sim = this.sim;
    const key = sim.partBody.size;
    if (this.effectors && this._scanKey === key) return this.effectors;
    this._scanKey = key;

    const eff = {
      fans: [], props: [], balloons: [], wings: [], surfaces: [],
      thrusters: [], vents: [],
      hasFC: false, hasAltHold: false, hasSeat: false,
      totalMass: 0, com: V(),
    };
    for (const [, pb] of sim.partBody) {
      const def = pb.def;
      eff.totalMass += def.mass;
      eff.com.addScaledVector(pb.localPos, def.mass);
      const e = {
        pb, def, part: pb.part,
        pos: pb.localPos.clone(),   // machine-local == body-local at t=0
        maxThrust: def.power || def.lift || 0,
        out: 0, _stall: false,
      };
      if (def.seat) { eff.hasSeat = true; eff.seat = pb; }
      if (def.liftFan) { e.axisLocal = thrusterAxis(pb, def); eff.fans.push(e); }
      else if (def.propeller) { e.axisLocal = thrusterAxis(pb, def); eff.props.push(e); }
      else if (def.thruster) { e.axisLocal = thrusterAxis(pb, def); eff.thrusters.push(e); }
      else if (def.lift) { eff.balloons.push(e); }
      else if (def.wing) { eff.wings.push(e); }
      else if (def.controlSurface) { eff.surfaces.push(e); }
      else if (def.vent) { eff.vents.push(e); }
      if (def.flightController) eff.hasFC = true;
      if (def.altHold) eff.hasAltHold = true;
    }
    if (eff.totalMass > 0) eff.com.multiplyScalar(1 / eff.totalMass);
    this.effectors = eff;
    this.hasFlight = eff.fans.length + eff.props.length + eff.thrusters.length +
                     eff.balloons.length + eff.wings.length + eff.surfaces.length > 0;
    return eff;
  }

  // ---------- input ----------
  _axes(input) {
    const ax = {};
    for (const name of Object.keys(AXIS_KEYS)) ax[name] = 0;
    const k = input.keys;
    if (k) {
      for (const [name, [kp, kn]] of Object.entries(AXIS_KEYS)) {
        if (k.down(kp)) ax[name] += 1;
        if (k.down(kn)) ax[name] -= 1;
      }
    }
    // ground-style smoothed inputs still feed throttle/yaw
    if (input.throttle) ax.throttle = input.throttle;
    if (input.steer) ax.yaw = input.steer;
    for (const n of Object.keys(ax)) ax[n] = clamp(ax[n], -1, 1);
    return ax;
  }

  // per-part value: custom mode uses props.ctrl binding + optional key overrides
  _partAxisValue(e, ax, input) {
    const ctrl = e.part.props?.ctrl || 'auto';
    if (ctrl === 'off') return 0;
    if (ctrl === 'logic') return clamp(e.part._logicOut ?? 0, 0, 1);
    const axis = ctrl === 'auto' ? defaultAxisFor(e.def) : ctrl;
    if (!axis || !(axis in ax)) return 0;
    if (this.mode === 'custom' && e.part.props?.keyP && input.keys) {
      let v = 0;
      if (input.keys.down(e.part.props.keyP)) v += 1;
      if (e.part.props.keyN && input.keys.down(e.part.props.keyN)) v -= 1;
      return clamp(v, -1, 1);
    }
    return ax[axis];
  }

  // ---------- main per-substep apply ----------
  apply(h, input) {
    const eff = this.scan();
    if (!this.hasFlight) { this.telemetry = null; return; }
    const on = input.enginesOn && this.sim.charge > 0;
    const axIt = this._axes(input);
    const simple = this.mode === 'simple';
    const custom = this.mode === 'custom';

    // feature gates
    this.altHold = !!input.altHold && (eff.hasAltHold || eff.hasFC);
    this.levelHold = !!input.levelHold && eff.hasFC;
    this.headingHold = !!input.headingHold && eff.hasFC;

    const rb = this._refBody(eff);
    if (!rb) return;
    const rq = bodyQuat(rb);
    const linvel = rb.linvel();
    const angvel = rb.angvel();

    // ================= LIFT FANS (hover) =================
    const weight = eff.totalMass * 9.81;
    const climbCmd = axIt.lift; // W/S = climb/descend demand
    // reserve ~25% of fan thrust for attitude control: cap vertical demand
    const fanMax = eff.fans.reduce((s, e) =>
      s + (e.part.props?.ctrl === 'off' ? 0 : e.maxThrust), 0);
    const liftHeadroom = Math.max(0, fanMax * 0.85 - weight);

    // altitude hold PID on machine vertical channel
    let altErrForce = 0;
    const com = this.sim.machineCOM(_v1);
    if (this.altHold) {
      if (this._altTarget == null) this._altTarget = com.y;
      this._altTarget += climbCmd * 3.0 * h;   // W/S trims target altitude
      const err = this._altTarget - com.y;
      altErrForce = clamp(this._pidAlt.update(err, h) * eff.totalMass * 0.35,
        -weight * 0.7, liftHeadroom);
    } else {
      this._pidAlt.reset();
      this._altTarget = null;
    }
    const maxClimbAccel = liftHeadroom / Math.max(eff.totalMass, 1);
    const climbAccel = this.altHold ? 0 : clamp(climbCmd * 4.0, -4, maxClimbAccel * 0.8);

    if (typeof window !== 'undefined' && window.__dbgFly) {
      console.log(`FLYDBG on=${on} climbCmd=${climbCmd} climbAccel=${climbAccel.toFixed(2)} wf=${(weight + altErrForce).toFixed(0)} w=${weight.toFixed(0)} head=${liftHeadroom.toFixed(0)} fanMax=${fanMax.toFixed(0)} mass=${eff.totalMass}`);
    }
    this._allocateLift(eff, on, axIt, input, weight + altErrForce, climbAccel, simple, custom, rb, h);
    if (!on || !eff.fans.length) { this._iP = 0; this._iR = 0; }

    // ================= THRUSTERS =================
    for (const e of eff.thrusters) this._applyThruster(e, on, axIt, input, custom);

    // ================= PROPELLERS =================
    for (const e of eff.props) this._applyPropeller(e, on, axIt, input, custom);

    // ================= BALLOONS + VENTS (airship) =================
    this._applyBalloons(eff, axIt, input, h, on);

    // ================= AERODYNAMICS =================
    this._applyAerodynamics(eff, axIt, input, custom, simple);

    // ================= ATTITUDE =================
    this._applyAttitude(eff, rb, rq, linvel, angvel, simple, h);

    for (const e of [...eff.fans, ...eff.props, ...eff.thrusters, ...eff.vents]) {
      e.pb._thrustOut = e.powerOut ?? e.out;
    }
  }

  _refBody(eff) {
    if (eff.seat) return eff.seat.body;
    let best = null, bm = -1;
    const seen = new Set();
    for (const [, pb] of this.sim.partBody) {
      if (seen.has(pb.body)) continue;
      seen.add(pb.body);
      let m = 0;
      for (const [, q] of this.sim.partBody) if (q.body === pb.body) m += q.def.mass;
      if (m > bm) { bm = m; best = pb.body; }
    }
    return best;
  }

  _bodyMass(body) {
    let m = 0;
    for (const [, pb] of this.sim.partBody) if (pb.body === body) m += pb.def.mass;
    return m;
  }

  _attGain(body) {
    return clamp(this._bodyMass(body) * 0.9, 8, 240);
  }

  // ---------- lift fan allocation ----------
  _allocateLift(eff, on, axIt, input, weightForce, climbAccel, simple, custom, refBody, h = 0.008) {
    if (!eff.fans.length) return;
    const byBody = new Map();
    for (const e of eff.fans) {
      if (!byBody.has(e.pb.body)) byBody.set(e.pb.body, []);
      byBody.get(e.pb.body).push(e);
    }
    let totalM = 0;
    const bodyM = new Map();
    for (const [, pb] of this.sim.partBody) {
      bodyM.set(pb.body, (bodyM.get(pb.body) || 0) + pb.def.mass);
    }
    for (const m of bodyM.values()) totalM += m;

    // attitude demands on reference body: rate control toward input rates
    const rq = bodyQuat(refBody);
    const wBody = V(refBody.angvel().x, refBody.angvel().y, refBody.angvel().z)
      .applyQuaternion(rq.clone().invert());
    const gain = this._attGain(refBody);
    // attitude angles -> cascade into desired rates (self-leveling fades under input)
    const fwd = V(0, 0, 1).applyQuaternion(rq), up = V(0, 1, 0).applyQuaternion(rq);
    const attP = Math.asin(clamp(fwd.y, -1, 1));
    const attR = Math.atan2(up.x, up.y);
    const lvlStr = eff.hasFC ? 1.2 : 0.7;
    const wDesP = axIt.pitch * 0.55 + attP * lvlStr * clamp(1 - Math.abs(axIt.pitch), 0, 1);
    const wDesR = axIt.roll * 0.55 + attR * lvlStr * clamp(1 - Math.abs(axIt.roll), 0, 1);
    // PI rate control: integral rejects steady disturbance torques (off-center CG etc.)
    const eP = wDesP - wBody.x, eR = wDesR - wBody.z;
    const KI = 150, IMAX = 300;
    this._iP = clamp((this._iP || 0) + eP * h * KI, -IMAX, IMAX);
    this._iR = clamp((this._iR || 0) + eR * h * KI, -IMAX, IMAX);
    const tauP = eP * gain + this._iP;   // desired pitch torque (local X)
    const tauR = eR * gain + this._iR;   // desired roll torque (local Z)

    const com = eff.com;
    let saturated = false;
    for (const [body, fans] of byBody) {
      const isRef = body === refBody;
      const share = (bodyM.get(body) || 0) / Math.max(totalM, 1);
      // fans explicitly disabled via ctrl:'off' produce nothing - exclude them
      // from the allocation geometry entirely
      const active = fans.filter(e => e.part.props?.ctrl !== 'off');
      const n = active.length || 1;
      const liftTotal = weightForce * share + (bodyM.get(body) || 0) * climbAccel;
      const c0 = liftTotal / n;
      const tP = isRef ? tauP : 0;
      const tR = isRef ? tauR : 0;

      // exact allocation for n>=3: t_i = c0 + ca*rx' + cb*rz' (centered coords)
      // satisfies sum(t)=liftTotal AND both torque equations simultaneously,
      // so attitude control never steals lift authority from the base demand.
      let ca = 0, cb = 0;
      const pos = active.map(e => [e.pos.x - com.x, e.pos.z - com.z]);
      const mx = pos.reduce((s, p) => s + p[0], 0) / n;
      const mz = pos.reduce((s, p) => s + p[1], 0) / n;
      let Sxx = 0, Sxz = 0, Szz = 0;
      for (const [px, pz] of pos) {
        const ux = px - mx, uz = pz - mz;
        Sxx += ux * ux; Sxz += ux * uz; Szz += uz * uz;
      }
      const det = Sxx * Szz - Sxz * Sxz;
      if (Math.abs(det) > 1e-6 && n >= 3) {
        // Tz = c0*sx + ca*Sxx + cb*Sxz ;  Tx = -(c0*sz + ca*Sxz + cb*Szz)
        const sx = pos.reduce((s, p) => s + p[0], 0);
        const sz = pos.reduce((s, p) => s + p[1], 0);
        const rZ = tR - c0 * sx;
        const rX = -tP - c0 * sz;
        ca = (rZ * Szz - Sxz * rX) / det;
        cb = (Sxx * rX - Sxz * rZ) / det;
      }
      // n < 3 cannot control both torques + lift: fall back to uniform thrust

      for (const e of fans) {
        let thrust;
        const bound = e.part.props?.ctrl;
        if (bound === 'off') {
          thrust = 0; // explicitly disabled in any mode
        } else if (custom && bound && bound !== 'auto') {
          const v = this._partAxisValue(e, axIt, input);
          // logic output is unipolar 0..1; manual keys are bipolar -1..1
          thrust = bound === 'logic'
            ? e.maxThrust * clamp(v, 0, 1) * (e.part.props?.throttle ?? 1)
            : e.maxThrust * (0.5 + 0.5 * v) * (e.part.props?.throttle ?? 1);
        } else {
          const rx = e.pos.x - com.x - mx, rz = e.pos.z - com.z - mz;
          const raw = c0 + ca * rx + cb * rz;
          if (raw < -1 || raw > e.maxThrust + 1) saturated = true;
          thrust = raw * (e.part.props?.throttle ?? 1);
        }
        if (!on) thrust = 0;
        thrust = clamp(thrust * (e.pb._powerScale ?? 1), 0, e.maxThrust);
        // spin the rotor toward the demanded output; actual thrust follows
        // achieved RPM so spool-up / power shortage reduce lift realistically
        const rs = this.sim.rotors;
        const u = rs.unit(e.part.id);
        const outFrac = e.maxThrust > 0 ? thrust / e.maxThrust : 0;
        if (u) rs.setTarget(e.part.id, outFrac);
        const spool = u ? rs.spool(e.part.id, outFrac) : 1;
        const actual = thrust * spool;
        e.out = e.maxThrust > 0 ? actual / e.maxThrust : 0;
        e.powerOut = u ? rs.frac(e.part.id) : e.out;
        this._applyForce(e, actual);
      }
    }
    // anti-windup: bleed attitude integrators while the allocation is
    // saturating, otherwise they rail and the machine tumbles on recovery
    if (saturated && isFinite(this._iP)) {
      const bleed = Math.exp(-6 * h);
      this._iP *= bleed; this._iR *= bleed;
    }
  }

  // ---------- thrusters ----------
  _applyThruster(e, on, axIt, input, custom) {
    const v = this._partAxisValue(e, axIt, input);
    const def = e.def;
    let cmd = v;
    if (!custom) {
      const ax = e.axisLocal;
      if (def.yawThruster) {
        // yaw couple: x-axis thrusters need a Z offset to yaw the hull;
        // fall back to X offset for sideways-mounted variants
        cmd = axIt.yaw * Math.sign(e.pos.z !== 0 ? e.pos.z : (e.pos.x || 1));
      } else if (Math.abs(ax.x) > 0.7) {
        cmd = axIt.strafeX;
      } else if (Math.abs(ax.z) > 0.7) {
        cmd = axIt.throttle;
      } else {
        cmd = axIt.lift;
      }
      cmd = clamp(cmd, -1, 1);
    }
    const scale = (e.part.props?.throttle ?? 1) * (e.pb._powerScale ?? 1);
    const F = def.power * cmd * scale;
    e.out = clamp(Math.abs(cmd) * scale, 0, 1);
    if (!on || F === 0) return;
    const dir = thrustDirWorld(e.pb, e.axisLocal);
    const p = partWorldPos(this.sim, e.pb);
    e.pb.body.addForceAtPoint({ x: dir.x * F, y: dir.y * F, z: dir.z * F }, { x: p.x, y: p.y, z: p.z }, true);
  }

  // ---------- propellers ----------
  _applyPropeller(e, on, axIt, input, custom) {
    const v = this._partAxisValue(e, axIt, input);
    const def = e.def;
    const scale = (e.part.props?.throttle ?? 1) * (e.pb._powerScale ?? 1);
    let cmd = custom ? v : axIt.throttle;
    const dir = thrustDirWorld(e.pb, e.axisLocal);
    const lv = e.pb.body.linvel();
    const vAlong = lv.x * dir.x + lv.y * dir.y + lv.z * dir.z;
    const effMul = clamp(1 - vAlong * 0.004, 0.55, 1.15);
    // rotor RPM drives thrust: command sets target RPM, force follows
    // the achieved fraction so spool-up lag is physical
    const rs = this.sim.rotors;
    const spinDir = e.part.props?.dir === -1 ? -1 : 1;
    const shaftDriven = e.part.props?.drive === 'shaft';
    const effCmd = on ? cmd : 0;
    const u = rs.unit(e.part.id);
    let demand, spool;
    if (shaftDriven && u) {
      // driven by transmission: thrust follows achieved rotor RPM
      demand = rs.frac(e.part.id);
      spool = 1;
    } else {
      demand = clamp(Math.abs(effCmd) * scale, 0, 1);
      if (u) rs.setTarget(e.part.id, effCmd * scale * spinDir);
      spool = rs.spool(e.part.id, demand);
    }
    const F = def.power * (shaftDriven ? demand : cmd) * scale * effMul * spool;
    e.out = u ? rs.frac(e.part.id) : demand * spool;
    e.powerOut = e.out;
    if (!on || F === 0) return;
    const p = partWorldPos(this.sim, e.pb);
    e.pb.body.addForceAtPoint({ x: dir.x * F, y: dir.y * F, z: dir.z * F }, { x: p.x, y: p.y, z: p.z }, true);
    // reaction torque about thrust axis
    const tq = F * 0.02 * (e.part.props?.dir === -1 ? -1 : 1);
    e.pb.body.addTorque({ x: dir.x * tq, y: dir.y * tq, z: dir.z * tq }, true);
  }

  _applyForce(e, thrust) {
    let dir = thrustDirWorld(e.pb, e.axisLocal);
    // swivel fans: tilt the thrust vector around the local X (right) axis
    const tiltDeg = e.part.props?.tilt;
    if (e.def.liftFan && tiltDeg) {
      const right = thrustDirWorld(e.pb, V(1, 0, 0));
      dir = dir.clone().applyAxisAngle(right, -tiltDeg * Math.PI / 180);
    }
    const p = partWorldPos(this.sim, e.pb);
    e.pb.body.addForceAtPoint({ x: dir.x * thrust, y: dir.y * thrust, z: dir.z * thrust }, { x: p.x, y: p.y, z: p.z }, true);
  }

  // ---------- balloons + vents ----------
  _applyBalloons(eff, axIt, input, h, on) {
    // vent command: bound axis value < 0 (default 'lift' = S key) vents gas
    for (const e of eff.vents) {
      const v = this._partAxisValue(e, axIt, input);
      e.out = on ? clamp(-v, 0, 1) : 0;
      e.pb._thrustOut = e.out;
    }
    for (const e of eff.balloons) {
      const body = e.pb.body;
      const venting = eff.vents.some(v => v.pb.body === body && v.out > 0.05);
      let vent = this._vent.get(body) || 0;
      const target = venting ? 0.55 : 1;
      vent = lerp(vent, target, Math.min(1, h * (venting ? 2.5 : 0.6)));
      this._vent.set(body, vent);
      const lift = e.maxThrust * vent;
      if (lift <= 0) continue;
      const p = partWorldPos(this.sim, e.pb);
      e.pb.body.addForceAtPoint({ x: 0, y: lift, z: 0 }, { x: p.x, y: p.y, z: p.z }, true);
    }
  }

  // ---------- aerodynamics ----------
  _applyAerodynamics(eff, axIt, input, custom, simple) {
    if (!eff.wings.length && !eff.surfaces.length) return;
    const byBody = new Map();
    for (const e of [...eff.wings, ...eff.surfaces]) {
      if (!byBody.has(e.pb.body)) byBody.set(e.pb.body, []);
      byBody.get(e.pb.body).push(e);
    }
    for (const [body, list] of byBody) {
      const bq = bodyQuat(body);
      const bt = body.translation();
      const lv = V(body.linvel().x, body.linvel().y, body.linvel().z);
      const av = V(body.angvel().x, body.angvel().y, body.angvel().z);
      if (lv.length() < 0.5) continue;
      const up = V(0, 1, 0).applyQuaternion(bq);
      const q = 0.5 * lv.lengthSq() * 0.02;

      for (const e of list) {
        const p = partWorldPos(this.sim, e.pb);
        const r = V(p.x - bt.x, p.y - bt.y, p.z - bt.z);
        const pv = lv.clone().add(V(
          av.y * r.z - av.z * r.y,
          av.z * r.x - av.x * r.z,
          av.x * r.y - av.y * r.x));
        const sp = pv.length();
        if (sp < 1) { e._stall = false; continue; }
        const vdir = pv.clone().normalize();

        if (e.def.wing) {
          const w = e.def.wing;
          const aoa = Math.abs(Math.asin(clamp(vdir.dot(up), -1, 1)));
          const stallF = aoa > 0.45
            ? clamp((0.5 - aoa) / 0.15, 0, 1) * clamp((sp - 3) / 4, 0, 1)
            : 1;
          e._stall = stallF < 0.4;
          const area = w.area || 4, cl = w.cl || 1.1;
          const liftMag = q * area * cl * stallF * 100;
          const liftDir = up.clone().addScaledVector(vdir, -up.dot(vdir));
          if (liftDir.lengthSq() < 0.001) liftDir.copy(up); else liftDir.normalize();
          e.pb.body.addForceAtPoint(
            { x: liftDir.x * liftMag, y: liftDir.y * liftMag, z: liftDir.z * liftMag },
            { x: p.x, y: p.y, z: p.z }, true);
          const drag = q * area * 0.35 * 60;
          e.pb.body.addForceAtPoint(
            { x: -vdir.x * drag, y: -vdir.y * drag, z: -vdir.z * drag },
            { x: p.x, y: p.y, z: p.z }, true);
        } else if (e.def.controlSurface) {
          const axis = e.def.controlSurface; // 'pitch'|'roll'|'yaw'
          const inp = custom ? this._partAxisValue(e, axIt, input) : axIt[axis];
          const defl = clamp(inp * (e.part.props?.deflection ?? 1), -1, 1);
          const authority = q * 26 * (e.def.surfaceArea || 1.5);
          const tax = axis === 'pitch' ? V(1, 0, 0) : axis === 'roll' ? V(0, 0, 1) : V(0, 1, 0);
          const tW = tax.applyQuaternion(bq);
          const lever = clamp(r.length(), 0.4, 3.5);
          const tq = authority * defl * lever;
          e.pb.body.addTorque({ x: tW.x * tq, y: tW.y * tq, z: tW.z * tq }, true);
        }
      }
    }
  }

  // ---------- attitude ----------
  _applyAttitude(eff, rb, rq, linvel, angvel, simple, h) {
    const wantLevel = this.levelHold || (simple && eff.hasFC);
    if (wantLevel) {
      const up = V(0, 1, 0).applyQuaternion(rq);
      const tilt = V().crossVectors(up, V(0, 1, 0)); // torque dir to level
      const m = this._attGain(rb);
      const tq = tilt.multiplyScalar(m * 2.4).addScaledVector(
        V(angvel.x, angvel.y, angvel.z), -m * 0.5);
      rb.addTorque({ x: tq.x, y: tq.y, z: tq.z }, true);
      if (this.headingHold || (simple && eff.hasFC)) {
        // yaw-rate damping only (heading hold keeps current heading loosely)
        const wB = V(angvel.x, angvel.y, angvel.z).applyQuaternion(rq.clone().invert());
        const wy = V(0, 1, 0).applyQuaternion(rq);
        const d = -wB.y * m * 0.25;
        rb.addTorque({ x: wy.x * d, y: wy.y * d, z: wy.z * d }, true);
      }
    } else {
      // mild angular damping for all flight machines
      const m = this._attGain(rb) * 0.22;
      const tq = V(angvel.x, angvel.y, angvel.z).multiplyScalar(-m);
      rb.addTorque({ x: tq.x, y: tq.y, z: tq.z }, true);
    }
    // air-stop assist: damp horizontal drift when slow & fc equipped
    if (eff.hasFC) {
      const hs = Math.hypot(linvel.x, linvel.z);
      if (hs < 5 && Math.abs(linvel.y) < 6) {
        const m = this._attGain(rb);
        rb.addForce({ x: -linvel.x * m * 0.015, y: 0, z: -linvel.z * m * 0.015 }, true);
      }
    }
  }

  // ---------- per-frame telemetry ----------
  updateTelemetry() {
    const eff = this.scan();
    if (!eff || !this.hasFlight) { this.telemetry = null; return null; }
    const rb = this._refBody(eff);
    if (!rb) return null;
    const t = rb.translation(), r = rb.rotation();
    const q = new THREE.Quaternion(r.x, r.y, r.z, r.w);
    const fwd = V(0, 0, 1).applyQuaternion(q);
    const up = V(0, 1, 0).applyQuaternion(q);
    const lv = V(rb.linvel().x, rb.linvel().y, rb.linvel().z);
    const com = this.sim.machineCOM(_v2);
    this._vsmooth = lerp(this._vsmooth, lv.y, 0.12);
    const heading = Math.atan2(fwd.x, fwd.z) * 180 / Math.PI;
    const pitch = Math.asin(clamp(fwd.y, -1, 1)) * 180 / Math.PI;
    const roll = Math.atan2(up.x, up.y) * 180 / Math.PI;
    const av = rb.angvel();

    let thrust = 0, maxThrust = 0;
    for (const e of [...eff.fans, ...eff.props, ...eff.thrusters]) {
      thrust += (e.pb._thrustOut || 0) * e.maxThrust;
      maxThrust += e.maxThrust;
    }
    const weight = eff.totalMass * 9.81;
    const margin = maxThrust > 0 ? (maxThrust - weight) / weight : 0;

    const groundY = this.sim.groundY;
    const agl = groundY != null ? com.y - groundY : com.y;
    const airborne = groundY != null ? agl > 1.0 : Math.abs(lv.y) > 1.5;
    let state = 'ground';
    if (airborne) {
      if (eff.wings.length) {
        state = lv.y > 1.5 ? 'climb' : lv.y < -1.5 ? 'descend' : lv.length() > 3 ? 'cruise' : 'stall';
        if (eff.wings.some(e => e._stall)) state = 'stall';
        else if (lv.length() < 3) state = 'glide';
      } else if (eff.balloons.length) state = 'airship';
      else state = 'hover';
    }
    this.flightState = state;
    this.telemetry = {
      alt: com.y, agl, vspeed: this._vsmooth, speed: lv.length(),
      heading, pitch, roll, yawRate: av.y * 180 / Math.PI,
      thrust, maxThrust, weight, margin,
      engines: this.sim.enginesOn, charge: this.sim.chargeMax ? this.sim.charge / this.sim.chargeMax : 1,
      mode: this.mode, altHold: this.altHold, levelHold: this.levelHold,
      state, hasFC: eff.hasFC, hasAlt: eff.hasAltHold || eff.hasFC,
      counts: { fans: eff.fans.length, props: eff.props.length, wings: eff.wings.length,
                balloons: eff.balloons.length, thrusters: eff.thrusters.length },
    };
    return this.telemetry;
  }
}

// ---------- helpers ----------
const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3();

export function bodyQuat(body) {
  const r = body.rotation();
  return new THREE.Quaternion(r.x, r.y, r.z, r.w);
}
export function partWorldPos(sim, pb) {
  const t = pb.body.translation(), r = pb.body.rotation();
  const q = new THREE.Quaternion(r.x, r.y, r.z, r.w);
  const lp = pb.localPos.clone().applyQuaternion(q);
  return V(t.x + lp.x, t.y + lp.y, t.z + lp.z);
}

// thrust axis for a part in part-local space
export function thrusterAxis(pb, def) {
  if (def.thrustY) return V(0, 1, 0);
  if (def.thruster) {
    const a = def.thrusterAxis || 'z';
    return a === 'x' ? V(1, 0, 0) : a === 'y' ? V(0, 1, 0) : V(0, 0, 1);
  }
  return V(0, 0, 1);
}

// world-space thrust direction: part local axis * part quat * body quat * tilt prop
export function thrustDirWorld(pb, axisLocal) {
  const r = pb.body.rotation();
  const bq = new THREE.Quaternion(r.x, r.y, r.z, r.w);
  const pq = pb.localQuat.clone();
  const tiltDeg = pb.part.props?.tilt || 0;
  if (tiltDeg) {
    pq.multiply(new THREE.Quaternion().setFromAxisAngle(V(1, 0, 0), tiltDeg * Math.PI / 180));
  }
  return axisLocal.clone().applyQuaternion(pq).applyQuaternion(bq).normalize();
}

function defaultAxisFor(def) {
  if (def.liftFan || def.thrustY) return 'lift';
  if (def.propeller) return 'throttle';
  if (def.thruster) {
    const a = def.thrusterAxis || 'z';
    return a === 'x' ? 'strafeX' : a === 'z' ? 'throttle' : 'lift';
  }
  if (def.vent) return 'lift';
  return 'throttle';
}

