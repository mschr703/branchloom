import { execFileSync } from 'node:child_process';
import { expect, it } from 'vitest';

it('loads Forge and the installer tooling with the same patched property-list parser', () => {
  const script = `
    import { createRequire } from 'node:module';
    import '@electron/packager';
    import '@electron/osx-sign';
    import '@electron/universal';
    import 'app-builder-lib';
    import adapter from './scripts/forge-plist.mjs';
    const parser = createRequire(import.meta.url)('plist');
    const xml = adapter.build({ CFBundleName: 'Branchloom' });
    process.stdout.write(parser.parse(xml).CFBundleName);
  `;
  const result = execFileSync(process.execPath, [
    '--import', './scripts/forge-plist.mjs', '--input-type=module', '-e', script,
  ], { encoding: 'utf8' });
  expect(result).toBe('Branchloom');
}, 30_000);
