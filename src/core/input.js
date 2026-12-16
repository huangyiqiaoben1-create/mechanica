// Keyboard / mouse input state
export class Input {
  constructor(canvas) {
    this.keys = new Set();
    this.pressed = new Set();   // cleared each frame
    this.mouse = { x: 0, y: 0, dx: 0, dy: 0, wheel: 0, lmb: false, rmb: false };
    this.locked = false;
    this.onKey = null;          // (code, down) => bool handled
    this.enabled = true;

    addEventListener('keydown', e => {
      if (!this.enabled) return;
      const tag = e.target && e.target.tagName;
      if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
      if (e.repeat) return;
      this.keys.add(e.code); this.pressed.add(e.code);
      if (this.onKey && this.onKey(e.code, true) === true) e.preventDefault();
      if (['Space','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Tab'].includes(e.code)) e.preventDefault();
    });
    addEventListener('keyup', e => {
      this.keys.delete(e.code);
      if (this.onKey && this.onKey(e.code, false) === true) e.preventDefault();
    });
    addEventListener('blur', () => { this.keys.clear(); this.mouse.lmb = this.mouse.rmb = false; });

    canvas.addEventListener('mousemove', e => {
      this.mouse.dx += e.movementX || 0; this.mouse.dy += e.movementY || 0;
      this.mouse.x = e.clientX; this.mouse.y = e.clientY;
    });
    canvas.addEventListener('mousedown', e => {
      if (e.button === 0) this.mouse.lmb = true;
      if (e.button === 2) this.mouse.rmb = true;
      this.mouse.pressedBtn = e.button;
    });
    addEventListener('mouseup', e => {
      if (e.button === 0) this.mouse.lmb = false;
      if (e.button === 2) this.mouse.rmb = false;
    });
    canvas.addEventListener('wheel', e => { this.mouse.wheel += Math.sign(e.deltaY); e.preventDefault(); }, { passive: false });
    canvas.addEventListener('contextmenu', e => e.preventDefault());

    // --- touch ---
    // pointer touch (left ~55% of screen): behaves as left mouse — tap=click/place,
    //   drag=move/select part. Synthesizes real mouse events so the editor works.
    // look touch (right side): drag orbits the camera in every mode.
    // two fingers anywhere: orbit as well.
    this._touches = new Map(); this._touchOrbit = false; this._lookId = null;
    const emit = (type, t) => canvas.dispatchEvent(new MouseEvent(type, {
      clientX: t.clientX, clientY: t.clientY, button: 0, buttons: type === 'mouseup' ? 0 : 1, bubbles: true,
    }));
    const tStart = e => {
      if (!this.enabled) return;
      e.preventDefault();
      for (const t of e.changedTouches) this._touches.set(t.identifier, { id: t.identifier, clientX: t.clientX, clientY: t.clientY });
      if (this._touches.size >= 2) {
        if (!this._touchOrbit) {
          this._touchOrbit = true; this.mouse.rmb = true; this.mouse.lmb = false;
          emit('mouseup', [...this._touches.values()][0]); // close any editor gesture
          const [a, b] = [...this._touches.values()];
          this._touchLast = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
        }
        return;
      }
      const t = [...this._touches.values()][0];
      if (t.clientX > window.innerWidth * 0.55) {
        // look touch — camera orbit
        this._lookId = t.identifier; this.mouse.rmb = true;
        this.mouse._lx = t.clientX; this.mouse._ly = t.clientY;
        return;
      }
      // pointer touch — real mouse events for editor + lmb state for camera/drag
      this.mouse.x = t.clientX; this.mouse.y = t.clientY;
      emit('mousedown', t);
    };
    const tMove = e => {
      if (!this.enabled || !this._touches.size) return;
      e.preventDefault();
      const t = e.changedTouches[0];
      const cur = this._touches.get(t.identifier); if (cur) { cur.clientX = t.clientX; cur.clientY = t.clientY; }
      if (this._touchOrbit && this._touches.size >= 2) {
        const [a, b] = [...this._touches.values()];
        const cx = (a.clientX + b.clientX) / 2, cy = (a.clientY + b.clientY) / 2;
        this.mouse.dx += (cx - this._touchLast.x) * 2.2;
        this.mouse.dy += (cy - this._touchLast.y) * 2.2;
        this._touchLast = { x: cx, y: cy };
        return;
      }
      if (this._touches.size === 1) {
        this.mouse.dx += t.clientX - (this.mouse._lx ?? t.clientX);
        this.mouse.dy += t.clientY - (this.mouse._ly ?? t.clientY);
        this.mouse._lx = t.clientX; this.mouse._ly = t.clientY;
        this.mouse.x = t.clientX; this.mouse.y = t.clientY;
        if (t.identifier !== this._lookId) emit('mousemove', t);
      }
    };
    const tEnd = e => {
      for (const t of e.changedTouches) {
        this._touches.delete(t.identifier);
        if (t.identifier === this._lookId) { this._lookId = null; this.mouse.rmb = false; }
        else emit('mouseup', t);
      }
      if (!this._touches.size) { this._touchOrbit = false; this.mouse.rmb = false; this.mouse.lmb = false; this.mouse._lx = this.mouse._ly = undefined; }
      else if (this._touchOrbit && this._touches.size === 1) {
        // one finger remains after two-finger orbit — treat leftover as look touch
        const t = [...this._touches.values()][0];
        this.mouse.rmb = true; this._lookId = t.identifier;
        this.mouse._lx = t.clientX; this.mouse._ly = t.clientY;
      }
    };
    canvas.addEventListener('touchstart', tStart, { passive: false });
    canvas.addEventListener('touchmove', tMove, { passive: false });
    canvas.addEventListener('touchend', tEnd);
    canvas.addEventListener('touchcancel', tEnd);
  }
  down(code) { return this.keys.has(code); }
  hit(code) { return this.pressed.has(code); }
  endFrame() {
    this.pressed.clear();
    this.mouse.dx = 0; this.mouse.dy = 0; this.mouse.wheel = 0;
  }
}
