import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { spawnSync } from 'node:child_process';

// Development certificate only. Never installs a trusted root or weakens TLS validation.
mkdirSync('.certs', { recursive: true, mode: 0o700 });
if (!existsSync('.certs/localhost.pem') || !existsSync('.certs/localhost.key')) {
  const openssl = process.env.OPENSSL || (process.platform === 'win32'
    && existsSync('C:/Program Files/Git/usr/bin/openssl.exe')
    ? 'C:/Program Files/Git/usr/bin/openssl.exe' : 'openssl');
  const result = spawnSync(openssl, ['req', '-x509', '-newkey', 'rsa:3072', '-sha256',
    '-nodes', '-days', '7', '-subj', '/CN=localhost',
    '-addext', 'subjectAltName=DNS:localhost,IP:127.0.0.1',
    '-keyout', '.certs/localhost.key', '-out', '.certs/localhost.pem'], { stdio: 'ignore' });
  if (result.status !== 0) throw new Error('OpenSSL is required. Set OPENSSL to its executable path.');
}
if (!existsSync('.env')) {
  writeFileSync('.env', [
    'HOST=127.0.0.1', 'PORT=8443', 'PUBLIC_ORIGIN=https://localhost:8443',
    'TLS_CERT=.certs/localhost.pem', 'TLS_KEY=.certs/localhost.key',
    `OPERATOR_SECRET=${randomBytes(32).toString('hex')}`, ''
  ].join('\n'), { mode: 0o600, flag: 'wx' });
}
console.log('Local TLS setup ready. Operator key is in the ignored .env file (never printed).');
