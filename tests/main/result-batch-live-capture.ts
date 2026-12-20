import { strict as assert } from 'node:assert';
import { readFileSync, realpathSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { app, nativeImage } from 'electron';
import { captureJointPage } from '../../src/main/team-joint-project-capture';
import { livePicture, livePng } from '../../src/main/team-live-image';

// This helper is compiled into the opt-in test's temporary directory. It receives no team connection.
const root = realpathSync.native(join(__dirname, '../../..'));
assert.equal(dirname(root), realpathSync.native(tmpdir()));
assert.match(basename(root), /^bl-live-batch-[a-zA-Z0-9]{6}$/);
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});

async function capture(viewport: 'desktop' | 'mobile') {
  const files = new Map([
    ['index.html', { mime: 'text/html; charset=utf-8', bytes: readFileSync(join(root, 'index.html')) }],
    ['style.css', { mime: 'text/css; charset=utf-8', bytes: readFileSync(join(root, 'style.css')) }],
  ]);
  const frame = await captureJointPage(files, 'index.html', viewport, false);
  if (frame.kind !== 'image' || frame.incomplete) throw Error('Incomplete offline capture.');
  const image = nativeImage.createFromDataURL(frame.image);
  assert.equal(image.getSize().width, viewport === 'desktop' ? 1280 : 390);
  const picture = livePicture(image.toPNG());
  const restored = nativeImage.createFromDataURL(livePng(picture));
  assert.ok(!restored.isEmpty());
  assert.ok(restored.toBitmap().length > 0);
  return picture;
}

app.whenReady().then(async () => {
  const desktop = await capture('desktop');
  const mobile = await capture('mobile');
  writeFileSync(join(root, 'frames.json'), JSON.stringify({ desktop, mobile }), { flag: 'wx' });
  app.exit(0);
}).catch(error => { console.error(error); app.exit(1); });
