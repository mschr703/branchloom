import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';

it.each(['package', 'make'])('starts the Windows Forge %s command without a worker preload', command => {
  const output = execFileSync(process.execPath, ['scripts/forge-win.mjs', command, '--help'], { encoding: 'utf8' });
  expect(output).toContain(`Usage: electron-forge-${command}`);
}, 30_000);

it('loads Forge and the installer tooling with the same patched property-list parser', () => {
  const script = `
    import { createRequire } from 'node:module';
    import adapter from './scripts/forge-plist.mjs';
    await import('@electron/packager');
    await import('@electron/osx-sign');
    await import('@electron/universal');
    await import('app-builder-lib');
    const parser = createRequire(import.meta.url)('plist');
    const xml = adapter.build({ CFBundleName: 'Branchloom' });
    process.stdout.write(parser.parse(xml).CFBundleName);
  `;
  const result = execFileSync(process.execPath, [
    '--input-type=module', '-e', script,
  ], { encoding: 'utf8' });
  expect(result).toBe('Branchloom');
}, 30_000);
