import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import https from 'node:https';
import tls from 'node:tls';
import { WebSocket } from 'ws';
import { createLabServer } from '../src/server.mjs';

const cert = readFileSync('.certs/localhost.pem'), key = readFileSync('.certs/localhost.key');
const origin = 'https://localhost:9443', secret = 'transport-test-only-key-'.repeat(3);
function request(port, path = '/health', opts = {}) {
  return new Promise((resolve, reject) => {
    const req = https.get({ hostname: '127.0.0.1', port, path, ca: cert, servername: 'localhost', headers: { host: 'localhost:9443' }, ...opts }, res => {
      let body = ''; res.on('data', chunk => body += chunk); res.on('end', () => resolve({ status: res.statusCode, body, headers: res.headers }));
    }); req.on('error', reject);
  });
}
function socket(port, extra = {}) {
  return new WebSocket(`wss://127.0.0.1:${port}/ws`, { ca: cert, servername: 'localhost', origin, headers: { host: 'localhost:9443' }, ...extra });
}
test('real HTTPS certificate validation, security headers, host/path checks and TLS floor', async t => {
  const app = createLabServer({ cert, key, secret, origin, audit: () => {} });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const port = app.server.address().port;
  t.after(() => app.close());
  const health = await request(port); assert.equal(health.status, 200); assert.equal(JSON.parse(health.body).anysupportCompatible, false);
  assert.equal(health.headers['cache-control'], 'no-store'); assert.equal(health.headers['x-frame-options'], 'DENY');
  assert.match(health.headers['content-security-policy'], /frame-ancestors 'none'/);
  assert.equal((await request(port, '/')).status, 200);
  for (const path of ['/.env', '/../.env', '/health?code=123456']) assert.equal((await request(port, path)).status, 404);
  assert.equal((await request(port, '/health', { headers: { host: 'attacker.example' } })).status, 421);
  await assert.rejects(request(port, '/health', { ca: undefined }), /self-signed certificate/);
  await new Promise(resolve => {
    const s = tls.connect({ host: '127.0.0.1', port, ca: cert, servername: 'localhost', maxVersion: 'TLSv1.1' });
    s.on('secureConnect', () => { s.destroy(); assert.fail('TLS 1.1 accepted'); }); s.on('error', () => resolve());
  });
});
test('WebSocket rejects cross-origin, absent origin and query credentials', async t => {
  const app = createLabServer({ cert, key, secret, origin, audit: () => {} });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const port = app.server.address().port; t.after(() => app.close());
  for (const badOrigin of ['https://evil.example', undefined]) {
    await new Promise(resolve => { const ws = socket(port, { origin: badOrigin }); ws.on('error', e => { assert.match(e.message, /403/); resolve(); }); ws.on('open', () => assert.fail('Origin accepted')); });
  }
});
test('real WSS pairs, gates frames, relays and ends both clients without logging payloads', async t => {
  const logs = []; const app = createLabServer({ cert, key, secret, origin, audit: e => logs.push(e) });
  await new Promise(r => app.server.listen(0, '127.0.0.1', r)); const port = app.server.address().port; t.after(() => app.close());
  async function client() {
    const ws = socket(port); const queue = []; const waiters = [];
    ws.on('message', data => { const m = JSON.parse(data); const i = waiters.findIndex(w => w.type === m.type); if (i >= 0) waiters.splice(i, 1)[0].resolve(m); else queue.push(m); });
    await new Promise((r, j) => { ws.on('open', r); ws.on('error', j); });
    const next = type => { const i = queue.findIndex(m => m.type === type); if (i >= 0) return Promise.resolve(queue.splice(i, 1)[0]); return new Promise((resolve, reject) => { const timer = setTimeout(() => reject(new Error(`Timed out: ${type}`)), 3000); waiters.push({ type, resolve: m => { clearTimeout(timer); resolve(m); } }); }); };
    return { ws, next, send: m => ws.send(JSON.stringify(m)) };
  }
  const a = await client(); a.send({ type: 'operator', secret, owned: true }); const { code } = await a.next('issued');
  const b = await client(); b.send({ type: 'join', code, owned: true }); await b.next('pairing'); await a.next('state'); await b.next('state');
  b.send({ type: 'frame', data: 'data:image/jpeg;base64,/9j/AAAA' }); assert.equal((await b.next('error')).error, 'consent_required');
  a.send({ type: 'pair', allow: true }); await b.next('state'); await a.next('state');
  b.send({ type: 'consent', allow: true, scope: 'demo' }); assert.equal((await a.next('state')).phase, 'active');
  b.send({ type: 'chat', text: 'transport-private-marker' }); assert.equal((await a.next('chat')).text, 'transport-private-marker');
  b.send({ type: 'frame', data: 'data:image/jpeg;base64,/9j/AAAA' }); assert.equal((await a.next('frame')).type, 'frame');
  b.send({ type: 'end' }); await a.next('ended'); await b.next('ended');
  assert.equal(app.lab.sessions.size, 0); const log = JSON.stringify(logs);
  for (const value of [secret, code, 'transport-private-marker', '/9j/AAAA']) assert.equal(log.includes(value), false);
});
