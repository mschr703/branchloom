import type { MemberContentBlocker, MemberContentBlockerCategory } from './team-member-content-scan';

const MAX_NAMED = 3;
/** The first one that applies is said. What could give something away comes first, what is only not possible yet comes last. */
const reasons: [MemberContentBlockerCategory, string][] = [
  ['credential', 'These files seem to contain credentials, so the result cannot be sent: '],
  ['sensitive-path', 'These file names point to credentials, so the result cannot be sent: '],
  ['symlink', 'Links to other files cannot be sent: '],
  ['submodule', 'Git submodules cannot be sent: '],
  ['lfs-pointer', 'Files from Git LFS cannot be sent yet: '],
  ['program', 'Programs cannot be sent: '],
  ['binary', 'Text, images, sounds and models can be sent. These files are something else: '],
  ['large-asset', 'Images, sounds and models can have up to 10 MB each. These are larger: '],
  ['oversize', 'Files other than images, sounds and models can have up to 512 KB each. These are larger: '],
];

/** Why a result stays on this device, with the files that hold it back. The names are relative and already checked by the scan. */
export function contentRefusal(blockers: readonly MemberContentBlocker[]): Error {
  if (blockers.some(({ category }) => category === 'unsafe-path')) return new Error('The result contains an unsafe or oversized path.');
  for (const [category, reason] of reasons) {
    const files = [...new Set(blockers.filter(blocker => blocker.category === category).map(({ path }) => path))];
    if (files.length) return new Error(`${reason}${files.slice(0, MAX_NAMED).join(', ')}${files.length > MAX_NAMED ? ` (+${files.length - MAX_NAMED})` : ''}`);
  }
  return new Error('The result cannot be checked completely before sending. Up to 250 changed files, 25 MB and 30 commits are possible.');
}
