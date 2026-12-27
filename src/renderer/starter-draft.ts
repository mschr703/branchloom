import type { RoleScope } from '../shared/custom-roles';
import { STARTER_KINDS, type StarterKind } from '../shared/starter-pack';

/** What the person chose and rewrote so far. It stays on this device until it was accepted. */
export interface StarterDraft {
  kind: StarterKind;
  goal: string;
  /** Only what differs from the suggestion, by the name of the entry. */ picked: Record<string, boolean>;
  rules: Record<string, string>;
  cards: Record<string, { title?: string; description?: string }>;
  ordered: boolean;
  /** Skills count for everyone in the project. */ forAll: boolean;
  column?: string;
  /** The open game in Roblox Studio. */ game?: string;
  robloxPack?: 'roblox-dev' | 'roblox-game';
}

export const freshDraft = (kind: StarterKind, goal = ''): StarterDraft => ({ kind, goal, picked: {}, rules: {}, cards: {}, ordered: true, forAll: true });

const place = ({ projectId, team }: RoleScope) => 'branchloom.starter-pack.v1:' + [projectId, team?.workspaceId, team?.expectedMemberId].filter(Boolean).join('/');

export function readDraft(scope: RoleScope): StarterDraft | null {
  try {
    const saved = JSON.parse(localStorage.getItem(place(scope)) ?? 'null') as StarterDraft | null;
    return saved && STARTER_KINDS.includes(saved.kind) ? { ...freshDraft(saved.kind), ...saved } : null;
  } catch { return null; }
}
export function keepDraft(scope: RoleScope, draft: StarterDraft | null): void {
  try { if (draft) localStorage.setItem(place(scope), JSON.stringify(draft)); else localStorage.removeItem(place(scope)); } catch { /* It then holds until the window is closed. */ }
}
