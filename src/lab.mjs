import { createHash, createHmac, randomBytes, randomInt, randomUUID, timingSafeEqual } from 'node:crypto';

const hash = value => createHash('sha256').update(value).digest();
const object = x => x !== null && typeof x === 'object' && !Array.isArray(x);
const audits = new Set(['issued', 'joined', 'paired', 'consented', 'control_allowed', 'control_revoked', 'ended', 'expired', 'disconnected']);

export class Lab {
  constructor({ secret, now = Date.now, audit = () => {}, codeTtl = 120000,
    consentTtl = 60000, sessionTtl = 1800000, heartbeatTtl = 15000, maxSessions = 10 } = {}) {
    if (typeof secret !== 'string' || secret.length < 32) throw new Error('OPERATOR_SECRET must be at least 32 characters');
    Object.assign(this, { now, audit, codeTtl, consentTtl, sessionTtl, heartbeatTtl, maxSessions });
    this.secretHash = hash(secret);
    this.codeKey = randomBytes(32);
    this.sessions = new Set();
    this.codes = new Map();
    this.peers = new Set();
    this.buckets = new Map();
  }
  log(event, s) {
    if (audits.has(event)) this.audit({ at: new Date(this.now()).toISOString(), event, session: s.id });
  }
  digest(code) { return createHmac('sha256', this.codeKey).update(code).digest('hex'); }
  rate(key, limit, duration = 60000) {
    const now = this.now();
    for (const [k, b] of this.buckets) if (b.until <= now) this.buckets.delete(k);
    let bucket = this.buckets.get(key);
    if (!bucket) {
      if (this.buckets.size >= 1000) return false;
      bucket = { count: 0, until: now + duration };
      this.buckets.set(key, bucket);
    }
    return ++bucket.count <= limit;
  }
  attach(transport, address) {
    if (this.peers.size >= 100 || !this.rate(`connect:${address}`, 30)) return null;
    const peer = { transport, address, role: null, session: null, opened: this.now(), lastBeat: this.now(), window: this.now(), count: 0 };
    this.peers.add(peer);
    this.send(peer, { type: 'hello', protocol: 'consent-lab/1', heartbeatMs: 3000 });
    return peer;
  }
  send(peer, data) { if (peer && !peer.dead) peer.transport.send(data); }
  error(peer, error) { this.send(peer, { type: 'error', error }); }
  state(s) {
    const data = { type: 'state', phase: s.phase, scope: s.scope, control: s.control,
      controlRequested: s.controlRequested, expiresAt: s.expiresAt };
    this.send(s.operator, data);
    this.send(s.customer, data);
  }
  drop(peer) {
    if (!peer || peer.dead) return;
    peer.dead = true;
    this.peers.delete(peer);
    peer.transport.close();
  }
  end(s, reason = 'ended') {
    if (!s || !this.sessions.has(s)) return;
    this.codes.delete(s.codeHash);
    this.sessions.delete(s);
    this.log(reason, s);
    for (const p of [s.operator, s.customer]) {
      if (!p) continue;
      this.send(p, { type: 'ended', reason });
      p.session = null;
      this.drop(p);
    }
  }
  disconnect(peer) {
    if (peer?.session) this.end(peer.session, 'disconnected');
    this.drop(peer);
  }
  sweep() {
    const now = this.now();
    for (const s of this.sessions) if (now >= s.expiresAt) this.end(s, 'expired');
    for (const p of this.peers) {
      if ((!p.session && now - p.opened >= 10000) || now - p.lastBeat >= this.heartbeatTtl) this.disconnect(p);
    }
  }
  receive(peer, msg) {
    this.sweep();
    if (peer.dead) return;
    if (!object(msg) || typeof msg.type !== 'string') return this.error(peer, 'invalid_message');
    if (this.now() - peer.window >= 1000) { peer.window = this.now(); peer.count = 0; }
    if (++peer.count > 30) { this.error(peer, 'rate_limited'); return this.disconnect(peer); }
    if (msg.type === 'heartbeat') {
      peer.lastBeat = this.now();
      return this.send(peer, { type: 'heartbeat', time: this.now() });
    }
    if (!peer.role) return this.authenticate(peer, msg);
    const s = peer.session;
    if (!s) return this.error(peer, 'session_ended');
    if (msg.type === 'end') return this.end(s);
    if (msg.type === 'pair' && peer.role === 'operator' && s.phase === 'requested') {
      if (msg.allow !== true) return this.end(s);
      s.phase = 'awaiting_consent'; s.expiresAt = this.now() + this.consentTtl;
      this.log('paired', s); return this.state(s);
    }
    if (msg.type === 'consent' && peer.role === 'customer' && s.phase === 'awaiting_consent') {
      if (msg.allow !== true || !['screen', 'demo'].includes(msg.scope)) return this.end(s);
      s.scope = msg.scope; s.phase = 'active'; s.expiresAt = this.now() + this.sessionTtl;
      this.log('consented', s); return this.state(s);
    }
    if (s.phase !== 'active') return this.error(peer, 'consent_required');
    const other = peer.role === 'operator' ? s.customer : s.operator;
    if (msg.type === 'chat') {
      if (typeof msg.text !== 'string' || !msg.text.trim() || msg.text.length > 1000) return this.error(peer, 'invalid_message');
      return this.send(other, { type: 'chat', text: msg.text, from: peer.role });
    }
    if (msg.type === 'control_request' && peer.role === 'operator' && s.scope === 'demo' && !s.control) {
      s.controlRequested = true; return this.state(s);
    }
    if (msg.type === 'control_decision' && peer.role === 'customer' && s.scope === 'demo') {
      if (msg.allow !== false && !(msg.allow === true && s.controlRequested)) return this.error(peer, 'invalid_message');
      s.control = msg.allow; s.controlRequested = false;
      this.log(s.control ? 'control_allowed' : 'control_revoked', s);
      return this.state(s);
    }
    if (msg.type === 'control' && peer.role === 'operator') {
      if (s.scope !== 'demo' || !s.control) return this.error(peer, 'control_not_allowed');
      if (!['increment', 'blue', 'green', 'reset'].includes(msg.action)) return this.error(peer, 'invalid_message');
      return this.send(other, { type: 'control', action: msg.action });
    }
    if (msg.type === 'frame' && peer.role === 'customer') {
      // JPEG-only, capped size/frequency and bounded socket queues. No recording.
      if (typeof msg.data !== 'string' || msg.data.length > 220000 || !/^data:image\/jpeg;base64,\/9j\/[A-Za-z0-9+/=]+$/.test(msg.data)) return this.error(peer, 'invalid_frame');
      if (s.lastFrame !== undefined && this.now() - s.lastFrame < 180) return;
      s.lastFrame = this.now();
      return this.send(other, { type: 'frame', data: msg.data });
    }
    this.error(peer, 'invalid_message');
  }
  authenticate(peer, msg) {
    if (msg.type === 'operator') {
      if (!this.rate(`operator:${peer.address}`, 5) || !this.rate('operator:global', 20)) return this.error(peer, 'rate_limited');
      if (msg.owned !== true || typeof msg.secret !== 'string' || msg.secret.length > 256 || !timingSafeEqual(hash(msg.secret), this.secretHash)) return this.error(peer, 'unauthorized');
      if (this.sessions.size >= this.maxSessions) return this.error(peer, 'capacity');
      let code, codeHash;
      do { code = String(randomInt(1000000)).padStart(6, '0'); codeHash = this.digest(code); } while (this.codes.has(codeHash));
      const s = { id: randomUUID(), codeHash, operator: peer, customer: null, phase: 'waiting', scope: null,
        control: false, controlRequested: false, expiresAt: this.now() + this.codeTtl };
      peer.role = 'operator'; peer.session = s;
      this.sessions.add(s); this.codes.set(codeHash, s);
      this.log('issued', s);
      return this.send(peer, { type: 'issued', code, expiresAt: s.expiresAt });
    }
    if (msg.type === 'join') {
      if (!this.rate(`join:${peer.address}`, 5) || !this.rate('join:global', 20)) return this.error(peer, 'rate_limited');
      if (msg.owned !== true || typeof msg.code !== 'string' || !/^\d{6}$/.test(msg.code)) return this.error(peer, 'invalid_code');
      const s = this.codes.get(this.digest(msg.code));
      if (!s || s.phase !== 'waiting') return this.error(peer, 'invalid_code');
      this.codes.delete(s.codeHash); // Consume atomically before pairing. No replay or competing customer.
      peer.role = 'customer'; peer.session = s; s.customer = peer;
      s.phase = 'requested'; s.expiresAt = this.now() + this.consentTtl;
      // Both people compare this visual phrase over their existing trusted voice/chat channel.
      const pairing = randomBytes(3).toString('hex').toUpperCase();
      for (const p of [s.operator, peer]) this.send(p, { type: 'pairing', pairing });
      this.log('joined', s); return this.state(s);
    }
    this.error(peer, 'unauthorized');
  }
  close() { for (const s of this.sessions) this.end(s); for (const p of this.peers) this.drop(p); }
}
