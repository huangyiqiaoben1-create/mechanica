import * as THREE from 'three';
import { clamp, damp } from './utils.js';

const V = (x = 0, y = 0, z = 0) => new THREE.Vector3(x, y, z);

// Camera modes: 'orbit' (build/free look), 'chase' (seat follow)
export class CameraRig {
  constructor(camera, dom) {
    this.camera = camera; this.dom = dom;
    this.mode = 'orbit';
    this.yaw = 0.8; this.pitch = 0.45; this.dist = 18;
    this.target = V(0, 2, 0);
    this.sens = 1;
    this._chasePos = V(); this._chaseLook = V(); this._chaseInit = false;
    this._orbitYawOff = 0; this._orbitPitchOff = 0;
    this.orbitButtons = 'both';
  }

  setMode(m) { this.mode = m; this._chaseInit = false; }

  // orbit controls shared by build & free-test
  // orbitButtons: 'rmb' = only right-drag orbits (build mode, so LMB can place/drag parts)
  handleOrbitInput(input, dt, allowKeys = true) {
    const m = input.mouse;
    const lmbOk = this.orbitButtons !== 'rmb';
    const alt = input.down('AltLeft') || input.down('AltRight');
    const dragging = m.rmb || (m.lmb && (alt || lmbOk));
    if (dragging) {
      this.yaw -= m.dx * 0.005 * this.sens;
      this.pitch = clamp(this.pitch + m.dy * 0.004 * this.sens, -0.15, 1.45);
    }
    if (m.wheel) this.dist = clamp(this.dist * (1 + m.wheel * 0.12), 3, 120);
    if (allowKeys) {
      const sp = this.dist * 0.9 * dt;
      const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
      const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
      if (input.down('KeyW')) { this.target.x += fx * sp; this.target.z += fz * sp; }
      if (input.down('KeyS')) { this.target.x -= fx * sp; this.target.z -= fz * sp; }
      if (input.down('KeyA')) { this.target.x -= rx * sp; this.target.z -= rz * sp; }
      if (input.down('KeyD')) { this.target.x += rx * sp; this.target.z += rz * sp; }
      if (input.down('KeyR')) this.target.y += sp;
      if (input.down('KeyF')) this.target.y -= sp;
      if (input.hit('Home')) { this.target.set(0, 2, 0); this.dist = 18; this.yaw = 0.8; this.pitch = 0.45; }
    }
  }

  update(dt, input, ctx = {}) {
    if (this.mode === 'chase' && ctx.seat) {
      const s = ctx.seat;
      // desired camera pos behind & above seat
      const back = s.fwd.clone().multiplyScalar(-7.5).add(s.up.clone().multiplyScalar(3.2));
      const right = s.right.clone().multiplyScalar(1.2);
      const wantPos = s.pos.clone().add(back).add(right);
      const wantLook = s.pos.clone().add(s.fwd.clone().multiplyScalar(8)).add(s.up.clone().multiplyScalar(1));
      if (!this._chaseInit) { this._chasePos.copy(wantPos); this._chaseLook.copy(wantLook); this._chaseInit = true; }
      const k = 5;
      this._chasePos.x = damp(this._chasePos.x, wantPos.x, k, dt);
      this._chasePos.y = damp(this._chasePos.y, wantPos.y, k, dt);
      this._chasePos.z = damp(this._chasePos.z, wantPos.z, k, dt);
      this._chaseLook.x = damp(this._chaseLook.x, wantLook.x, k, dt);
      this._chaseLook.y = damp(this._chaseLook.y, wantLook.y, k, dt);
      this._chaseLook.z = damp(this._chaseLook.z, wantLook.z, k, dt);
      this.camera.position.copy(this._chasePos);
      this.camera.lookAt(this._chaseLook);
      return;
    }
    // orbit mode (target may follow ctx.followTarget e.g. machine COM)
    if (ctx.followTarget) {
      this.target.lerp(ctx.followTarget, 1 - Math.exp(-4 * dt));
    }
    this.handleOrbitInput(input, dt, ctx.allowKeys !== false);
    const cp = Math.cos(this.pitch), sp = Math.sin(this.pitch);
    const ox = Math.sin(this.yaw) * cp * this.dist;
    const oy = sp * this.dist;
    const oz = Math.cos(this.yaw) * cp * this.dist;
    this.camera.position.set(this.target.x + ox, this.target.y + oy, this.target.z + oz);
    this.camera.lookAt(this.target);
  }
}
