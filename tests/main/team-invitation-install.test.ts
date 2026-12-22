import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

const read = (file: string) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');
const macro = (name: string) => read('build/installer.nsh').split('!macro ' + name + '\n')[1]!
  .split('!macroend')[0]!.split('\n').map(line => line.trim())
  .filter(line => line && !line.startsWith(';')).join('\n');
const endOfBranch = /\$\{(?:else|endif)\}/i;

it('registers the declared invitation scheme for the current user only when unclaimed, even on silent installs', () => {
  const builder = read('electron-builder.yml');
  expect(builder).toMatch(/^protocols:\n  - name: .+\n    schemes:\n      - branchloom$/m);
  expect(builder).toContain('\n  include: build/installer.nsh\n');

  const install = macro('customInstall').split('${ifNot} ${Silent}')[0]!;
  const checks = [
    'ClearErrors',
    'ReadRegStr $R0 HKCR "branchloom\\shell\\open\\command" ""',
    '${if} ${Errors}',
    'ClearErrors',
    'ReadRegStr $R0 HKCR "branchloom" "URL Protocol"',
    '${if} ${Errors}',
  ].join('\n');
  const guarded = install.split(checks)[1]?.split(endOfBranch)[0];
  expect(guarded).toContain('WriteRegStr HKCU "Software\\Classes\\branchloom" "URL Protocol" ""');
  expect(guarded).toContain('WriteRegStr HKCU "Software\\Classes\\branchloom\\shell\\open\\command" "" \'"$appExe" -- "%1"\'');
});

it('leaves the invitation handler intact on updates and after another application takes over', () => {
  const uninstall = macro('customUnInstall').split('${ifNot} ${isUpdated}')[1]?.split(endOfBranch)[0];
  expect(uninstall).toContain([
    'ReadRegStr $R0 HKCU "Software\\Classes\\branchloom\\shell\\open\\command" ""',
    '${if} $R0 == \'"$INSTDIR\\${APP_EXECUTABLE_FILENAME}" -- "%1"\'',
    'DeleteRegKey HKCU "Software\\Classes\\branchloom"',
  ].join('\n'));
});
