import { describe, expect, it } from 'vitest';
import { requireCompleteGitPaths } from '../../src/main/git-long-paths';

const status = ['status', '--porcelain=v1', '-z', '--untracked-files=all'];

// The warnings are the words of Git 2.52 for a folder this Windows account may not open.
describe.runIf(process.platform === 'win32')('a folder that Git cannot read', () => {
  it('is named, so that nobody has to look for it', () => {
    expect(() => requireCompleteGitPaths(status, "warning: could not open directory 'tmp/first run/': Permission denied\n"))
      .toThrow('Git kann den Ordner „tmp/first run“ nicht lesen. Prüfe seine Zugriffsrechte und die Länge des Pfads.');
  });

  it('is named when a file from Git in it looks deleted, and the first one stands for all', () => {
    expect(() => requireCompleteGitPaths(['diff', 'HEAD'], "warning: in the working copy of 'a.txt', LF will be replaced by CRLF the next time Git touches it\n"
      + "warning: could not open directory 'src/it's mine/': No such file or directory\nwarning: could not open directory 'other/': Permission denied\n"))
      .toThrow('Git kann den Ordner „src/it\'s mine“ nicht lesen.');
  });

  it('stays unnamed when Git names none, and still stops', () => {
    expect(() => requireCompleteGitPaths(status, 'warning: something was left out\n')).toThrow('Git konnte nicht alle Dateien lesen.');
    expect(() => requireCompleteGitPaths(['diff', 'HEAD'], "warning: in the working copy of 'a.txt', LF will be replaced by CRLF the next time Git touches it\n")).not.toThrow();
  });
});
