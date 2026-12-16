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

    // --- touch: 1 finger = left mouse (click/drag), 2 fingers = right-drag orbit ---
    this._touches = new Map(); this._touchOrbit = false;
    const tStart = e => {
      if (!this.enabled) return;
      e.preventDefault();
      for (const t of e.changedTouches) this._touches.set(t.identifier, t);
      if (this._touches.size === 2) {
        this._touchOrbit = true; this.mouse.rmb = true;
        const [a, b] = [...this._touches.values()];
        this._touchLast = { x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 };
        return;
      }
      if (this._touches.size === 1) {
        const t = [...this._touches.values()][0];
        this.mouse.x = t.clientX; this.mouse.y = t.clientY;
        this.mouse.lmb = true; this.mouse.pressedBtn = 0;
        this.mouse.pressedBtnEdge = true;
      }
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
      }
    };
    const tEnd = e => {
      for (const t of e.changedTouches) this._touches.delete(t.identifier);
      if (!this._touches.size) { this._touchOrbit = false; this.mouse.rmb = false; }
      if (!this._touches.size || this._touchOrbit) { this.mouse.lmb = false; this.mouse._lx = this.mouse._ly = undefined; }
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
