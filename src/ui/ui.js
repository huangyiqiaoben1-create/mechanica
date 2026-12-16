import { PARTS, CATEGORIES, partQuat } from '../parts/defs.js';
import * as THREE from 'three';

const $ = id => document.getElementById(id);

export class UI {
  constructor() {
    this.toastCb = null;
  }

  showScreen(name) {
    for (const s of ['menu', 'select', 'designs', 'settings', 'credits']) {
      $('screen-' + s).classList.toggle('hidden', s !== name);
    }
    $('hud').classList.add('hidden');
  }
  showHUD() { $('hud').classList.remove('hidden'); }

  toast(msg, kind = 'ok') {
    const t = document.createElement('div');
    t.className = 'toast';
    t.style.borderColor = kind === 'err' ? '#ef5350' : kind === 'warn' ? '#ffb74d' : '#4fc3f7';
    t.textContent = msg;
    $('toast').appendChild(t);
    setTimeout(() => { t.style.opacity = '0'; t.style.transition = 'opacity .4s'; }, 2200);
    setTimeout(() => t.remove(), 2700);
  }

  // ---------- palette ----------
  buildPalette(onSelect) {
    const pal = $('palette');
    pal.innerHTML = '';
    this._palOnSelect = onSelect;
    // category tabs
    const cats = CATEGORIES.filter(cat => Object.values(PARTS).some(d => d.cat === cat));
    this._palCats = cats;
    this._palCat = cats[0] || null;
    const tabs = document.createElement('div');
    tabs.className = 'pal-tabs';
    for (const cat of cats) {
      const t = document.createElement('button');
      t.className = 'pal-tab';
      t.textContent = cat;
      t.dataset.cat = cat;
      t.onclick = () => { this._palCat = cat; this._renderPalette(); };
      tabs.appendChild(t);
    }
    pal.appendChild(tabs);
    this._palBody = document.createElement('div');
    pal.appendChild(this._palBody);
    this._renderPalette();
  }

  _renderPalette() {
    const body = this._palBody;
    if (!body) return;
    body.innerHTML = '';
    document.querySelectorAll('.pal-tab').forEach(t => t.classList.toggle('on', t.dataset.cat === this._palCat));
    const items = Object.entries(PARTS).filter(([, d]) => d.cat === this._palCat);
    for (const [id, def] of items) {
      const el = document.createElement('div');
      el.className = 'part-item';
      el.dataset.part = id;
      el.innerHTML = `<div class="ico" style="--pc:${def.color}"></div>
        <div class="nm">${def.name}</div>
        <div class="cost">${def.powered ? '動' : ''}${def.battery ? '電' : ''}</div>`;
      el.title = def.desc + (def.mass ? ` — ${def.mass}kg` : '');
      el.onclick = () => { this._palOnSelect(id); this.selectPaletteItem(id); };
      body.appendChild(el);
    }
  }
  selectPaletteItem(id) {
    document.querySelectorAll('.part-item').forEach(e => e.classList.toggle('sel', e.dataset.part === id));
  }

  _rotLabel(part) {
    const e = new THREE.Euler().setFromQuaternion(partQuat(part), 'YXZ');
    const d = r => Math.round((r * 180 / Math.PI) * 10) / 10;
    return `Y${d(e.y)} X${d(e.x)} Z${d(e.z)}`;
  }

  // ---------- inspector ----------
  showInspector(part) {
    const ins = $('inspector');
    if (!part) { ins.style.display = 'none'; return; }
    const def = PARTS[part.type];
    ins.style.display = 'block';
    let html = `<h3>${def.name}</h3>
      <div class="kv"><span>種類</span><b>${def.cat}</b></div>
      <div class="kv"><span>重量</span><b>${def.mass} kg</b></div>
      <div class="kv"><span>位置</span><b>${part.pos.map(v => v.toFixed(2)).join(', ')}</b></div>
      <div class="kv"><span>回転</span><b>${this._rotLabel(part)}</b></div>`;
    if (def.props) {
      for (const [k, schema] of Object.entries(def.props)) {
        const val = part.props[k] ?? schema.def ?? (schema.type === 'dir' ? 1 : schema.min);
        if (schema.type === 'dir') {
          html += `<label>${schema.label}</label>
            <select data-prop="${k}" data-part="${part.id}">
              <option value="1" ${val === 1 ? 'selected' : ''}>正転</option>
              <option value="-1" ${val === -1 ? 'selected' : ''}>逆転</option>
            </select>`;
        } else if (schema.type === 'select') {
          html += `<label>${schema.label}</label>
            <select data-prop="${k}" data-part="${part.id}">` +
            Object.entries(schema.options).map(([ov, ol]) =>
              `<option value="${ov}" ${String(val ?? schema.def) === ov ? 'selected' : ''}>${ol}</option>`).join('') +
            `</select>`;
        } else if (schema.type === 'key') {
          html += `<label>${schema.label}</label>
            <button class="tb-btn small" data-key="${k}" data-part="${part.id}" style="width:100%">${val || '— キーを押して設定 —'}</button>`;
        } else {
          html += `<label>${schema.label}: <b id="pv-${k}">${(+val).toFixed(2)}</b></label>
            <input type="range" data-prop="${k}" data-part="${part.id}" min="${schema.min}" max="${schema.max}" step="${schema.step}" value="${val}">`;
        }
      }
    }
    ins.innerHTML = html;
  }

  hideInspector() { $('inspector').style.display = 'none'; }

  // ---------- flight HUD ----------
  flightHUD(show, info = {}) {
    const el = $('flighthud');
    if (!el) return;
    el.style.display = show ? 'block' : 'none';
    if (!show) return;
    const set = (id, v) => { const e = $(id); if (e) e.textContent = v; };
    set('fh-alt', `${(info.agl ?? info.alt ?? 0).toFixed(1)} m`);
    set('fh-vs', `${(info.vspeed ?? 0) >= 0 ? '+' : ''}${(info.vspeed ?? 0).toFixed(1)} m/s`);
    set('fh-spd', `${(info.speed ?? 0).toFixed(1)} m/s`);
    set('fh-hdg', `${Math.round(info.heading ?? 0)}°`);
    set('fh-att', `P ${Math.round(info.pitch ?? 0)}° / R ${Math.round(info.roll ?? 0)}°`);
    set('fh-state', info.stateLabel || info.state || '');
    set('fh-mode', info.modeLabel || '');
    const batt = $('fh-batt'); if (batt) batt.style.width = `${(info.charge ?? 1) * 100}%`;
    const thr = $('fh-thrust'); if (thr) thr.textContent = `推力余裕 ${Math.round((info.margin ?? 0) * 100)}%`;
    // attitude indicator
    const cv = $('fh-att-canvas');
    if (cv && info.pitch != null) {
      const ctx = cv.getContext('2d');
      const W = cv.width, H = cv.height, cx = W / 2, cy = H / 2, R = Math.min(W, H) / 2 - 4;
      ctx.clearRect(0, 0, W, H);
      ctx.save();
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.clip();
      ctx.translate(cx, cy);
      ctx.rotate(-(info.roll || 0) * Math.PI / 180);
      const pitchPx = (info.pitch || 0) * 2.2;
      ctx.fillStyle = '#3a6ea8'; ctx.fillRect(-R * 2, -R * 2 + pitchPx, R * 4, R * 4);
      ctx.fillStyle = '#8a6a3a'; ctx.fillRect(-R * 2, pitchPx, R * 4, R * 4);
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.moveTo(-R, pitchPx); ctx.lineTo(R, pitchPx); ctx.stroke();
      ctx.restore();
      ctx.strokeStyle = '#4fc3f7'; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
      // fixed aircraft symbol
      ctx.strokeStyle = '#ffd27a'; ctx.lineWidth = 3;
      ctx.beginPath(); ctx.moveTo(cx - 12, cy); ctx.lineTo(cx - 4, cy); ctx.moveTo(cx + 4, cy); ctx.lineTo(cx + 12, cy); ctx.stroke();
      ctx.fillStyle = '#ffd27a'; ctx.fillRect(cx - 1.5, cy - 1.5, 3, 3);
    }
  }

  setFlightMode(mode, labels) {
    document.querySelectorAll('#fh-modes .fh-mode-btn').forEach(b =>
      b.classList.toggle('on', b.dataset.mode === mode));
  }
  setFlightToggles(altHold, levelHold) {
    const a = $('fh-alt-hold'), l = $('fh-level');
    if (a) a.classList.toggle('on', !!altHold);
    if (l) l.classList.toggle('on', !!levelHold);
  }

  setStats(s) {
    $('stats').innerHTML =
      `パーツ <b>${s.count}</b> 個 &nbsp; 重量 <b>${Math.round(s.mass)}</b> kg<br>` +
      `重心 <b>${s.com.map(v => v.toFixed(1)).join(', ')}</b>` +
      (s.warnings && s.warnings.length
        ? `<br><span style="color:#ffb74d">⚠ ${s.warnings.join('<br>⚠ ')}</span>` : '');
  }

  setHints(build = true) {
    $('hints').innerHTML = build ?
      `<span><b>LMB</b>モード操作</span><span><b>RMBドラッグ</b>視点</span>
       <span><b>ホイール</b>ズーム</span><span><b>1/2/3</b>選択/配置/移動</span>
       <span><b>Q/E</b>回転</span><span><b>Z/X,C/V</b>傾斜</span>
       <span><b>ドラッグ</b>移動</span><span><b>矢印</b>微調整</span>
       <span><b>Del</b>削除</span><span><b>Ctrl+D</b>複製</span>
       <span><b>Ctrl+C/V</b>コピー/貼付</span><span><b>Ctrl+Z/Y</b>戻す/やり直し</span>
       <span><b>[ ]</b>高さ調整</span><span><b>T</b>試運転</span>` :
      `<span><b>W/S</b>昇降/スロットル</span><span><b>A/D</b>ヨー</span>
       <span><b>↑↓←→</b>ピッチ/ロール</span><span><b>Q/E</b>左右移動</span>
       <span><b>Space</b>エンジンON/OFF</span><span><b>H</b>高度維持</span>
       <span><b>L</b>水平補正</span><span><b>M</b>操縦モード</span>
       <span><b>C</b>カメラ</span><span><b>R</b>リセット</span><span><b>T/Esc</b>製作に戻る</span>`;
  }

  setModeButton(test) {
    $('tb-mode').textContent = test ? '🔧 製作に戻る [T]' : '▶ 試運転 [T]';
    $('tb-mode').classList.toggle('on', test);
  }

  setSnapButton(on) {
    const b = $('tb-snap');
    b.classList.toggle('on', on);
    b.textContent = on ? 'SNAP' : 'FREE';
  }

  testHUD(show, info = {}) {
    $('testhud').style.display = show ? 'block' : 'none';
    if (show) {
      if (info.speed != null) $('th-speed').innerHTML = `速度: <b>${info.speed}x</b>`;
      if (info.batt != null) $('th-batt').style.width = `${info.batt}%`;
      if (info.engines != null) $('th-engines').textContent = `エンジン: ${info.engines ? 'ON' : 'OFF'} [Space]`;
      if (info.paused != null) $('th-pause').textContent = info.paused ? '▶ 再開' : '⏸ 一時停止';
    }
  }

  goal(text) {
    const g = $('goal');
    if (!text) { g.style.display = 'none'; return; }
    g.style.display = 'block';
    g.textContent = text;
  }

  // ---------- stage select ----------
  buildStageGrid(items, onPick, campaign = true) {
    const grid = $('stage-grid');
    grid.innerHTML = '';
    for (const it of items) {
      const card = document.createElement('div');
      card.className = 'card';
      const stars = it.stars ? `<div class="stars">${'★'.repeat(it.stars)}${'☆'.repeat(3 - it.stars)}</div>` : '';
      card.innerHTML = `<div class="nm">${it.name}</div>
        <div class="ds">${it.desc || ''}</div>${stars}
        <span class="tag">${campaign ? 'STAGE' : 'SANDBOX'} — ${it.biomeName || ''}</span>`;
      card.onclick = () => onPick(it);
      grid.appendChild(card);
    }
  }

  // ---------- blueprint list ----------
  buildBPList(items, onLoad, onDelete, onDup, onRename, onExport) {
    const list = $('bp-list');
    list.innerHTML = '';
    if (!items.length) {
      list.innerHTML = '<p style="color:var(--dim);text-align:center;padding:30px">設計図がありません。製作画面で「設計図」→ 保存してください。</p>';
      return;
    }
    for (const b of items) {
      const el = document.createElement('div');
      el.className = 'bp-item';
      const d = b.updated ? new Date(b.updated).toLocaleString('ja-JP') : '';
      el.innerHTML = `<div style="flex:1"><div class="nm">${escapeHtml(b.name)}</div>
        <div class="meta">${b.parts}パーツ / ${b.mass}kg — 更新: ${d}</div>
        <div class="meta" style="margin-top:2px">${escapeHtml(b.desc || '')}</div></div>
        <button class="btn small" data-act="load">読込</button>
        <button class="btn small" data-act="ren">改名</button>
        <button class="btn small" data-act="dup">複製</button>
        <button class="btn small" data-act="exp">出力</button>
        <button class="btn small danger" data-act="del">削除</button>`;
      el.querySelector('[data-act=load]').onclick = e => { e.stopPropagation(); onLoad(b.id); };
      el.querySelector('[data-act=ren]').onclick = e => { e.stopPropagation(); onRename(b.id); };
      el.querySelector('[data-act=dup]').onclick = e => { e.stopPropagation(); onDup(b.id); };
      el.querySelector('[data-act=exp]').onclick = e => { e.stopPropagation(); onExport && onExport(b.id); };
      el.querySelector('[data-act=del]').onclick = e => { e.stopPropagation(); onDelete(b.id); };
      list.appendChild(el);
    }
  }
}

function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
