import { createServer } from 'node:https';
import { readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { WebSocketServer, WebSocket } from 'ws';
import { Lab } from './lab.mjs';

const assets = new Map([
  ['/', ['index.html', 'text/html; charset=utf-8']],
  ['/app.js', ['app.js', 'text/javascript; charset=utf-8']],
  ['/style.css', ['style.css', 'text/css; charset=utf-8']]
].map(([url, [file, type]]) => [url, { type, body: readFileSync(new URL(`../public/${file}`, import.meta.url)) }]));

export function createLabServer({ cert, key, secret, origin, audit = e => process.stdout.write(`${JSON.stringify(e)}\n`), labOptions = {} }) {
  const publicUrl = new URL(origin);
  if (publicUrl.protocol !== 'https:' || publicUrl.origin !== origin) throw new Error('PUBLIC_ORIGIN must be an exact HTTPS origin');
  const lab = new Lab({ ...labOptions, secret, audit });
  const headers = {
    'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'X-Frame-Options': 'DENY',
    'Referrer-Policy': 'no-referrer', 'Strict-Transport-Security': 'max-age=31536000',
    'Permissions-Policy': 'camera=(), microphone=(), geolocation=(), display-capture=(self)',
    'Content-Security-Policy': "default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' blob:; connect-src 'self'; media-src blob:; frame-ancestors 'none'; base-uri 'none'; form-action 'none'"
  };
  const server = createServer({ cert, key, minVersion: 'TLSv1.2', requestTimeout: 10000, headersTimeout: 10000 }, (req, res) => {
    const reply = (status, body, type = 'application/json') => { res.writeHead(status, { ...headers, 'Content-Type': type }); res.end(body); };
    if (req.headers.host !== publicUrl.host) return reply(421, '{"error":"host"}');
    if (req.method !== 'GET') return reply(405, '{"error":"method"}');
    if (req.url === '/health') return reply(200, '{"status":"ok","protocol":"consent-lab/1","anysupportCompatible":false}');
    const asset = assets.get(req.url);
    if (!asset) return reply(404, '{"error":"not_found"}');
    reply(200, asset.body, asset.type);
  });
  server.maxHeadersCount = 40;
  server.maxConnections = 120;
  server.setTimeout(10000);
  const wss = new WebSocketServer({ noServer: true, maxPayload: 230000, perMessageDeflate: false });
  server.on('upgrade', (req, socket, head) => {
    if (req.url !== '/ws' || req.headers.host !== publicUrl.host || req.headers.origin !== origin || lab.peers.size >= 100) {
      socket.end('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n'); return;
    }
    wss.handleUpgrade(req, socket, head, ws => {
      // Forwarded headers are deliberately untrusted. A local reverse proxy shares one rate bucket.
      const peer = lab.attach({
        send(data) {
          if (ws.readyState !== WebSocket.OPEN) return;
          if (ws.bufferedAmount > 512000) { lab.disconnect(peer); return; }
          ws.send(JSON.stringify(data));
        },
        close() { ws.close(1000); const timer = setTimeout(() => ws.terminate(), 300); timer.unref(); }
      }, req.socket.remoteAddress);
      if (!peer) return ws.close(1008);
      ws.on('message', (data, binary) => {
        if (binary) return lab.disconnect(peer);
        let msg;
        try { msg = JSON.parse(data.toString('utf8')); } catch { return lab.disconnect(peer); }
        lab.receive(peer, msg);
      });
      ws.on('error', () => lab.disconnect(peer));
      ws.on('close', () => lab.disconnect(peer));
    });
  });
  server.on('clientError', (_, socket) => socket.destroy());
  server.on('tlsClientError', () => {});
  const timer = setInterval(() => lab.sweep(), 1000);
  timer.unref();
  return { server, lab, async close() {
    clearInterval(timer); lab.close(); for (const ws of wss.clients) ws.terminate();
    wss.close(); await new Promise(resolve => server.close(resolve)); server.closeAllConnections();
  } };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  try {
    const app = createLabServer({ cert: readFileSync(process.env.TLS_CERT), key: readFileSync(process.env.TLS_KEY),
      secret: process.env.OPERATOR_SECRET, origin: process.env.PUBLIC_ORIGIN });
    const port = Number(process.env.PORT || 8443);
    app.server.listen(port, process.env.HOST || '127.0.0.1', () => console.log(JSON.stringify({ event: 'listening', tls: true, port })));
    app.server.on('error', () => { console.error('Server failed to listen. Check the address and port.'); process.exitCode = 1; app.close(); });
    for (const signal of ['SIGINT', 'SIGTERM']) process.once(signal, async () => { await app.close(); process.exit(0); });
  } catch {
    console.error('Startup refused. Check TLS_CERT, TLS_KEY, PUBLIC_ORIGIN and OPERATOR_SECRET.');
    process.exitCode = 1;
  }
}
