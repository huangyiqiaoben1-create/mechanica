import * as THREE from 'three';
import { Input } from './core/input.js';
import { Sfx } from './core/audio.js';
import { CameraRig } from './core/cameras.js';
import { clamp, damp } from './core/utils.js';
import { PARTS, G, rotDims, partQuat, aabbDims } from './parts/defs.js';
import { Machine } from './game/machine.js';
import { Editor } from './build/editor.js';
import { Sim, PHYS_DT } from './physics/sim.js';
import { BIOMES, buildTerrain, setupSky, TERRAIN_SIZE } from './world/terrain.js';
import { STAGES, SANDBOXES, stageProps } from './game/stages.js';
import { GoalSystem } from './game/goals.js';
import { FLIGHT_MODE_LABEL } from './flight/flight.js';
import { UI } from './ui/ui.js';
import * as BP from './game/storage.js';

const $ = id => document.getElementById(id);
const SETTINGS_KEY = 'mechanica_settings_v1';

function loadSettings() {
  const d = { vol: 0.7, quality: 'med', sens: 1, snap: true, mobile: 'auto' };
  try { return { ...d, ...JSON.parse(localStorage.getItem(SETTINGS_KEY) || '{}') }; }
  catch { return { ...d }; }
}
function saveSettings(s) { try { localStorage.setItem(SETTINGS_KEY, JSON.stringify(s)); } catch {} }

class Game {
  constructor() {
    this.settings = loadSettings();
    this.state = 'menu';       // menu|select|designs|settings|credits|build|test
    this.selectMode = 'campaign';
    this.designsReturn = 'menu';
    this.currentStage = null;  // stage def or sandbox def {sandbox:true}
    this.paused = false;
    this.timeScale = 1;
    this.throttle = 0; this.steer = 0;
    this._altHold = false; this._levelHold = false;
    this._dragDist = 0;

    this._initThree();
    this.input = new Input(this.renderer.domElement);
    this.sfx = new Sfx();
    this.ui = new UI();
    // refresh autosave-continue button whenever the menu is shown
    const _showScreen = this.ui.showScreen.bind(this.ui);
    this.ui.showScreen = (n) => { _showScreen(n); this._refreshContinueBtn(); };
    this._autoSaveT = 0;
    this.sim = new Sim();
    this.rig = new CameraRig(this.camera, this.renderer.domElement);
    this.rig.sens = this.settings.sens;
    this.rig.orbitButtons = 'rmb';

    this.editor = new Editor(this.scene, this.camera, this.input, (x, z) => this.heightFn ? this.heightFn(x, z) : 0);
    this.editor.snapEnabled = this.settings.snap;
    this.editor.onStats = s => this.ui.setStats(s);
    this.editor.onToast = (m, k) => this.ui.toast(m, k);
    this.editor.onMode = () => this._syncModeButtons();

    this._bindUI();
    this._bindKeys();
    this.ui.buildPalette(id => { this.editor.setType(id); this.sfx.ui(); });
    this.ui.setHints(true);
    this.ui.setSnapButton(this.editor.snapEnabled);

    // backdrop world for menu
    this._loadWorld('greenland');
    this.rig.target.set(0, 3, 0); this.rig.dist = 30; this.rig.yaw = 0.8; this.rig.pitch = 0.35;

    this.clock = new THREE.Clock();
    this._loop = this._loop.bind(this);
    requestAnimationFrame(this._loop);
  }

  _initThree() {
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, this.settings.quality === 'high' ? 2 : this.settings.quality === 'med' ? 1.5 : 1));
    this.renderer.setSize(innerWidth, innerHeight);
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.05;
    $('app').appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(60, innerWidth / innerHeight, 0.1, 1000);
    this.camera.position.set(10, 8, 14);

    // persistent lights (biome-tinted)
    this.hemi = new THREE.HemisphereLight(0xbfd8ff, 0x4a5a3a, 0.9);
    this.sun = new THREE.DirectionalLight(0xfff2dd, 2.4);
    this.sun.position.set(80, 120, 40);
    this.sun.castShadow = true;
    this.sun.shadow.mapSize.set(2048, 2048);
    Object.assign(this.sun.shadow.camera, { left: -120, right: 120, top: 120, bottom: -120, far: 500 });
    this.sun.shadow.bias = -0.0005;
    this.sun.shadow.camera.updateProjectionMatrix();
    this.scene.add(this.hemi, this.sun, this.sun.target);

    this.worldGroup = new THREE.Group();
    this.scene.add(this.worldGroup);
    this.testGroup = new THREE.Group();
    this.scene.add(this.testGroup);

    addEventListener('resize', () => {
      this.camera.aspect = innerWidth / innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(innerWidth, innerHeight);
    });
  }

  // ---------------- UI binding ----------------
  _bindUI() {
    const ui = this.ui;
    $('btn-campaign').onclick = () => { this.sfx.ensure(); this.sfx.ui(); this.selectMode = 'campaign'; this._showSelect(); };
    $('btn-sandbox').onclick = () => { this.sfx.ensure(); this.sfx.ui(); this.selectMode = 'sandbox'; this._showSelect(); };
    $('btn-designs').onclick = () => { this.sfx.ui(); this.designsReturn = 'menu'; this._showDesigns(); };
    $('btn-settings').onclick = () => { this.sfx.ui(); this._showSettings(); };
    $('btn-credits').onclick = () => { this.sfx.ui(); ui.showScreen('credits'); };
    $('btn-select-back').onclick = () => ui.showScreen('menu');
    $('btn-designs-back').onclick = () => this._closeDesigns();
    $('btn-designs-new').onclick = () => { if (this.state === 'build') this._openBPModal(); };
    $('btn-designs-import').onclick = () => $('bp-import-file').click();
    $('bp-import-file').onchange = e => {
      const f = e.target.files[0]; e.target.value = '';
      if (!f) return;
      const rd = new FileReader();
      rd.onload = () => {
        const id = BP.importBlueprintJSON(String(rd.result || ''));
        if (id) { this.ui.toast('設計図をインポートしました'); this._refreshDesigns(); }
        else this.ui.toast('インポートに失敗しました（ファイル形式を確認）', 'err');
      };
      rd.readAsText(f);
    };
    $('btn-continue').onclick = () => {
      const a = BP.loadAutosave();
      const m = a && Machine.deserialize(a.json);
      if (!m) { this.ui.toast('オートセーブがありません', 'err'); return; }
      this.sfx.ui();
      this.currentStage = SANDBOXES[0];
      this._pendingBlueprint = a.json;
      this._beginBuild();
    };
    $('btn-set-back').onclick = () => ui.showScreen('menu');
    $('btn-cred-back').onclick = () => ui.showScreen('menu');
    $('btn-wipe').onclick = () => { BP.clearAllBlueprints(); this.ui.toast('設計図を全削除しました'); this._refreshDesigns(); };

    // settings inputs
    $('set-vol').value = this.settings.vol * 100;
    $('set-quality').value = this.settings.quality;
    $('set-sens').value = this.settings.sens * 100;
    $('set-snap').value = this.settings.snap ? '1' : '0';
    const setMobileEl = $('set-mobile');
    if (setMobileEl) {
      setMobileEl.value = this.settings.mobile || 'auto';
      setMobileEl.onchange = e => { this.settings.mobile = e.target.value; saveSettings(this.settings); this._applyMobile(); };
    }
    this._applyMobile();
    this._bindTouchUI();
    $('vol-val').textContent = Math.round(this.settings.vol * 100) + '%';
    $('set-vol').oninput = e => {
      this.settings.vol = e.target.value / 100;
      $('vol-val').textContent = e.target.value + '%';
      this.sfx.setVolume(this.settings.vol);
      saveSettings(this.settings);
    };
    $('set-quality').onchange = e => { this.settings.quality = e.target.value; this._applyQuality(); saveSettings(this.settings); };
    $('set-sens').oninput = e => { this.settings.sens = e.target.value / 100; this.rig.sens = this.settings.sens; saveSettings(this.settings); };
    $('set-snap').onchange = e => { this.settings.snap = e.target.value === '1'; this.editor.snapEnabled = this.settings.snap; saveSettings(this.settings); };

    // topbar
    $('tb-mode').onclick = () => this._toggleTest();
    $('tb-undo').onclick = () => { this.editor.undo(); this.sfx.ui(); };
    $('tb-redo').onclick = () => { this.editor.redo(); this.sfx.ui(); };
    $('tb-copy').onclick = () => this.editor.copySelected();
    $('tb-paste').onclick = () => this.editor.pasteClipboard();
    $('tb-snap').onclick = () => { this.editor.snapEnabled = !this.editor.snapEnabled; this.ui.setSnapButton(this.editor.snapEnabled); };
    $('tb-bsel').onclick = () => { this.editor.setMode('select'); this.sfx.ui(); };
    $('tb-bplace').onclick = () => { this.editor.setMode('place'); this.sfx.ui(); };
    $('tb-bmov').onclick = () => { this.editor.setMode('move'); this.sfx.ui(); };
    $('tb-blueprint').onclick = () => { this.designsReturn = 'build'; this._showDesigns(); };
    $('tb-menu').onclick = () => this._exitToMenu();

    // test hud
    document.querySelectorAll('#testhud [data-speed]').forEach(b => {
      b.onclick = () => {
        this.timeScale = +b.dataset.speed;
        document.querySelectorAll('#testhud [data-speed]').forEach(x => x.classList.toggle('on', x === b));
        this.ui.testHUD(true, { speed: this.timeScale });
        this.sfx.ui();
      };
    });
    $('th-pause').onclick = () => this._togglePause();
    $('th-reset').onclick = () => this._startTest(true);
    $('th-exit').onclick = () => this._exitTest();

    // flight HUD controls
    document.querySelectorAll('#fh-modes .fh-mode-btn').forEach(b => {
      b.onclick = () => {
        this.sim.flight.setMode(b.dataset.mode);
        this.sfx.ui();
      };
    });
    $('fh-alt-hold').onclick = () => { this._altHold = !this._altHold; this._syncTouchToggles?.(); this.sfx.ui(); };
    $('fh-level').onclick = () => { this._levelHold = !this._levelHold; this._syncTouchToggles?.(); this.sfx.ui(); };

    // bp modal
    $('bp-cancel').onclick = () => $('modal-bp').classList.add('hidden');
    $('bp-save').onclick = () => this._saveBlueprint();

    // stage info modal
    $('info-close').onclick = () => $('modal-info').classList.add('hidden');
    $('info-go').onclick = () => { $('modal-info').classList.add('hidden'); this._beginBuild(); };

    // mouse on canvas
    const cv = this.renderer.domElement;
    cv.addEventListener('mousedown', e => {
      if (this.state === 'build' && !e.altKey) {
        this.editor.onMouseDown(e.button);
        this._dragDist = 0;
      }
    });
    addEventListener('mousemove', () => {
      if (this.state === 'build' && this.input.mouse.lmb && !this.input.down('AltLeft') && !this.input.down('AltRight')) {
        this._dragDist += Math.abs(this.input.mouse.dx) + Math.abs(this.input.mouse.dy);
        this.editor.onMouseMove();
      }
    });
    addEventListener('mouseup', e => {
      if (this.state === 'build' && !e.altKey) this.editor.onMouseUp(e.button, this._dragDist > 8);
    });
  }

  _applyQuality() {
    const dpr = this.settings.quality === 'high' ? 2 : this.settings.quality === 'med' ? 1.5 : 1;
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, dpr));
    this.sun.shadow.mapSize.set(this.settings.quality === 'low' ? 1024 : 2048, this.settings.quality === 'low' ? 1024 : 2048);
    if (this.sun.shadow.map) { this.sun.shadow.map.dispose(); this.sun.shadow.map = null; }
  }

  _bindKeys() {
    this.input.onKey = (code, down) => {
      if (!down) return false;
      const ctrl = this.input.down('ControlLeft') || this.input.down('ControlRight');
      if (ctrl && code === 'KeyZ') { if (this.state === 'build') { this.editor.undo(); return true; } }
      if (ctrl && code === 'KeyY') { if (this.state === 'build') { this.editor.redo(); return true; } }
      if (this.state === 'build') {
        if (code === 'KeyT') { this._toggleTest(); return true; }
        if (code === 'Escape') { this._exitToMenu(); return true; }
        if (code === 'KeyG') { this.editor.snapEnabled = !this.editor.snapEnabled; this.ui.setSnapButton(this.editor.snapEnabled); return true; }
        if (code === 'KeyB') { this.designsReturn = 'build'; this._showDesigns(); return true; }
      } else if (this.state === 'test') {
        if (code === 'KeyT' || code === 'Escape') { this._exitTest(); return true; }
        if (code === 'Space') { if (!this.paused) this.sim.enginesOn = !this.sim.enginesOn; this._updateTestHUD(); return true; }
        if (code === 'KeyC') { this.rig.setMode(this.rig.mode === 'chase' ? 'orbit' : 'chase'); return true; }
        if (code === 'KeyR') { this._startTest(true); return true; }
        if (code === 'KeyP') { this._togglePause(); return true; }
        if (code === 'KeyH') { this._altHold = !this._altHold; this.ui.setFlightToggles(this._altHold, this._levelHold); this._syncTouchToggles?.(); this.sfx.ui(); return true; }
        if (code === 'KeyL') { this._levelHold = !this._levelHold; this.sfx.ui(); this._syncTouchToggles?.(); return true; }
        if (code === 'KeyM') { this.sim.flight.cycleMode(); this.sfx.ui(); return true; }
        if (code === 'BracketLeft') { this._cycleSpeed(-1); return true; }
        if (code === 'BracketRight') { this._cycleSpeed(1); return true; }
      }
      return false;
    };
  }

  _cycleSpeed(dir) {
    const speeds = [0.25, 0.5, 1, 2];
    let i = speeds.indexOf(this.timeScale);
    i = (i + dir + speeds.length) % speeds.length;
    this.timeScale = speeds[i];
    document.querySelectorAll('#testhud [data-speed]').forEach(x => x.classList.toggle('on', +x.dataset.speed === this.timeScale));
    this.ui.testHUD(true, { speed: this.timeScale });
  }

  _togglePause() {
    this.paused = !this.paused;
    this.ui.testHUD(true, { paused: this.paused });
    this.sfx.ui();
  }

  // ---------------- screens ----------------
  _showSelect() {
    this.ui.showScreen('select');
    $('select-title').textContent = this.selectMode === 'campaign' ? 'CAMPAIGN — ステージ選択' : 'SANDBOX — 環境選択';
    const results = BP.loadResults();
    const items = (this.selectMode === 'campaign' ? STAGES : SANDBOXES)
      .map(s => ({ ...s, biomeName: BIOMES[s.biome].name, stars: results[s.id]?.stars || 0 }));
    this.ui.buildStageGrid(items, it => this._pickStage(it), this.selectMode === 'campaign');
  }

  _pickStage(it) {
    this.sfx.ui();
    this.currentStage = it;
    const isSandbox = SANDBOXES.some(s => s.id === it.id);
    const biome = BIOMES[it.biome];
    // show info modal for campaign, straight to build for sandbox
    if (!isSandbox) {
      $('info-title').textContent = it.name;
      $('info-desc').innerHTML = `${it.desc}<br><br><span style="color:#8ba0b8">${it.hint || ''}</span><br><br>目標: ${this._goalText(it.goal)}`;
      $('modal-info').classList.remove('hidden');
    } else {
      this._beginBuild();
    }
  }

  _syncModeButtons() {
    const m = this.editor.mode;
    $('tb-bsel').classList.toggle('on', m === 'select');
    $('tb-bplace').classList.toggle('on', m === 'place');
    $('tb-bmov').classList.toggle('on', m === 'move');
  }

  _refreshContinueBtn() {
    const b = $('btn-continue');
    if (b) b.style.display = BP.loadAutosave() ? '' : 'none';
  }

  _goalText(g) {
    if (g.type === 'reach') return '旗ポールに到達';
    if (g.type === 'deliver') return 'カーゴを届ける';
    if (g.type === 'switches') return `${g.zones.length}個のスイッチを起動`;
    return '';
  }

  // ---------------- world loading ----------------
  _clearWorld() {
    // remove terrain/sky extras
    for (const child of [...this.worldGroup.children]) {
      this.worldGroup.remove(child);
      child.traverse?.(o => { o.geometry?.dispose?.(); o.material && (Array.isArray(o.material) ? o.material.forEach(m => m.dispose()) : o.material.dispose()); });
    }
    // test leftovers
    for (const child of [...this.testGroup.children]) this.testGroup.remove(child);
    this.goalSys = null;
    this.sim.dispose();
  }

  _loadWorld(biomeId) {
    this._clearWorld();
    const b = BIOMES[biomeId];
    const t = buildTerrain(biomeId, this.worldGroup, this.settings.quality);
    this.heightFn = t.height;
    this.biome = b;
    this._terrainGeo = t.mesh.geometry;
    this._staticColliders = t.colliders;
    this.waterMesh = t.waterMesh;
    this.waterBaseY = t.waterMesh ? t.waterMesh.position.y : 0;
    // sky/fog/lights
    this.scene.fog = new THREE.Fog(b.fog, b.fogNear, b.fogFar);
    this.scene.background = new THREE.Color(b.sky);
    this.hemi.color.setHex(0xbfd8ff); this.hemi.groundColor.setHex(0x4a5a3a); this.hemi.intensity = b.hemiI;
    this.sun.color.setHex(b.sun); this.sun.intensity = b.sunI;
    return t;
  }

  _beginBuild() {
    const stage = this.currentStage;
    const biomeId = stage.biome;
    const t = this._loadWorld(biomeId);

    // machine: stash > preset/blueprint > empty
    this.editor.loadMachine(new Machine());
    const stash = this._stash;
    this._stash = null;
    let restored = false;
    if (stash && stash.stageId === stage.id) {
      const m = Machine.deserialize(stash.json);
      if (m) { this.editor.loadMachine(m); restored = true; }
    }
    if (!restored && this._pendingBlueprint) {
      const m = Machine.deserialize(this._pendingBlueprint);
      if (m) { this.editor.loadMachine(m); this.ui.toast('設計図を読み込みました'); restored = true; }
      this._pendingBlueprint = null;
    }
    if (stage.preset && !restored) {
      for (const [type, pos, rot] of stage.preset) this.editor.machine.add(type, pos, rot);
      this.editor._rebuildAll();
    }

    // spawn transform (for mesa biomes, find dry land near origin)
    const sp = stage.spawn || { pos: [0, 0, 0], yaw: 0 };
    let sx = sp.pos[0], sz = sp.pos[2];
    if (this.biome.mesa) {
      outer: for (let ring = 0; ring < 60; ring++) {
        for (let a = 0; a < 16; a++) {
          const x = sx + Math.cos(a / 16 * Math.PI * 2) * ring * 2;
          const z = sz + Math.sin(a / 16 * Math.PI * 2) * ring * 2;
          if (t.height(x, z) > -5) { sx = x; sz = z; break outer; }
        }
      }
    }
    const groundY = t.height(sx, sz);
    this.groundYAtSpawn = groundY;
    // lowest part bottom -> rest on ground
    let minBottom = 0;
    for (const p of this.editor.machine.parts) {
      const d = aabbDims(PARTS[p.type].cells, partQuat(p));
      minBottom = Math.min(minBottom, (p.pos[1] - d[1] / 2) * G);
    }
    this.spawn = {
      pos: new THREE.Vector3(sx, groundY - minBottom + 0.05, sz),
      yaw: sp.yaw || 0,
    };
    this.stageDef = stage;

    // camera
    this.rig.setMode('orbit');
    this.rig.target.set(sx, groundY + 2, sz);
    this.rig.dist = 16; this.rig.yaw = 0.7; this.rig.pitch = 0.5;

    this.state = 'build';
    this.ui.showScreen(null); // hide all screens
    document.querySelectorAll('.screen').forEach(s => s.classList.add('hidden'));
    this.ui.showHUD();
    this.ui.setHints(true);
    this.ui.setModeButton(false);
    this.ui.testHUD(false);
    this.ui.goal('');
    this.editor.ghost.visible = true;
    this.editor.updateCOMMarker();
    this._syncModeButtons();
    this.ui.toast(stage.name ? `${stage.name} — 製作開始` : 'サンドボックス — 製作開始');
  }

  // ---------------- test mode ----------------
  _toggleTest() {
    if (this.state === 'build') this._startTest();
    else if (this.state === 'test') this._exitTest();
  }

  _startTest(silent = false) {
    if (this.editor.machine.parts.length === 0) {
      this.ui.toast('パーツがありません', 'err'); this.sfx.error(); return;
    }
    const stage = this.stageDef;
    // clean previous test leftovers
    this._clearTestGroup();
    this.goalSys && this.goalSys.dispose();
    const plan = this.editor.machine.buildPlan();
    const terrainData = { geometry: this._terrainGeo, staticColliders: this._staticColliders };

    // hide editor visuals, show physics-driven copies
    this.editor.ghost.visible = false;
    this.editor.clearVisuals();
    this._testMeshes = new Map();
    let lightCount = 0;
    for (const p of this.editor.machine.parts) {
      const mesh = createPartMeshLocal(p.type);
      mesh.scale.setScalar(G);
      mesh.matrixAutoUpdate = false;
      const def = PARTS[p.type];
      if (def.light && lightCount < 6) {
        lightCount++;
        const pl = new THREE.PointLight(def.light, 6, 9, 2);
        pl.position.set(0, 0.8, 0);
        mesh.add(pl);
      }
      this.testGroup.add(mesh);
      this._testMeshes.set(p.id, mesh);
    }

    // props
    const props = [];
    const heightFn = this.heightFn;
    for (const pr of stageProps(stage, heightFn)) {
      if (pr.attachToMachine) {
        // cargo on top of machine
        const stats = this.editor.machine.stats();
        let top = -1e9;
        for (const p of this.editor.machine.parts) {
          const d = aabbDims(PARTS[p.type].cells, partQuat(p));
          const wy = this.spawn.pos.y + (p.pos[1] + d[1] / 2) * G;
          // only count parts near COM xz
          const wx = this.spawn.pos.x + p.pos[0] * G, wz = this.spawn.pos.z + p.pos[2] * G;
          const cx = this.spawn.pos.x + stats.com[0] * G, cz = this.spawn.pos.z + stats.com[2] * G;
          if (Math.hypot(wx - cx, wz - cz) < 2.5) top = Math.max(top, wy);
        }
        if (top < -1e8) top = this.spawn.pos.y + 1;
        props.push({ kind: 'cargo', pos: [cx2(stats, this.spawn), top + 0.45, cz2(stats, this.spawn)], size: 0.8, color: 0xd8b04a, mass: 15 });
      } else {
        props.push(pr);
      }
    }

    this.sim.build(this.editor.machine, plan, this.spawn, terrainData, props);
    this.sim.setWaterLevel(this.biome.hasWater ? this.biome.waterLevel : -999);
    this.sim.setTerrainFriction(this.biome.friction);
    this.sim.groundY = this.groundYAtSpawn ?? this.spawn.pos.y;
    const wr = this.biome.wind || 0;
    const wa = wr * 0.9;
    this.sim.setWind(Math.sin(0.7) * wa, Math.cos(0.7) * wa, wa);

    // prop meshes to scene
    for (const pm of this.sim.getPropMeshes()) this.testGroup.add(pm);

    // goal system
    this.goalSys = new GoalSystem(stage.goal ? stage : { goal: { type: 'sandbox' } });
    if (stage.goal) {
      this.goalSys.setHeightFn(heightFn);
      this.goalSys.buildVisuals(this.scene);
      for (const m of this.goalSys._meshes) this.testGroup.add(m);
    }

    // state
    this.state = 'test';
    this._goalDone = false;
    this.paused = false;
    this.timeScale = 1;
    this.throttle = 0; this.steer = 0;
    this._altHold = false; this._levelHold = false;
    this.sim.flight.mode = 'simple';
    this.sim.flight.altHold = this.levelHold = this.headingHold = false;
    this.sim.enginesOn = true;
    document.querySelectorAll('#testhud [data-speed]').forEach(x => x.classList.toggle('on', +x.dataset.speed === 1));
    this.ui.testHUD(true, { speed: 1, batt: 100, engines: true });
    this.ui.setFlightMode('simple');
    this.ui.setFlightToggles(false, false);
    this.ui.goal(stage.goal ? `目標: ${this._goalText(stage.goal)}` : 'SANDBOX');
    this.ui.setHints(false);
    this.ui.setModeButton(true);
    $('hud').classList.add('test');
    this.rig.setMode('chase');
    this.rig.orbitButtons = 'both';
    if (!silent) this.ui.toast('試運転開始 — W/S スロットル, A/D 操舵, Space エンジン');
  }

  _clearTestGroup() {
    for (const child of [...this.testGroup.children]) {
      this.testGroup.remove(child);
      child.traverse?.(o => { o.geometry?.dispose?.(); });
    }
  }

  _exitTest() {
    // restore editor meshes
    this.sim.dispose();
    this.goalSys && this.goalSys.dispose();
    this._clearTestGroup();
    this.editor._rebuildAll();
    this.editor.ghost.visible = true;
    this.editor.updateCOMMarker();
    this.state = 'build';
    this.ui.testHUD(false);
    this.ui.goal('');
    this.ui.setHints(true);
    this.ui.setModeButton(false);
    $('hud').classList.remove('test');
    this.rig.setMode('orbit');
    this.rig.orbitButtons = 'rmb';
    this.rig.target.set(this.spawn.pos.x, this.spawn.pos.y + 2, this.spawn.pos.z);
    this.ui.flightHUD(false);
    this.ui.toast('製作モードに戻りました');
  }

  // ---------------- blueprint ----------------
  _openBPModal() {
    $('bp-name').value = this.editor.machine.name || 'machine';
    $('bp-desc').value = '';
    $('modal-bp').classList.remove('hidden');
    $('bp-name').focus();
  }
  _saveBlueprint() {
    const name = $('bp-name').value.trim() || '設計図';
    const desc = $('bp-desc').value.trim();
    const stats = this.editor.machine.stats();
    const id = BP.saveBlueprint(name, desc, this.editor.serialize(), stats);
    $('modal-bp').classList.add('hidden');
    this.ui.toast(`設計図「${name}」を保存しました`);
    this.sfx.connect();
    if (this.designsReturn === 'build') this._refreshDesigns();
  }
  _showDesigns() {
    this.ui.showScreen('designs');
    this._refreshDesigns();
  }
  _exportBlueprint(id) {
    const str = BP.exportBlueprintJSON(id);
    if (!str) return;
    const b = BP.listBlueprints().find(x => x.id === id);
    const blob = new Blob([str], { type: 'application/json' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = `mechanica_${(b?.name || 'design').replace(/[^\w一-龯ぁ-んァ-ヶー-]+/g, '_')}.json`;
    a.click();
    URL.revokeObjectURL(a.href);
    this.ui.toast('設計図をエクスポートしました');
  }

  _refreshDesigns() {
    const items = BP.listBlueprints();
    this.ui.buildBPList(items,
      id => this._loadBlueprint(id),
      id => { BP.deleteBlueprint(id); this._refreshDesigns(); this.ui.toast('削除しました'); },
      id => { BP.duplicateBlueprint(id); this._refreshDesigns(); },
      id => {
        const items = BP.listBlueprints();
        const b = items.find(x => x.id === id);
        if (!b) return;
        const name = prompt('設計図名', b.name);
        if (name == null) return;
        const desc = prompt('説明', b.desc || '');
        BP.renameBlueprint(id, name, desc == null ? b.desc : desc);
        this._refreshDesigns();
      },
      id => this._exportBlueprint(id));
  }
  _loadBlueprint(id) {
    const json = BP.loadBlueprint(id);
    const m = json && Machine.deserialize(json);
    if (!m) { this.ui.toast('設計図データが壊れています', 'err'); return; }
    this.sfx.ui();
    if (this.designsReturn === 'build' && this.state === 'build') {
      this.editor.loadMachine(m);
      this.ui.showScreen(null);
      document.querySelectorAll('.screen').forEach(s => s.classList.add('hidden'));
      this.ui.showHUD();
      this.ui.toast('設計図を読み込みました');
    } else {
      // open in sandbox greenland
      this._pendingBlueprint = json;
      this.selectMode = 'sandbox';
      const sb = SANDBOXES[0];
      this.currentStage = sb;
      this._beginBuild();
    }
  }
  _closeDesigns() {
    if (this.designsReturn === 'build' && this.state === 'build') {
      this.ui.showScreen(null);
      document.querySelectorAll('.screen').forEach(s => s.classList.add('hidden'));
      this.ui.showHUD();
    } else this.ui.showScreen('menu');
  }

  _showSettings() { this.ui.showScreen('settings'); }

  _exitToMenu() {
    if (this.state === 'test') this._exitTest();
    if (this.state === 'build' && this.stageDef) {
      this._stash = { stageId: this.stageDef.id, json: this.editor.serialize() };
    }
    this.state = 'menu';
    this.ui.showScreen('menu');
    this.ui.testHUD(false);
  }

  // ---------------- per-frame ----------------
  _loop() {
    requestAnimationFrame(this._loop);
    const dt = Math.min(this.clock.getDelta(), 0.05);

    if (this.state === 'build') {
      this.editor.update(dt);
      // autosave every ~8s while building
      this._autoSaveT += dt;
      if (this._autoSaveT > 8 && this.editor.machine.parts.length) {
        this._autoSaveT = 0;
        BP.saveAutosave(this.editor.serialize());
      }
      // inspector live update for single selection
      this._updateInspector();
      this.editor.updateCOMMarker();
      this.rig.orbitButtons = 'rmb';
      this.rig.update(dt, this.input, { followTarget: null });
    } else if (this.state === 'test') {
      this._updateTest(dt);
    } else {
      // menu backdrop: slow orbit around origin
      this.rig.update(dt, this.input, { allowKeys: false });
    }

    // gentle water bob
    if (this.waterMesh) this.waterMesh.position.y = this.waterBaseY + Math.sin(this.clock.elapsedTime * 0.7) * 0.05;

    // engine hum
    if (this.state === 'test') {
      const rpm = Math.min(1, Math.abs(this.throttle));
      this.sfx.engine(rpm, this.sim.enginesOn && !this.paused);
    } else this.sfx.engine(0, false);

    this.renderer.render(this.scene, this.camera);
    this.input.endFrame();
  }

  // ---------------- smartphone / touch mode ----------------
  _applyMobile() {
    const m = this.settings.mobile || 'auto';
    const on = m === 'on' || (m === 'auto' && (navigator.maxTouchPoints > 0 || 'ontouchstart' in window));
    document.body.classList.toggle('mobile', on);
    if (!on) this._releaseTouchKeys();
  }

  _releaseTouchKeys() {
    for (const k of ['KeyW','KeyA','KeyS','KeyD','ArrowUp','ArrowDown','ArrowLeft','ArrowRight','Space','KeyH','KeyL','KeyP','Escape'])
      this.input.keys.delete(k);
  }

  _bindTouchUI() {
    const stick = $('tui-stick');
    if (!stick) return;
    const inp = this.input;
    const knob = $('tui-knob');
    const setKnob = (dx, dy) => { knob.style.transform = `translate(${dx}px,${dy}px)`; };
    const stickKeys = new Set();
    const updateStickKeys = (dx, dy) => {
      const want = new Set();
      if (dy < -0.35) want.add('KeyW');       // throttle / lift up
      if (dy > 0.35) want.add('KeyS');        // brake / descend
      if (dx < -0.35) want.add('KeyA');
      if (dx > 0.35) want.add('KeyD');
      for (const k of stickKeys) if (!want.has(k)) inp.keys.delete(k);
      for (const k of want) inp.keys.add(k);
      stickKeys.clear(); for (const k of want) stickKeys.add(k);
    };
    const track = (el, onMove, onEnd) => {
      let id = null, sx = 0, sy = 0;
      el.addEventListener('touchstart', e => {
        e.preventDefault(); e.stopPropagation();
        const t = e.changedTouches[0]; id = t.identifier; sx = t.clientX; sy = t.clientY;
        onMove(0, 0);
      }, { passive: false });
      el.addEventListener('touchmove', e => {
        e.preventDefault();
        for (const t of e.changedTouches) if (t.identifier === id) onMove(t.clientX - sx, t.clientY - sy);
      }, { passive: false });
      const end = e => { for (const t of e.changedTouches) if (t.identifier === id) { id = null; onEnd?.(); } };
      el.addEventListener('touchend', end); el.addEventListener('touchcancel', end);
    };
    track(stick, (dx, dy) => {
      const r = 44, len = Math.hypot(dx, dy) || 1, cl = Math.min(len, r) / len;
      setKnob(dx * cl, dy * cl);
      updateStickKeys(dx / r, dy / r);
    }, () => { setKnob(0, 0); updateStickKeys(0, 0); });
    // arrow pad + buttons -> key set
    document.querySelectorAll('#touchui [data-key]').forEach(el => {
      const code = el.dataset.key;
      let held = false;
      const down = e => {
        e.preventDefault(); e.stopPropagation(); held = true; el.classList.add('on');
        if (code === 'Space') { inp.keys.add(code); if (!this.paused) this.sim.enginesOn = !this.sim.enginesOn; this._updateTestHUD(); return; }
        if (code === 'KeyP') { inp.pressed.add('KeyP'); this._togglePause?.(); return; }
        if (code === 'Escape') { this._exitToMenu?.(); return; }
        if (code === 'KeyH') { this._altHold = !this._altHold; this.ui.setFlightToggles(this._altHold, this._levelHold); el.classList.toggle('on', this._altHold); return; }
        if (code === 'KeyL') { this._levelHold = !this._levelHold; this._altHold = this._levelHold; this.ui.setFlightToggles(this._altHold, this._levelHold); el.classList.toggle('on', this._levelHold); return; }
        inp.keys.add(code);
      };
      const up = e => { e.preventDefault(); e.stopPropagation(); held = false; el.classList.remove('on'); if (!['Space','KeyP','Escape','KeyH','KeyL'].includes(code)) inp.keys.delete(code); };
      el.addEventListener('touchstart', down, { passive: false });
      el.addEventListener('touchend', up); el.addEventListener('touchcancel', up);
      el.addEventListener('mousedown', e => { e.preventDefault(); down(e); });
      el.addEventListener('mouseup', up); el.addEventListener('mouseleave', up);
    });
    // sync ALT/LVL button states when toggled via keyboard
    this._syncTouchToggles = () => {
      $('tui-alt')?.classList.toggle('on', this._altHold);
      $('tui-lvl')?.classList.toggle('on', this._levelHold);
    };
  }

  _updateTest(dt) {
    const inp = this.input;
    // throttle/steer smoothing
    const tTarget = inp.down('KeyW') ? 1 : inp.down('KeyS') ? -1 : 0;
    const sTarget = inp.down('KeyA') ? 1 : inp.down('KeyD') ? -1 : 0;
    this.throttle = damp(this.throttle, tTarget, 4, dt);
    this.steer = damp(this.steer, sTarget, 5, dt);

    if (!this.paused) {
      this.sim.step(dt * this.timeScale, {
        throttle: this.throttle, steer: this.steer, enginesOn: this.sim.enginesOn,
        keys: this.input,
        altHold: this._altHold, levelHold: this._levelHold, headingHold: this._levelHold,
      });
      this.sim.flight.updateTelemetry();
      // kill plane
      const com = this.sim.machineCOM(_v1);
      const killY = this.biome.mesa ? -30 : (this.biome.hasWater ? this.biome.waterLevel - 15 : -40);
      if (com.y < killY) {
        this.ui.toast('機械が落下/水没しました — リセットします', 'warn');
        this.sfx.crash();
        this._startTest(true);
        return;
      }
      // goal check (simulated time) — celebrate once
      if (this.goalSys && !this._goalDone) {
        const r = this.goalSys.update(dt * this.timeScale, this.sim);
        if (r === 'done') {
          this._goalDone = true;
          // stage rating: ★ clear, ★ fast (<=60% of limit), ★ light (<=30 parts)
          const st = this.editor.machine.stats();
          const g = this.currentStage?.goal || {};
          let stars = 1;
          if (g.time && this.goalSys.elapsed <= g.time * 0.6) stars++;
          if (st.count <= 30) stars++;
          const isBest = this.currentStage?.id ? BP.saveResult(this.currentStage.id, { stars, time: this.goalSys.elapsed, parts: st.count }) : false;
          const starStr = '★'.repeat(stars) + '☆'.repeat(3 - stars);
          this.ui.toast(`GOAL CLEAR! ${starStr}${isBest ? ' NEW RECORD!' : ''}`, 'ok');
          this.sfx.goal();
          this.ui.goal(`GOAL CLEAR! ${starStr} — [T] で製作に戻る`);
        } else if (r === 'timeout') {
          this.ui.toast('タイムアップ — そのまま続行できます', 'warn');
        }
      }
    }
    // sync meshes
    this.sim.syncMeshes(this._testMeshes);
    // camera
    const seat = this.sim.seatWorldInfo();
    if (this.rig.mode === 'chase' && seat) {
      this.rig.update(dt, inp, { seat });
    } else {
      const com = this.sim.machineCOM(_v2);
      this.rig.update(dt, inp, { followTarget: com, allowKeys: true });
      if (!seat) this.rig.mode = 'orbit';
    }
    // HUD
    this._updateTestHUD();
    this._updateFlightHUD();
  }

  _updateFlightHUD() {
    const t = this.sim.flight.telemetry;
    const hasFlight = this.sim.flight.hasFlight;
    this.ui.flightHUD(hasFlight, hasFlight ? {
      ...t,
      modeLabel: FLIGHT_MODE_LABEL[t.mode] || t.mode,
      stateLabel: { ground: '地上', hover: 'ホバー', airship: '飛行船', climb: '上昇',
        descend: '降下', cruise: '巡航', glide: '滑空', stall: '失速' }[t.state] || t.state,
    } : {});
    if (hasFlight) {
      this.ui.setFlightMode(t.mode);
      this.ui.setFlightToggles(t.altHold, t.levelHold);
    }
  }

  _updateTestHUD() {
    const pct = this.sim.chargeMax > 0 ? (this.sim.charge / this.sim.chargeMax) * 100 : 100;
    this.ui.testHUD(true, {
      speed: this.timeScale, batt: pct,
      engines: this.sim.enginesOn, paused: this.paused,
    });
    // throttle indicator via goal bar? add small text
  }

  _updateInspector() {
    // refresh inspector when selection changes or props edited
    const sel = [...this.editor.selected];
    if (sel.length === 1) {
      const p = this.editor.machine.get(sel[0]);
      if (p) {
        // avoid rebuilding DOM every frame — only when selection/type changed
        if (this._inspKey !== p.id + JSON.stringify(p.props)) {
          this._inspKey = p.id + JSON.stringify(p.props);
          this.ui.showInspector(p);
          this._bindInspectorProps(p.id);
        }
      }
    } else if (sel.length > 1) {
      if (this._inspKey !== 'multi' + sel.length) {
        this._inspKey = 'multi' + sel.length;
        $('inspector').style.display = 'block';
        $('inspector').innerHTML = `<h3>複数選択</h3><div class="kv"><span>選択数</span><b>${sel.length}</b></div>`;
      }
    } else {
      if (this._inspKey !== 'none') { this._inspKey = 'none'; this.ui.hideInspector(); }
    }
  }

  _bindInspectorProps(partId) {
    // key-capture buttons (flight custom bindings)
    $('inspector').querySelectorAll('[data-key]').forEach(btn => {
      btn.onclick = () => {
        btn.textContent = 'キーを押してください…';
        const onKey = e => {
          removeEventListener('keydown', onKey, true);
          const p = this.editor.machine.get(+btn.dataset.part);
          if (!p) return;
          this.editor._pushHistory();
          p.props[btn.dataset.key] = e.code;
          this._inspKey = null;
          this.ui.toast(`${e.code} を割り当てました`);
        };
        addEventListener('keydown', onKey, true);
      };
    });
    $('inspector').querySelectorAll('[data-prop]').forEach(el => {
      el.onchange = () => {
        const p = this.editor.machine.get(+el.dataset.part);
        if (!p) return;
        this.editor._pushHistory();
        const k = el.dataset.prop;
        const schema = PARTS[p.type].props?.[k];
        p.props[k] = schema?.type === 'select' ? el.value : +el.value;
        this.editor._jointDirty = true;
        this.ui.toast('設定を変更しました');
        this._inspKey = null;
      };
    });
  }
}

// helpers for cargo position
function cx2(stats, spawn) { return spawn.pos.x + stats.com[0] * G; }
function cz2(stats, spawn) { return spawn.pos.z + stats.com[2] * G; }

import { createPartMesh } from './parts/defs.js';
function createPartMeshLocal(type) { return createPartMesh(type); }

const _v1 = new THREE.Vector3(), _v2 = new THREE.Vector3();

// boot
(async () => {
  const game = new Game();
  try {
    await game.sim.init();
  } catch (e) {
    console.error(e);
    $('err').style.display = 'block';
    $('err').textContent = '物理エンジンの初期化に失敗: ' + e.message;
  }
  $('loading').classList.add('hidden');
  game.ui.showScreen('menu');
  window.__game = game; // debug
})().catch(e => {
  console.error(e);
  $('err').style.display = 'block';
  $('err').textContent = String(e && e.stack || e);
});
