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
        } else {
          html += `<label>${schema.label}: <b id="pv-${k}">${(+val).toFixed(2)}</b></label>
            <input type="range" data-prop="${k}" data-part="${part.id}" min="${schema.min}" max="${schema.max}" step="${schema.step}" value="${val}">`;
        }
      }
    }
    ins.innerHTML = html;
  }

  hideInspector() { $('inspector').style.display = 'none'; }

  setStats(s) {
    $('stats').innerHTML =
      `パーツ <b>${s.count}</b> 個 &nbsp; 重量 <b>${Math.round(s.mass)}</b> kg<br>` +
      `重心 <b>${s.com.map(v => v.toFixed(1)).join(', ')}</b>`;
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
      `<span><b>W/S</b>スロットル</span><span><b>A/D</b>操舵</span>
       <span><b>Space</b>エンジンON/OFF</span><span><b>C</b>カメラ切替</span>
       <span><b>R</b>リセット</span><span><b>[ ]</b>時間速度</span>
       <span><b>T/Esc</b>製作に戻る</span>`;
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
