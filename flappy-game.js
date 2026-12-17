(() => {
  'use strict';

  // ------------------------------------------------------------
  // DOM
  // ------------------------------------------------------------
  const canvas = document.getElementById('game');
  const ctx = canvas.getContext('2d');

  const hud = document.getElementById('hud');
  const scoreEl = document.getElementById('score');
  const scorePopEl = document.getElementById('scorePop');

  const menuOverlay = document.getElementById('menuOverlay');
  const readyOverlay = document.getElementById('readyOverlay');
  const pauseOverlay = document.getElementById('pauseOverlay');
  const gameOverOverlay = document.getElementById('gameOverOverlay');

  const menuBestEl = document.getElementById('menuBest');
  const finalScoreEl = document.getElementById('finalScore');
  const finalBestEl = document.getElementById('finalBest');
  const newBestBadge = document.getElementById('newBestBadge');

  const playBtn = document.getElementById('playBtn');
  const restartBtn = document.getElementById('restartBtn');
  const menuBtn = document.getElementById('menuBtn');
  const resumeBtn = document.getElementById('resumeBtn');
  const pauseMenuBtn = document.getElementById('pauseMenuBtn');

  const soundBtnHud = document.getElementById('soundBtnHud');
  const soundBtnMenu = document.getElementById('soundBtnMenu');
  const fullscreenBtnMenu = document.getElementById('fullscreenBtnMenu');
  const exitBtnMenu = document.getElementById('exitBtnMenu');

  // ------------------------------------------------------------
  // Storage
  // ------------------------------------------------------------
  const BEST_KEY = 'flappy_best_v1';
  const SOUND_KEY = 'flappy_sound_v1';

  function loadBest() {
    try {
      const v = Number(localStorage.getItem(BEST_KEY));
      return Number.isFinite(v) && v >= 0 ? Math.floor(v) : 0;
    } catch {
      return 0;
    }
  }

  function saveBest(v) {
    try { localStorage.setItem(BEST_KEY, String(Math.floor(v))); } catch { /* ignore */ }
  }

  function loadSoundEnabled() {
    try {
      const v = localStorage.getItem(SOUND_KEY);
      if (v === '0') return false;
      if (v === '1') return true;
    } catch { /* ignore */ }
    return true;
  }

  function saveSoundEnabled(v) {
    try { localStorage.setItem(SOUND_KEY, v ? '1' : '0'); } catch { /* ignore */ }
  }

  // ------------------------------------------------------------
  // Utilities
  // ------------------------------------------------------------
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const lerp = (a, b, t) => a + (b - a) * t;
  const rand = (a, b) => a + Math.random() * (b - a);
  const randInt = (a, b) => Math.floor(rand(a, b + 1));

  function roundRect(ctx2, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    ctx2.beginPath();
    ctx2.moveTo(x + rr, y);
    ctx2.arcTo(x + w, y, x + w, y + h, rr);
    ctx2.arcTo(x + w, y + h, x, y + h, rr);
    ctx2.arcTo(x, y + h, x, y, rr);
    ctx2.arcTo(x, y, x + w, y, rr);
    ctx2.closePath();
  }

  // ------------------------------------------------------------
  // Audio (Web Audio, no external files)
  // ------------------------------------------------------------
  class SoundManager {
    constructor() {
      this.enabled = loadSoundEnabled();
      this.ctx = null;
      this.master = null;
      this._noiseBuffer = null;
    }

    ensure() {
      if (!this.enabled) return;
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      if (!this.ctx) {
        this.ctx = new AC();
        this.master = this.ctx.createGain();
        this.master.gain.value = 0.7;
        this.master.connect(this.ctx.destination);
      }
      if (this.ctx.state === 'suspended') {
        this.ctx.resume().catch(() => {});
      }
    }

    setEnabled(v) {
      this.enabled = !!v;
      saveSoundEnabled(this.enabled);
      if (this.enabled) this.ensure();
    }

    toggle() {
      this.setEnabled(!this.enabled);
      return this.enabled;
    }

    _now() {
      return this.ctx ? this.ctx.currentTime : 0;
    }

    _tone({ freq = 440, endFreq = freq, type = 'sine', duration = 0.1, gain = 0.08, attack = 0.005, release = 0.06, when = 0, detune = 0 }) {
      if (!this.enabled || !this.ctx || !this.master) return;
      const t0 = this._now() + when;
      const osc = this.ctx.createOscillator();
      const g = this.ctx.createGain();
      osc.type = type;
      osc.frequency.setValueAtTime(Math.max(40, freq), t0);
      if (endFreq !== freq) {
        osc.frequency.exponentialRampToValueAtTime(Math.max(40, endFreq), t0 + duration);
      }
      if (detune) osc.detune.setValueAtTime(detune, t0);
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(gain, t0 + attack);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration + release);
      osc.connect(g);
      g.connect(this.master);
      osc.start(t0);
      osc.stop(t0 + duration + release + 0.02);
    }

    _noise({ duration = 0.12, gain = 0.05, when = 0, hp = 500, lp = 6000 }) {
      if (!this.enabled || !this.ctx || !this.master) return;
      if (!this._noiseBuffer) {
        const len = this.ctx.sampleRate * 0.5;
        const buf = this.ctx.createBuffer(1, len, this.ctx.sampleRate);
        const data = buf.getChannelData(0);
        for (let i = 0; i < len; i++) data[i] = Math.random() * 2 - 1;
        this._noiseBuffer = buf;
      }
      const t0 = this._now() + when;
      const src = this.ctx.createBufferSource();
      src.buffer = this._noiseBuffer;
      const g = this.ctx.createGain();
      const hpf = this.ctx.createBiquadFilter();
      hpf.type = 'highpass';
      hpf.frequency.value = hp;
      const lpf = this.ctx.createBiquadFilter();
      lpf.type = 'lowpass';
      lpf.frequency.value = lp;
      g.gain.setValueAtTime(0.0001, t0);
      g.gain.exponentialRampToValueAtTime(gain, t0 + 0.01);
      g.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);
      src.connect(hpf);
      hpf.connect(lpf);
      lpf.connect(g);
      g.connect(this.master);
      src.start(t0);
      src.stop(t0 + duration + 0.02);
    }

    flap() {
      this._noise({ duration: 0.09, gain: 0.05, hp: 700, lp: 5000 });
      this._tone({ freq: 320, endFreq: 720, type: 'sine', duration: 0.07, gain: 0.07, attack: 0.004, release: 0.05 });
      this._tone({ freq: 640, endFreq: 980, type: 'triangle', duration: 0.05, gain: 0.025, attack: 0.003, release: 0.04, when: 0.01 });
    }

    score() {
      this._tone({ freq: 880, endFreq: 1320, type: 'sine', duration: 0.07, gain: 0.07, attack: 0.003, release: 0.07 });
      this._tone({ freq: 1320, endFreq: 1760, type: 'sine', duration: 0.08, gain: 0.055, attack: 0.003, release: 0.09, when: 0.06 });
    }

    hit() {
      this._noise({ duration: 0.16, gain: 0.12, hp: 120, lp: 2200 });
      this._tone({ freq: 160, endFreq: 70, type: 'square', duration: 0.12, gain: 0.05, attack: 0.002, release: 0.08 });
    }

    die() {
      this._tone({ freq: 520, endFreq: 180, type: 'triangle', duration: 0.22, gain: 0.06, attack: 0.005, release: 0.16, when: 0.02 });
      this._tone({ freq: 220, endFreq: 90, type: 'sine', duration: 0.3, gain: 0.05, attack: 0.01, release: 0.2, when: 0.08 });
    }

    swoosh() {
      this._noise({ duration: 0.12, gain: 0.035, hp: 400, lp: 3000 });
    }

    button() {
      this._tone({ freq: 520, endFreq: 660, type: 'sine', duration: 0.04, gain: 0.035, attack: 0.002, release: 0.04 });
    }
  }

  const sound = new SoundManager();

  // ------------------------------------------------------------
  // Config
  // ------------------------------------------------------------
  const CFG = {
    gravity: 1850,
    flapVelocity: -560,
    maxFallSpeed: 980,
    minTilt: -0.45,
    maxTilt: 1.25,
    baseSpeed: 210,
    maxSpeed: 320,
    baseGap: 175,
    minGap: 128,
    pipeWidth: 84,
    pipeSpawnDist: 290,
    minPipeTop: 70,
    minPipeBottom: 80,
    groundHeight: 120,
    birdXRatio: 0.28,
    refH: 800
  };

  // ------------------------------------------------------------
  // LoseLine bridge (embedded) / standalone fallback
  // ------------------------------------------------------------
  const MSG = 'loseline:flappy:';
  let embedded = false;
  try { embedded = !!(window.parent && window.parent !== window); } catch (e) { embedded = false; }

  function postToParent(type, payload) {
    if (!embedded) return;
    try { window.parent.postMessage(Object.assign({ type: MSG + type }, payload || {}), '*'); } catch (e) {}
  }

  function creditToLoseLine(amount, id) {
    const amt = Math.floor(Number(amount) || 0);
    if (amt <= 0) return;
    try {
      const P = window.parent;
      if (embedded && P && P.FlappyBridge && P.FlappyBridge.__credit) {
        P.FlappyBridge.__credit(id, amt);
        return;
      }
    } catch (e) {}
    postToParent('reward', { amount: amt, id: id });
  }

  window.addEventListener('message', (e) => {
    const d = e.data || {};
    if (typeof d.type !== 'string' || d.type.indexOf(MSG) !== 0) return;
    if (d.type === MSG + 'pause') {
      if (state === STATE.PLAYING) pauseGame();
    } else if (d.type === MSG + 'activate') {
      if (state === STATE.PAUSED) resumeGame();
      // reset timing so returning from app switch doesn't jump physics
      lastTime = 0;
      accumulator = 0;
    } else if (d.type === MSG + 'balance') {
      // parent balance is authoritative; nothing to render here yet
    }
  });

  function randomPointReward() {
    // 1 000 000 .. 10 000 000 per passed pipe (virtual currency)
    return Math.floor(1000000 + Math.random() * 9000001);
  }

  // ------------------------------------------------------------
  // State
  // ------------------------------------------------------------
  const STATE = {
    MENU: 'menu',
    READY: 'ready',
    PLAYING: 'playing',
    PAUSED: 'paused',
    DYING: 'dying',
    GAMEOVER: 'gameover'
  };

  let state = STATE.MENU;
  let prevState = STATE.MENU;
  let width = 0;
  let height = 0;
  let dpr = 1;
  let scale = 1;
  let groundY = 0;
  let lastTime = 0;
  let accumulator = 0;
  let rafId = 0;
  let startedLoop = false;

  let score = 0;
  let best = loadBest();
  let newBest = false;

  let bird = null;
  let pipes = [];
  let particles = [];
  let scorePops = [];
  let clouds = [];
  let hillsFar = [];
  let hillsNear = [];
  let bushes = [];
  let shakeTime = 0;
  let shakeMag = 0;
  let flashAlpha = 0;

  let speed = CFG.baseSpeed;
  let gap = CFG.baseGap;
  let pipeSpawnTimer = 0;
  let groundOffset = 0;

  // ------------------------------------------------------------
  // Resize / canvas
  // ------------------------------------------------------------
  function resize() {
    const vv = window.visualViewport;
    const cssW = Math.floor((vv && vv.width) ? vv.width : window.innerWidth);
    const cssH = Math.floor((vv && vv.height) ? vv.height : window.innerHeight);
    dpr = Math.min(window.devicePixelRatio || 1, 2);
    width = cssW;
    height = cssH;
    canvas.width = Math.floor(cssW * dpr);
    canvas.height = Math.floor(cssH * dpr);
    canvas.style.width = cssW + 'px';
    canvas.style.height = cssH + 'px';
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

    scale = clamp(height / CFG.refH, 0.55, 1.15);
    if (height < 520) scale = clamp(height / 700, 0.6, 0.95);

    groundY = height - Math.max(70, Math.min(height * 0.16, 140));

    if (bird) {
      bird.x = width * CFG.birdXRatio;
      bird.r = 18 * scale;
      if (bird.y > groundY - bird.r) bird.y = groundY - bird.r;
      if (bird.y < bird.r) bird.y = bird.r + 10;
    }

    buildBackground(true);
  }

  function buildBackground(keepPositions) {
    if (!keepPositions || clouds.length === 0) {
      clouds = [];
      const count = Math.max(5, Math.floor(width / 140));
      for (let i = 0; i < count; i++) {
        clouds.push(makeCloud(rand(0, width), rand(height * 0.05, height * 0.38), rand(0.5, 1.2), true));
      }
    } else {
      for (const c of clouds) {
        c.y = clamp(c.y, height * 0.04, height * 0.42);
        if (c.x > width + 120) c.x = rand(-100, width);
      }
    }

    if (!keepPositions || hillsFar.length === 0) {
      hillsFar = makeHillLayer(6, groundY - 90 * scale, 90 * scale, 140 * scale, '#8fd3a8', '#7cc39a');
    }
    if (!keepPositions || hillsNear.length === 0) {
      hillsNear = makeHillLayer(7, groundY - 40 * scale, 55 * scale, 100 * scale, '#74c48f', '#5eb27d');
    }
    if (!keepPositions || bushes.length === 0) {
      bushes = [];
      const n = Math.max(6, Math.floor(width / 120));
      for (let i = 0; i < n; i++) {
        bushes.push({
          x: rand(0, width),
          w: rand(50, 110) * scale,
          h: rand(22, 42) * scale,
          c: Math.random() < 0.5 ? '#5aa86f' : '#6fbe82'
        });
      }
    }
  }

  function makeCloud(x, y, s, randomX) {
    return {
      x: randomX ? x : width + rand(40, 200),
      y: y,
      s: s,
      w: rand(90, 160) * s,
      h: rand(34, 54) * s,
      speed: rand(8, 18) * s,
      puffs: [
        { dx: 0, dy: 0, r: 1 },
        { dx: -0.55, dy: 0.15, r: 0.72 },
        { dx: 0.55, dy: 0.12, r: 0.78 },
        { dx: -0.2, dy: -0.28, r: 0.62 },
        { dx: 0.25, dy: -0.22, r: 0.58 }
      ]
    };
  }

  function makeHillLayer(count, baseY, minH, maxH, colorA, colorB) {
    const arr = [];
    let x = -60;
    for (let i = 0; i < count + 3; i++) {
      const w = rand(140, 260) * scale;
      const h = rand(minH, maxH);
      arr.push({
        x,
        y: baseY,
        w,
        h,
        color: i % 2 === 0 ? colorA : colorB
      });
      x += w * 0.62;
    }
    return arr;
  }

  // ------------------------------------------------------------
  // Bird
  // ------------------------------------------------------------
  function createBird() {
    return {
      x: width * CFG.birdXRatio,
      y: height * 0.42,
      vy: 0,
      r: 18 * scale,
      rot: 0,
      wingPhase: 0,
      wingSpeed: 10,
      flapAnim: 0,
      trail: [],
      bobPhase: rand(0, Math.PI * 2)
    };
  }

  function resetGame(full) {
    score = 0;
    newBest = false;
    pipes = [];
    particles = [];
    scorePops = [];
    shakeTime = 0;
    shakeMag = 0;
    flashAlpha = 0;
    speed = CFG.baseSpeed * scale;
    gap = CFG.baseGap * scale;
    pipeSpawnTimer = 0;
    groundOffset = 0;
    bird = createBird();
    updateScoreHud();
    hideNewBest();
    if (full) {
      buildBackground(false);
    }
  }

  function currentGap() {
    const g = CFG.baseGap * scale - Math.min(score, 30) * 1.4 * scale;
    return clamp(g, CFG.minGap * scale, CFG.baseGap * scale);
  }

  function currentSpeed() {
    const s = CFG.baseSpeed * scale + Math.min(score, 40) * 2.6 * scale;
    return clamp(s, CFG.baseSpeed * scale, CFG.maxSpeed * scale);
  }

  function currentSpawnDist() {
    const d = CFG.pipeSpawnDist * scale - Math.min(score, 30) * 1.2 * scale;
    return clamp(d, 220 * scale, CFG.pipeSpawnDist * scale);
  }
  // ------------------------------------------------------------
  // Pipes
  // ------------------------------------------------------------
  function spawnPipe() {
    const gapH = currentGap();
    const marginTop = Math.max(50 * scale, CFG.minPipeTop * scale);
    const marginBottom = Math.max(60 * scale, CFG.minPipeBottom * scale) + (height - groundY);
    const available = groundY - marginTop - marginBottom - gapH;
    const topH = marginTop + Math.random() * Math.max(20 * scale, available);
    const pipe = {
      x: width + 100 * scale,
      w: CFG.pipeWidth * scale,
      top: topH,
      gap: gapH,
      passed: false,
      scored: false
    };
    pipes.push(pipe);
  }

  function updatePipes(dt) {
    const spd = currentSpeed();
    speed = spd;
    gap = currentGap();

    pipeSpawnTimer -= spd * dt;
    if (pipeSpawnTimer <= 0) {
      spawnPipe();
      pipeSpawnTimer = currentSpawnDist();
    }

    for (let i = pipes.length - 1; i >= 0; i--) {
      const p = pipes[i];
      p.x -= spd * dt;

      if (!p.scored && p.x + p.w < bird.x) {
        p.scored = true;
        p.passed = true;
        onScore();
      }

      if (p.x + p.w < -120 * scale) {
        pipes.splice(i, 1);
      }
    }
  }

  function onScore() {
    score += 1;
    updateScoreHud();
    pulseScore();
    spawnScoreParticles(bird.x, bird.y);
    sound.score();
    const reward = randomPointReward();
    addScorePopText(reward);
    const pointId = 'p_' + Date.now().toString(36) + '_' + score + '_' + Math.random().toString(36).slice(2, 7);
    creditToLoseLine(reward, pointId);
  }

  // ------------------------------------------------------------
  // Particles / effects
  // ------------------------------------------------------------
  function spawnScoreParticles(x, y) {
    for (let i = 0; i < 10; i++) {
      const a = rand(0, Math.PI * 2);
      const sp = rand(40, 160) * scale;
      particles.push({
        x: x + rand(-6, 6),
        y: y + rand(-6, 6),
        vx: Math.cos(a) * sp,
        vy: Math.sin(a) * sp - 40 * scale,
        life: rand(0.35, 0.7),
        maxLife: 0,
        size: rand(3, 6) * scale,
        color: Math.random() < 0.5 ? '#ffe37a' : '#ffffff',
        gravity: 300 * scale,
        drag: 0.92,
        type: 'dot'
      });
    }
  }

  function spawnHitParticles(x, y) {
    for (let i = 0; i < 14; i++) {
      const a = rand(-Math.PI, 0);
      const sp = rand(60, 260) * scale;
      particles.push({
        x, y,
        vx: Math.cos(a) * sp * rand(0.5, 1.2),
        vy: Math.sin(a) * sp * rand(0.3, 1) - rand(20, 80) * scale,
        life: rand(0.4, 0.9),
        maxLife: 0,
        size: rand(3, 7) * scale,
        color: ['#ffe37a', '#ffcf5f', '#fff2c9', '#ffb27a'][randInt(0, 3)],
        gravity: 900 * scale,
        drag: 0.96,
        type: 'dot'
      });
    }
  }

  function spawnDust(x, y) {
    for (let i = 0; i < 8; i++) {
      particles.push({
        x: x + rand(-10, 10) * scale,
        y: y + rand(-4, 4) * scale,
        vx: rand(-90, 90) * scale,
        vy: rand(-120, -30) * scale,
        life: rand(0.3, 0.6),
        maxLife: 0,
        size: rand(4, 8) * scale,
        color: 'rgba(210,190,150,0.9)',
        gravity: 500 * scale,
        drag: 0.94,
        type: 'dot'
      });
    }
  }

  function addScorePopText(reward) {
    scorePops.push({ x: bird.x + 10 * scale, y: bird.y - 24 * scale, vy: -60 * scale, life: 0.8, text: '+1' });
    const amt = Math.floor(Number(reward) || 0);
    if (amt > 0) {
      const short = amt >= 1000000 ? ('+' + (amt / 1000000).toFixed(1).replace(/\.0$/, '') + 'M') : ('+' + amt);
      scorePops.push({ x: bird.x + 10 * scale, y: bird.y - 46 * scale, vy: -48 * scale, life: 1.1, text: short, color: '#7CFF9B' });
    }
  }

  function updateParticles(dt) {
    for (let i = particles.length - 1; i >= 0; i--) {
      const p = particles[i];
      p.life -= dt;
      if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.vx *= Math.pow(p.drag, dt * 60);
      p.vy += p.gravity * dt;
      p.x += p.vx * dt;
      p.y += p.vy * dt;
    }
    for (let i = scorePops.length - 1; i >= 0; i--) {
      const p = scorePops[i];
      p.life -= dt;
      if (p.life <= 0) { scorePops.splice(i, 1); continue; }
      p.y += p.vy * dt;
      p.vy *= 0.96;
    }
  }
  // ------------------------------------------------------------
  // Collision
  // ------------------------------------------------------------
  function circleRectCollision(cx, cy, r, rx, ry, rw, rh) {
    const nx = clamp(cx, rx, rx + rw);
    const ny = clamp(cy, ry, ry + rh);
    const dx = cx - nx;
    const dy = cy - ny;
    return (dx * dx + dy * dy) < r * r;
  }

  function checkCollisions() {
    if (!bird) return false;
    if (bird.y - bird.r <= 0) {
      bird.y = bird.r;
      return true;
    }
    if (bird.y + bird.r >= groundY) {
      bird.y = groundY - bird.r;
      return true;
    }
    const bx = bird.x;
    const by = bird.y;
    const br = bird.r * 0.88;
    const lipOverhang = 6 * scale;
    const lipH = 16 * scale;

    for (const p of pipes) {
      const px = p.x;
      const pw = p.w;
      const topBottom = p.top;
      const botTop = p.top + p.gap;

      if (circleRectCollision(bx, by, br, px, 0, pw, topBottom - lipH)) return true;
      if (circleRectCollision(bx, by, br, px - lipOverhang, topBottom - lipH, pw + lipOverhang * 2, lipH)) return true;
      if (circleRectCollision(bx, by, br, px, botTop + lipH, pw, groundY - (botTop + lipH))) return true;
      if (circleRectCollision(bx, by, br, px - lipOverhang, botTop, pw + lipOverhang * 2, lipH)) return true;
    }
    return false;
  }

  // ------------------------------------------------------------
  // Input / controls
  // ------------------------------------------------------------
  function isInteractiveTarget(target) {
    if (!target || !(target instanceof Element)) return false;
    return !!target.closest('button, a, input, select, textarea, [role="button"]');
  }

  function handlePrimaryAction() {
    if (state === STATE.MENU) return;
    if (state === STATE.READY) {
      startPlaying();
      flap();
      return;
    }
    if (state === STATE.PLAYING) {
      flap();
      return;
    }
  }

  function flap() {
    if (!bird) return;
    bird.vy = CFG.flapVelocity * scale;
    bird.flapAnim = 1;
    bird.wingPhase += 1.2;
    sound.flap();
    for (let i = 0; i < 3; i++) {
      particles.push({
        x: bird.x - 10 * scale,
        y: bird.y + 6 * scale,
        vx: rand(-60, -10) * scale,
        vy: rand(10, 60) * scale,
        life: rand(0.2, 0.35),
        maxLife: 0,
        size: rand(2, 4) * scale,
        color: 'rgba(255,255,255,0.8)',
        gravity: 200 * scale,
        drag: 0.9,
        type: 'dot'
      });
    }
  }

  function onPointerDown(e) {
    if (isInteractiveTarget(e.target)) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (state === STATE.READY || state === STATE.PLAYING) {
      e.preventDefault();
    }
    sound.ensure();
    handlePrimaryAction();
  }

  function onKeyDown(e) {
    const code = e.code;
    if (code === 'Space' || code === 'ArrowUp' || code === 'KeyW') {
      e.preventDefault();
      sound.ensure();
      if (state === STATE.GAMEOVER) { restartGame(); return; }
      if (state === STATE.PAUSED) { resumeGame(); return; }
      handlePrimaryAction();
    } else if (code === 'Enter') {
      if (state === STATE.MENU) { e.preventDefault(); startFromMenu(); }
      else if (state === STATE.GAMEOVER) { e.preventDefault(); restartGame(); }
      else if (state === STATE.READY) { e.preventDefault(); startPlaying(); flap(); }
      else if (state === STATE.PAUSED) { e.preventDefault(); resumeGame(); }
    } else if (code === 'Escape' || code === 'KeyP') {
      if (state === STATE.PLAYING) { e.preventDefault(); pauseGame(); }
      else if (state === STATE.PAUSED) { e.preventDefault(); resumeGame(); }
    } else if (code === 'KeyM') {
      toggleSound();
      syncSoundButtons();
    }
  }

  function preventTouchMove(e) {
    e.preventDefault();
  }

  function preventGesture(e) {
    e.preventDefault();
  }

  function preventDoubleClick(e) {
    if (state !== STATE.MENU) e.preventDefault();
  }
  // ------------------------------------------------------------
  // UI / state transitions
  // ------------------------------------------------------------
  function showOverlay(el) { el.classList.remove('hidden'); el.setAttribute('aria-hidden', 'false'); }
  function hideOverlay(el) { el.classList.add('hidden'); el.setAttribute('aria-hidden', 'true'); }

  function syncSoundButtons() {
    const on = sound.enabled;
    soundBtnHud.classList.toggle('muted', !on);
    soundBtnHud.setAttribute('aria-pressed', on ? 'true' : 'false');
    soundBtnHud.title = on ? 'Звук: вкл' : 'Звук: выкл';
    soundBtnMenu.classList.toggle('muted', !on);
    soundBtnMenu.setAttribute('aria-pressed', on ? 'true' : 'false');
  }

  function updateScoreHud() {
    scoreEl.textContent = String(score);
    menuBestEl.textContent = String(best);
  }

  function pulseScore() {
    scoreEl.classList.remove('pop');
    void scoreEl.offsetWidth;
    scoreEl.classList.add('pop');
    scorePopEl.classList.remove('show');
    void scorePopEl.offsetWidth;
    scorePopEl.classList.add('show');
  }

  function hideNewBest() {
    newBestBadge.classList.add('hidden');
  }

  function setState(newState) {
    prevState = state;
    state = newState;
  }

  function goMenu() {
    setState(STATE.MENU);
    resetGame(true);
    showOverlay(menuOverlay);
    hideOverlay(readyOverlay);
    hideOverlay(pauseOverlay);
    hideOverlay(gameOverOverlay);
    hud.classList.add('hidden');
    menuBestEl.textContent = String(best);
  }

  function exitToLoseLine() {
    postToParent('exit');
    if (embedded) return;
    goMenu();
  }

  function startFromMenu() {
    sound.ensure();
    sound.button();
    resetGame(false);
    setState(STATE.READY);
    hideOverlay(menuOverlay);
    hideOverlay(gameOverOverlay);
    hideOverlay(pauseOverlay);
    showOverlay(readyOverlay);
    hud.classList.remove('hidden');
    updateScoreHud();
  }

  function startPlaying() {
    if (state !== STATE.READY) return;
    setState(STATE.PLAYING);
    hideOverlay(readyOverlay);
    hideOverlay(menuOverlay);
    hideOverlay(gameOverOverlay);
    pipeSpawnTimer = currentSpawnDist() * 0.7;
  }

  function restartGame() {
    sound.ensure();
    sound.button();
    resetGame(false);
    setState(STATE.READY);
    hideOverlay(gameOverOverlay);
    hideOverlay(pauseOverlay);
    hideOverlay(menuOverlay);
    showOverlay(readyOverlay);
    hud.classList.remove('hidden');
    updateScoreHud();
  }

  function pauseGame() {
    if (state !== STATE.PLAYING) return;
    setState(STATE.PAUSED);
    showOverlay(pauseOverlay);
  }

  function resumeGame() {
    if (state !== STATE.PAUSED) return;
    hideOverlay(pauseOverlay);
    setState(STATE.PLAYING);
    lastTime = 0;
  }

  function triggerGameOver() {
    if (state === STATE.GAMEOVER || state === STATE.DYING) return;
    setState(STATE.DYING);
    sound.hit();
    shakeTime = 0.28;
    shakeMag = 7 * scale;
    flashAlpha = 0.55;
    spawnHitParticles(bird.x, bird.y);
    setTimeout(() => {
      if (state !== STATE.DYING) return;
      sound.die();
      finalizeGameOver();
    }, 420);
  }

  function finalizeGameOver() {
    if (state === STATE.GAMEOVER) return;
    setState(STATE.GAMEOVER);
    const isNew = score > best;
    if (isNew) {
      best = score;
      saveBest(best);
      newBest = true;
    } else {
      newBest = false;
    }
    finalScoreEl.textContent = String(score);
    finalBestEl.textContent = String(best);
    newBestBadge.classList.toggle('hidden', !newBest);
    showOverlay(gameOverOverlay);
    hideOverlay(readyOverlay);
    hideOverlay(pauseOverlay);
    menuBestEl.textContent = String(best);
  }

  function toggleSound() {
    const on = sound.toggle();
    if (on) sound.button();
    return on;
  }

  async function toggleFullscreen() {
    try {
      if (!document.fullscreenElement && !document.webkitFullscreenElement) {
        const el = document.documentElement;
        if (el.requestFullscreen) await el.requestFullscreen();
        else if (el.webkitRequestFullscreen) await el.webkitRequestFullscreen();
      } else {
        if (document.exitFullscreen) await document.exitFullscreen();
        else if (document.webkitExitFullscreen) await document.webkitExitFullscreen();
      }
    } catch {
      // ignore
    }
    syncFullscreenButton();
  }

  function syncFullscreenButton() {
    if (!fullscreenBtnMenu) return;
    const on = !!(document.fullscreenElement || document.webkitFullscreenElement);
    fullscreenBtnMenu.setAttribute('aria-pressed', on ? 'true' : 'false');
    fullscreenBtnMenu.textContent = on ? '⛶ Обычный экран' : '⛶ На весь экран';
  }
  // ------------------------------------------------------------
  // Update
  // ------------------------------------------------------------
  function update(dt) {
    if (shakeTime > 0) shakeTime = Math.max(0, shakeTime - dt);
    if (flashAlpha > 0) flashAlpha = Math.max(0, flashAlpha - dt * 2.2);

    updateBackground(dt);

    if (state === STATE.MENU) { updateBirdIdle(dt); return; }
    if (state === STATE.READY) { updateBirdIdle(dt); return; }
    if (state === STATE.PAUSED) { return; }

    if (state === STATE.PLAYING) {
      updateBirdFlight(dt);
      updatePipes(dt);
      updateParticles(dt);
      if (checkCollisions()) triggerGameOver();
      return;
    }

    if (state === STATE.DYING || state === STATE.GAMEOVER) {
      updateBirdDying(dt);
      updateParticles(dt);
      return;
    }
  }

  function updateBackground(dt) {
    const moveFactor = (state === STATE.PLAYING) ? 1 : (state === STATE.DYING || state === STATE.GAMEOVER || state === STATE.PAUSED) ? 0 : 0.35;
    const spd = currentSpeed() * moveFactor;

    for (const c of clouds) {
      c.x -= c.speed * dt * (0.3 + moveFactor * 0.4);
      if (c.x + c.w < -80) {
        c.x = width + rand(40, 180);
        c.y = rand(height * 0.05, height * 0.38);
        c.s = rand(0.5, 1.2);
        c.w = rand(90, 160) * c.s;
        c.h = rand(34, 54) * c.s;
        c.speed = rand(8, 18) * c.s;
      }
    }

    scrollHillLayer(hillsFar, spd * 0.12 * dt, 90 * scale, 140 * scale);
    scrollHillLayer(hillsNear, spd * 0.25 * dt, 55 * scale, 100 * scale);

    const bushSpeed = spd * 0.55;
    for (const b of bushes) {
      b.x -= bushSpeed * dt;
      if (b.x + b.w < -40) {
        b.x = width + rand(20, 160);
        b.w = rand(50, 110) * scale;
        b.h = rand(22, 42) * scale;
        b.c = Math.random() < 0.5 ? '#5aa86f' : '#6fbe82';
      }
    }

    if (state === STATE.PLAYING) {
      groundOffset = (groundOffset + spd * dt) % (48 * scale);
    } else if (state === STATE.MENU || state === STATE.READY) {
      groundOffset = (groundOffset + (40 * scale) * dt) % (48 * scale);
    }
  }

  function scrollHillLayer(layer, dx, minH, maxH) {
    if (dx === 0) return;
    for (const h of layer) h.x -= dx;
    let rightMost = -Infinity;
    for (const h of layer) if (h.x + h.w > rightMost) rightMost = h.x + h.w;
    for (const h of layer) {
      if (h.x + h.w < -120) {
        h.x = rightMost + rand(-20, 20);
        h.w = rand(140, 260) * scale;
        h.h = rand(minH, maxH);
        rightMost = h.x + h.w;
      }
    }
  }

  function updateBirdIdle(dt) {
    if (!bird) return;
    bird.bobPhase += dt * 3.2;
    const baseY = height * 0.42;
    bird.y = baseY + Math.sin(bird.bobPhase) * 10 * scale;
    bird.vy = 0;
    bird.rot = Math.sin(bird.bobPhase) * 0.06;
    bird.wingPhase += dt * 10;
    bird.flapAnim = Math.max(0, bird.flapAnim - dt * 3);
    bird.x = width * CFG.birdXRatio;
  }

  function updateBirdFlight(dt) {
    if (!bird) return;
    bird.vy += CFG.gravity * scale * dt;
    bird.vy = Math.min(bird.vy, CFG.maxFallSpeed * scale);
    bird.y += bird.vy * dt;

    const targetRot = clamp(bird.vy / (700 * scale), CFG.minTilt, CFG.maxTilt);
    bird.rot = lerp(bird.rot, targetRot, clamp(dt * 8, 0, 1));

    const wingRate = bird.vy < 0 ? 16 : 9;
    bird.wingPhase += dt * wingRate;
    bird.flapAnim = Math.max(0, bird.flapAnim - dt * 2.8);

    bird.trail.push({ x: bird.x - 16 * scale, y: bird.y + 2 * scale, a: 0.35 });
    if (bird.trail.length > 10) bird.trail.shift();
    for (const t of bird.trail) t.a -= dt * 0.8;
  }

  function updateBirdDying(dt) {
    if (!bird) return;
    bird.vy += CFG.gravity * scale * dt;
    bird.vy = Math.min(bird.vy, CFG.maxFallSpeed * scale * 1.1);
    bird.y += bird.vy * dt;
    bird.rot = lerp(bird.rot, CFG.maxTilt, clamp(dt * 5, 0, 1));
    bird.wingPhase += dt * 2;
    if (bird.y + bird.r >= groundY) {
      bird.y = groundY - bird.r;
      bird.vy = 0;
      if (!bird._hitGround) {
        bird._hitGround = true;
        spawnDust(bird.x, groundY - 2);
      }
    }
  }
  // ------------------------------------------------------------
  // Rendering
  // ------------------------------------------------------------
  function clear() { ctx.clearRect(0, 0, width, height); }

  function draw() {
    clear();
    ctx.save();

    if (shakeTime > 0) {
      const m = shakeMag * (shakeTime / 0.28);
      ctx.translate((Math.random() - 0.5) * m, (Math.random() - 0.5) * m);
    }

    drawSky();
    drawClouds();
    drawHills();
    drawBushes();
    drawPipes();
    drawGround();
    drawBirdTrail();
    drawBird();
    drawParticles();
    drawScorePops();

    ctx.restore();

    if (flashAlpha > 0) {
      ctx.save();
      ctx.globalAlpha = clamp(flashAlpha, 0, 0.7);
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, width, height);
      ctx.restore();
    }

    drawVignette();
  }

  function drawSky() {
    const g = ctx.createLinearGradient(0, 0, 0, height);
    g.addColorStop(0, '#4ec0ca');
    g.addColorStop(0.55, '#9adfea');
    g.addColorStop(0.85, '#d8f3f2');
    g.addColorStop(1, '#f3efd9');
    ctx.fillStyle = g;
    ctx.fillRect(-20, -20, width + 40, height + 40);

    const sunX = width * 0.78;
    const sunY = height * 0.18;
    const r = Math.min(width, height) * 0.22;
    const sg = ctx.createRadialGradient(sunX, sunY, 0, sunX, sunY, r);
    sg.addColorStop(0, 'rgba(255, 250, 210, 0.75)');
    sg.addColorStop(0.4, 'rgba(255, 245, 180, 0.25)');
    sg.addColorStop(1, 'rgba(255, 245, 180, 0)');
    ctx.fillStyle = sg;
    ctx.fillRect(sunX - r, sunY - r, r * 2, r * 2);
  }

  function drawClouds() {
    for (const c of clouds) drawCloud(c);
  }

  function drawCloud(c) {
    const x = c.x, y = c.y, w = c.w, h = c.h;
    ctx.save();
    ctx.fillStyle = 'rgba(255,255,255,0.92)';
    for (const p of c.puffs) {
      const px = x + p.dx * w * 0.45;
      const py = y + p.dy * h * 0.45;
      const r = Math.min(w, h) * 0.42 * p.r;
      ctx.beginPath();
      ctx.ellipse(px, py, r * 1.15, r * 0.85, 0, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.beginPath();
    ctx.ellipse(x, y + h * 0.1, w * 0.52, h * 0.32, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.75)';
    ctx.beginPath();
    ctx.ellipse(x - w * 0.1, y - h * 0.1, w * 0.25, h * 0.18, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();
  }

  function drawHills() {
    for (const h of hillsFar) drawHill(h);
    for (const h of hillsNear) drawHill(h);
  }

  function drawHill(h) {
    ctx.save();
    ctx.fillStyle = h.color;
    ctx.beginPath();
    ctx.moveTo(h.x, groundY);
    ctx.quadraticCurveTo(h.x + h.w * 0.25, groundY - h.h * 0.85, h.x + h.w * 0.5, groundY - h.h);
    ctx.quadraticCurveTo(h.x + h.w * 0.78, groundY - h.h * 0.8, h.x + h.w, groundY);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,0.12)';
    ctx.beginPath();
    ctx.moveTo(h.x + h.w * 0.15, groundY - h.h * 0.1);
    ctx.quadraticCurveTo(h.x + h.w * 0.35, groundY - h.h * 0.78, h.x + h.w * 0.5, groundY - h.h * 0.92);
    ctx.quadraticCurveTo(h.x + h.w * 0.45, groundY - h.h * 0.55, h.x + h.w * 0.3, groundY - h.h * 0.1);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
  }

  function drawBushes() {
    for (const b of bushes) {
      ctx.save();
      ctx.fillStyle = b.c;
      const bx = b.x, by = groundY, w = b.w, h = b.h;
      ctx.beginPath();
      ctx.moveTo(bx, by);
      ctx.quadraticCurveTo(bx + w * 0.15, by - h * 0.8, bx + w * 0.35, by - h * 0.55);
      ctx.quadraticCurveTo(bx + w * 0.5, by - h, bx + w * 0.68, by - h * 0.55);
      ctx.quadraticCurveTo(bx + w * 0.88, by - h * 0.8, bx + w, by);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
  }

  function drawPipes() {
    for (const p of pipes) drawPipePair(p);
  }

  function drawPipePair(p) {
    const x = p.x;
    const w = p.w;
    const topBottom = p.top;
    const botTop = p.top + p.gap;
    const lipOverhang = 6 * scale;
    const lipH = 16 * scale;

    drawPipeSegment(x, 0, w, topBottom - lipH, true);
    drawPipeLip(x - lipOverhang, topBottom - lipH, w + lipOverhang * 2, lipH);
    drawPipeLip(x - lipOverhang, botTop, w + lipOverhang * 2, lipH);
    drawPipeSegment(x, botTop + lipH, w, groundY - (botTop + lipH), false);
  }

  function drawPipeSegment(x, y, w, h, isTop) {
    if (h <= 0) return;
    ctx.save();
    const g = ctx.createLinearGradient(x, 0, x + w, 0);
    g.addColorStop(0, '#4a9a3a');
    g.addColorStop(0.15, '#7ed957');
    g.addColorStop(0.35, '#6bc94f');
    g.addColorStop(0.5, '#8ee86a');
    g.addColorStop(0.7, '#5fba46');
    g.addColorStop(1, '#3f8f34');
    ctx.fillStyle = g;
    ctx.fillRect(x, y, w, h);

    ctx.fillStyle = 'rgba(255,255,255,0.22)';
    ctx.fillRect(x + w * 0.18, y, w * 0.12, h);
    ctx.fillStyle = 'rgba(255,255,255,0.1)';
    ctx.fillRect(x + w * 0.38, y, w * 0.08, h);
    ctx.fillStyle = 'rgba(0,0,0,0.1)';
    ctx.fillRect(x + w - w * 0.12, y, w * 0.12, h);

    ctx.strokeStyle = 'rgba(40, 90, 30, 0.08)';
    ctx.lineWidth = 1;
    const step = 22 * scale;
    const start = Math.floor(y / step) * step;
    for (let yy = start; yy < y + h; yy += step) {
      if (yy < y) continue;
      ctx.beginPath();
      ctx.moveTo(x + 2, yy);
      ctx.lineTo(x + w - 2, yy);
      ctx.stroke();
    }

    ctx.strokeStyle = '#3e7a30';
    ctx.lineWidth = 2;
    ctx.strokeRect(x, y, w, h);

    const rimGrad = ctx.createLinearGradient(0, isTop ? (y + h - 20 * scale) : y, 0, isTop ? (y + h) : (y + 20 * scale));
    if (isTop) { rimGrad.addColorStop(0, 'rgba(0,0,0,0)'); rimGrad.addColorStop(1, 'rgba(0,0,0,0.12)'); }
    else { rimGrad.addColorStop(0, 'rgba(0,0,0,0.12)'); rimGrad.addColorStop(1, 'rgba(0,0,0,0)'); }
    ctx.fillStyle = rimGrad;
    ctx.fillRect(x, y, w, h);
    ctx.restore();
  }

  function drawPipeLip(x, y, w, h) {
    if (h <= 0) return;
    ctx.save();
    const g = ctx.createLinearGradient(x, 0, x + w, 0);
    g.addColorStop(0, '#4a9a3a');
    g.addColorStop(0.12, '#82de5d');
    g.addColorStop(0.3, '#72cf55');
    g.addColorStop(0.48, '#95ec72');
    g.addColorStop(0.72, '#5fba46');
    g.addColorStop(1, '#3f8f34');
    ctx.fillStyle = g;
    roundRect(ctx, x, y, w, h, 3 * scale);
    ctx.fill();
    ctx.save();
    roundRect(ctx, x, y, w, h, 3 * scale);
    ctx.clip();
    ctx.fillStyle = 'rgba(255,255,255,0.25)';
    ctx.fillRect(x + w * 0.15, y + 1, w * 0.14, h - 2);
    ctx.fillStyle = 'rgba(0,0,0,0.1)';
    ctx.fillRect(x + w - w * 0.12, y + 1, w * 0.12, h - 2);
    ctx.fillStyle = 'rgba(255,255,255,0.18)';
    ctx.fillRect(x, y, w, Math.max(2, h * 0.25));
    ctx.restore();
    ctx.strokeStyle = '#3e7a30';
    ctx.lineWidth = 2;
    roundRect(ctx, x, y, w, h, 3 * scale);
    ctx.stroke();
    ctx.restore();
  }

  function drawGround() {
    const gy = groundY;
    const gh = height - gy;

    const dirt = ctx.createLinearGradient(0, gy, 0, height);
    dirt.addColorStop(0, '#e6d39a');
    dirt.addColorStop(0.2, '#dec985');
    dirt.addColorStop(1, '#cfae63');
    ctx.fillStyle = dirt;
    ctx.fillRect(-20, gy, width + 40, gh + 40);

    const grassH = 18 * scale;
    const grass = ctx.createLinearGradient(0, gy, 0, gy + grassH);
    grass.addColorStop(0, '#7ed957');
    grass.addColorStop(1, '#5fba46');
    ctx.fillStyle = grass;
    ctx.fillRect(-20, gy, width + 40, grassH);

    ctx.fillStyle = '#9aeb72';
    ctx.fillRect(-20, gy, width + 40, 4 * scale);

    ctx.strokeStyle = '#4f9a3a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-20, gy + grassH);
    ctx.lineTo(width + 20, gy + grassH);
    ctx.stroke();

    const tile = 48 * scale;
    const offset = groundOffset % tile;
    ctx.save();
    ctx.beginPath();
    ctx.rect(-20, gy + grassH, width + 40, gh - grassH + 40);
    ctx.clip();

    ctx.strokeStyle = 'rgba(160, 120, 60, 0.18)';
    ctx.lineWidth = 10 * scale;
    for (let x = -tile * 2 - offset; x < width + tile * 2; x += tile) {
      ctx.beginPath();
      ctx.moveTo(x, gy + grassH);
      ctx.lineTo(x - 28 * scale, height + 20);
      ctx.stroke();
    }

    ctx.fillStyle = 'rgba(150, 110, 55, 0.18)';
    const dotStepX = 36 * scale;
    const dotStepY = 26 * scale;
    for (let y = gy + grassH + 14 * scale; y < height + 20; y += dotStepY) {
      const rowShift = ((Math.floor(y / dotStepY) % 2) * dotStepX) / 2;
      for (let x = -tile - offset + rowShift; x < width + tile; x += dotStepX) {
        ctx.beginPath();
        ctx.ellipse(x, y, 4 * scale, 2.5 * scale, -0.2, 0, Math.PI * 2);
        ctx.fill();
      }
    }
    ctx.restore();

    ctx.strokeStyle = '#5a8f3a';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-20, gy);
    ctx.lineTo(width + 20, gy);
    ctx.stroke();
  }
  function drawBirdTrail() {
    if (!bird || !bird.trail) return;
    for (const t of bird.trail) {
      if (t.a <= 0) continue;
      ctx.save();
      ctx.globalAlpha = t.a * 0.35;
      ctx.fillStyle = '#fff7c2';
      ctx.beginPath();
      ctx.ellipse(t.x, t.y, 5 * scale, 3 * scale, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function drawBird() {
    if (!bird) return;
    const x = bird.x, y = bird.y, r = bird.r;
    ctx.save();
    ctx.translate(x, y);
    ctx.rotate(bird.rot);

    // shadow
    ctx.save();
    ctx.globalAlpha = 0.18;
    ctx.fillStyle = '#2f2a1f';
    ctx.beginPath();
    ctx.ellipse(2, r * 0.95, r * 1.05, r * 0.35, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.restore();

    // body
    const bodyGrad = ctx.createLinearGradient(0, -r, 0, r);
    bodyGrad.addColorStop(0, '#ffe86f');
    bodyGrad.addColorStop(1, '#f0b93f');
    ctx.fillStyle = bodyGrad;
    ctx.strokeStyle = '#6b4a22';
    ctx.lineWidth = 2.2 * scale;
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 1.15, r * 0.9, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    // belly
    ctx.fillStyle = '#fff2c9';
    ctx.beginPath();
    ctx.ellipse(r * 0.05, r * 0.28, r * 0.72, r * 0.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // wing
    const wingFlap = Math.sin(bird.wingPhase) * 0.55 - (bird.flapAnim * 0.5);
    ctx.save();
    ctx.translate(-r * 0.35, r * 0.05);
    ctx.rotate(wingFlap);
    const wingGrad = ctx.createLinearGradient(0, -r * 0.4, 0, r * 0.5);
    wingGrad.addColorStop(0, '#fff4ad');
    wingGrad.addColorStop(1, '#efc45a');
    ctx.fillStyle = wingGrad;
    ctx.strokeStyle = '#6b4a22';
    ctx.lineWidth = 1.8 * scale;
    ctx.beginPath();
    ctx.ellipse(0, 0, r * 0.62, r * 0.38, -0.2, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = 'rgba(107,74,34,0.35)';
    ctx.lineWidth = 1.2 * scale;
    ctx.beginPath();
    ctx.moveTo(-r * 0.25, -r * 0.05); ctx.lineTo(r * 0.25, -r * 0.02);
    ctx.moveTo(-r * 0.2, r * 0.12); ctx.lineTo(r * 0.2, r * 0.1);
    ctx.stroke();
    ctx.restore();

    // tail
    ctx.save();
    ctx.translate(-r * 1.05, r * 0.05);
    ctx.rotate(-0.2 + Math.sin(bird.wingPhase * 0.6) * 0.05);
    ctx.fillStyle = '#f2c14f';
    ctx.strokeStyle = '#6b4a22';
    ctx.lineWidth = 1.8 * scale;
    ctx.beginPath();
    ctx.moveTo(0, -r * 0.18);
    ctx.lineTo(-r * 0.45, -r * 0.28);
    ctx.lineTo(-r * 0.38, 0);
    ctx.lineTo(-r * 0.48, r * 0.24);
    ctx.lineTo(0, r * 0.18);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.restore();

    // eye
    ctx.fillStyle = '#ffffff';
    ctx.strokeStyle = '#6b4a22';
    ctx.lineWidth = 2 * scale;
    ctx.beginPath();
    ctx.arc(r * 0.45, -r * 0.25, r * 0.32, 0, Math.PI * 2);
    ctx.fill();
    ctx.stroke();

    const pupilOffsetY = clamp(bird.vy / (900 * scale), -0.12, 0.18) * r;
    ctx.fillStyle = '#2b2b2b';
    ctx.beginPath();
    ctx.arc(r * 0.56, -r * 0.25 + pupilOffsetY, r * 0.14, 0, Math.PI * 2);
    ctx.fill();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(r * 0.62, -r * 0.32 + pupilOffsetY * 0.5, r * 0.05, 0, Math.PI * 2);
    ctx.fill();

    if (bird.vy > 500 * scale) {
      ctx.strokeStyle = '#6b4a22';
      ctx.lineWidth = 1.6 * scale;
      ctx.beginPath();
      ctx.arc(r * 0.45, -r * 0.25, r * 0.28, Math.PI * 1.1, Math.PI * 1.9);
      ctx.stroke();
    }

    // beak
    ctx.fillStyle = '#ff8a3d';
    ctx.strokeStyle = '#6b4a22';
    ctx.lineWidth = 2 * scale;
    ctx.beginPath();
    ctx.moveTo(r * 0.72, -r * 0.05);
    ctx.lineTo(r * 1.32, r * 0.05);
    ctx.lineTo(r * 0.72, r * 0.22);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
    ctx.strokeStyle = 'rgba(107,74,34,0.55)';
    ctx.lineWidth = 1.4 * scale;
    ctx.beginPath();
    ctx.moveTo(r * 0.78, r * 0.06);
    ctx.lineTo(r * 1.12, r * 0.06);
    ctx.stroke();

    // cheek
    ctx.fillStyle = 'rgba(255, 140, 120, 0.35)';
    ctx.beginPath();
    ctx.ellipse(r * 0.2, r * 0.05, r * 0.16, r * 0.1, 0, 0, Math.PI * 2);
    ctx.fill();

    // highlight
    ctx.fillStyle = 'rgba(255,255,255,0.45)';
    ctx.beginPath();
    ctx.ellipse(-r * 0.1, -r * 0.45, r * 0.25, r * 0.14, -0.3, 0, Math.PI * 2);
    ctx.fill();

    ctx.restore();
  }

  function drawParticles() {
    for (const p of particles) {
      const alpha = clamp(p.life / 0.25, 0, 1);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color;
      ctx.beginPath();
      ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
  }

  function drawScorePops() {
    for (const p of scorePops) {
      const alpha = clamp(p.life / 0.8, 0, 1);
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = p.color || '#fff9c9';
      ctx.strokeStyle = 'rgba(90,70,40,0.35)';
      ctx.lineWidth = 3 * scale;
      ctx.font = `bold ${Math.round(22 * scale)}px "Trebuchet MS", sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.strokeText(p.text, p.x, p.y);
      ctx.fillText(p.text, p.x, p.y);
      ctx.restore();
    }
  }

  function drawVignette() {
    const g = ctx.createRadialGradient(width * 0.5, height * 0.4, Math.min(width, height) * 0.2, width * 0.5, height * 0.5, Math.max(width, height) * 0.75);
    g.addColorStop(0, 'rgba(0,0,0,0)');
    g.addColorStop(1, 'rgba(0,0,0,0.12)');
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, width, height);
  }
  // ------------------------------------------------------------
  // Loop
  // ------------------------------------------------------------
  function loop(ts) {
    rafId = requestAnimationFrame(loop);
    if (!lastTime) {
      lastTime = ts;
      draw();
      return;
    }
    let dt = (ts - lastTime) / 1000;
    lastTime = ts;
    dt = Math.min(dt, 0.05);

    if (state === STATE.PAUSED) {
      draw();
      return;
    }

    accumulator += dt;
    const step = 1 / 120;
    let steps = 0;
    while (accumulator >= step && steps < 5) {
      update(step);
      accumulator -= step;
      steps++;
    }
    if (accumulator > step * 5) accumulator = 0;

    draw();
  }

  function startLoop() {
    if (startedLoop) return;
    startedLoop = true;
    lastTime = 0;
    accumulator = 0;
    rafId = requestAnimationFrame(loop);
  }

  // ------------------------------------------------------------
  // Visibility / lifecycle
  // ------------------------------------------------------------
  function handleVisibilityChange() {
    if (document.hidden) {
      if (state === STATE.PLAYING) pauseGame();
      lastTime = 0;
      accumulator = 0;
    } else {
      lastTime = 0;
      accumulator = 0;
    }
  }

  function handleBlur() {
    if (state === STATE.PLAYING) pauseGame();
    lastTime = 0;
    accumulator = 0;
  }

  function handlePageHide() {
    saveBest(best);
    saveSoundEnabled(sound.enabled);
  }

  // ------------------------------------------------------------
  // Wiring
  // ------------------------------------------------------------
  function bindEvents() {
    playBtn.addEventListener('click', (e) => { e.preventDefault(); startFromMenu(); });
    restartBtn.addEventListener('click', (e) => { e.preventDefault(); restartGame(); });
    menuBtn.addEventListener('click', (e) => { e.preventDefault(); sound.button(); exitToLoseLine(); });

    resumeBtn.addEventListener('click', (e) => { e.preventDefault(); sound.ensure(); sound.button(); resumeGame(); });
    pauseMenuBtn.addEventListener('click', (e) => { e.preventDefault(); sound.button(); exitToLoseLine(); });

    function onSoundBtn(e) {
      e.preventDefault();
      e.stopPropagation();
      sound.ensure();
      toggleSound();
      syncSoundButtons();
    }
    soundBtnHud.addEventListener('click', onSoundBtn);
    soundBtnMenu.addEventListener('click', onSoundBtn);

    if (fullscreenBtnMenu) {
      fullscreenBtnMenu.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        sound.ensure();
        sound.button();
        toggleFullscreen();
      });
    }

    if (exitBtnMenu) {
      exitBtnMenu.addEventListener('click', (e) => {
        e.preventDefault();
        e.stopPropagation();
        sound.ensure();
        sound.button();
        exitToLoseLine();
      });
    }

    window.addEventListener('pointerdown', onPointerDown, { passive: false });
    window.addEventListener('keydown', onKeyDown);

    document.addEventListener('touchmove', preventTouchMove, { passive: false });
    document.addEventListener('gesturestart', preventGesture, { passive: false });
    document.addEventListener('gesturechange', preventGesture, { passive: false });
    document.addEventListener('gestureend', preventGesture, { passive: false });
    document.addEventListener('dblclick', preventDoubleClick, { passive: false });

    window.addEventListener('contextmenu', (e) => {
      if (state === STATE.PLAYING || state === STATE.READY) e.preventDefault();
    });

    window.addEventListener('resize', () => { resize(); draw(); });
    if (window.visualViewport) {
      window.visualViewport.addEventListener('resize', () => { resize(); draw(); });
      window.visualViewport.addEventListener('scroll', () => { window.scrollTo(0, 0); });
    }

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('blur', handleBlur);
    window.addEventListener('pagehide', handlePageHide);
    window.addEventListener('beforeunload', handlePageHide);
    document.addEventListener('fullscreenchange', syncFullscreenButton);
    document.addEventListener('webkitfullscreenchange', syncFullscreenButton);
  }

  // ------------------------------------------------------------
  // Init
  // ------------------------------------------------------------
  function init() {
    best = loadBest();
    syncSoundButtons();
    syncFullscreenButton();
    resize();
    resetGame(true);
    bindEvents();
    goMenu();
    startLoop();
    setTimeout(() => { resize(); draw(); }, 50);
    setTimeout(() => { resize(); draw(); }, 250);
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', init);
  } else {
    init();
  }
})();