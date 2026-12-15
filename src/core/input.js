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
  }
  down(code) { return this.keys.has(code); }
  hit(code) { return this.pressed.has(code); }
  endFrame() {
    this.pressed.clear();
    this.mouse.dx = 0; this.mouse.dy = 0; this.mouse.wheel = 0;
  }
}
