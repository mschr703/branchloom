import { join } from 'node:path';
import { expect, it } from 'vitest';
import { requestedTestProfile, testProfileDirectory } from '../../src/main/test-profile';

const start = (...options: string[]) => ['Branchloom.exe', ...options];

it('leaves an ordinary start on the usual profile', () => {
  expect(requestedTestProfile(start())).toBeNull();
  expect(requestedTestProfile(start('--', 'branchloom://join'))).toBeNull();
  // The path of the program itself is not an option.
  expect(requestedTestProfile(['--test-profile=pc'])).toBeNull();
});

it('reads the name of the test profile and gives every name its own folder', () => {
  expect(requestedTestProfile(start('--test-profile=laptop'))).toBe('laptop');
  expect(requestedTestProfile(start('--other', '--test-profile=pc-2'))).toBe('pc-2');
  const parent = join('some', 'place');
  expect(testProfileDirectory(parent, 'laptop')).not.toBe(testProfileDirectory(parent, 'pc-2'));
  expect(testProfileDirectory(parent, 'laptop')).not.toContain('jarvis-studio');
});

it.each([
  ['no name', ['--test-profile=']], ['a space instead of the equals sign', ['--test-profile', 'laptop']],
  ['capitals', ['--Test-Profile=laptop']], ['a misspelled option', ['--testprofile=laptop']],
  ['the German spelling', ['--test-profil=laptop']], ['one dash', ['-test-profile=laptop']],
  ['a slash', ['/test-profile=laptop']], ['two names', ['--test-profile=laptop', '--test-profile=pc']],
  ['a folder', ['--test-profile=../jarvis-studio']], ['a Windows path', ['--test-profile=C:\\data']],
  ['a dot', ['--test-profile=..']], ['a trailing dash', ['--test-profile=pc-']], ['a long name', ['--test-profile=' + 'a'.repeat(33)]],
])('stops instead of opening the usual profile: %s', (_reason, options) => {
  expect(() => requestedTestProfile(start(...options))).toThrow('--test-profile=laptop');
});
