import * as THREE from 'three';

// Goal checking for test mode. Returns 'active' | 'done' | 'timeout'
export class GoalSystem {
  constructor(stage) {
    this.stage = stage; this.goal = stage.goal;
    this.state = 'active';
    this.elapsed = 0;
    this.switchesOn = new Array(this.goal.zones?.length || 0).fill(false);
    this._meshes = [];
    this._timeoutSent = false;
  }

  setHeightFn(fn) { this.heightFn = fn; }

  // create visual zone markers; returns meshes (also tracked for disposal)
  buildVisuals(scene) {
    const addZone = (z, color) => {
      const y = this._zoneY(z);
      z.y = y; // cache ground height for trigger checks
      const geo = new THREE.CylinderGeometry(z.r, z.r, 7, 24, 1, true);
      const mat = new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.12, side: THREE.DoubleSide, depthWrite: false });
      const m = new THREE.Mesh(geo, mat);
      m.position.set(z.x, y + 3.5, z.z);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(z.r, 0.15, 8, 32),
        new THREE.MeshBasicMaterial({ color }));
      ring.rotation.x = Math.PI / 2; ring.position.set(z.x, y + 0.15, z.z);
      const beam = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.3, 34, 8, 1, true),
        new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.22, depthWrite: false }));
      beam.position.set(z.x, y + 17, z.z);
      scene.add(m, ring, beam);
      this._meshes.push(m, ring, beam);
      return { cyl: m, ring, beam };
    };
    if (this.goal.type === 'reach' || this.goal.type === 'deliver') {
      this.zoneVisual = addZone(this.goal.zone, 0x66bb6a);
    } else if (this.goal.type === 'switches') {
      this.zoneVisuals = this.goal.zones.map((z, i) => {
        const v = addZone(z, 0xffd34a);
        v.pad = new THREE.Mesh(new THREE.CylinderGeometry(z.r * 0.45, z.r * 0.55, 0.3, 16),
          new THREE.MeshStandardMaterial({ color: 0x554a33, roughness: 0.8 }));
        v.pad.position.set(z.x, this._zoneY(z) + 0.15, z.z);
        scene.add(v.pad);
        this._meshes.push(v.pad);
        return v;
      });
    }
    return this._meshes;
  }

  _zoneY(z) {
    return z.y !== undefined && this._resolved ? z.y : (this.heightFn ? this.heightFn(z.x, z.z) : 0);
  }

  update(dt, sim) {
    if (this.state !== 'active') return this.state;
    this.elapsed += dt;
    if (this.goal.time && this.elapsed > this.goal.time && !this._timeoutSent) {
      this._timeoutSent = true;
      return 'timeout';
    }
    const g = this.goal;
    const zones = g.type === 'switches' ? g.zones : [g.zone];
    const inZone = (x, y, z, zone) => {
      const dx = x - zone.x, dz = z - zone.z;
      const dy = Math.abs(y - (zone.y ?? 0));
      return dx * dx + dz * dz <= zone.r * zone.r && dy < 7;
    };
    const bodiesHit = (zone) => {
      // machine parts at their simulated world positions
      const tmp = new THREE.Vector3();
      for (const [pid] of sim.partBody) {
        const p = sim.partWorldPosition(pid, tmp);
        if (inZone(p.x, p.y, p.z, zone)) return true;
      }
      for (const p of sim.props) {
        if (p.fixed) continue; // don't let trigger pads count themselves
        const t = p.body.translation();
        if (inZone(t.x, t.y, t.z, zone)) return true;
      }
      return false;
    };

    if (g.type === 'reach') {
      if (bodiesHit(g.zone)) this.state = 'done';
    } else if (g.type === 'deliver') {
      for (const p of sim.props) {
        if (p.kind !== 'cargo') continue;
        const t = p.body.translation();
        if (inZone(t.x, t.y, t.z, g.zone)) { this.state = 'done'; break; }
      }
    } else if (g.type === 'switches') {
      let all = true;
      g.zones.forEach((z, i) => {
        if (this.switchesOn[i]) return;
        if (bodiesHit(z)) {
          this.switchesOn[i] = true;
          const v = this.zoneVisuals[i];
          if (v) {
            v.ring.material.color.setHex(0x66bb6a);
            v.pad.material.color.setHex(0x66bb6a);
            v.cyl.material.color.setHex(0x66bb6a);
          }
        }
        if (!this.switchesOn[i]) all = false;
      });
      if (all) this.state = 'done';
    }
    // pulse animation
    const pulse = (v, ph) => {
      const s = 1 + Math.sin(this.elapsed * 3 + ph) * 0.05;
      v.cyl.scale.set(s, 1, s);
    };
    if (this.zoneVisual) pulse(this.zoneVisual, 0);
    if (this.zoneVisuals) this.zoneVisuals.forEach((v, i) => {
      if (!this.switchesOn[i]) pulse(v, i);
    });
    return this.state;
  }

  dispose() {
    for (const m of this._meshes) {
      m.parent && m.parent.remove(m);
      m.geometry && m.geometry.dispose();
      m.material && (Array.isArray(m.material) ? m.material.forEach(x => x.dispose()) : m.material.dispose());
    }
    this._meshes = [];
  }
}
