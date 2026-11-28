// Optional real-TLS transport smoke. Uses only synthetic data and a temporary CA.
import assert from 'node:assert/strict';
import { spawn, spawnSync } from 'node:child_process';
import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { request as httpRequest } from 'node:http';
import { createServer as createHttpsServer } from 'node:https';
import { createRequire } from 'node:module';
import { networkInterfaces, tmpdir } from 'node:os';
import { join, resolve, sep } from 'node:path';

const require = createRequire(import.meta.url);

function secureStorage() {
  const key = randomBytes(32);
  return {
    isAsyncEncryptionAvailable: async () => true,
    encryptStringAsync: async (text) => {
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      const encrypted = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
      return Buffer.concat([iv, cipher.getAuthTag(), encrypted]);
    },
    decryptStringAsync: async (sealed) => {
      const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12));
      decipher.setAuthTag(sealed.subarray(12, 28));
      return { result: Buffer.concat([decipher.update(sealed.subarray(28)), decipher.final()]).toString('utf8'),
        shouldReEncrypt: false };
    },
  };
}

function privateLocalIPv4(address) {
  const parts = address.split('.').map(Number);
  const isPrivate = parts.length === 4 && parts.every((part) => Number.isInteger(part) && part >= 0 && part <= 255) &&
    (parts[0] === 10 || (parts[0] === 172 && parts[1] >= 16 && parts[1] <= 31) ||
      (parts[0] === 192 && parts[1] === 168));
  return isPrivate && Object.values(networkInterfaces()).flat().some((item) =>
    item?.family === 'IPv4' && !item.internal && item.address === address);
}

function opensslBinary() {
  const names = [process.env.BRANCHLOOM_TEST_OPENSSL,
    join(process.env.PROGRAMFILES ?? 'C:\\Program Files', 'Git', 'usr', 'bin', 'openssl.exe')]
    .filter((value) => typeof value === 'string' && value.length);
  return names.find((name) => existsSync(name)) ?? null;
}

function openssl(bin, args, cwd) {
  const result = spawnSync(bin, args, { cwd, windowsHide: true, encoding: 'utf8', timeout: 20_000 });
  if (result.status !== 0) throw new Error(`Temporary certificate setup failed: ${result.stderr || result.error}`);
}

async function closeServer(server) {
  if (!server?.listening) return;
  await new Promise((resolveClose, rejectClose) => server.close((error) => error ? rejectClose(error) : resolveClose()));
}

async function untrustedProbe(origin) {
  const env = { ...process.env, NODE_EXTRA_CA_CERTS: '', NODE_USE_SYSTEM_CA: '' };
  const child = spawn(process.execPath, ['-e',
    'fetch(process.argv[1] + "/v1/instance").then(() => process.exit(0), () => process.exit(71))', origin],
  { env, windowsHide: true, stdio: 'ignore' });
  return new Promise((resolveProbe, rejectProbe) => {
    child.once('error', rejectProbe);
    child.once('exit', (code) => resolveProbe(code));
  });
}

async function runChild(root, address) {
  const Y = require('yjs');
  const { StudioStore } = require('../dist-main/main/store.js');
  const { TeamConnectionStore } = require('../dist-main/main/team-connection-store.js');
  const { TeamJoinAttemptStore } = require('../dist-main/main/team-join-attempt.js');
  const { TeamLocalService } = require('../dist-main/main/team-local-service.js');
  const { TeamRemoteClient } = require('../dist-main/main/team-remote-client.js');
  const ownerRoot = join(root, 'owner');
  const guestRoot = join(root, 'guest');
  const ownerPeerRoot = join(root, 'owner-peer');
  mkdirSync(ownerRoot); mkdirSync(guestRoot); mkdirSync(ownerPeerRoot);
  const store = new StudioStore(join(ownerRoot, 'studio.sqlite'));
  const ownerStorage = secureStorage();
  const ownerConnections = new TeamConnectionStore(ownerRoot, ownerStorage);
  const host = new TeamLocalService(store, ownerConnections);
  let proxy;
  let step = 'setup';
  try {
    const project = store.createProject({ name: 'Synthetic LAN TLS project', path: ownerRoot });
    const card = store.createCard({ projectId: project.id, columnId: store.snapshot(project.id).columns[0].id,
      title: 'Synthetic LAN task', description: 'Accepted synthetic description' });
    const workspace = await host.create({ projectId: project.id, workspaceName: 'Synthetic team', ownerName: 'Owner' });
    const upstream = new URL(workspace.coordinatorUrl);
    step = 'HTTPS proxy';
    proxy = createHttpsServer({ key: readFileSync(join(root, 'server.key')),
      cert: readFileSync(join(root, 'server.crt')) }, (incoming, outgoing) => {
      const forward = httpRequest({ hostname: '127.0.0.1', port: Number(upstream.port), path: incoming.url,
        method: incoming.method, headers: { ...incoming.headers, host: upstream.host } }, (response) => {
        outgoing.writeHead(response.statusCode ?? 502, response.headers); response.pipe(outgoing);
      });
      forward.on('error', () => { if (!outgoing.headersSent) outgoing.writeHead(502); outgoing.end(); });
      incoming.pipe(forward);
    });
    await new Promise((resolveListen, rejectListen) => {
      proxy.once('error', rejectListen);
      proxy.listen(0, address, resolveListen);
    });
    const origin = `https://${address}:${proxy.address().port}`;
    step = 'untrusted certificate rejection';
    assert.equal(await untrustedProbe(origin), 71, 'Untrusted certificate was accepted.');
    step = 'trusted invitation and join';
    const invitation = await host.invite(project.id, 'editor', 'lan', origin);
    assert.equal(invitation.coordinatorUrl, origin);
    const ownerIdentity = await ownerConnections.get(workspace.workspaceId);
    assert.ok(ownerIdentity);
    const ownerPeerStorage = secureStorage();
    const ownerPeerConnections = new TeamConnectionStore(ownerPeerRoot, ownerPeerStorage);
    await ownerPeerConnections.save({ ...ownerIdentity, coordinatorUrl: origin });
    const ownerPeer = new TeamRemoteClient(ownerPeerConnections,
      new TeamJoinAttemptStore(ownerPeerRoot, ownerPeerStorage));
    const guest = new TeamRemoteClient(new TeamConnectionStore(guestRoot, secureStorage()),
      new TeamJoinAttemptStore(guestRoot, secureStorage()));
    const joined = await guest.beginJoin({ coordinatorUrl: invitation.coordinatorUrl,
      inviteSecret: invitation.inviteSecret, displayName: 'Synthetic guest' });
    step = 'authorized board and draft';
    const board = await guest.board({ workspaceId: workspace.workspaceId, projectId: project.id });
    assert.ok(board.cards.some((item) => item.id === card.id));
    const document = new Y.Doc();
    document.getText('body').insert(0, 'Synthetic HTTPS note');
    await guest.updateCardDraft({ workspaceId: workspace.workspaceId, projectId: project.id,
      cardId: card.id, mutationId: randomUUID(), update: Buffer.from(Y.encodeStateAsUpdate(document)).toString('base64') });
    const saved = await guest.cardDraft({ workspaceId: workspace.workspaceId, projectId: project.id, cardId: card.id });
    const readBack = new Y.Doc();
    Y.applyUpdate(readBack, Buffer.from(saved.update, 'base64'));
    assert.equal(readBack.getText('body').toString(), 'Synthetic HTTPS note');
    const ownerRead = await ownerPeer.cardDraft({ workspaceId: workspace.workspaceId,
      projectId: project.id, cardId: card.id });
    const ownerCopy = new Y.Doc();
    Y.applyUpdate(ownerCopy, Buffer.from(ownerRead.update, 'base64'));
    assert.equal(ownerCopy.getText('body').toString(), 'Synthetic HTTPS note');
    ownerCopy.destroy();
    document.destroy(); readBack.destroy();
    step = 'revocation';
    await host.revoke(project.id, joined.memberId);
    await assert.rejects(guest.board({ workspaceId: workspace.workspaceId, projectId: project.id }));
    assert.ok((await ownerPeer.board({ workspaceId: workspace.workspaceId, projectId: project.id })).cards
      .some((item) => item.id === card.id));
    process.stdout.write('Team LAN HTTPS smoke passed: trusted TLS, untrusted rejection, two clients, shared draft, revocation.\n');
  } catch (error) {
    process.stderr.write(`Team LAN HTTPS smoke failed at ${step}: ${error.stack || error}\n`);
    process.exitCode = 1;
  } finally {
    await closeServer(proxy);
    await host.close();
    store.close();
  }
}

if (process.argv[2] === '--child') {
  await runChild(process.argv[3], process.argv[4]);
} else {
  const address = process.argv[2];
  if (!address || !privateLocalIPv4(address)) throw new Error('Pass an active private IPv4 address assigned to this computer.');
  const bin = opensslBinary();
  if (!bin) throw new Error('OpenSSL from Git for Windows was not found. Set BRANCHLOOM_TEST_OPENSSL to its path.');
  const root = mkdtempSync(join(tmpdir(), 'branchloom-lan-https-smoke-'));
  if (!resolve(root).startsWith(resolve(tmpdir()) + sep)) throw new Error('Unexpected smoke directory.');
  try {
    openssl(bin, ['req', '-x509', '-newkey', 'rsa:2048', '-sha256', '-nodes', '-days', '1',
      '-keyout', 'root.key', '-out', 'root.crt', '-subj', '/CN=Branchloom Synthetic Test CA',
      '-addext', 'basicConstraints=critical,CA:TRUE'], root);
    openssl(bin, ['req', '-newkey', 'rsa:2048', '-nodes', '-keyout', 'server.key',
      '-out', 'server.csr', '-subj', `/CN=${address}`], root);
    writeFileSync(join(root, 'server.ext'), `subjectAltName=IP:${address}\nextendedKeyUsage=serverAuth\n`);
    openssl(bin, ['x509', '-req', '-in', 'server.csr', '-CA', 'root.crt', '-CAkey', 'root.key',
      '-CAcreateserial', '-out', 'server.crt', '-days', '1', '-sha256', '-extfile', 'server.ext'], root);
    const result = spawnSync(process.execPath, [process.argv[1], '--child', root, address], {
      env: { ...process.env, NODE_EXTRA_CA_CERTS: join(root, 'root.crt') },
      windowsHide: true, encoding: 'utf8', timeout: 90_000 });
    if (result.stdout) process.stdout.write(result.stdout);
    if (result.stderr) process.stderr.write(result.stderr);
    if (result.status !== 0) throw new Error(`LAN HTTPS child exited ${result.status ?? result.error?.message}`);
  } finally {
    rmSync(root, { recursive: true, force: true });
  }
}
