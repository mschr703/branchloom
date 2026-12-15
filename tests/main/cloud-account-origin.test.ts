import { mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, expect, it, vi } from 'vitest';
import { cloudAccountOrigin, profileForDistribution, resolveCloudAccountOrigin } from '../../src/main/cloud-account-origin';

const load = createRequire(import.meta.url);
const config = load.resolve('../../forge.config.cjs');
const origin = 'https://cloud.example.org:8443';
const development = 'https://dev.example.org';
const resource = 'branchloom-cloud.json';

it('isolates team builds by configured service while leaving the standard app profile intact', () => {
  const parent = tmpdir();
  const standard = join(parent, 'jarvis-studio');
  expect(profileForDistribution(parent, false, origin)).toBe(standard);
  expect(profileForDistribution(parent, true, null)).toBe(standard);
  const local = profileForDistribution(parent, true, origin);
  expect(local).not.toBe(standard);
  expect(local).toBe(profileForDistribution(parent, true, origin));
  expect(local).not.toContain('cloud.example');
  expect(local).not.toBe(profileForDistribution(parent, true, development));
});

function forge(script: string, setting?: string) {
  vi.stubEnv('npm_lifecycle_event', script);
  vi.stubEnv('BRANCHLOOM_BUILD_CLOUD_ORIGIN', setting);
  delete load.cache[config];
  return load(config);
}

afterEach(() => {
  delete load.cache[config];
  vi.unstubAllEnvs();
});

it('pins the selected build to one service and leaves the next standard build unconfigured', async ({ onTestFinished }) => {
  const stage = mkdtempSync(join(tmpdir(), 'bl-cloud-package-'));
  onTestFinished(() => rmSync(stage, { recursive: true, force: true }));
  const app = { isPackaged: true, getAppPath: () => stage };
  vi.stubEnv('BRANCHLOOM_CLOUD_ORIGIN', development);
  writeFileSync(join(stage, 'package.json'), JSON.stringify({name:'sample'}));
  const cloud = forge('package:win:cloud', origin);
  expect(cloud.buildIdentifier).toBe('cloud');
  expect(resolveCloudAccountOrigin(app)).toBeNull();
  await expect(cloud.hooks.packageAfterCopy(cloud, stage, '45', 'linux')).rejects.toThrow('Windows');
  expect(readdirSync(stage)).toEqual(['package.json']);
  await cloud.hooks.packageAfterCopy(cloud, stage, '45', 'win32');
  expect(readdirSync(stage).sort()).toEqual([resource, 'package.json']);
  expect(resolveCloudAccountOrigin(app)).toBe(origin);
  expect(resolveCloudAccountOrigin({ ...app, isPackaged: false })).toBe(development);
  await expect(cloud.hooks.packageAfterCopy(cloud, stage, '45', 'win32')).rejects.toMatchObject({ code: 'EEXIST' });

  for (const script of ['package:win', 'make:win']) {
    const standard = forge(script, origin);
    expect(standard.hooks?.packageAfterCopy).toBeUndefined();
    expect(standard.buildIdentifier).toBeUndefined();
    expect(standard.packagerConfig.ignore.some((rule: RegExp) => rule.test('/' + resource))).toBe(true);
    expect(standard.packagerConfig.ignore.some((rule: RegExp) => rule.test('/out/cloud'))).toBe(true);
  }
});

it('rejects invalid build settings without echoing the supplied value or accepting a development fallback', () => {
  vi.stubEnv('BRANCHLOOM_CLOUD_ORIGIN', development);
  for (const value of [undefined, '', 'http://cloud.example.org', 'https://user:pass@cloud.example.org',
    origin + '/', origin + '/cloud', origin + '?query', origin + '#fragment', origin + ' ' + development,
    'https://' + 'a'.repeat(300)]) {
    expect(cloudAccountOrigin(value)).toBeNull();
    expect(() => forge('package:win:cloud', value)).toThrow(/^BRANCHLOOM_BUILD_CLOUD_ORIGIN must be one canonical HTTPS origin without a trailing slash\.$/);
  }
});

it('ignores a stray origin in a standard package and fails before opening profiles in a damaged team package', async ({ onTestFinished }) => {
  const stage = mkdtempSync(join(tmpdir(), 'bl-cloud-package-'));
  onTestFinished(() => rmSync(stage, { recursive: true, force: true }));
  vi.stubEnv('BRANCHLOOM_CLOUD_ORIGIN', development);
  const app = {isPackaged: true, getAppPath: () => stage};
  writeFileSync(join(stage, 'package.json'), '{}');
  writeFileSync(join(stage, resource), JSON.stringify(origin));
  expect(resolveCloudAccountOrigin(app)).toBeNull();
  rmSync(join(stage, resource));
  const cloud = forge('package:win:cloud', origin);
  await cloud.hooks.packageAfterCopy(cloud,stage,'45','win32');
  rmSync(join(stage, resource));
  expect(() => resolveCloudAccountOrigin(app)).toThrow('unvollständig');
  for (const raw of ['{', JSON.stringify(development), JSON.stringify([origin, development]), JSON.stringify({ origin }),
    JSON.stringify(origin + '/cloud'), JSON.stringify(origin) + ' '.repeat(1024)]) {
    writeFileSync(join(stage, resource), raw);
    expect(() => resolveCloudAccountOrigin(app)).toThrow('unvollständig');
  }
});
