// ------------------------------------------------------------------
// RotationSystem - common rotation state for all spinning parts.
//
// Each registered part owns a rotor unit:
//   rpm / targetRpm / angle / axis / maxRpm / accel / decel / dir
//
// RPM is the authoritative state: angle is integrated from RPM each
// physics substep, thrust/power consumers read the achieved RPM so
// spin-up, load sag and power shortage all propagate automatically.
// ------------------------------------------------------------------

const RPM2W = Math.PI * 2 / 60;
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

export class RotationSystem {
  constructor() {
    this.units = new Map(); // partId -> unit
    this.links = [];        // [unitA, unitB, ratio, sign] power transmission
  }

  // couple two rotor units: driven unit's target follows the driver.
  // ratio = driverRpm/drivenRpm teeth factor, sign = mesh direction.
  couple(aId, bId, ratio = 1, sign = 1) {
    const a = this.units.get(aId), b = this.units.get(bId);
    if (!a || !b || a === b) return;
    this.links.push([a, b, ratio, sign]);
  }

  // propagate drive targets along coupling links (transitive via passes)
  _propagate() {
    for (let pass = 0; pass < 4; pass++) {
      for (const [a, b, ratio, sign] of this.links) {
        if (Math.abs(a.target) > 1 && Math.abs(b.target) < 1) b.target = a.target * ratio * sign;
        else if (Math.abs(b.target) > 1 && Math.abs(a.target) < 1) a.target = b.target / ratio * sign;
      }
    }
  }

  // def.rotor = { axis:'x'|'y'|'z', maxRpm, accel?(rpm/s), decel?(rpm/s), dir? }
  // implicit rotors: propeller (axis z), liftFan (axis y)
  register(partId, def) {
    if (this.units.has(partId)) return this.units.get(partId);
    const r = def.rotor || (def.propeller ? { axis: 'z' } : def.liftFan ? { axis: 'y' } : null);
    if (!r) return null;
    const maxRpm = r.maxRpm || (def.propeller ? 3600 : def.propeller_l ? 2800 : 3200);
    const accel = r.accel || maxRpm / 0.8;      // ~0.8 s spool-up
    const u = {
      partId, def,
      axis: r.axis || 'y',
      maxRpm,
      accel,
      decel: r.decel || accel * 2.2,           // braking is faster
      rpm: 0, target: 0, angle: 0,
      dir: r.dir || 1,
      enabled: true,
    };
    this.units.set(partId, u);
    return u;
  }

  unregister(partId) { this.units.delete(partId); }
  clear() { this.units.clear(); this.links = []; }

  unit(partId) { return this.units.get(partId); }

  // commanded output fraction -1..1 (sign = spin direction)
  setTarget(partId, frac) {
    const u = this.units.get(partId);
    if (!u || !u.enabled) return;
    frac = clamp(frac, -1, 1);
    u.target = frac * u.maxRpm * u.dir;
  }

  rpm(partId) { const u = this.units.get(partId); return u ? u.rpm : 0; }
  // |rpm| / maxRpm  ->  0..1 achieved output
  frac(partId) {
    const u = this.units.get(partId);
    return u ? clamp(Math.abs(u.rpm) / u.maxRpm, 0, 1) : 0;
  }

  // thrust spool factor: achieved fraction of the *demanded* rpm.
  // demanded is the normalized command 0..1 that set the target.
  // Returns 1 when there is no demand (nothing to spool against).
  spool(partId, demanded) {
    const u = this.units.get(partId);
    if (!u) return 1;
    const d = Math.abs(demanded);
    if (d < 0.02) return 1;
    const need = d * u.maxRpm;
    return clamp(Math.abs(u.rpm) / Math.max(need, 1), 0, 1);
  }

  update(dt) {
    this._propagate();
    for (const u of this.units.values()) {
      const d = u.target - u.rpm;
      const spinningUp = Math.abs(u.target) > Math.abs(u.rpm);
      const rate = spinningUp ? u.accel : u.decel;
      const step = clamp(d, -rate * dt, rate * dt);
      u.rpm += step;
      u.angle += u.rpm * RPM2W * dt;
    }
  }

  // rotate the named 'rotor' child node of each part mesh.
  // meshes are matrix-driven by sim.syncMeshes; rotor children keep
  // matrixAutoUpdate so only their local rotation is touched.
  applyVisuals(meshById) {
    for (const u of this.units.values()) {
      const mesh = meshById && meshById.get(u.partId);
      if (!mesh) continue;
      let node = mesh.getObjectByName('rotor');
      if (!node) continue;
      const a = u.angle;
      if (u.axis === 'x') node.rotation.x = a;
      else if (u.axis === 'z') node.rotation.z = a;
      else node.rotation.y = a;
    }
  }
}
