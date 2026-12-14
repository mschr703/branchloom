import { createHash } from 'node:crypto';

// This is the content of a Git commit object, independent of OS, locale and personal Git configuration.
// Only a project identifier and an empty tree are included. Never commit the contents of a selected folder.
export function emptyTeamCommitBody(projectId: string): string {
  if (!/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(projectId)) {
    throw new Error('Ungültiges Teamprojekt.');
  }
  const identity = 'Branchloom <team@example.invalid> 1704067200 +0000';
  return [
    'tree 4b825dc642cb6eb9a060e54bf8d69288fbee4904',
    'author ' + identity,
    'committer ' + identity,
    '',
    'Start Branchloom project ' + projectId.toLowerCase(),
    '',
  ].join('\n');
}

export function emptyTeamCommit(projectId: string): string {
  const body = emptyTeamCommitBody(projectId);
  return createHash('sha1').update('commit ' + Buffer.byteLength(body) + '\0').update(body).digest('hex');
}
