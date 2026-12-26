import type { DescriptionAccess } from '../shared/cloud-private-chat';
import { deviceManagerErrors as errors, deviceManagerFailure, type DeviceManagerScope } from '../shared/device-manager';
import type { Card } from '../shared/types';
import { modelDescription } from './project-board-context';
import { descriptionSearch } from './team-manager-descriptions';
import type { CollaborativeTeamBoard, TeamRemoteClient } from './team-remote-client';

/** Each time. A question opens cards at most twice: those that fit, then those the agent asks for. */
const MAX_OPENED = 5;
/** All supplied texts together. */
const MAX_TEXT = 12_000;
/** What the team client reports when a colleague was faster. */
const TEAM_DATA_CHANGED = 'Team data changed. Reload before retrying.';

type BoardCard = CollaborativeTeamBoard['cards'][number];
const asCard = ({ id, title, planningArea, nextStep }: BoardCard, description = '') =>
  ({ id, title, planningArea, nextStep, description, archivedAt: null }) as Card;

/** The chosen card, what the question names and what the last answer rested on. */
export function cardsToOpen(cards: readonly BoardCard[], question: string, earlier: string, selected: string | undefined, cited: readonly string[]): string[] {
  const named = descriptionSearch(cards.map(card => asCard(card)), question, earlier).select(selected ?? null).chosen.map(card => card.id);
  return [...new Set([...named.slice(0, 3), ...cited, ...named.slice(3)])].slice(0, MAX_OPENED);
}

/** Read with the person's own right. Undefined: this service hands no descriptions over. A refusal says so only while `confirm` still finds the access. */
export async function approvedDescription(remote: Partial<Pick<TeamRemoteClient, 'cardBrief'>>, { workspaceId, projectId, memberId }: DeviceManagerScope,
  card: BoardCard, confirm: () => Promise<unknown>): Promise<string | null | undefined> {
  try {
    return (await remote.cardBrief?.({ workspaceId, projectId, expectedMemberId: memberId, cardId: card.id, expectedRevision: card.revision }))?.description;
  } catch (reason) {
    if (reason instanceof Error && reason.message === TEAM_DATA_CHANGED) throw Error(errors.changed);
    if (deviceManagerFailure(reason).message !== errors.denied) throw reason;
    await confirm();
    return undefined;
  }
}

export interface OpenedRow { card: string; state: string; description?: string }

/** The approved descriptions behind one private answer. They are read for this question only and never kept. */
export class OpenedCards {
  /** Null was kept back, here or by the team service. */
  private readonly texts = new Map<string, string | null>();

  constructor(private readonly cards: readonly BoardCard[], public access: DescriptionAccess,
    /** Undefined: this team service hands no descriptions over. */
    private readonly read: (card: BoardCard) => Promise<string | null | undefined>) {}

  has(id: string) { return this.texts.has(id); }
  /** Descriptions that the agent could really read. */
  get count() { return [...this.texts.values()].filter(Boolean).length; }

  /** True if the agent now knows more than before, even if only that nothing can be opened. */
  async open(ids: readonly string[]): Promise<boolean> {
    if (this.access !== 'included') return false;
    const wanted = this.cards.filter(card => ids.includes(card.id) && !this.texts.has(card.id))
      .sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id)).slice(0, MAX_OPENED);
    const read = await Promise.all(wanted.map(async card => [card.id, await this.read(card)] as const));
    for (const [id, text] of read) {
      if (text === undefined) { this.access = 'service'; this.texts.clear(); return true; }
      this.texts.set(id, text && modelDescription(text));
    }
    return wanted.length > 0;
  }

  /** Long texts shrink to the passages around the asked words. `names` pairs the ID that the agent knows with the card. */
  rows(names: Iterable<readonly [string, string]>, question: string, earlier: string): OpenedRow[] {
    const cards = this.cards.map(card => asCard(card, this.texts.get(card.id) ?? ''));
    const supplied = descriptionSearch(cards, question, earlier).describe(cards.filter(card => this.texts.has(card.id)), MAX_TEXT);
    return [...names].flatMap(([card, cardId]) => {
      const text = supplied.get(cardId);
      if (!text) return [];
      if (this.texts.get(cardId) === null) return [{ card, state: 'withheld' }];
      return [{ card, state: text.descriptionState, ...(text.description && { description: text.description }) }];
    });
  }
}
