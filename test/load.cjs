'use strict';
// Load test: N simulated real clients (60Hz inputs, seq/vt like the browser client).
// Usage: node test/load.cjs [clients=10] [seconds=45] [port=3939]
const WebSocket = require('ws');
const http = require('http');

const N = Number(process.argv[2]) || 10;
const SECS = Number(process.argv[3]) || 45;
const PORT = Number(process.argv[4]) || 3939;
const COLORS = ['#ef4444', '#f97316', '#eab308', '#22c55e', '#14b8a6', '#3b82f6', '#8b5cf6', '#ec4899', '#f8fafc', '#64748b'];

const clients = [];
let kills = 0;
let rounds = 0;
let winners = [];

function mk(i) {
  const c = {
    i, id: null, ws: new WebSocket(process.env.WS_URL || `ws://localhost:${PORT}`), off: null, seq: 0, phase: 'lobby',
    me: null, others: [], sentAt: new Map(), rtts: [], snaps: 0, bytes: 0, lastSnap: 0, gaps: [], alive: false,
    pos: { x: 0, y: 0 }, t0: Date.now()
  };
  c.ws.on('open', () => { c.ws.send(JSON.stringify({ t: 'join', name: 'T' + i, color: COLORS[i % 10], style: i % 7, skin: i % 5 })); c.ws.send(JSON.stringify({ t: 'ready', v: true })); });
  c.ws.on('message', (d) => {
    c.bytes += d.length;
    const m = JSON.parse(d);
    if (m.t === 'w') c.id = m.id;
    else if (m.t === 'feed') { if (i === 0 && /eliminated/.test(m.m)) kills++; }
    else if (m.t === 's') {
      const now = performance.now();
      c.snaps++;
      if (c.lastSnap) c.gaps.push(now - c.lastSnap);
      c.lastSnap = now;
      const sample = now - m.ts;
      if (c.off === null || sample < c.off) c.off = sample; else c.off += (sample - c.off) * 0.02;
      if (m.ph !== c.phase) {
        if (m.ph === 'play') rounds++;
        if (m.ph === 'over' && i === 0 && m.w) winners.push(m.w.name);
        if (m.ph === 'lobby') c.ws.send(JSON.stringify({ t: 'ready', v: true }));
        c.phase = m.ph;
      }
      c.me = null; c.others = [];
      for (const p of m.p) {
        if (p[0] === c.id) { c.me = p; }
        else if (p[5]) c.others.push(p);
      }
      c.alive = !!(c.me && c.me[5]);
      if (c.me) {
        const ack = c.me[6];
        for (const [n, t] of c.sentAt) if (n <= ack) { c.rtts.push(now - t); c.sentAt.delete(n); }
        c.pos.x = c.me[1]; c.pos.y = c.me[2];
      }
    }
  });
  return c;
}

for (let i = 0; i < N; i++) clients.push(mk(i));

setInterval(() => {
  for (const c of clients) {
    if (c.ws.readyState !== 1 || c.phase !== 'play' || !c.alive || c.off === null) continue;
    let tgt = null, bd = 1e9;
    for (const o of c.others) { const d = Math.hypot(o[1] - c.pos.x, o[2] - c.pos.y); if (d < bd) { bd = d; tgt = o; } }
    let dx = 0, dy = 0, a = 0, s = 0;
    const t = Date.now() / 1000;
    if (tgt) {
      a = Math.atan2(tgt[2] - c.pos.y, tgt[1] - c.pos.x);
      const f = bd > 350 ? 1 : bd < 200 ? -1 : 0;
      const st = Math.sin(t * 1.3 + c.i) > 0 ? 1 : -1;
      dx = Math.cos(a) * f + Math.cos(a + Math.PI / 2) * st;
      dy = Math.sin(a) * f + Math.sin(a + Math.PI / 2) * st;
      s = (bd < 700 && !process.env.NOSHOOT) ? 1 : 0;
    } else { dx = Math.cos(t + c.i); dy = Math.sin(t + c.i); }
    const n = ++c.seq;
    c.sentAt.set(n, performance.now());
    if (c.sentAt.size > 600) c.sentAt.clear();
    c.ws.send(JSON.stringify({ t: 'i', n, dx: Math.max(-1, Math.min(1, dx)), dy: Math.max(-1, Math.min(1, dy)), a: Math.round(a * 100) / 100, s, vt: Math.round(performance.now() - c.off - 100) }));
  }
}, 1000 / 60);

function pct(arr, p) { if (!arr.length) return 0; const s = [...arr].sort((a, b) => a - b); return Math.round(s[Math.min(s.length - 1, Math.floor(s.length * p))] * 10) / 10; }

setTimeout(() => {
  const gaps = clients.flatMap((c) => c.gaps);
  const rtts = clients.flatMap((c) => c.rtts);
  const secs = (Date.now() - clients[0].t0) / 1000;
  const out = {
    clients: N,
    seconds: Math.round(secs),
    snapshotsPerSecPerClient: Math.round(clients.reduce((a, c) => a + c.snaps, 0) / N / secs * 10) / 10,
    snapGapMs: { p50: pct(gaps, 0.5), p99: pct(gaps, 0.99), max: pct(gaps, 1) },
    ackRttMs: { p50: pct(rtts, 0.5), p99: pct(rtts, 0.99), max: pct(rtts, 1) },
    downKBpsPerClient: Math.round(clients.reduce((a, c) => a + c.bytes, 0) / N / secs / 102.4) / 10,
    roundsSeen: rounds, killsSeenByClient0: kills, winners
  };
  (process.env.STATS_URL ? require('https') : http).get(process.env.STATS_URL || `http://localhost:${PORT}/stats`, (r) => {
    let b = '';
    r.on('data', (d) => (b += d));
    r.on('end', () => { out.server = JSON.parse(b); console.log(JSON.stringify(out, null, 1)); process.exit(0); });
  });
}, SECS * 1000);
