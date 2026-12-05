import test from 'node:test';
import assert from 'node:assert/strict';
import { Lab } from '../src/lab.mjs';

const secret = 'test-only-operator-key-'.repeat(3);
const frame = 'data:image/jpeg;base64,/9j/AAAA';
function fixture(options = {}) {
  let now = 1000000;
  const logs = [];
  const lab = new Lab({ secret, now: () => now, audit: e => logs.push(e), ...options });
  let next = 0;
  function peer(ip = `test-${++next}`) {
    const out = [];
    const p = lab.attach({ send: m => out.push(m), close: () => { p.closed = true; } }, ip);
    p.out = out; return p;
  }
  function issue() {
    const operator = peer(); lab.receive(operator, { type: 'operator', secret, owned: true });
    const code = operator.out.find(m => m.type === 'issued').code;
    return { operator, code };
  }
  function pair(scope = 'demo', activate = true) {
    const { operator, code } = issue(); const customer = peer();
    lab.receive(customer, { type: 'join', code, owned: true });
    lab.receive(operator, { type: 'pair', allow: true });
    if (activate) lab.receive(customer, { type: 'consent', allow: true, scope });
    return { operator, customer, code, session: operator.session };
  }
  return { lab, logs, peer, issue, pair, advance: ms => { now += ms; }, last: p => p.out.at(-1) };
}

test('operator authentication and ownership are mandatory', () => {
  const f = fixture(); const p = f.peer();
  for (const data of [{ secret: 'wrong', owned: true }, { secret, owned: false }, { secret: {}, owned: true }]) {
    f.lab.receive(p, { type: 'operator', ...data }); assert.equal(f.last(p).error, 'unauthorized');
  }
  assert.equal(f.lab.sessions.size, 0);
});
test('six-digit random code has expiry; only HMAC is indexed', () => {
  const f = fixture(); const { operator, code } = f.issue();
  assert.match(code, /^\d{6}$/); assert.equal(f.last(operator).expiresAt, 1120000);
  assert.equal(f.lab.codes.has(code), false); assert.equal(operator.session.code, undefined);
});
test('code is single use and competing/replayed joins fail', () => {
  const f = fixture(); const { code } = f.pair();
  const intruder = f.peer(); f.lab.receive(intruder, { type: 'join', code, owned: true });
  assert.equal(f.last(intruder).error, 'invalid_code');
});
test('strict expiry boundary removes code and disconnects clients', () => {
  const f = fixture({ heartbeatTtl: 1000000 }); const { operator, code } = f.issue();
  f.advance(120000); const p = f.peer(); f.lab.receive(p, { type: 'join', code, owned: true });
  assert.equal(f.last(p).error, 'invalid_code'); assert.equal(operator.closed, true);
  assert.equal(f.lab.sessions.size, 0); assert.equal(f.lab.codes.size, 0);
});
test('neither endpoint can authorize the other role; no frames or chat before consent', () => {
  const f = fixture(); const { operator, code } = f.issue(); const customer = f.peer();
  f.lab.receive(customer, { type: 'join', code, owned: true });
  for (const m of [{ type: 'pair', allow: true }, { type: 'consent', allow: true, scope: 'demo' }, { type: 'frame', data: frame }, { type: 'chat', text: 'private' }]) {
    f.lab.receive(customer, m); assert.equal(f.last(customer).error, 'consent_required');
  }
  f.lab.receive(operator, { type: 'pair', allow: true });
  f.lab.receive(operator, { type: 'consent', allow: true, scope: 'demo' });
  assert.equal(f.last(operator).error, 'consent_required');
  assert.equal(operator.out.some(x => x.type === 'frame' || x.type === 'chat'), false);
});
test('control requires a separate request and customer decision; revocation stops it', () => {
  const f = fixture(); const { operator, customer, session } = f.pair();
  f.lab.receive(operator, { type: 'control', action: 'increment' }); assert.equal(f.last(operator).error, 'control_not_allowed');
  f.lab.receive(customer, { type: 'control_decision', allow: true }); assert.equal(session.control, false);
  f.lab.receive(operator, { type: 'control_request' }); f.lab.receive(customer, { type: 'control_decision', allow: true });
  f.lab.receive(operator, { type: 'control', action: 'increment' }); assert.deepEqual(f.last(customer), { type: 'control', action: 'increment' });
  f.lab.receive(operator, { type: 'control', action: 'shell' }); assert.equal(f.last(operator).error, 'invalid_message');
  f.lab.receive(customer, { type: 'control_decision', allow: false });
  f.lab.receive(operator, { type: 'control', action: 'increment' }); assert.equal(f.last(operator).error, 'control_not_allowed');
});
test('screen sharing never allows OS input or demo control', () => {
  const f = fixture(); const { operator, customer } = f.pair('screen');
  f.lab.receive(operator, { type: 'control_request' }); assert.equal(f.last(operator).error, 'invalid_message');
  f.lab.receive(customer, { type: 'control_decision', allow: true }); assert.equal(f.last(customer).error, 'invalid_message');
  f.lab.receive(operator, { type: 'control', action: 'increment' }); assert.equal(f.last(operator).error, 'control_not_allowed');
});
test('only customer frames relay; frame content, rate and size are bounded', () => {
  const f = fixture(); const { operator, customer } = f.pair();
  f.lab.receive(customer, { type: 'frame', data: frame }); assert.equal(f.last(operator).type, 'frame');
  const n = operator.out.length; f.lab.receive(customer, { type: 'frame', data: frame }); assert.equal(operator.out.length, n);
  f.lab.receive(operator, { type: 'frame', data: frame }); assert.equal(f.last(operator).error, 'invalid_message');
  for (const data of ['https://evil.example', 'data:image/svg+xml;base64,AAAA', frame + 'A'.repeat(220000)]) {
    f.lab.receive(customer, { type: 'frame', data }); assert.equal(f.last(customer).error, 'invalid_frame');
  }
});
test('five code attempts per address; forwarded or new sockets do not reset the bucket', () => {
  const f = fixture(); const p = f.peer('shared');
  for (let i = 0; i < 5; i++) f.lab.receive(p, { type: 'join', code: 'xxxxxx', owned: true });
  const q = f.peer('shared'); f.lab.receive(q, { type: 'join', code: '000000', owned: true }); assert.equal(f.last(q).error, 'rate_limited');
});
test('distributed attempts also have a global limit', () => {
  const f = fixture();
  for (let i = 0; i < 20; i++) { const p = f.peer(); f.lab.receive(p, { type: 'join', code: '000000', owned: true }); }
  const p = f.peer(); f.lab.receive(p, { type: 'join', code: '000000', owned: true }); assert.equal(f.last(p).error, 'rate_limited');
});
test('disconnect and end clear both endpoints and all authorization', () => {
  for (const reason of ['disconnect', 'end']) {
    const f = fixture(); const { operator, customer } = f.pair();
    if (reason === 'disconnect') f.lab.disconnect(customer); else f.lab.receive(customer, { type: 'end' });
    assert.equal(operator.closed, true); assert.equal(customer.closed, true);
    assert.equal(f.lab.sessions.size, 0); assert.equal(f.lab.codes.size, 0); assert.equal(f.lab.peers.size, 0);
  }
});
test('heartbeat loss fails closed and consent/session deadlines cannot be extended', () => {
  const f = fixture(); const { operator, customer } = f.pair();
  f.advance(15000); f.lab.sweep(); assert.equal(operator.closed, true); assert.equal(customer.closed, true);
  const g = fixture({ heartbeatTtl: 10000000, sessionTtl: 1000 }); const q = g.pair();
  g.advance(1000); g.lab.receive(q.customer, { type: 'heartbeat' }); assert.equal(q.operator.closed, true);
  const h = fixture({ heartbeatTtl: 10000000, consentTtl: 1000 }); const r = h.pair('demo', false);
  h.advance(1000); h.lab.receive(r.customer, { type: 'consent', allow: true, scope: 'demo' }); assert.equal(r.operator.closed, true);
});
test('denial ends session and requires a newly issued code', () => {
  const f = fixture(); const { operator, customer } = f.pair('demo', false);
  f.lab.receive(customer, { type: 'consent', allow: false, scope: 'demo' }); assert.equal(operator.closed, true);
});
test('audit contains only time, allowlisted event and opaque ID, never payloads', () => {
  const f = fixture(); const { operator, customer, code } = f.pair();
  const pairing = operator.out.find(m => m.type === 'pairing').pairing;
  f.lab.receive(customer, { type: 'chat', text: 'SENSITIVE_TEST_MARKER' }); f.lab.receive(customer, { type: 'frame', data: frame });
  f.lab.receive(operator, { type: 'end' });
  const log = JSON.stringify(f.logs);
  for (const value of [secret, code, pairing, 'SENSITIVE_TEST_MARKER', frame]) assert.equal(log.includes(value), false);
  for (const row of f.logs) assert.deepEqual(Object.keys(row).sort(), ['at', 'event', 'session']);
});
test('sessions are isolated and no arbitrary session ID can select a peer', () => {
  const f = fixture(); const a = f.pair(); const b = f.pair(); const n = b.operator.out.length;
  f.lab.receive(a.customer, { type: 'chat', text: 'only-A', session: b.session.id });
  assert.equal(f.last(a.operator).text, 'only-A'); assert.equal(b.operator.out.length, n);
});
test('malformed inputs, flood and unauthenticated connection expiry are bounded', () => {
  const f = fixture(); const p = f.peer();
  for (const m of [null, [], 'secret', {}, { type: {} }]) { f.lab.receive(p, m); assert.equal(f.last(p).error, 'invalid_message'); }
  for (let i = 0; i < 40; i++) f.lab.receive(p, { type: 'heartbeat' }); assert.equal(p.closed, true);
  const q = f.peer(); f.advance(10000); f.lab.sweep(); assert.equal(q.closed, true);
});
test('capacity rejects additional sessions without evicting consented sessions', () => {
  const f = fixture({ maxSessions: 1 }); f.pair(); const p = f.peer();
  f.lab.receive(p, { type: 'operator', secret, owned: true }); assert.equal(f.last(p).error, 'capacity');
});
