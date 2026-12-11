'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const os = require('os');
const { WebSocketServer } = require('ws');

const PORT = Number(process.env.PORT) || 3000;
const TICK = 60;
const DT = 1 / TICK;
const DTMS = 1000 / TICK;
const SNAP_EVERY = 2;

const ARENA_R = 1500;
const RADII = [1400, 1000, 700, 450, 260, 130, 30];
const HOLD = [15, 10, 10, 8, 8, 6];
const SHRINK = [16, 14, 12, 10, 8, 7];

const PR = 18;
const SPEED = 230;
const BSPEED = 950;
const BLIFE = 0.8;
const BDMG = 18;
const FIRE_CD = 0.2;
const MAXHP = 300;
const MAX_LAG_MS = 300;
const MAXAMMO = 40;
const AMMO_REGEN = 1;
const BOOST_MUL = 1.5;
const BOOST_STEPS = 360;
const SWAMP_MUL = 0.45;
const START_AMMO = 25;
const AMMO_PACK = 12;
const HEAL_PACK = 90;
const PICK_R = PR + 16;
const MAX_PICKUPS = 30;
const PK_RESPAWN = 2.5;
const HIST_MS = 700;

const LOBBY_CD = 3;
const OVER_TIME = 7;
const MIN_PLAYERS = 2;
const MAX_PLAYERS = 16;

const BOT_NAMES = ['Rex', 'Mia', 'Bolt', 'Nova', 'Zed', 'Kai', 'Luna', 'Max', 'Ivy', 'Jax', 'Tao', 'Sky'];
const BOT_COLORS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#3b82f6', '#8b5cf6', '#ec4899'];

const players = new Map();
let bullets = [];
let rocks = [];
let swamps = [];
let phase = 'lobby';
let lobbyCd = null;
let overT = 0;
let winner = null;
let mode = 'win';
let elim = [];
let result = null;
let zone = null;
let rosterDirty = true;
let nextId = 1;
let nextBot = 1;
let nextBullet = 1;
let simT = 0;
let tickN = 0;
let newB = [];
let remB = [];
let pickups = [];
let newPk = [];
let remPk = [];
let nextPk = 1;
let pkTimer = 0;

const stats = { sum: 0, n: 0, max: 0, avg: 0, maxWin: 0, snapBytes: 0, snaps: 0, lastBytes: 0 };

const rand = (a, b) => a + Math.random() * (b - a);
const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const r1 = (v) => Math.round(v * 10) / 10;
const angDiff = (a, b) => {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
};

function startPhase(idx) {
  zone.idx = idx;
  zone.fx = zone.x;
  zone.fy = zone.y;
  zone.fr = zone.r;
  const toR = RADII[idx + 1];
  const maxOff = Math.max(0, (zone.fr - toR) * 0.8);
  const a = Math.random() * Math.PI * 2;
  const d = Math.random() * maxOff;
  zone.tx = zone.fx + Math.cos(a) * d;
  zone.ty = zone.fy + Math.sin(a) * d;
  zone.tr = toR;
  zone.st = 'hold';
  zone.t = 0;
}

function resetZone() {
  zone = { x: 0, y: 0, r: RADII[0], idx: 0, st: 'hold', t: 0, fx: 0, fy: 0, fr: RADII[0], tx: 0, ty: 0, tr: RADII[1] };
  startPhase(0);
}

function updateZone() {
  const z = zone;
  if (z.st === 'done') return;
  z.t += DT;
  if (z.st === 'hold') {
    if (z.t >= HOLD[z.idx]) {
      z.st = 'shrink';
      z.t = 0;
    }
  } else {
    const k = Math.min(1, z.t / SHRINK[z.idx]);
    z.x = z.fx + (z.tx - z.fx) * k;
    z.y = z.fy + (z.ty - z.fy) * k;
    z.r = z.fr + (z.tr - z.fr) * k;
    if (k >= 1) {
      if (z.idx + 1 >= RADII.length - 1) z.st = 'done';
      else startPhase(z.idx + 1);
    }
  }
}

function zoneTimeLeft() {
  if (zone.st === 'hold') return Math.max(0, HOLD[zone.idx] - zone.t);
  if (zone.st === 'shrink') return Math.max(0, SHRINK[zone.idx] - zone.t);
  return 0;
}

function genRocks(spawns) {
  rocks = [];
  let tries = 0;
  while (rocks.length < 30 && tries < 1000) {
    tries++;
    const a = Math.random() * Math.PI * 2;
    const d = Math.sqrt(Math.random()) * 1350;
    const r = rand(28, 66);
    const x = Math.cos(a) * d;
    const y = Math.sin(a) * d;
    if (spawns.some((s) => Math.hypot(s.x - x, s.y - y) < r + 110)) continue;
    if (rocks.some((k) => Math.hypot(k.x - x, k.y - y) < k.r + r + 40)) continue;
    rocks.push({ x, y, r });
  }
  swamps = [];
  tries = 0;
  while (swamps.length < 8 && tries < 400) {
    tries++;
    const a = Math.random() * Math.PI * 2;
    const d = Math.sqrt(Math.random()) * 1250;
    const r = rand(90, 170);
    const x = Math.cos(a) * d;
    const y = Math.sin(a) * d;
    if (spawns.some((sp) => Math.hypot(sp.x - x, sp.y - y) < r + 80)) continue;
    if (swamps.some((w) => Math.hypot(w.x - x, w.y - y) < w.r + r + 30)) continue;
    if (rocks.some((k) => Math.hypot(k.x - x, k.y - y) < k.r + r * 0.5)) continue;
    swamps.push({ x, y, r });
  }
}

function swampAt(x, y) {
  for (const w of swamps) if (Math.hypot(x - w.x, y - w.y) < w.r) return true;
  return false;
}

function rockFree(x, y, pad) {
  return !rocks.some((k) => Math.hypot(k.x - x, k.y - y) < k.r + pad);
}

function spawnPickup(type, x, y) {
  const k = { id: nextPk++, type, x: r1(x), y: r1(y) };
  pickups.push(k);
  newPk.push([k.id, k.type, k.x, k.y]);
  return k;
}

function spawnRandomPickup(type, inZone) {
  const cx = inZone ? (zone.st === 'done' ? zone.x : zone.tx) : 0;
  const cy = inZone ? (zone.st === 'done' ? zone.y : zone.ty) : 0;
  const R = inZone ? Math.max(40, (zone.st === 'done' ? zone.r : zone.tr) * 0.85) : 1300;
  for (let i = 0; i < 25; i++) {
    const a = Math.random() * Math.PI * 2;
    const d = Math.sqrt(Math.random()) * R;
    const x = cx + Math.cos(a) * d;
    const y = cy + Math.sin(a) * d;
    if (Math.hypot(x, y) < ARENA_R - 50 && rockFree(x, y, 30)) return spawnPickup(type, x, y);
  }
  return null;
}

function pickupsMsg() {
  return { t: 'pickups', list: pickups.map((k) => [k.id, k.type, k.x, k.y]) };
}

function broadcast(obj) {
  const s = JSON.stringify(obj);
  for (const c of wss.clients) if (c.readyState === 1) c.send(s);
  return s.length;
}

function rocksMsg() {
  return {
    t: 'rocks',
    rocks: rocks.map((k) => [Math.round(k.x), Math.round(k.y), Math.round(k.r)]),
    swamps: swamps.map((w) => [Math.round(w.x), Math.round(w.y), Math.round(w.r)])
  };
}

function startRound() {
  const list = [...players.values()];
  const n = list.length;
  const off = Math.random() * Math.PI * 2;
  list.forEach((p, i) => {
    const a = off + (i / n) * Math.PI * 2 + (Math.random() - 0.5) * 0.2;
    p.x = Math.cos(a) * 1150;
    p.y = Math.sin(a) * 1150;
    p.a = a + Math.PI;
    p.hp = MAXHP;
    p.alive = true;
    p.inGame = true;
    p.kills = 0;
    p.cd = 0;
    p.ammo = START_AMMO;
    p.regen = 0;
    p.boost = 0;
    p.q = [];
    p.last = null;
    p.debt = 0;
    p.lag = 0;
    p.hist = [];
  });
  genRocks(list);
  bullets = [];
  newB = [];
  remB = [];
  pickups = [];
  pkTimer = 0;
  for (let i = 0; i < 14; i++) spawnRandomPickup(0, false);
  for (let i = 0; i < 10; i++) spawnRandomPickup(1, false);
  for (let i = 0; i < 4; i++) spawnRandomPickup(2, false);
  newPk = [];
  remPk = [];
  winner = null;
  result = null;
  elim = [];
  resetZone();
  phase = 'play';
  lobbyCd = null;
  rosterDirty = true;
  broadcast(rocksMsg());
  broadcast(pickupsMsg());
  broadcast({ t: 'feed', m: 'Round started - last one standing wins!', c: '#ffffff' });
}

function endRound(w, loser) {
  phase = 'over';
  overT = OVER_TIME + (loser ? 1 : 0);
  const all = [...players.values()].filter((p) => p.inGame);
  let rank;
  if (loser) {
    rank = [...all.filter((p) => p !== loser).sort((a, b) => b.kills - a.kills), loser];
  } else {
    rank = [];
    if (w) rank.push(w);
    for (let i = elim.length - 1; i >= 0; i--) if (!rank.includes(elim[i])) rank.push(elim[i]);
    for (const p of all) if (!rank.includes(p)) rank.push(p);
  }
  winner = w ? { name: w.name, color: w.color } : null;
  result = {
    mode,
    loser: loser ? { name: loser.name, color: loser.color } : null,
    rank: rank.map((p) => ({ name: p.name, color: p.color, kills: p.kills }))
  };
  rosterDirty = true;
}

function toLobby() {
  pickups = [];
  newPk = [];
  remPk = [];
  phase = 'lobby';
  lobbyCd = null;
  winner = null;
  bullets = [];
  newB = [];
  remB = [];
  for (const p of players.values()) {
    p.inGame = false;
    p.alive = false;
    p.ready = false;
  }
  rosterDirty = true;
}

function kill(victim, killer, cause) {
  if (phase === 'play') elim.push(victim);
  if (phase === 'play') spawnPickup(0, victim.x, victim.y);
  victim.alive = false;
  victim.hp = 0;
  victim.q = [];
  rosterDirty = true;
  if (killer && killer !== victim) {
    killer.kills++;
    broadcast({ t: 'feed', m: `${killer.name} eliminated ${victim.name}`, c: killer.color });
  } else {
    broadcast({ t: 'feed', m: `${victim.name} ${cause === 'zone' ? 'died outside the zone' : 'was eliminated'}`, c: victim.color });
  }
}

function movePlayer(p, dx, dy) {
  const len = Math.hypot(dx, dy);
  if (len > 1) {
    dx /= len;
    dy /= len;
  }
  const mul = (p.boost > 0 ? BOOST_MUL : 1) * (swampAt(p.x, p.y) ? SWAMP_MUL : 1);
  if (p.boost > 0) p.boost--;
  p.x += dx * SPEED * mul * DT;
  p.y += dy * SPEED * mul * DT;
  for (const k of rocks) {
    const ex = p.x - k.x;
    const ey = p.y - k.y;
    const d = Math.hypot(ex, ey);
    const min = PR + k.r;
    if (d < min) {
      const nx = d > 0.001 ? ex / d : 1;
      const ny = d > 0.001 ? ey / d : 0;
      p.x = k.x + nx * min;
      p.y = k.y + ny * min;
    }
  }
  const dc = Math.hypot(p.x, p.y);
  const maxD = ARENA_R - PR;
  if (dc > maxD) {
    p.x = (p.x / dc) * maxD;
    p.y = (p.y / dc) * maxD;
  }
}

function fire(p) {
  const a = p.a;
  const b = {
    id: nextBullet++,
    x: p.x + Math.cos(a) * (PR + 8),
    y: p.y + Math.sin(a) * (PR + 8),
    vx: Math.cos(a) * BSPEED,
    vy: Math.sin(a) * BSPEED,
    life: BLIFE,
    owner: p.id,
    lag: p.lag || 0
  };
  bullets.push(b);
  newB.push([b.id, r1(b.x), r1(b.y), Math.round(b.vx), Math.round(b.vy), p.id, Math.round(simT)]);
}

function applyInput(p, inp, move) {
  if (Number.isFinite(inp.a)) p.a = inp.a;
  if (!move) return;
  movePlayer(p, inp.dx, inp.dy);
  p.cd -= DT;
  if (inp.s && p.cd <= 0 && p.ammo > 0) {
    p.cd = FIRE_CD;
    p.ammo--;
    fire(p);
  }
}

function humanSteps(p) {
  const steps = p.q.length > 3 ? 2 : 1;
  for (let s = 0; s < steps; s++) {
    const inp = p.q.shift();
    if (!inp) return;
    p.seq = inp.n;
    p.lag = clamp(simT - inp.vt, 0, MAX_LAG_MS);
    applyInput(p, inp, true);
  }
}

function botThink(p) {
  let target = null;
  let bd = Infinity;
  for (const q of players.values()) {
    if (q === p || !q.inGame || !q.alive) continue;
    const d = Math.hypot(q.x - p.x, q.y - p.y);
    if (d < bd) {
      bd = d;
      target = q;
    }
  }
  const input = { dx: 0, dy: 0, s: 0 };
  p.sT = (p.sT || 0) - DT;
  if (p.sT <= 0) {
    p.sT = rand(0.8, 2.5);
    p.strafe = Math.random() < 0.5 ? -1 : 1;
  }
  const cx = zone.st === 'done' ? zone.x : zone.tx;
  const cy = zone.st === 'done' ? zone.y : zone.ty;
  const cr = zone.st === 'done' ? zone.r : zone.tr;
  const dzc = Math.hypot(cx - p.x, cy - p.y);
  const outsideNow = Math.hypot(zone.x - p.x, zone.y - p.y) > zone.r - 40;
  let desired = p.a;
  if (target) desired = Math.atan2(target.y - p.y, target.x - p.x) + (p.aimErr || 0);
  if (outsideNow || dzc > cr - 90) {
    const a = Math.atan2(cy - p.y, cx - p.x);
    input.dx = Math.cos(a);
    input.dy = Math.sin(a);
    if (!target) desired = a;
  } else if (target) {
    const a = Math.atan2(target.y - p.y, target.x - p.x);
    let fwd = 0;
    if (bd > 420) fwd = 1;
    else if (bd < 230) fwd = -1;
    input.dx = Math.cos(a) * fwd + Math.cos(a + Math.PI / 2) * p.strafe * 0.8;
    input.dy = Math.sin(a) * fwd + Math.sin(a + Math.PI / 2) * p.strafe * 0.8;
  }
  const wantType = p.ammo < 8 ? 0 : p.hp < MAXHP * 0.45 ? 1 : -1;
  if (wantType >= 0 && !(outsideNow || dzc > cr - 90)) {
    let best = null;
    let bdd = 700;
    for (const k of pickups) {
      if (k.type !== wantType) continue;
      const dd = Math.hypot(k.x - p.x, k.y - p.y);
      if (dd < bdd) {
        bdd = dd;
        best = k;
      }
    }
    if (best) {
      const a = Math.atan2(best.y - p.y, best.x - p.x);
      input.dx = Math.cos(a);
      input.dy = Math.sin(a);
    }
  }
  p.aimT = (p.aimT || 0) - DT;
  if (p.aimT <= 0) {
    p.aimT = rand(0.3, 0.9);
    p.aimErr = rand(-0.16, 0.16);
  }
  const diff = angDiff(p.a, desired);
  p.a += clamp(diff, -4.5 * DT, 4.5 * DT);
  if (target && bd < 650 && Math.abs(diff) < 0.2) input.s = 1;
  input.a = p.a;
  p.lag = 0;
  applyInput(p, input, true);
}

function posAt(q, t) {
  const h = q.hist;
  const n = h.length;
  if (!n) return q;
  if (t >= h[n - 1].t) return h[n - 1];
  if (t <= h[0].t) return h[0];
  for (let i = n - 1; i > 0; i--) {
    if (h[i - 1].t <= t) {
      const a = h[i - 1];
      const b = h[i];
      const k = (t - a.t) / (b.t - a.t || 1);
      return { x: a.x + (b.x - a.x) * k, y: a.y + (b.y - a.y) * k };
    }
  }
  return h[0];
}

function simulate() {
  updateZone();
  pkTimer += DT;
  if (pkTimer >= PK_RESPAWN) {
    pkTimer = 0;
    if (pickups.length < MAX_PICKUPS) spawnRandomPickup(((r) => (r < 0.45 ? 0 : r < 0.85 ? 1 : 2))(Math.random()), true);
  }
  const dps = 8 + Math.min(zone.idx, 5) * 5;
  const tEnd = simT + DTMS;

  for (const p of players.values()) {
    if (!p.inGame || !p.alive) continue;
    if (p.bot) botThink(p);
    else humanSteps(p);

    if (p.ammo < MAXAMMO) {
      p.regen = (p.regen || 0) + DT;
      if (p.regen >= AMMO_REGEN) {
        p.regen -= AMMO_REGEN;
        p.ammo++;
      }
    } else {
      p.regen = 0;
    }

    for (let i = pickups.length - 1; i >= 0; i--) {
      const k = pickups[i];
      if (Math.hypot(k.x - p.x, k.y - p.y) >= PICK_R) continue;
      let take = false;
      if (k.type === 0 && p.ammo < MAXAMMO) {
        p.ammo = Math.min(MAXAMMO, p.ammo + AMMO_PACK);
        take = true;
      } else if (k.type === 1 && p.hp < MAXHP) {
        p.hp = Math.min(MAXHP, p.hp + HEAL_PACK);
        take = true;
      } else if (k.type === 2) {
        p.boost = BOOST_STEPS;
        take = true;
      }
      if (take) {
        remPk.push(k.id);
        pickups.splice(i, 1);
      }
    }

    if (Math.hypot(p.x - zone.x, p.y - zone.y) > zone.r) {
      p.hp -= dps * DT;
      if (p.hp <= 0) kill(p, null, 'zone');
    }
    p.hist.push({ t: tEnd, x: p.x, y: p.y });
    while (p.hist.length && p.hist[0].t < tEnd - HIST_MS) p.hist.shift();
  }

  const live = [];
  for (const b of bullets) {
    b.x += b.vx * DT;
    b.y += b.vy * DT;
    b.life -= DT;
    if (b.life <= 0) continue;
    let dead = false;
    for (const k of rocks) {
      if (Math.hypot(b.x - k.x, b.y - k.y) < k.r) {
        dead = true;
        break;
      }
    }
    if (dead) continue;
    for (const p of players.values()) {
      if (!p.inGame || !p.alive || p.id === b.owner) continue;
      const pos = b.lag ? posAt(p, tEnd - b.lag) : p;
      if (Math.hypot(b.x - pos.x, b.y - pos.y) < PR + 3) {
        p.hp -= BDMG;
        if (p.hp <= 0) kill(p, players.get(b.owner), 'bullet');
        remB.push([b.id, Math.round(tEnd)]);
        dead = true;
        break;
      }
    }
    if (!dead) live.push(b);
  }
  bullets = live;

  const alive = [...players.values()].filter((p) => p.inGame && p.alive);
  if (mode === 'worst' && elim.length > 0) endRound(null, elim[0]);
  else if (alive.length <= 1) endRound(alive[0] || null);
}

function sendSnapshot() {
  const st = zone ? (zone.st === 'hold' ? 0 : zone.st === 'shrink' ? 1 : 2) : 0;
  const bytes = broadcast({
    t: 's',
    ts: Math.round(simT),
    ph: phase,
    cd: phase === 'lobby' ? (lobbyCd === null ? -1 : Math.ceil(lobbyCd)) : phase === 'over' ? Math.ceil(overT) : 0,
    n: players.size,
    w: phase === 'over' ? winner : undefined,
    md: mode,
    res: phase === 'over' ? result : undefined,
    z: zone && phase !== 'lobby' ? [r1(zone.x), r1(zone.y), r1(zone.r), r1(zone.tx), r1(zone.ty), r1(zone.tr), st, r1(zoneTimeLeft())] : null,
    p: [...players.values()].filter((p) => p.inGame).map((p) => [p.id, r1(p.x), r1(p.y), Math.round(p.a * 100) / 100, Math.max(0, Math.round(p.hp)), p.alive ? 1 : 0, p.seq || 0, p.ammo || 0, p.boost || 0]),
    nb: newB,
    rb: remB,
    np: newPk,
    rp: remPk
  });
  newB = [];
  remB = [];
  newPk = [];
  remPk = [];
  stats.snapBytes += bytes;
  stats.snaps++;
  stats.lastBytes = bytes;
}

function tick() {
  if (phase === 'lobby') {
    const allReady = [...players.values()].every((p) => p.bot || p.ready);
    if (players.size >= MIN_PLAYERS && allReady) {
      if (lobbyCd === null) lobbyCd = LOBBY_CD;
      lobbyCd -= DT;
      if (lobbyCd <= 0) startRound();
    } else {
      lobbyCd = null;
    }
  } else if (phase === 'play') {
    simulate();
  } else if (phase === 'over') {
    overT -= DT;
    if (overT <= 0) toLobby();
  }

  if (rosterDirty || tickN % TICK === 0) {
    rosterDirty = false;
    broadcast({
      t: 'r',
      p: [...players.values()].map((p) => ({
        id: p.id, name: p.name, color: p.color, style: p.style, skin: p.skin, kills: p.kills, wp: p.wp, bot: p.bot ? 1 : 0, ig: p.inGame ? 1 : 0, ready: p.bot || p.ready ? 1 : 0, al: p.alive ? 1 : 0
      }))
    });
  }

  if (tickN % SNAP_EVERY === 0) sendSnapshot();
  simT += DTMS;
  tickN++;
}

function freeWeapon() {
  const used = new Set([...players.values()].map((p) => p.wp));
  for (let i = 0; i < 16; i++) if (!used.has(i)) return i;
  return 0;
}

function addPlayer(id, name, color, style, skin, bot) {
  const p = {
    id, name, color, style, skin, bot, wp: freeWeapon(),
    x: 0, y: 0, a: 0, hp: MAXHP, alive: false, inGame: false, kills: 0, cd: 0, ready: false, ammo: 0, boost: 0,
    q: [], last: null, debt: 0, seq: 0, lag: 0, hist: []
  };
  players.set(id, p);
  rosterDirty = true;
  return p;
}

function removePlayer(id) {
  const p = players.get(id);
  if (!p) return;
  players.delete(id);
  rosterDirty = true;
  if (p.inGame && p.alive) broadcast({ t: 'feed', m: `${p.name} left the game`, c: p.color });
  const humans = [...players.values()].filter((q) => !q.bot).length;
  if (humans === 0) {
    players.clear();
    phase = 'lobby';
    lobbyCd = null;
    bullets = [];
    newB = [];
    remB = [];
  }
}

const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png', '.ico': 'image/x-icon' };
const server = http.createServer((req, res) => {
  let url = decodeURIComponent((req.url || '/').split('?')[0]);
  if (url === '/stats') {
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      phase, players: players.size, clients: wss.clients.size,
      tickAvgMs: stats.avg, tickMaxMs: stats.maxWin, tickMaxEverMs: stats.max,
      snapAvgBytes: stats.snaps ? Math.round(stats.snapBytes / stats.snaps) : 0, lastSnapBytes: stats.lastBytes
    }));
    return;
  }
  if (url === '/') url = '/index.html';
  const file = path.normalize(path.join(__dirname, 'public', url));
  if (!file.startsWith(path.join(__dirname, 'public'))) {
    res.writeHead(403).end();
    return;
  }
  fs.readFile(file, (err, data) => {
    if (err) {
      res.writeHead(404).end('Not found');
      return;
    }
    res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
    res.end(data);
  });
});

const wss = new WebSocketServer({ server, perMessageDeflate: false });

wss.on('connection', (ws, req) => {
  if (req.socket && req.socket.setNoDelay) req.socket.setNoDelay(true);
  const id = 'p' + nextId++;
  ws.pid = id;
  ws.send(JSON.stringify({ t: 'w', id, arenaR: ARENA_R, maxhp: MAXHP }));
  ws.send(JSON.stringify(rocksMsg()));
  ws.send(JSON.stringify(pickupsMsg()));
  rosterDirty = true;

  ws.on('message', (raw) => {
    let m;
    try {
      m = JSON.parse(raw);
    } catch {
      return;
    }
    if (!m || typeof m !== 'object') return;
    if (m.t === 'i') {
      const p = players.get(id);
      if (!p || !p.inGame || !p.alive) return;
      if (p.q.length > 30) p.q.splice(0, p.q.length - 10);
      p.q.push({
        n: Number(m.n) | 0,
        dx: clamp(Number(m.dx) || 0, -1, 1),
        dy: clamp(Number(m.dy) || 0, -1, 1),
        a: Number(m.a),
        s: m.s ? 1 : 0,
        vt: Number(m.vt) || 0
      });
    } else if (m.t === 'join') {
      if (players.has(id) || players.size >= MAX_PLAYERS) return;
      const name = String(m.name || '').replace(/[<>]/g, '').trim().slice(0, 14);
      if (!name) return;
      const color = /^#[0-9a-f]{6}$/i.test(m.color) ? m.color : '#3b82f6';
      const style = clamp(Math.floor(Number(m.style) || 0), 0, 6);
      const skin = clamp(Math.floor(Number(m.skin) || 0), 0, 4);
      addPlayer(id, name, color, style, skin, false);
    } else if (m.t === 'mode') {
      if (phase !== 'lobby' || !players.has(id)) return;
      if (m.v === 'win' || m.v === 'worst') mode = m.v;
    } else if (m.t === 'ready') {
      const p = players.get(id);
      if (!p || phase !== 'lobby') return;
      p.ready = !!m.v;
      rosterDirty = true;
    } else if (m.t === 'addbot') {
      if (phase !== 'lobby' || !players.has(id) || players.size >= MAX_PLAYERS) return;
      const bid = 'b' + nextBot++;
      const name = BOT_NAMES[Math.floor(Math.random() * BOT_NAMES.length)] + ' (bot)';
      addPlayer(bid, name, BOT_COLORS[Math.floor(Math.random() * BOT_COLORS.length)], Math.floor(Math.random() * 7), Math.floor(Math.random() * 5), true);
    } else if (m.t === 'rmbots') {
      if (phase !== 'lobby') return;
      for (const [k, p] of players) if (p.bot) players.delete(k);
      rosterDirty = true;
    }
  });

  ws.on('close', () => removePlayer(id));
  ws.on('error', () => {});
});

resetZone();

let lastHr = process.hrtime.bigint();
let acc = 0;
let winStart = Date.now();
let winMax = 0;
function loop() {
  const now = process.hrtime.bigint();
  acc += Number(now - lastHr) / 1e9;
  lastHr = now;
  if (acc > 0.25) acc = 0.25;
  while (acc >= DT) {
    acc -= DT;
    const t0 = process.hrtime.bigint();
    tick();
    const ms = Number(process.hrtime.bigint() - t0) / 1e6;
    stats.sum += ms;
    stats.n++;
    if (ms > stats.max) stats.max = ms;
    if (ms > winMax) winMax = ms;
  }
  if (Date.now() - winStart > 5000) {
    stats.avg = stats.n ? Math.round((stats.sum / stats.n) * 100) / 100 : 0;
    stats.maxWin = Math.round(winMax * 100) / 100;
    stats.sum = 0;
    stats.n = 0;
    winMax = 0;
    winStart = Date.now();
  }
}
setInterval(loop, 4);

server.listen(PORT, () => {
  console.log(`Circle Arena running on port ${PORT}`);
  console.log(`  Local:   http://localhost:${PORT}`);
  for (const list of Object.values(os.networkInterfaces())) {
    for (const i of list || []) if (i.family === 'IPv4' && !i.internal) console.log(`  Network: http://${i.address}:${PORT}  (share with friends on the same network)`);
  }
});
