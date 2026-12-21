// The relay: passes sealed frames between two devices. It cannot read them. It writes down all that it sees, for the test.
//   node relay.mjs <port> <what-I-saw file>
import { WebSocketServer } from 'ws'; import fs from 'node:fs'; const [, , PORT, SEEN] = process.argv; const homes = new Map(), waiting = new Map(); let n = 0; const seen = fs.openSync(SEEN, 'a');
new WebSocketServer({ port: +PORT, host: '0.0.0.0', perMessageDeflate: false, maxPayload: 1 << 20 }).on('connection', (ws, req) => { const [, kind, id] = req.url.split('/'); ws.on('error', () => {});
  if (kind === 'home') { homes.get(id)?.terminate(); homes.set(id, ws); ws.on('close', () => homes.get(id) === ws && homes.delete(id)); const beat = setInterval(() => ws.readyState === 1 ? ws.ping() : clearInterval(beat), 1000); return; }
  if (kind === 'call') { const home = homes.get(id); if (!home) return ws.close(4004, 'not here'); const k = String(++n); waiting.set(k, ws); const q = []; ws.q = q; ws.on('message', (d) => { fs.writeSync(seen, d); ws.peer ? ws.peer.send(d) : q.push(d); }); ws.on('close', () => ws.peer?.terminate()); return home.send(k); }
  if (kind === 'answer') { const c = waiting.get(id); if (!c) return ws.close(); waiting.delete(id); c.peer = ws; for (const d of c.q) ws.send(d); ws.on('message', (d) => { fs.writeSync(seen, d); c.send(d); }); ws.on('close', () => c.terminate()); } });
console.log('relay up');
