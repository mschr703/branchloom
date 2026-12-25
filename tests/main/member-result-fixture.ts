import { createHash, randomUUID } from 'node:crypto';
import type { MemberTransferManifest } from '../../src/main/team-member-transfer-store';
import { claimTeamMemberRun, reportTeamMemberRun, reserveTeamMemberRun, setTeamCapabilityGrant } from '../../src/main/team-workspace';
import type { hostedProject } from './agent-context-fixture';

export type Project = Awaited<ReturnType<typeof hostedProject>>;
type Member = Project['owner'];

/** A finished run with its package. What the package holds plays no part on the server. */
export async function handOver(f: Project, member: Member, cardId = f.card, content: string | Buffer = 'package') {
  setTeamCapabilityGrant(f.store.db, f.owner.credential, f.projectId, member.id, 'share_result', true);
  const deviceId = randomUUID(), at = { credential: member.credential, projectId: f.projectId, deviceId };
  const run = reserveTeamMemberRun(f.store, { ...at, cardId, expectedRevision: f.revision(cardId), mutationId: randomUUID() }, new Date(), true).run;
  claimTeamMemberRun(f.store, { ...at, runId: run.id }, true);
  reportTeamMemberRun(f.store, { ...at, runId: run.id, state: 'succeeded', exitCode: 0, changedPaths: ['src/route.ts'] });
  const bundle = typeof content === 'string' ? Buffer.from(content) : content;
  const manifest: MemberTransferManifest = { protocolVersion: 1, transferId: randomUUID(), workspaceId: f.workspaceId, projectId: f.projectId, cardId, runId: run.id, memberId: member.id, deviceId,
    baseCommit: run.baseCommit, headCommit: 'b'.repeat(40), bundleBytes: bundle.length, bundleSha256: createHash('sha256').update(bundle).digest('hex'), changedPaths: ['src/route.ts'], createdAt: new Date().toISOString() };
  return { manifest, bundle, receipt: await f.client(member).uploadMemberResult({ workspaceId: f.workspaceId, manifest, bundle }) };
}
export const of = (f: Project, manifest: MemberTransferManifest, member = f.owner) => ({ ...f.scope(member), transferId: manifest.transferId });
