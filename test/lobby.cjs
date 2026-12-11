'use strict';
// Lobby flow test: not ready -> no start; all ready -> countdown 3,2,1 -> play.
const WebSocket = require('ws');
const PORT = Number(process.argv[2]) || 3939;
const mk = (n) => { const ws = new WebSocket(`ws://localhost:${PORT}`); ws.nm = n; ws.on('open', () => ws.send(JSON.stringify({ t: 'join', name: n, color: '#3b82f6', style: 1, skin: 0 }))); return ws; };
const a = mk('A'), b = mk('B');
const log = [];
let phase = '', roster = [];
const t0 = Date.now();
const stamp = () => ((Date.now() - t0) / 1000).toFixed(1);
a.on('message', (d) => {
  const m = JSON.parse(d);
  if (m.t === 'r') roster = m.p.map((p) => `${p.name}:${p.ready ? 'READY' : 'wait'}`);
  if (m.t === 's') {
    const k = m.ph + '/' + m.cd;
    if (k !== phase) { phase = k; log.push(`${stamp()}s ${k}`); }
  }
});
setTimeout(() => { log.push(`${stamp()}s roster(not ready yet): ${roster.join(', ')}`); a.send(JSON.stringify({ t: 'ready', v: true })); }, 3000);
setTimeout(() => { log.push(`${stamp()}s roster(A ready only): ${roster.join(', ')}`); b.send(JSON.stringify({ t: 'ready', v: true })); }, 5000);
setTimeout(() => { log.push(`${stamp()}s roster(both ready): ${roster.join(', ')}`); console.log(log.join('\n')); process.exit(0); }, 9500);
