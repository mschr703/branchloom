import { readFileSync } from 'node:fs';
import { expect, it } from 'vitest';

// A Windows checkout has CRLF line endings.
const read = (file: string) => readFileSync(file, 'utf8').replace(/\r\n/g, '\n');

it('uninstalls exactly what the installed app registers for reminders', () => {
  const app = read('src/main/background-reminder-app.ts');
  const uninstall = read('build/installer.nsh').split('!macro customUnInstall')[1]!;
  const activator = /INSTALLED = \{ id: '([^']+)', activator: '(\{[0-9A-F-]{36}\})' \}/.exec(app)!;
  expect(read('electron-builder.yml')).toContain(`appId: ${activator[1]}\n`);
  expect(uninstall).toContain(`Software\\Classes\\CLSID\\${activator[2]}`);
  expect(app).toContain("installed ? 'Branchloom Reminders' :");
  expect(uninstall).toContain('/Delete /TN "Branchloom Reminders - $R0" /F');
  expect(uninstall).toMatch(/\$\{ifNot\} \$\{isUpdated\}/);
});
