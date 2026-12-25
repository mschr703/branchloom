/**
 * Single entry point for Node applications embedding the team coordinator.
 * Increment the major version before changing an existing call contract.
 * Importing this module never opens a database or starts an HTTP listener.
 */
export const COORDINATOR_API_VERSION = 1;

export { default as DatabaseSync } from 'better-sqlite3';
export { StudioStore } from './store';
export { TeamCoordinatorHttp } from './team-coordinator-http';
export { bootstrapHostedWorkspace, claimHostedTeamInvite } from './team-hosted-accounts';
export { addTeamProject, claimTeamMemberInvite, setTeamProjectAccess, teamMemberHasProjectCapability } from './team-workspace';
export { setTeamMemberCodeAccess } from './team-code-access';
export { assertHostedOwnerSecret } from './team-hosted-owner-secret';
export { markCardReferences } from './card-reference';
export { shareProjectLabels } from './project-labels';
export { checkedSharedPlan, libraryLimit as teamTemplateLimit } from '../shared/team-workflow-plan';
export { whiteboardLevelsFit } from '../shared/whiteboard-levels';
