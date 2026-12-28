import net from 'node:net';
import { createHash, createPrivateKey, createPublicKey } from 'node:crypto';
import ssh2 from 'ssh2';

/* The database sits on shared hosting that only accepts connections from inside the server,
   so the blog reaches it through SSH. The key is made from SSH_KEY_SEED, which Render generates
   and keeps, so nobody has to copy a private key around. */
const str = (b) => { const d = Buffer.from(b), n = Buffer.alloc(4); n.writeUInt32BE(d.length); return Buffer.concat([n, d]); };
const u32 = (n) => { const b = Buffer.alloc(4); b.writeUInt32BE(n >>> 0); return b; };

export function keyFromSeed(secret) {
  if (!secret || secret.length < 32) throw new Error('SSH_KEY_SEED is missing or too short.');
  const seed = createHash('sha256').update(`makueni-explained ssh key:${secret}`).digest();
  const key = createPrivateKey({ key: Buffer.concat([Buffer.from('302e020100300506032b657004220420', 'hex'), seed]), format: 'der', type: 'pkcs8' });
  const pub = createPublicKey(key).export({ format: 'der', type: 'spki' }).subarray(-32);
  const type = 'ssh-ed25519', blob = Buffer.concat([str(type), str(pub)]), check = seed.readUInt32BE(0) ^ 0x5a5a5a5a;
  let inner = Buffer.concat([u32(check), u32(check), str(type), str(pub), str(Buffer.concat([seed, pub])), str('makueni-explained')]);
  for (let i = 1; inner.length % 8; i++) inner = Buffer.concat([inner, Buffer.from([i])]);
  const file = Buffer.concat([Buffer.from('openssh-key-v1\0'), str('none'), str('none'), str(''), u32(1), str(blob), str(inner)]);
  return {
    privateKey: `-----BEGIN OPENSSH PRIVATE KEY-----\n${file.toString('base64').match(/.{1,70}/g).join('\n')}\n-----END OPENSSH PRIVATE KEY-----\n`,
    publicKey: `${type} ${blob.toString('base64')} makueni-explained`
  };
}
// This key can reach the database port and nothing else: no shell, no files.
export const authorizedLine = (publicKey) => `restrict,port-forwarding,permitopen="127.0.0.1:5432",command="/bin/false" ${publicKey}`;

export async function openTunnel({ host, port = 22, username, privateKey, fingerprint, target = 5432 }) {
  let client = null, opening = null;
  const connect = () => (opening ??= new Promise((resolve, reject) => {
    const c = new ssh2.Client();
    let seen = '';
    c.on('ready', () => { client = c; opening = null; resolve(c); });
    c.on('error', (e) => {
      opening = null;
      if (client === c) client = null;
      reject(seen && seen !== fingerprint ? new Error(`SSH_FINGERPRINT does not match. The server showed ${seen}`) : new Error(`SSH tunnel: ${e.message}`));
    });
    c.on('close', () => { if (client === c) client = null; });
    c.connect({
      host, port, username, privateKey, readyTimeout: 20000, keepaliveInterval: 20000, keepaliveCountMax: 3,
      hostVerifier: (key) => { seen = `SHA256:${createHash('sha256').update(key).digest('base64').replace(/=+$/, '')}`; return seen === fingerprint; }
    });
  }));
  await connect();
  const server = net.createServer((socket) => {
    socket.on('error', () => {});
    Promise.resolve(client || connect()).then((c) => c.forwardOut('127.0.0.1', 0, '127.0.0.1', target, (err, stream) => {
      if (err) { console.error('SSH tunnel:', err.message); return socket.destroy(); }
      stream.on('error', () => socket.destroy()).on('close', () => socket.destroy());
      socket.on('close', () => stream.destroy());
      socket.pipe(stream).pipe(socket);
    })).catch((e) => { console.error(e.message); socket.destroy(); });
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  return { port: server.address().port, drop: () => client?.end(), close: () => { server.close(); client?.end(); } };
}
