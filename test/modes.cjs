'use strict';
// Modes + items test: worst mode ends at first elimination; ammo/pickups/swamps present.
const WebSocket = require('ws');
const PORT = Number(process.argv[2]) || 3939;
const MODE = process.argv[3] || 'worst';
const ws = new WebSocket(`ws://localhost:${PORT}`);
let id = null, pk = 0, swamps = 0, ammoMin = 99, ammoMax = 0, boostSeen = false, over = null, startT = 0, t0 = Date.now(), types = {}, np = 0, rp = 0;
ws.on('open', () => {
  ws.send(JSON.stringify({ t: 'join', name: 'Obs', color: '#ffffff', style: 0, skin: 0 }));
  for (let i = 0; i < 3; i++) ws.send(JSON.stringify({ t: 'addbot' }));
  ws.send(JSON.stringify({ t: 'mode', v: MODE }));
  ws.send(JSON.stringify({ t: 'ready', v: true }));
});
ws.on('message', (d) => {
  const m = JSON.parse(d);
  if (m.t === 'w') id = m.id;
  if (m.t === 'pickups') { pk = m.list.length; for (const k of m.list) types[k[1]] = (types[k[1]] || 0) + 1; }
  if (m.t === 'rocks') swamps = (m.swamps || []).length;
  if (m.t === 's') {
    np += m.np.length; rp += m.rp.length;
    if (m.ph === 'play' && !startT) startT = Date.now();
    for (const p of m.p) { if (p[0] !== id) { ammoMin = Math.min(ammoMin, p[7]); ammoMax = Math.max(ammoMax, p[7]); if (p[8] > 0) boostSeen = true; } }
    if (m.ph === 'over' && !over) over = { mode: m.md, loser: m.res && m.res.loser, rank: m.res && m.res.rank, winner: m.w, afterSec: ((Date.now() - startT) / 1000).toFixed(1) };
  }
});
setTimeout(() => { console.log(JSON.stringify({ mode: MODE, initialPickups: pk, byType: types, swamps, botAmmoRange: [ammoMin, ammoMax], boostSeen, pickupSpawnEvents: np, pickupTakenEvents: rp, over }, null, 1)); process.exit(0); }, Number(process.argv[4]) || 70000);
