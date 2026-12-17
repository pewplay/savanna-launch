'use strict';
/* Savanna Launch by PewPlay — original cannon distance game.
   A little explorer is fired from a cannon across the savanna: hippos bounce you up,
   elephants blast you with their trunk, rhinos charge you forward, monkeys grab you
   and mud stops you. Two boosts per launch.
   Modes: Solo (best distance), 2 players on one device, Online (common lobby).
   The flight is a fixed-step simulation that uses only + - * / and sqrt after the
   launch (no trig, no randomness), so the same launch replays identically on the
   rival's screen. Online: the host picks the match seed (shared state); each player
   sends his own launch (velocity, boost ticks, distance) as an event; the distance
   reported by the launcher is the official one. */
(function () {
  var GAME_ID = 'savanna-launch';
  var ROUNDS = 3, BOOSTS = 2;
  var DT = 1 / 120, MAX_TICKS = 120 * 45;
  var G = 980, R = 18, UNIT = 10;              // world units; 10 units = 1 m
  var MUZZLE = { x: 96, y: 66 }, START_X = 96;
  var V_MIN = 560, V_MAX = 1540;

  var canvas = document.getElementById('game');
  var ctx = canvas.getContext('2d');
  var startEl = document.getElementById('start');
  var overlayEl = document.getElementById('overlay');
  var hudModeEl = document.getElementById('hud-mode');
  var scoreEl = document.getElementById('scoreboard');
  var hintEl = document.getElementById('hint');
  var boostBtn = document.getElementById('btn-boost');
  var btnPause = document.getElementById('btn-pause');
  var recordEl = document.getElementById('record');
  var reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  var coarse = window.matchMedia('(pointer: coarse)').matches;

  function store(k, v) { try { if (v === undefined) return localStorage.getItem(GAME_ID + ':' + k); localStorage.setItem(GAME_ID + ':' + k, v); } catch (e) { return null; } }
  function clamp(v, a, b) { return v < a ? a : v > b ? b : v; }
  function lerp(a, b, t) { return a + (b - a) * t; }
  function fmt(m) { return Math.round(m).toLocaleString('en-US'); }

  /* ---------- sound (generated, no files) ---------- */
  var audio = null, muted = store('muted') === '1', noiseBuf = null;
  function ac() {
    if (muted) return null;
    try {
      if (!audio) audio = new (window.AudioContext || window.webkitAudioContext)();
      if (audio.state === 'suspended') audio.resume();
      return audio;
    } catch (e) { return null; }
  }
  function tone(freq, dur, type, vol, slideTo, delay) {
    var a = ac(); if (!a) return;
    var o = a.createOscillator(), g = a.createGain(), t = a.currentTime + (delay || 0);
    o.type = type || 'sine'; o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(vol || 0.1, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g); g.connect(a.destination); o.start(t); o.stop(t + dur + 0.02);
  }
  function noise(dur, vol, freq) {
    var a = ac(); if (!a) return;
    if (!noiseBuf) {
      noiseBuf = a.createBuffer(1, a.sampleRate, a.sampleRate);
      var d = noiseBuf.getChannelData(0);
      for (var i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    var s = a.createBufferSource(), f = a.createBiquadFilter(), g = a.createGain(), t = a.currentTime;
    s.buffer = noiseBuf; f.type = 'lowpass'; f.frequency.value = freq || 900;
    g.gain.setValueAtTime(vol || 0.2, t); g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    s.connect(f); f.connect(g); g.connect(a.destination); s.start(t); s.stop(t + dur);
  }
  var SND = {
    click: function () { tone(520, 0.06, 'triangle', 0.06); },
    boom: function () { noise(0.5, 0.35, 700); tone(110, 0.35, 'sine', 0.22, 45); },
    boing: function () { tone(220, 0.28, 'sine', 0.14, 660); },
    trumpet: function () { tone(330, 0.4, 'sawtooth', 0.06, 520); tone(495, 0.4, 'sawtooth', 0.04, 780); },
    charge: function () { noise(0.3, 0.2, 400); tone(140, 0.3, 'square', 0.05, 260); },
    grab: function () { tone(900, 0.08, 'square', 0.05, 700); tone(760, 0.1, 'square', 0.05, 520, 0.09); },
    splat: function () { noise(0.3, 0.22, 300); },
    thud: function () { tone(90, 0.12, 'sine', 0.12, 60); },
    boost: function () { noise(0.25, 0.14, 2400); tone(300, 0.25, 'triangle', 0.06, 900); },
    win: function () { [523, 659, 784, 1046].forEach(function (f, i) { tone(f, 0.3, 'triangle', 0.1, null, i * 0.13); }); }
  };

  /* ---------- palettes ---------- */
  var PAL = {
    light: { sky1: '#8fd3f4', sky2: '#fde7b0', sun: '#ffd166', far: '#ebc897', far2: '#b9935f', tree: '#5b6f2f', trunk: '#6b4a2b',
      grass: '#d9ad4f', ground: '#c98b3c', ground2: '#c0833a', ink: '#2a2418', label: 'rgba(42,30,12,.72)',
      p: ['#2f6fd6', '#e8772e'], helmet: '#d8c08a', helmet2: '#b89a5c', wood: '#7a4a2b', iron: '#3b3f46', wheel: '#4a2f1c',
      hippo: '#8a7ba8', hippo2: '#6f6090', ele: '#9aa1aa', ele2: '#7d858f', rhino: '#a59a8c', rhino2: '#857a6c', monkey: '#8b5a2b', mud: '#6b4a2b', mud2: '#5a3d22', pond: '#6fb6d8', marker: '#fff8ea' },
    dark: { sky1: '#1b1f3b', sky2: '#7a4a5f', sun: '#f3c677', far: '#4a3a58', far2: '#3c2f4a', tree: '#2f3a22', trunk: '#3d2a1a',
      grass: '#8a6a32', ground: '#6b4c26', ground2: '#654723', ink: '#f4efe6', label: 'rgba(12,10,20,.72)',
      p: ['#5b95f0', '#f08f4c'], helmet: '#d8c08a', helmet2: '#a88a50', wood: '#8a5a33', iron: '#2a2d33', wheel: '#3a2414',
      hippo: '#7b6c99', hippo2: '#5f5280', ele: '#868d96', ele2: '#6b727b', rhino: '#8f8576', rhino2: '#726858', monkey: '#7a4c24', mud: '#4a321c', mud2: '#3a2614', pond: '#3f7fa3', marker: '#f4ecdf' }
  };
  var theme = (window.PewPlayTheme && PewPlayTheme.get()) || 'light';
  window.addEventListener('pewplay-theme', function (e) { theme = e.detail || theme; });

  /* ---------- world (same seed -> same savanna on every screen) ---------- */
  function rng(seed) { var a = seed >>> 0; return function () { a |= 0; a = a + 0x6D2B79F5 | 0; var t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
  var KINDS = {
    hippo:    { w: 150, h: 64 },
    elephant: { w: 168, h: 118 },
    rhino:    { w: 140, h: 66 },
    monkey:   { w: 130, h: 250 },   // acacia with a monkey; the canopy is the grab zone
    mud:      { w: 190, h: 0 }
  };
  function makeWorld(seed) {
    var r = rng(seed), list = [], x = 900, id = 0;
    while (x < 90000) {
      var p = r(), kind;
      if (list.length === 0) kind = 'hippo';
      else if (p < 0.32) kind = 'hippo';
      else if (p < 0.47) kind = 'rhino';
      else if (p < 0.58) kind = 'elephant';
      else if (p < 0.8) kind = 'monkey';
      else kind = 'mud';
      var a = { id: id++, kind: kind, x: Math.round(x), w: KINDS[kind].w, h: KINDS[kind].h };
      if (kind === 'monkey') { a.ch = 200 + Math.round(r() * 70); a.cw = 74; }
      list.push(a);
      x += 420 + r() * 820 + (x > 20000 ? 200 : 0);
    }
    return list;
  }

  /* ---------- flight simulation (deterministic) ---------- */
  function newSim(world, vx, vy) {
    return { world: world, x: MUZZLE.x, y: MUZZLE.y, vx: vx, vy: vy, tick: 0, boosts: BOOSTS, boostTicks: [],
      used: {}, ai: 0, done: false, ground: false, spin: 0, events: [] };
  }
  function velocity(angleDeg, power) {
    var a = angleDeg * Math.PI / 180, v = V_MIN + (V_MAX - V_MIN) * power;
    return { vx: Math.round(Math.cos(a) * v * 1000) / 1000, vy: Math.round(Math.sin(a) * v * 1000) / 1000 };
  }
  function simBoost(s) {
    if (s.done || s.boosts <= 0 || s.ground) return false;
    s.boosts--; s.boostTicks.push(s.tick);
    s.vy = (s.vy > 0 ? s.vy * 0.5 : 0) + 540;
    s.vx += 90;
    s.events.push({ t: 'boost', x: s.x, y: s.y });
    return true;
  }
  function simStep(s) {
    if (s.done) return;
    s.tick++;
    s.vy -= G * DT;
    s.vx -= s.vx * 0.018 * DT;                      // light air drag
    s.x += s.vx * DT; s.y += s.vy * DT;
    s.spin += s.vx * DT / R;
    var W = s.world;
    while (s.ai < W.length && W[s.ai].x + 120 < s.x) s.ai++;
    for (var i = s.ai; i < W.length && W[i].x - 120 < s.x; i++) hitAnimal(s, W[i]);
    if (s.y <= R) {                                  // ground
      s.y = R;
      var inMud = false;
      for (var j = Math.max(0, s.ai - 1); j < W.length && W[j].x - 120 < s.x; j++) {
        var m = W[j];
        if (m.kind === 'mud' && s.x > m.x - m.w / 2 && s.x < m.x + m.w / 2) inMud = true;
      }
      if (inMud) {
        if (!s.used['mud' + s.ai]) { s.used['mud' + s.ai] = 1; s.events.push({ t: 'mud', x: s.x, y: 0 }); }
        s.vx *= 0.2; s.vy = 0; s.ground = true;
      } else if (s.vy < -150) {
        s.events.push({ t: 'bump', x: s.x, y: 0, v: -s.vy });
        s.vy = -s.vy * 0.46;
        s.vx *= 0.84;
        s.ground = false;
      } else {
        s.vy = 0; s.ground = true;
        var dec = 420 * DT;                            // rolling friction
        s.vx = s.vx > dec ? s.vx - dec : 0;
      }
    } else s.ground = false;
    if ((s.ground && s.vx < 4) || s.tick >= MAX_TICKS) { s.done = true; s.vx = 0; s.vy = 0; }
  }
  function hitAnimal(s, a) {
    if (s.used[a.id] || a.kind === 'mud') return;
    var dx = s.x - a.x;
    if (a.kind === 'monkey') {
      var cy = a.ch, inCanopy = dx > -a.cw && dx < a.cw && s.y > cy - 26 - R && s.y < cy + 26 + R;
      if (!inCanopy) return;
      s.used[a.id] = 1;
      s.vx *= 0.42; s.vy = s.vy > 0 ? 0 : s.vy * 0.3;
      s.events.push({ t: 'grab', x: s.x, y: s.y, a: a.id });
      return;
    }
    if (dx < -a.w / 2 - R * 0.5 || dx > a.w / 2 + R * 0.5) return;
    if (s.y - R > a.h || s.vy > 0 && s.y - R > a.h * 0.6) return;
    s.used[a.id] = 1;
    s.y = a.h + R;
    if (a.kind === 'hippo') {
      var up = s.vy < 0 ? -s.vy * 0.88 : 0; s.vy = up > 640 ? up : 640; s.vx = s.vx * 1.03 + 50;
      s.events.push({ t: 'boing', x: s.x, y: s.y, a: a.id });
    } else if (a.kind === 'elephant') {
      s.vy = 860; s.vx = (s.vx > 720 ? s.vx : 720) + 160;
      s.events.push({ t: 'trunk', x: s.x, y: s.y, a: a.id });
    } else if (a.kind === 'rhino') {
      s.vx += 420; s.vy = s.vy > 280 ? s.vy : 280;
      s.events.push({ t: 'charge', x: s.x, y: s.y, a: a.id });
    }
    s.ground = false;
  }
  function simDistance(s) { return Math.max(0, (s.x - START_X) / UNIT); }
  // full replay (used to check a received launch and by tests)
  function replay(world, vx, vy, boostTicks) {
    var s = newSim(world, vx, vy), bi = 0;
    while (!s.done) {
      while (bi < boostTicks.length && boostTicks[bi] === s.tick) { simBoost(s); bi++; }
      simStep(s);
    }
    return s;
  }

  /* ---------- state ---------- */
  var mode = 'solo';             // solo | duo | online
  var playing = false, paused = false, panelOpen = false;
  var M = null;                  // match: { seed, round, turn, shots:[[d,d,d],[d,d,d]], totals, over, winner, shotIndex }
  var world = null, worldSeed = -1;
  var phase = 'menu';            // aim | fly | result | wait | over
  var aim = { angle: 42, power: 0.72 };
  var drag = null;               // pointer aim
  var sim = null, simAcc = 0, simOwner = 0, simMine = true, replayBoosts = null, replayDist = null;
  var particles = [], floaters = [], banner = null, shake = 0;
  var cam = { x: 0, y: 0, z: 1 };
  var resultTimer = 0, bestSolo = parseFloat(store('best') || '0') || 0, lastSolo = 0;
  var trail = [], peekX = null;

  /* online */
  var room = null, mySlot = 0, gameNo = 0, againMe = false, againPeer = false, queued = [];

  function seedFor(round) { return (M.seed + round * 7919) >>> 0; }
  function ensureWorld(round) {
    var sd = seedFor(round);
    if (sd !== worldSeed) { world = makeWorld(sd); worldSeed = sd; }
  }
  function names() {
    if (mode === 'online') return mySlot === 0 ? ['You', 'Rival'] : ['Rival', 'You'];
    return ['Player 1', 'Player 2'];
  }
  function turnPlayer(i) { return i % 2; }
  // online: "You" always on the left and always blue
  function order() { return mode === 'online' && mySlot === 1 ? [1, 0] : [0, 1]; }
  function colorIdx(slot) { return mode === 'online' ? (slot === mySlot ? 0 : 1) : slot; }
  function myTurn() {
    if (!playing || !M || M.over || phase !== 'aim') return false;
    if (mode === 'online') return M.turn === mySlot;
    return true;
  }

  function resetMatch(seed) {
    M = { seed: seed >>> 0, round: 0, turn: 0, shotIndex: 0, shots: [[], []], totals: [0, 0], over: false, winner: -1 };
    sim = null; particles = []; floaters = []; trail = []; queued = [];
    cam.x = -view.left / view.s; cam.y = 0; cam.z = 1;
    ensureWorld(0);
    beginAim();
  }
  function beginAim() {
    phase = 'aim'; sim = null; trail = []; drag = null;
    aim = { angle: 42, power: 0.72 };
    if (mode !== 'solo') {
      M.round = Math.floor(M.shotIndex / 2); M.turn = turnPlayer(M.shotIndex);
      ensureWorld(M.round);
      if (M.shotIndex > 0) showBanner(mode === 'online' ? (M.turn === mySlot ? 'Your turn' : 'Rival\'s turn') : names()[M.turn], 'Round ' + (M.round + 1) + ' of ' + ROUNDS);
      else showBanner('Round 1 of ' + ROUNDS, mode === 'online' ? (M.turn === mySlot ? 'You launch first' : 'Rival launches first') : names()[0] + ' launches first');
    } else { M.turn = 0; ensureWorld(M.round); }
    updateHud();
    if (mode === 'online' && M.turn !== mySlot) { phase = 'wait'; updateHud(); flushQueued(); }
  }

  function fire() {
    if (!myTurn()) return;
    var v = velocity(aim.angle, aim.power);
    startFlight(M.turn, v.vx, v.vy, null, null, true);
  }
  function startFlight(player, vx, vy, boostTicks, dist, mine) {
    sim = newSim(world, vx, vy); simAcc = 0; simOwner = player; simMine = mine;
    sim0 = { vx: vx, vy: vy };                      // sent to the rival with the result
    replayBoosts = boostTicks; replayDist = dist;
    phase = 'fly'; trail = [];
    SND.boom();
    if (!reduced) shake = 10;
    for (var i = 0; i < (reduced ? 6 : 22); i++) {
      particles.push({ x: MUZZLE.x + 10, y: MUZZLE.y, vx: vx * (0.05 + Math.random() * 0.12) + (Math.random() - 0.5) * 90, vy: vy * 0.08 + (Math.random() - 0.5) * 90, life: 0.8 + Math.random() * 0.6, max: 1.4, r: 10 + Math.random() * 14, smoke: true });
    }
    updateHud();
  }
  function tryBoost() {
    if (phase !== 'fly' || !sim || !simMine || paused) return;
    if (simBoost(sim)) { SND.boost(); handleEvents(); updateHud(); }
  }
  function handleEvents() {
    var evs = sim.events; sim.events = [];
    evs.forEach(function (e) {
      if (e.t === 'boing') { SND.boing(); floater(e.x, e.y + 40, 'Boing!'); dust(e.x, e.y - R, 8); }
      else if (e.t === 'trunk') { SND.trumpet(); floater(e.x, e.y + 50, 'Trunk blast!'); spray(e.x, e.y); }
      else if (e.t === 'charge') { SND.charge(); floater(e.x, e.y + 40, 'Rhino charge!'); dust(e.x, 0, 14); if (!reduced) shake = 6; }
      else if (e.t === 'grab') { SND.grab(); floater(e.x, e.y + 40, 'Monkey grab!'); leaves(e.x, e.y); }
      else if (e.t === 'mud') { SND.splat(); floater(e.x, 60, 'Stuck in the mud!'); mudSplash(e.x); }
      else if (e.t === 'bump') { if (e.v > 260) { SND.thud(); dust(e.x, 0, e.v > 600 ? 10 : 5); } }
      else if (e.t === 'boost') { floater(e.x, e.y + 34, 'Boost!'); puff(e.x, e.y); }
    });
  }
  function stepFlight(dt) {
    simAcc += Math.min(dt, 0.1) * 1.3;               // a little faster than real time: snappier flights
    var bi = 0;
    while (simAcc >= DT && !sim.done) {
      if (replayBoosts) while (replayBoosts.length && replayBoosts[0] === sim.tick) { replayBoosts.shift(); simBoost(sim); SND.boost(); }
      simStep(sim); simAcc -= DT;
      if (sim.tick % 4 === 0) { trail.push({ x: sim.x, y: sim.y }); if (trail.length > 70) trail.shift(); }
      if (++bi > 60) break;
    }
    handleEvents();
    if (sim.done) landed();
  }
  function landed() {
    var d = replayDist != null ? replayDist : simDistance(sim);
    d = Math.round(d * 10) / 10;
    phase = 'result';
    dust(sim.x, 0, 10);
    if (mode === 'solo') {
      lastSolo = d;
      var rec = d > bestSolo;
      if (rec) { bestSolo = d; store('best', String(d)); }
      updateHud();
      showBanner(fmt(d) + ' m', rec ? 'New best!' : 'Best ' + fmt(bestSolo) + ' m');
      if (rec) SND.win();
      resultTimer = 1.2;
      resultAction = function () {
        showPanel(rec ? 'New best!' : 'Landed', 'You flew ' + fmt(d) + ' m. Best: ' + fmt(bestSolo) + ' m.', 'Launch again', function () { hidePanel(); beginAim(); }, 'Main menu', openMenu);
      };
      return;
    }
    var p = simOwner;
    M.shots[p][M.round] = d; M.totals[p] = Math.round((M.totals[p] + d) * 10) / 10;
    if (mode === 'online' && simMine) {
      sendShot({ g: gameNo, i: M.shotIndex, vx: sim0.vx, vy: sim0.vy, b: sim.boostTicks.slice(), d: d });
    }
    showBanner(fmt(d) + ' m', names()[p]);
    M.shotIndex++;
    updateHud();
    resultTimer = 1.6;
    resultAction = function () {
      if (M.shotIndex >= ROUNDS * 2) matchOver(); else beginAim();
    };
  }
  var resultAction = null, sim0 = { vx: 0, vy: 0 };

  function matchOver() {
    M.over = true; phase = 'over';
    var t = M.totals, n = names(), o = order();
    M.winner = t[0] > t[1] ? 0 : t[1] > t[0] ? 1 : -1;
    updateHud();
    var line = n[o[0]] + ' ' + fmt(t[o[0]]) + ' m — ' + fmt(t[o[1]]) + ' m ' + n[o[1]] + '.';
    var title;
    if (M.winner < 0) title = 'It\'s a tie';
    else if (mode === 'online') title = M.winner === mySlot ? 'You win!' : 'Your rival wins';
    else title = n[M.winner] + ' wins!';
    if (M.winner >= 0 && (mode !== 'online' || M.winner === mySlot)) SND.win();
    if (mode === 'online') {
      var w = parseInt(store('online-wins') || '0', 10) || 0;
      if (M.winner === mySlot) store('online-wins', String(w + 1));
      showPanel('Match over', title + ' ' + line, 'Rematch', requestRematch, 'Leave match', openMenu);
    } else {
      showPanel('Match over', title + ' ' + line, 'Play again', function () { hidePanel(); resetMatch((Math.random() * 1e9) | 0); }, 'Main menu', openMenu);
    }
  }

  /* ---------- online ---------- */
  function sendShot(d) { if (room) room.send('shot', d); }
  function onShot(d) {
    if (!d || d.g !== gameNo || !M || M.over) return;
    if (d.i < M.shotIndex) return;                      // already played (duplicate)
    queued = queued.filter(function (q) { return q.i !== d.i; });
    queued.push(d); queued.sort(function (a, b) { return a.i - b.i; });
    flushQueued();
  }
  function flushQueued() {
    if (!M || phase !== 'wait' || !queued.length) return;
    var d = queued[0];
    if (d.i !== M.shotIndex) return;
    if (turnPlayer(d.i) === mySlot) { queued.shift(); return; }
    queued.shift();
    var b = Array.isArray(d.b) ? d.b.slice() : (d.b && typeof d.b === 'object' ? Object.keys(d.b).map(function (k) { return d.b[k]; }) : []);
    b = b.map(Number).filter(function (x) { return isFinite(x); }).sort(function (x, y) { return x - y; }).slice(0, BOOSTS);
    var dist = clamp(+d.d || 0, 0, 100000);
    startFlight(turnPlayer(d.i), +d.vx || 0, +d.vy || 0, b, dist, false);
  }
  function requestRematch() {
    againMe = true;
    if (room) room.send('again', { g: gameNo });
    showPanel('Match over', 'Waiting for your rival to accept the rematch…', 'Waiting…', function () {}, 'Leave match', openMenu);
    checkRematch();
  }
  function checkRematch() {
    if (!room || !room.isHost || !againMe || !againPeer) return;
    againMe = false; againPeer = false;
    room.replaceState({ g: gameNo + 1, seed: (Math.random() * 1e9) | 0 });
  }
  function onState(s) {
    if (!s || typeof s.g !== 'number' || s.g <= gameNo) return;
    gameNo = s.g; againMe = false; againPeer = false;
    hidePanel();
    resetMatch(+s.seed || 1);
  }
  function startOnline(r) {
    room = r; mode = 'online'; mySlot = r.isHost ? 0 : 1; gameNo = 0;
    playing = true; paused = false; againMe = false; againPeer = false;
    startEl.classList.add('hidden'); showHud(true); hidePanel();
    M = null; phase = 'wait';
    showHint('Connecting…');
    r.on('state', onState);
    r.on('event', function (e) {
      if (e.mine) return;
      if (e.type === 'shot') onShot(e.d);
      else if (e.type === 'again' && e.d && e.d.g === gameNo) { againPeer = true; checkRematch(); }
    });
    r.on('player-left', function () { leftAlone('Your rival left the match.'); });
    r.on('closed', function (ev) { if (ev && ev.reason !== 'left') leftAlone('The match was closed.'); });
    if (r.isHost) r.replaceState({ g: 1, seed: (Math.random() * 1e9) | 0 });
    else if (r.state) onState(r.state);
  }
  function leftAlone(text) {
    if (!playing || mode !== 'online') return;
    phase = 'over'; if (M) M.over = true;
    showPanel('Online', text, 'Main menu', openMenu, '', null);
  }
  function leaveOnline() {
    if (room) { var r = room; room = null; try { r.leave(); } catch (e) {} }
  }

  /* ---------- HUD ---------- */
  function showHud(on) {
    hudModeEl.classList.toggle('hidden', !on);
    scoreEl.classList.toggle('hidden', !on);
    btnPause.classList.toggle('hidden', !on);
    if (!on) { hintEl.classList.add('hidden'); boostBtn.classList.add('hidden'); }
  }
  function setScore(el, m) { el.innerHTML = fmt(m) + '<small>m</small>'; }
  function updateHud() {
    if (!playing) return;
    var nm = document.getElementById('hud-mode-name'), sub = document.getElementById('hud-mode-sub');
    scoreEl.classList.toggle('solo', mode === 'solo');
    var L = document.getElementById('sb-left'), Rr = document.getElementById('sb-right');
    var boostsLeft = sim ? sim.boosts : BOOSTS;
    document.getElementById('sb-boost').textContent = 'Boosts ' + '●●'.slice(0, boostsLeft) + '○○'.slice(0, BOOSTS - boostsLeft);
    if (mode === 'solo') {
      nm.textContent = 'Solo'; sub.textContent = 'Best ' + fmt(bestSolo) + ' m';
      document.getElementById('sb-name-l').textContent = 'Distance';
      document.getElementById('sb-name-r').textContent = 'Best';
      setScore(document.getElementById('sb-score-l'), sim ? (sim.done && phase !== 'fly' ? lastSolo : simDistance(sim)) : 0);
      setScore(document.getElementById('sb-score-r'), bestSolo);
      document.getElementById('sb-round').textContent = 'SOLO';
      document.getElementById('sb-turn').textContent = phase === 'fly' ? 'Flying!' : 'Aim and fire';
      L.classList.remove('turn'); Rr.classList.remove('turn');
    } else if (M) {
      var n = names(), o = order();
      nm.textContent = mode === 'online' ? 'Online' : '2 players';
      sub.textContent = ROUNDS + ' launches each · longest total wins';
      document.getElementById('sb-name-l').textContent = n[o[0]];
      document.getElementById('sb-name-r').textContent = n[o[1]];
      L.setAttribute('data-player', String(colorIdx(o[0]))); Rr.setAttribute('data-player', String(colorIdx(o[1])));
      var live = sim && phase === 'fly' ? simDistance(sim) : 0;
      setScore(document.getElementById('sb-score-l'), M.totals[o[0]] + (phase === 'fly' && simOwner === o[0] ? live : 0));
      setScore(document.getElementById('sb-score-r'), M.totals[o[1]] + (phase === 'fly' && simOwner === o[1] ? live : 0));
      ['l', 'r'].forEach(function (side, k) {
        var dots = document.getElementById('sb-dots-' + side).children;
        for (var i = 0; i < ROUNDS; i++) dots[i].classList.toggle('on', M.shots[o[k]][i] != null);
      });
      document.getElementById('sb-round').textContent = M.over ? 'FINAL' : 'ROUND ' + (M.round + 1) + '/' + ROUNDS;
      var who = M.turn;
      var turnText = M.over ? 'Match over' : mode === 'online' ? (who === mySlot ? 'Your turn' : 'Rival\'s turn') : n[who] + '\'s turn';
      document.getElementById('sb-turn').textContent = turnText;
      L.classList.toggle('turn', !M.over && who === o[0]);
      Rr.classList.toggle('turn', !M.over && who === o[1]);
    }
    // hint + boost button
    var h = '';
    if (phase === 'aim' && myTurn()) h = coarse ? 'Drag back to aim, let go to fire' : 'Drag back to aim · or ↑↓ angle, ←→ power, Space to fire';
    else if (phase === 'fly' && simMine && sim && sim.boosts > 0) h = coarse ? 'Tap to boost (' + sim.boosts + ' left)' : 'Tap, click or Space to boost (' + sim.boosts + ' left)';
    else if (phase === 'wait') h = M ? 'Your rival is aiming…' : 'Connecting…';
    showHint(h);
    var showBoost = coarse && phase === 'fly' && simMine && !!sim;
    boostBtn.classList.toggle('hidden', !showBoost);
    document.getElementById('app').classList.toggle('boosting', showBoost);
    boostBtn.classList.toggle('p2', mode !== 'solo' && colorIdx(simOwner) === 1);
    boostBtn.disabled = !(sim && sim.boosts > 0);
  }
  function showHint(t) { hintEl.textContent = t; hintEl.classList.toggle('hidden', !t || !playing); }
  function showBanner(text, sub) { banner = { text: text, sub: sub || '', t: 0, dur: 1.5 }; }
  function floater(x, y, text) { floaters.push({ x: x, y: y, text: text, t: 0 }); }

  /* ---------- particles ---------- */
  function dust(x, y, n) {
    if (reduced) n = Math.min(n, 3);
    for (var i = 0; i < n; i++) particles.push({ x: x + (Math.random() - 0.5) * 30, y: y + 4, vx: (Math.random() - 0.5) * 160, vy: 40 + Math.random() * 120, life: 0.6 + Math.random() * 0.4, max: 1, r: 6 + Math.random() * 8, dust: true });
  }
  function spray(x, y) { for (var i = 0; i < (reduced ? 4 : 16); i++) particles.push({ x: x, y: y, vx: (Math.random() - 0.3) * 260, vy: 200 + Math.random() * 300, life: 0.7, max: 0.7, r: 4 + Math.random() * 4, water: true }); }
  function leaves(x, y) { for (var i = 0; i < (reduced ? 3 : 12); i++) particles.push({ x: x, y: y, vx: (Math.random() - 0.5) * 220, vy: Math.random() * 160, life: 1, max: 1, r: 4 + Math.random() * 3, leaf: true }); }
  function mudSplash(x) { for (var i = 0; i < (reduced ? 4 : 14); i++) particles.push({ x: x, y: 6, vx: (Math.random() - 0.5) * 240, vy: 120 + Math.random() * 200, life: 0.7, max: 0.7, r: 4 + Math.random() * 5, mud: true }); }
  function puff(x, y) { for (var i = 0; i < (reduced ? 3 : 10); i++) particles.push({ x: x - 10, y: y, vx: -80 - Math.random() * 120, vy: (Math.random() - 0.5) * 120, life: 0.5, max: 0.5, r: 6 + Math.random() * 6, smoke: true }); }

  /* ---------- screens ---------- */
  var primaryFn = null, secondaryFn = null;
  function showPanel(eyebrow, text, primary, pf, secondary, sf) {
    document.getElementById('ov-title').textContent = eyebrow;
    document.getElementById('ov-text').textContent = text;
    var p = document.getElementById('ov-primary'), s = document.getElementById('ov-secondary');
    p.textContent = primary; s.textContent = secondary || '';
    primaryFn = pf; secondaryFn = sf;
    s.style.display = (!secondary || secondary === primary) ? 'none' : '';   // never two identical buttons
    overlayEl.classList.remove('hidden'); panelOpen = true;
    p.focus();
  }
  function hidePanel() { overlayEl.classList.add('hidden'); panelOpen = false; paused = false; }
  document.getElementById('ov-primary').addEventListener('click', function (e) { e.currentTarget.blur(); SND.click(); if (primaryFn) primaryFn(); });
  document.getElementById('ov-secondary').addEventListener('click', function (e) { e.currentTarget.blur(); SND.click(); if (secondaryFn) secondaryFn(); });

  function startLocal(m) {
    leaveOnline();
    mode = m; playing = true; paused = false;
    startEl.classList.add('hidden'); showHud(true); hidePanel();
    resetMatch((Math.random() * 1e9) | 0);
  }
  function openMenu() {
    leaveOnline();
    playing = false; paused = false; phase = 'menu'; sim = null; drag = null; resultAction = null;
    hidePanel(); showHud(false);
    startEl.classList.remove('hidden');
    updateRecord();
  }
  function updateRecord() {
    var w = parseInt(store('online-wins') || '0', 10) || 0;
    var parts = [];
    if (bestSolo > 0) parts.push('Best solo launch: ' + fmt(bestSolo) + ' m');
    if (w) parts.push('Online wins: ' + w);
    recordEl.textContent = parts.join(' · ');
  }
  function pauseGame() {
    if (!playing || panelOpen || (M && M.over)) return;
    drag = null;
    if (mode === 'online') {
      showPanel('Paused', 'Online matches keep going: your rival can still launch.', 'Resume', hidePanel, 'Leave match', openMenu);
    } else {
      paused = true;
      showPanel('Paused', mode === 'solo' ? 'Best: ' + fmt(bestSolo) + ' m.' : names()[0] + ' ' + fmt(M.totals[0]) + ' m — ' + fmt(M.totals[1]) + ' m ' + names()[1] + ' · Round ' + (M.round + 1) + ' of ' + ROUNDS + '.',
        'Resume', hidePanel, 'Main menu', openMenu);
    }
  }

  document.getElementById('btn-solo').addEventListener('click', function (e) { e.currentTarget.blur(); SND.click(); startLocal('solo'); });
  document.getElementById('btn-duo').addEventListener('click', function (e) { e.currentTarget.blur(); SND.click(); startLocal('duo'); });
  document.getElementById('btn-online').addEventListener('click', function (e) {
    e.currentTarget.blur(); SND.click();
    if (!window.PewPlayLobby) return;
    window.PewPlayLobby.open({ game: GAME_ID, max: 2, title: 'Play online', gameTitle: 'Savanna Launch', onReady: startOnline, onCancel: openMenu });
  });
  btnPause.addEventListener('click', function (e) { e.currentTarget.blur(); pauseGame(); });
  var soundBtn = document.getElementById('btn-sound');
  function syncSound() { soundBtn.setAttribute('aria-pressed', String(!muted)); soundBtn.setAttribute('aria-label', muted ? 'Sound off' : 'Sound on'); soundBtn.classList.toggle('off', muted); }
  soundBtn.addEventListener('click', function (e) { e.currentTarget.blur(); muted = !muted; store('muted', muted ? '1' : '0'); syncSound(); if (!muted) SND.click(); });
  /* fullscreen: red button inside the game; hidden where the browser has none (iPhone) */
  var btnFs = document.getElementById('btn-fullscreen');
  function fsElement() { return document.fullscreenElement || document.webkitFullscreenElement || null; }
  function fsSupported() {
    var el = document.documentElement;
    return !!((document.fullscreenEnabled || document.webkitFullscreenEnabled) && (el.requestFullscreen || el.webkitRequestFullscreen));
  }
  function syncFs() { btnFs.setAttribute('aria-label', fsElement() ? 'Exit fullscreen' : 'Enter fullscreen'); }
  if (!fsSupported()) btnFs.classList.add('hidden');
  document.addEventListener('fullscreenchange', syncFs);
  document.addEventListener('webkitfullscreenchange', syncFs);
  btnFs.addEventListener('click', function (e) {
    e.currentTarget.blur(); SND.click();
    try {
      var pr;
      if (fsElement()) pr = document.exitFullscreen ? document.exitFullscreen() : document.webkitExitFullscreen();
      else { var el = document.documentElement; pr = el.requestFullscreen ? el.requestFullscreen() : el.webkitRequestFullscreen(); }
      if (pr && pr.catch) pr.catch(function () { btnFs.classList.add('hidden'); });
    } catch (err) { btnFs.classList.add('hidden'); }
  });
  [btnFs, btnPause, soundBtn].forEach(function (b) { b.addEventListener('pointerdown', function (e) { e.stopPropagation(); }); });

  /* ---------- view ---------- */
  var view = { vw: 0, vh: 0, s: 1, groundY: 0, left: 0, safeB: 0, safeL: 0 };
  var safeProbe = document.createElement('div');
  safeProbe.style.cssText = 'position:fixed;visibility:hidden;pointer-events:none;padding:env(safe-area-inset-top) env(safe-area-inset-right) env(safe-area-inset-bottom) env(safe-area-inset-left)';
  document.body.appendChild(safeProbe);
  function resize() {
    var dpr = Math.min(2, window.devicePixelRatio || 1);
    view.vw = window.innerWidth; view.vh = window.innerHeight;
    canvas.width = Math.round(view.vw * dpr); canvas.height = Math.round(view.vh * dpr);
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    var cs = getComputedStyle(safeProbe);
    view.safeB = parseFloat(cs.paddingBottom) || 0; view.safeL = parseFloat(cs.paddingLeft) || 0;
    view.s = clamp(Math.min(view.vh / 620, view.vw / 560), 0.5, 1.5);
    var bottom = Math.max(64, view.vh * 0.14) + view.safeB;
    view.groundY = view.vh - bottom;
    view.left = 24 + view.safeL;
    coarse = window.matchMedia('(pointer: coarse)').matches || coarse;
  }
  window.addEventListener('resize', resize); resize();
  var S = 1;                                   // drawing scale = view scale × camera zoom
  function sx(x) { return (x - cam.x) * S; }
  function sy(y) { return view.groundY - (y - cam.y) * S; }

  /* ---------- input ---------- */
  canvas.addEventListener('pointerdown', function (e) {
    if (e.pointerType === 'touch' && !coarse) { coarse = true; updateHud(); }
    if (!playing || panelOpen) return;
    if (phase === 'fly') { tryBoost(); e.preventDefault(); return; }
    if (phase === 'result' && resultTimer > 0.3 && mode === 'solo') { resultTimer = 0.3; return; }
    if (!myTurn()) return;
    try { canvas.setPointerCapture(e.pointerId); } catch (err) {}
    drag = { id: e.pointerId, sx: e.clientX, sy: e.clientY, active: false, a0: aim.angle, p0: aim.power };
    e.preventDefault();
  });
  canvas.addEventListener('pointermove', function (e) {
    if (!drag || e.pointerId !== drag.id) return;
    var dx = drag.sx - e.clientX, dy = e.clientY - drag.sy;      // pull back = fire forward
    var len = Math.sqrt(dx * dx + dy * dy);
    drag.active = len > 12;
    if (!drag.active) return;
    var ang = Math.atan2(dy, dx) * 180 / Math.PI;
    if (dx <= 0) ang = dy >= 0 ? 82 : 8;
    aim.angle = clamp(ang, 8, 82);
    aim.power = clamp(len / (Math.min(view.vw, view.vh) * 0.42), 0.05, 1);
  });
  function endDrag(e, cancel) {
    if (!drag || e.pointerId !== drag.id) return;
    var d = drag; drag = null;
    if (cancel || !d.active || aim.power < 0.08) { if (!d.active) { aim.angle = d.a0; aim.power = d.p0; } return; }
    fire();
  }
  canvas.addEventListener('pointerup', function (e) { endDrag(e, false); });
  canvas.addEventListener('pointercancel', function (e) { endDrag(e, true); });
  canvas.addEventListener('contextmenu', function (e) { e.preventDefault(); });
  boostBtn.addEventListener('pointerdown', function (e) { e.preventDefault(); e.stopPropagation(); tryBoost(); });
  boostBtn.addEventListener('click', function (e) { if (e.detail === 0) tryBoost(); });

  window.addEventListener('keydown', function (e) {
    var k = e.key;
    if (k === 'Escape' || k === 'p' || k === 'P') {
      if (!playing) return;
      if (panelOpen && paused) { hidePanel(); } else pauseGame();
      e.preventDefault(); return;
    }
    if (!playing || panelOpen) return;
    if (k === 'm' || k === 'M') { soundBtn.click(); return; }
    if (phase === 'fly') { if (k === ' ' || k === 'Enter' || k === 'ArrowUp') { tryBoost(); e.preventDefault(); } return; }
    if (!myTurn()) return;
    if (k === 'ArrowUp' || k === 'w' || k === 'W') { aim.angle = clamp(aim.angle + 1, 8, 82); e.preventDefault(); }
    else if (k === 'ArrowDown' || k === 's' || k === 'S') { aim.angle = clamp(aim.angle - 1, 8, 82); e.preventDefault(); }
    else if (k === 'ArrowRight' || k === 'd' || k === 'D') { aim.power = clamp(aim.power + 0.02, 0.05, 1); e.preventDefault(); }
    else if (k === 'ArrowLeft' || k === 'a' || k === 'A') { aim.power = clamp(aim.power - 0.02, 0.05, 1); e.preventDefault(); }
    else if (k === ' ' || k === 'Enter') { fire(); e.preventDefault(); }
  });

  syncSound(); updateRecord();
  document.addEventListener('visibilitychange', function () {
    if (document.hidden && playing && mode !== 'online' && !panelOpen && !(M && M.over)) pauseGame();
  });
  window.addEventListener('pagehide', leaveOnline);

  /* ---------- drawing ---------- */
  function rr(x, y, w, h, r) { ctx.beginPath(); ctx.moveTo(x + r, y); ctx.arcTo(x + w, y, x + w, y + h, r); ctx.arcTo(x + w, y + h, x, y + h, r); ctx.arcTo(x, y + h, x, y, r); ctx.arcTo(x, y, x + w, y, r); ctx.closePath(); }
  function hash(n) { n = (n ^ 61) ^ (n >>> 16); n = n + (n << 3); n = n ^ (n >>> 4); n = Math.imul(n, 0x27d4eb2d); n = n ^ (n >>> 15); return (n >>> 0) / 4294967296; }

  function drawSky(P) {
    var g = ctx.createLinearGradient(0, 0, 0, view.groundY);
    g.addColorStop(0, P.sky1); g.addColorStop(1, P.sky2);
    ctx.fillStyle = g; ctx.fillRect(-20, -20, view.vw + 40, view.vh + 40);   // whole canvas: the ground can be below the screen
    var sunX = view.vw * 0.78 - (cam.x * S * 0.01) % view.vw, sunY = view.groundY * 0.3 + cam.y * S * 0.05;
    ctx.fillStyle = P.sun; ctx.beginPath(); ctx.arc(sunX, sunY, 46 * S + 10, 0, Math.PI * 2); ctx.fill();
  }
  function drawHills(P) {
    // far mesas (parallax 0.15)
    var s = S, par = 0.15, base = sy(0) - 2;
    ctx.fillStyle = P.far;
    ctx.beginPath(); ctx.moveTo(0, base);
    var start = Math.floor((cam.x * par) / 300) - 1;
    for (var i = start; i < start + view.vw / (300 * s) + 3; i++) {
      var hgt = (40 + hash(i * 13 + 5) * 80) * s;
      var x0 = (i * 300 - cam.x * par) * s;
      ctx.lineTo(x0, base - hgt * 0.4); ctx.lineTo(x0 + 70 * s, base - hgt); ctx.lineTo(x0 + 230 * s, base - hgt); ctx.lineTo(x0 + 300 * s, base - hgt * 0.4);
    }
    ctx.lineTo(view.vw, base); ctx.closePath(); ctx.fill();
    // acacias (parallax 0.45)
    par = 0.45;
    var stepW = 380, st = Math.floor((cam.x * par) / stepW) - 1;
    for (var j = st; j < st + view.vw / (stepW * s) + 3; j++) {
      if (hash(j * 7 + 1) < 0.45) continue;
      var tx = (j * stepW + hash(j) * 200 - cam.x * par) * s, ty = sy(0) + cam.y * s * (1 - par) * 0;
      var th = (80 + hash(j * 3) * 50) * s * 0.8, cw = (50 + hash(j * 11) * 30) * s;
      ctx.strokeStyle = P.far2; ctx.lineWidth = 4 * s; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(tx, ty); ctx.lineTo(tx, ty - th * 0.55); ctx.lineTo(tx - cw * 0.45, ty - th);
      ctx.moveTo(tx, ty - th * 0.55); ctx.lineTo(tx + cw * 0.4, ty - th + 2 * s); ctx.stroke();
      ctx.fillStyle = P.far2;
      ctx.beginPath(); ctx.ellipse(tx - cw * 0.15, ty - th - 3 * s, cw, 9 * s, 0, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(tx + cw * 0.3, ty - th - 9 * s, cw * 0.55, 7 * s, 0, 0, Math.PI * 2); ctx.fill();
    }
  }
  function drawGround(P) {
    var gy = sy(0);
    ctx.fillStyle = P.grass; ctx.fillRect(0, gy, view.vw, 10 * S + 2);
    ctx.fillStyle = P.ground; ctx.fillRect(0, gy + 10 * S, view.vw, view.vh - gy);
    // stripes every 5 m
    ctx.fillStyle = P.ground2;
    var s = S, first = Math.floor(cam.x / 50) * 50;
    for (var x = first; x < cam.x + view.vw / s + 50; x += 50) {
      if ((x / 50) % 2) ctx.fillRect(sx(x), gy + 10 * s, 50 * s, view.vh - gy);
    }
    // distance markers every 100 m
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    var m0 = Math.floor((cam.x - START_X) / 1000) * 1000;
    for (var mx = m0; mx < cam.x + view.vw / s + 1000; mx += 1000) {
      if (mx <= 0) continue;
      var px = sx(START_X + mx);
      ctx.fillStyle = P.marker; ctx.fillRect(px - 2, gy - 34 * s, 4, 34 * s);
      ctx.fillStyle = P.label; rr(px - 24, gy - 34 * s - 22, 48, 20, 4); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.font = '800 12px system-ui, sans-serif';
      ctx.fillText((mx / UNIT) + ' m', px, gy - 34 * s - 12);
    }
  }
  function flag(x, color, text) {
    var s = S, px = sx(START_X + x * UNIT), gy = sy(0);
    if (px < -60 || px > view.vw + 60) return;
    ctx.fillStyle = '#3a2a1a'; ctx.fillRect(px - 1.5, gy - 70 * s, 3, 70 * s);
    ctx.fillStyle = color; ctx.beginPath(); ctx.moveTo(px + 1, gy - 70 * s); ctx.lineTo(px + 34 * s, gy - 60 * s); ctx.lineTo(px + 1, gy - 50 * s); ctx.fill();
    ctx.fillStyle = 'rgba(20,14,6,.78)'; ctx.font = '800 12px system-ui, sans-serif'; ctx.textAlign = 'left';
    var w = ctx.measureText(text).width + 12; rr(px + 4, gy - 96 * s - 10, w, 20, 4); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.fillText(text, px + 10, gy - 96 * s);
  }
  function drawAnimal(a, P) {
    var s = S, x = sx(a.x), gy = sy(0);
    if (x < -260 * s || x > view.vw + 260 * s) return;
    var used = sim && sim.used[a.id];
    ctx.save(); ctx.translate(x, gy); ctx.scale(s, s);
    if (a.kind === 'hippo') {
      ctx.fillStyle = P.pond; ctx.beginPath(); ctx.ellipse(0, 4, 92, 12, 0, 0, Math.PI * 2); ctx.fill();
      var sq = used ? 0.86 : 1;
      ctx.fillStyle = P.hippo; ctx.beginPath(); ctx.ellipse(0, -30 * sq, 72, 34 * sq, 0, Math.PI, 0); ctx.lineTo(72, 0); ctx.lineTo(-72, 0); ctx.fill();
      ctx.beginPath(); ctx.ellipse(-70, -22, 26, 20, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = P.hippo2; ctx.beginPath(); ctx.ellipse(-86, -18, 14, 12, 0, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(-64, -42, 6, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(-74, -30, 4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#222'; ctx.beginPath(); ctx.arc(-75, -30, 2, 0, Math.PI * 2); ctx.fill();
    } else if (a.kind === 'elephant') {
      ctx.fillStyle = P.ele;
      ctx.fillRect(-60, -46, 18, 46); ctx.fillRect(30, -46, 18, 46);
      ctx.beginPath(); ctx.ellipse(-4, -70, 74, 44, 0, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(-78, -86, 30, 28, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = P.ele2; ctx.beginPath(); ctx.ellipse(-62, -84, 22, 30, -0.2, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = P.ele; ctx.lineWidth = 14; ctx.lineCap = 'round';
      ctx.beginPath(); ctx.moveTo(-100, -82);
      if (used) ctx.quadraticCurveTo(-124, -120, -96, -140); else ctx.quadraticCurveTo(-116, -50, -104, -24);
      ctx.stroke();
      ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(-86, -94, 4, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#222'; ctx.beginPath(); ctx.arc(-87, -94, 2, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#f4ecdf'; ctx.beginPath(); ctx.moveTo(-96, -72); ctx.lineTo(-110, -64); ctx.lineTo(-94, -66); ctx.fill();
    } else if (a.kind === 'rhino') {
      ctx.fillStyle = P.rhino;
      ctx.fillRect(-50, -26, 14, 26); ctx.fillRect(30, -26, 14, 26);
      ctx.beginPath(); ctx.ellipse(0, -40, 62, 28, 0, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.ellipse(56, -42, 28, 18, 0.15, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = P.rhino2; ctx.beginPath(); ctx.moveTo(76, -54); ctx.lineTo(94, -76); ctx.lineTo(86, -48); ctx.fill();
      ctx.beginPath(); ctx.moveTo(62, -58); ctx.lineTo(68, -70); ctx.lineTo(70, -56); ctx.fill();
      ctx.fillStyle = '#222'; ctx.beginPath(); ctx.arc(60, -46, 2.4, 0, Math.PI * 2); ctx.fill();
    } else if (a.kind === 'monkey') {
      var ch = a.ch;
      ctx.fillStyle = P.trunk; ctx.fillRect(-6, -ch, 12, ch);
      ctx.strokeStyle = P.trunk; ctx.lineWidth = 6; ctx.beginPath(); ctx.moveTo(0, -ch * 0.6); ctx.lineTo(-36, -ch + 6); ctx.moveTo(0, -ch * 0.55); ctx.lineTo(40, -ch + 4); ctx.stroke();
      ctx.fillStyle = P.tree; ctx.beginPath(); ctx.ellipse(0, -ch, a.cw + 8, 24, 0, 0, Math.PI * 2); ctx.fill();
      var mx = used ? 18 : -10, my = -ch - 30;
      ctx.fillStyle = P.monkey;
      ctx.beginPath(); ctx.arc(mx, my, 13, 0, Math.PI * 2); ctx.fill();
      ctx.beginPath(); ctx.arc(mx, my - 18, 10, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#e8c9a0'; ctx.beginPath(); ctx.ellipse(mx + 2, my - 16, 6, 5, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = '#222'; ctx.beginPath(); ctx.arc(mx - 1, my - 20, 1.8, 0, Math.PI * 2); ctx.arc(mx + 5, my - 20, 1.8, 0, Math.PI * 2); ctx.fill();
      ctx.strokeStyle = P.monkey; ctx.lineWidth = 4; ctx.beginPath(); ctx.moveTo(mx - 10, my + 6); ctx.quadraticCurveTo(mx - 30, my + 20, mx - 22, my + 34); ctx.stroke();
      if (used) { ctx.fillStyle = P.helmet; ctx.beginPath(); ctx.ellipse(mx, my - 27, 12, 6, 0, Math.PI, 0); ctx.fill(); }
    } else if (a.kind === 'mud') {
      ctx.fillStyle = P.mud; ctx.beginPath(); ctx.ellipse(0, 3, a.w / 2, 11, 0, 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = P.mud2; ctx.beginPath(); ctx.ellipse(-30, 1, 22, 4, 0, 0, Math.PI * 2); ctx.ellipse(40, 4, 16, 3, 0, 0, Math.PI * 2); ctx.fill();
    }
    ctx.restore();
  }
  function drawCannon(P) {
    var s = S, px = sx(40), gy = sy(0);
    if (px < -200) return;
    var ang = (phase === 'aim' || phase === 'wait' ? aim.angle : 42) * Math.PI / 180;
    ctx.save(); ctx.translate(px, gy); ctx.scale(s, s);
    ctx.fillStyle = P.wood; ctx.beginPath(); ctx.moveTo(-26, 0); ctx.lineTo(-10, -36); ctx.lineTo(30, -36); ctx.lineTo(46, 0); ctx.closePath(); ctx.fill();
    ctx.save(); ctx.translate(20, -40); ctx.rotate(-ang);
    ctx.fillStyle = P.iron; rr(-22, -16, 96, 32, 12); ctx.fill();
    ctx.fillStyle = '#5a606a'; ctx.fillRect(56, -19, 12, 38); ctx.fillRect(4, -18, 8, 36);
    ctx.restore();
    ctx.fillStyle = P.wheel; ctx.beginPath(); ctx.arc(6, -6, 22, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = P.wood; ctx.beginPath(); ctx.arc(6, -6, 8, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  function drawExplorer(x, y, spin, color, P, scale) {
    var s = S * (scale || 1);
    ctx.save(); ctx.translate(x, y); ctx.scale(s, s);
    ctx.save(); ctx.rotate(spin);
    ctx.fillStyle = color; ctx.beginPath(); ctx.arc(0, 0, R, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.25)'; ctx.beginPath(); ctx.arc(-5, -6, 7, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
    // helmet and face stay upright for readability
    ctx.fillStyle = P.helmet; ctx.beginPath(); ctx.ellipse(0, -8, 19, 13, 0, Math.PI, 0); ctx.fill();
    ctx.fillStyle = P.helmet2; rr(-22, -10, 44, 5, 2.5); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.beginPath(); ctx.arc(6, 2, 5, 0, Math.PI * 2); ctx.arc(-5, 2, 5, 0, Math.PI * 2); ctx.fill();
    ctx.fillStyle = '#1c1c22'; ctx.beginPath(); ctx.arc(8, 2, 2.4, 0, Math.PI * 2); ctx.arc(-3, 2, 2.4, 0, Math.PI * 2); ctx.fill();
    ctx.restore();
  }
  function previewArc(P) {
    var v = velocity(aim.angle, aim.power), x = MUZZLE.x, y = MUZZLE.y, vx = v.vx, vy = v.vy;
    ctx.fillStyle = theme === 'dark' ? 'rgba(255,255,255,.85)' : 'rgba(255,255,255,.95)';
    for (var i = 0; i < 26; i++) {
      for (var k = 0; k < 4; k++) { vy -= G * DT * 2; x += vx * DT * 2; y += vy * DT * 2; }
      if (y < 0) break;
      ctx.globalAlpha = 1 - i / 28;
      ctx.beginPath(); ctx.arc(sx(x), sy(y), Math.max(2, 4.2 * S), 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
    // power meter next to the cannon
    var px = sx(MUZZLE.x) + 12, py = sy(0) + 20 * S, w = 110, h = 12;
    if (py + h + 8 > view.vh - view.safeB) py = view.vh - view.safeB - h - 12;
    ctx.fillStyle = P.label; rr(px - 4, py - 4, w + 8, h + 8, 6); ctx.fill();
    ctx.fillStyle = 'rgba(255,255,255,.25)'; rr(px, py, w, h, 4); ctx.fill();
    ctx.fillStyle = aim.power > 0.85 ? '#ff6b3d' : '#f2b632'; rr(px, py, Math.max(6, w * aim.power), h, 4); ctx.fill();
    ctx.fillStyle = '#fff'; ctx.font = '800 12px system-ui, sans-serif'; ctx.textAlign = 'left'; ctx.textBaseline = 'middle';
    ctx.fillText(Math.round(aim.angle) + '°', px + w + 12, py + h / 2);
  }
  function drawParticles(P, dt) {
    for (var i = particles.length - 1; i >= 0; i--) {
      var p = particles[i];
      p.life -= dt; if (p.life <= 0) { particles.splice(i, 1); continue; }
      p.x += p.vx * dt; p.y += p.vy * dt; p.vy -= (p.smoke ? 30 : 600) * dt;
      if (p.y < 0 && !p.smoke) { p.y = 0; p.vy = 0; p.vx *= 0.8; }
      var a = clamp(p.life / p.max, 0, 1);
      ctx.globalAlpha = a * (p.smoke ? 0.55 : 0.85);
      ctx.fillStyle = p.smoke ? '#e9e4da' : p.water ? '#9fd8f0' : p.leaf ? P.tree : p.mud ? P.mud : P.grass;
      ctx.beginPath(); ctx.arc(sx(p.x), sy(p.y), p.r * S * (p.smoke ? 1.6 - a * 0.6 : 1), 0, Math.PI * 2); ctx.fill();
    }
    ctx.globalAlpha = 1;
  }
  function drawText(P, dt) {
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    for (var i = floaters.length - 1; i >= 0; i--) {
      var f = floaters[i]; f.t += dt;
      if (f.t > 1.3) { floaters.splice(i, 1); continue; }
      var x = sx(f.x), y = sy(f.y) - f.t * 40;
      ctx.globalAlpha = clamp(1.3 - f.t, 0, 1);
      ctx.font = '900 ' + Math.round(18 + 6 * S) + 'px system-ui, sans-serif';
      var w = ctx.measureText(f.text).width + 18;
      ctx.fillStyle = 'rgba(20,14,6,.72)'; rr(x - w / 2, y - 16, w, 32, 6); ctx.fill();
      ctx.fillStyle = '#fff'; ctx.fillText(f.text, x, y + 1);
    }
    ctx.globalAlpha = 1;
    if (banner) {
      banner.t += dt;
      if (banner.t > banner.dur) banner = null;
      else {
        var a = Math.min(1, banner.t * 6, (banner.dur - banner.t) * 4);
        var cy = clamp(view.groundY * 0.45, 150, view.vh * 0.5);
        ctx.globalAlpha = a;
        ctx.font = '900 ' + Math.round(clamp(view.vw / 14, 28, 52)) + 'px system-ui, sans-serif';
        var bw = Math.max(ctx.measureText(banner.text).width, 160) + 48;
        ctx.fillStyle = 'rgba(20,14,6,.78)'; rr(view.vw / 2 - bw / 2, cy - 46, bw, banner.sub ? 92 : 70, 10); ctx.fill();
        ctx.fillStyle = '#fff'; ctx.fillText(banner.text, view.vw / 2, cy - 12);
        if (banner.sub) { ctx.font = '700 16px system-ui, sans-serif'; ctx.fillStyle = '#f7e7c4'; ctx.fillText(banner.sub, view.vw / 2, cy + 26); }
        ctx.globalAlpha = 1;
      }
    }
  }

  function updateCamera(dt) {
    var s = view.s;
    if (peekX != null) { cam.x = peekX; cam.z = 1; if (phase !== 'stage') cam.y = 0; S = view.s; return; }
    if (!playing) { cam.x += dt * 70; cam.y = 0; cam.z = 1; S = view.s; return; }      // menu: the savanna drifts by
    var tz = 1, tx, ty = 0;
    var room = view.groundY - Math.max(170, view.vh * 0.3);            // space above the ground, below the HUD
    if (sim && (phase === 'fly' || phase === 'result')) {
      // zoom out while the explorer is high, so the ground and the next animals stay in view
      if (sim.y * s > room) tz = Math.max(0.42, room / (sim.y * s));
      ty = Math.max(0, sim.y - room / (s * tz));
    }
    var k = phase === 'fly' ? 1 - Math.exp(-dt * 9) : 1 - Math.exp(-dt * 4);
    cam.z = lerp(cam.z, tz, k); cam.y = lerp(cam.y, ty, k);
    S = s * cam.z;
    tx = -view.left / S;
    if (sim && (phase === 'fly' || phase === 'result')) tx = Math.max(tx, sim.x - view.vw * 0.34 / S);
    cam.x = lerp(cam.x, tx, k);
    if (Math.abs(cam.x - tx) > 30000) cam.x = tx;
  }

  function draw(dt) {
    var P = PAL[theme] || PAL.light;
    ctx.save();
    if (shake > 0 && !reduced) { ctx.translate((Math.random() - 0.5) * shake, (Math.random() - 0.5) * shake); shake = Math.max(0, shake - dt * 40); }
    drawSky(P); drawHills(P); drawGround(P);
    if (world) for (var i = 0; i < world.length; i++) drawAnimal(world[i], P);
    // flags: best (solo) or other player's distance this round
    if (playing && M) {
      if (mode === 'solo' && bestSolo > 0) flag(bestSolo, '#f2b632', 'Best ' + fmt(bestSolo) + ' m');
      else if (mode !== 'solo') {
        for (var p = 0; p < 2; p++) {
          var d = M.shots[p][M.round];
          if (d != null && !(phase === 'fly' && simOwner === p)) flag(d, P.p[colorIdx(p)], names()[p] + ' ' + fmt(d) + ' m');
        }
      }
    }
    drawCannon(P);
    var color = P.p[mode === 'solo' ? 0 : colorIdx(sim ? simOwner : (M ? M.turn : 0))];
    // trail
    ctx.fillStyle = 'rgba(255,255,255,.55)';
    for (var t = 0; t < trail.length; t += 2) { ctx.beginPath(); ctx.arc(sx(trail[t].x), sy(trail[t].y), 2.4 * S + 0.6, 0, Math.PI * 2); ctx.fill(); }
    if (sim) drawExplorer(sx(sim.x), sy(sim.y), sim.spin, color, P, 1.3);
    else if (playing && (phase === 'aim' || phase === 'wait')) {
      var a = aim.angle * Math.PI / 180;
      drawExplorer(sx(40 + 20 + Math.cos(a) * 30), sy(40 + Math.sin(a) * 30), 0, color, P, 0.9);
    }
    if (playing && phase === 'aim' && myTurn()) previewArc(P);
    drawParticles(P, dt);
    drawText(P, dt);
    ctx.restore();
  }

  var last = performance.now(), hudTimer = 0;
  function frame(now) {
    var dt = Math.min(0.05, (now - last) / 1000); last = now;
    var run = playing && !(paused && mode !== 'online');
    if (run) {
      if (phase === 'fly' && sim) stepFlight(dt);
      if (phase === 'result' && resultTimer > 0) {
        resultTimer -= dt;
        if (resultTimer <= 0 && resultAction) { var f = resultAction; resultAction = null; f(); }
      }
      hudTimer += dt;
      if (hudTimer > 0.08) { hudTimer = 0; updateHud(); }
    }
    if (run || !playing) updateCamera(dt);
    draw(run ? dt : 0);
    requestAnimationFrame(frame);
  }
  // in the menu the savanna scrolls slowly behind the cards
  var menuWorld = makeWorld(20261217);
  world = menuWorld;
  requestAnimationFrame(frame);

  /* small hooks for automated tests and screenshots (no effect on play) */
  window.SavannaLaunch = {
    info: function () { return { mode: mode, phase: phase, turn: M && M.turn, shotIndex: M && M.shotIndex, totals: M && M.totals.slice(), over: M && M.over, best: bestSolo, mySlot: mySlot, x: sim && sim.x }; },
    launch: function (angle, power) { if (!myTurn()) return false; aim.angle = angle; aim.power = power; fire(); return true; },
    boost: tryBoost,
    peek: function (x) { peekX = x; },
    floaters: function () { return floaters.map(function (f) { return f.text; }); },
    // freeze a scene for the cover art: o = { animals:[{kind,x}], camX, ball:{x,y}, trail:[[x,y]...], used:[ids] }
    stage: function (o) {
      startEl.classList.add('hidden'); showHud(false); hidePanel();
      playing = false; phase = 'stage'; mode = 'solo'; M = null;
      world = o.animals.map(function (a, i) { var k = KINDS[a.kind]; var r = { id: i, kind: a.kind, x: a.x, w: k.w, h: k.h }; if (a.kind === 'monkey') { r.ch = a.ch || 230; r.cw = 74; } return r; });
      var used = {}; (o.used || []).forEach(function (i) { used[i] = 1; });
      sim = { x: o.ball.x, y: o.ball.y, spin: 0, used: used, boosts: 2 };
      trail = (o.trail || []).map(function (t) { return { x: t[0], y: t[1] }; });
      particles = []; floaters = []; banner = null;
      aim.angle = o.angle || 42; peekX = o.camX; cam.y = o.camY || 0;
      if (o.scale) view.s = o.scale;
      cam.z = 1;
    },
    world: function () { return world && world.slice(0, 12).map(function (a) { return a.kind + '@' + a.x; }); },
    replay: function (seed, angle, power, boosts) { var v = velocity(angle, power); return simDistance(replay(makeWorld(seed), v.vx, v.vy, boosts || [])); }
  };
})();
