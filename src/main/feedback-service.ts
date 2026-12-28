import { randomUUID } from 'node:crypto';
import type { CardFeedbackPicture, CardFeedbackScope, FeedbackCall, FeedbackCardsInput, FeedbackCardsResult, FeedbackCreated, FeedbackDraft, FeedbackRound, FeedbackScope,
  FeedbackView, FeedbackVoice } from '../shared/feedback-round';
import { FEEDBACK_PNG_BYTES, FEEDBACK_TEXT, FEEDBACK_TITLE, MAX_FEEDBACK_CARDS, shortTitle, wordsAround } from '../shared/feedback-round';
import { CARD_DETAILS_PROTECTED, checkedCardDetails } from '../shared/new-card';
import { canAdvise } from './advice-call';
import { cardPictureBytes, cardPictures, givePictures, removeCardPicture, sweepCardPictures, type GivenPicture } from './card-feedback';
import { studioImport, type DeviceExtensions } from './extensions';
import { askForCards, cloudBoard, ownBoard, sortedRound } from './feedback-cards';
import { foundErrors, joinErrors, studioShot, withErrors, withoutErrors } from './feedback-errors';
import { FeedbackRecorder, type RoundParts, type RoundWindows } from './feedback-recorder';
import { FeedbackRounds, type SavedRound, type Shot } from './feedback-rounds';
import { withModelCalls } from './model-calls';
import type { RobloxStudio } from './roblox-studio';
import type { StudioStore } from './store';
import { readErrors } from './studio-errors';
import { withheldCardDescription } from './team-card-brief';
import { refused } from './team-chat-manager';
import type { TeamRemoteClient } from './team-remote-client';
import type { PlannerExecutor } from './workflow-planner';

export interface FeedbackServiceParts {
  store: StudioStore;
  extensions: Pick<DeviceExtensions, 'studioGame'>;
  remote: Pick<TeamRemoteClient, 'board' | 'teamIdeas' | 'createCard'>;
  studio: Pick<RobloxStudio, 'playTest'>;
  windows(recorder: () => FeedbackRecorder, rounds: FeedbackRounds): RoundWindows;
  hear(sound: Uint8Array, voice: FeedbackVoice): Promise<string>;
  prepare(voice: FeedbackVoice): void;
  keys: RoundParts['keys'];
  /** A small copy for the agent. */
  shrink(path: string): Pick<Shot, 'bytes' | 'type'>;
  /** Validate and re-encode a picture explicitly selected by the person. */
  readPng(bytes: Buffer): Shot;
  /** The app shows this state again. */ changed(): void;
  /** The person is back in the app. */ show(): void;
  boardChanged(projectId: string): void;
  execute?: PlannerExecutor;
}
type Creating = { columnId: string; cards: { draft: FeedbackDraft; mutationId: string; cardId?: string }[] };

const same = (one: FeedbackScope, other: FeedbackScope) => one.projectId === other.projectId && one.team?.workspaceId === other.team?.workspaceId
  && one.team?.expectedMemberId === other.team?.expectedMemberId;
const UUID = /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/i;

/** The feedback round from its start to the cards. */
export class FeedbackService {
  readonly rounds: FeedbackRounds;
  readonly recorder: FeedbackRecorder;
  /** Questions on their way. Whoever sorts without the agent in the meantime does not get its late answer. */
  private readonly asking = new Map<string, symbol>();
  private readonly failures = new Map<string, string>();
  private readonly creating = new Set<string>();

  constructor(private readonly parts: FeedbackServiceParts) {
    this.rounds = new FeedbackRounds(parts.store);
    this.rounds.recover();
    sweepCardPictures(parts.store);
    this.recorder = new FeedbackRecorder({ rounds: this.rounds, windows: parts.windows(() => this.recorder, this.rounds), hear: parts.hear, prepare: parts.prepare, keys: parts.keys,
      changed: parts.changed, over: parts.show, ended: id => {
        const { readerId, language } = this.rounds.get(id);
        void this.ask(id, readerId, language);
      } });
  }

  private checked(scope: FeedbackScope): FeedbackScope {
    const { projectId, team } = scope ?? {};
    if (typeof projectId !== 'string' || !UUID.test(projectId) || team !== undefined && (!UUID.test(team?.workspaceId) || !UUID.test(team?.expectedMemberId))) throw new Error('Dieses Projekt gibt es nicht.');
    if (!team) this.parts.store.project(projectId);
    return { projectId, ...(team && { team: { workspaceId: team.workspaceId, expectedMemberId: team.expectedMemberId } }) };
  }

  view(input: FeedbackScope): FeedbackView {
    const scope = this.checked(input), saved = this.rounds.find(scope), live = this.recorder.current();
    const readers = this.parts.store.agents().filter(canAdvise).map(({ id, name, kind, model }) => ({ id, name, kind, model }));
    const game = this.parts.extensions.studioGame(scope)?.name;
    const usual = this.parts.store.workflowAgentSettings().agentId, known = (id: string | null | undefined) => readers.some(reader => reader.id === id) ? id! : null;
    return { round: saved && this.shown(saved), elsewhere: live && !same(live.scope, scope) ? live.scope.projectId : null, readers,
      readerId: known(saved?.readerId) ?? known(usual) ?? readers[0]?.id ?? null, ...(game && { studio: game }) };
  }

  private shown({ scope, ended, readerId: _, language: __, plan, errors, ...saved }: SavedRound): FeedbackRound {
    const live = this.recorder.current(), own = live?.id === saved.id ? live : null, failure = this.failures.get(saved.id);
    const created = this.rounds.creating<Creating>(saved.id)?.cards.flatMap(({ draft, cardId }) => cardId ? [{ key: draft.key, cardId, title: draft.title }] : []);
    return { ...saved, projectId: scope.projectId, workspaceId: scope.team?.workspaceId ?? null, state: own ? own.state : ended ? 'ended' : 'finishing', spokenMs: own?.spokenMs ?? saved.spokenMs,
      since: own?.since ?? null, ...(own?.problem && { problem: own.problem }), asking: this.asking.has(saved.id), ...(failure && { failure }),
      ...(plan && { plan: created ? { ...plan, created } : plan }), ...(errors && { studio: { place: errors.place, more: errors.more, ...(errors.noPicture && { noPicture: errors.noPicture }),
        only: !plan?.written && !saved.pieces.length && !saved.waiting && saved.pictures.every(({ id }) => errors.pictures.includes(id)) } }) };
  }

  async handle(call: FeedbackCall): Promise<FeedbackView> {
    const scope = this.checked(call), { recorder } = this;
    if (call.action === 'start') {
      const { voice, look, language, keys, readerId } = call;
      recorder.start(scope, { voice, look, language, keys: Array.isArray(keys) ? keys.slice(0, 2) : [], readerId });
    } else if (call.action === 'write') this.write(scope, call);
    else if (call.action === 'errors') {
      const notice = await this.collect(scope, call.language);
      return { ...this.view(scope), ...(notice && { notice }) };
    }
    else if (call.action === 'ask') {
      if (this.own(scope, call.roundId).plan?.written) throw new Error('Diese Feedback-Runde hat sich geändert.');
      void this.ask(call.roundId, call.readerId, call.language);
    }
    else if (call.action === 'discard') { this.own(scope, call.roundId); this.end(call.roundId); recorder.discard(call.roundId); }
    else if (call.action !== 'read') {
      const live = recorder.current();
      if (!live || !same(live.scope, scope)) throw new Error('Hier läuft keine Feedback-Runde.');
      if (call.action === 'finish') await recorder.finish(); else if (call.action === 'photo') await recorder.photo(); else recorder[call.action]();
    }
    return this.view(scope);
  }

  /** Save a draft for review. The normal card creation step still checks the chosen column and team rules. */
  private write(scope: FeedbackScope, { language, text, png }: Extract<FeedbackCall, { action: 'write' }>): void {
    if (this.recorder.current()) throw new Error('Es läuft schon eine Feedback-Runde.');
    if (typeof text !== 'string' || text.length > FEEDBACK_TEXT || !text.trim() && !png) throw new Error('Schreibe einen kurzen Text oder wähle ein Bild.');
    let shot: Shot | undefined;
    if (png !== undefined) {
      try {
        if (!(png instanceof Uint8Array) || png.byteLength < 33 || png.byteLength > FEEDBACK_PNG_BYTES) throw new Error();
        shot = this.parts.readPng(Buffer.from(png));
      } catch { throw new Error('Wähle ein PNG bis 4 MiB mit höchstens 4096 Pixeln pro Seite.'); }
    }
    const { rounds } = this, id = rounds.begin(scope, { readerId: null, language });
    try {
      const description = text.trim(), title = shortTitle(description.replace(/\s+/gu, ' '));
      const pictures = shot ? [rounds.addPicture(id, 0, shot)] : [];
      rounds.plan(id, { ...sortedRound({ pieces: [], pictures: [], language }), written: true,
        drafts: [{ key: 'W1', title, description, pictures, pieces: [] }] });
      rounds.end(id);
    } catch (reason) { rounds.discard(id); throw reason; }
    this.parts.changed();
  }

  private own(scope: FeedbackScope, roundId: string): SavedRound {
    const round = this.rounds.find(scope);
    if (!round || round.id !== roundId) throw new Error('Diese Feedback-Runde gibt es nicht mehr.');
    return round;
  }

  /** The round of this place, when nothing works on it. */
  private resting(scope: FeedbackScope): SavedRound | null {
    const round = this.rounds.find(scope);
    if (round && (!round.ended || round.waiting || this.asking.has(round.id))) throw new Error('Die Feedback-Runde läuft noch.');
    if (round && (this.creating.has(round.id) || this.rounds.creating(round.id))) throw new Error('Aus dieser Feedback-Runde entstehen gerade Karten.');
    return round;
  }

  /** Errors of the test game become drafts. Only a click of the person gets here, because Studio takes a picture for it. */
  private async collect(scope: FeedbackScope, language: string): Promise<FeedbackView['notice']> {
    const { store, studio, remote, changed } = this.parts, { rounds } = this, { projectId, team } = scope;
    this.resting(scope);
    const check = studioImport(this.parts.extensions, scope);
    const test = await studio.playTest(projectId, check);
    check();
    const errors = readErrors(test.output);
    if (!errors.length) return 'no-errors';
    const board = team ? await remote.board({ ...team, projectId, cards: 'all' }) : store.snapshot(projectId);
    check();
    // Meanwhile somebody may have gone on with the round.
    const round = this.resting(scope), fresh = errors.filter(({ key }) => !round?.errors?.known.includes(key));
    if (!fresh.length) return 'no-new-errors';
    const id = round?.id ?? rounds.begin(scope, { readerId: null, language }), shot = studioShot(test.picture);
    try {
      if (!round) rounds.end(id);
      const found = foundErrors(fresh, test, board, shot && rounds.addPicture(id, round?.spokenMs ?? 0, shot), language, round?.errors?.known.length);
      rounds.saveErrors(id, joinErrors(round?.errors, found));
      // A round that no agent could read yet gets them together with its words.
      const plan = round ? round.plan : sortedRound({ pieces: [], pictures: [], language });
      if (plan) rounds.plan(id, withErrors(plan, found));
    } catch (reason) { if (!round) rounds.discard(id); throw reason; }
    changed();
  }

  private end(id: string): void { this.asking.delete(id); this.failures.delete(id); }

  /** Makes drafts of the round. Without an agent they are only sorted by time. */
  async ask(id: string, readerId: string | null, language: string): Promise<void> {
    const { store, execute, changed } = this.parts, saved = this.rounds.get(id), round = { ...withoutErrors(saved), language };
    if (!round.ended || round.waiting) throw new Error('Die Feedback-Runde läuft noch.');
    if (this.rounds.creating(id)) throw new Error('Aus dieser Feedback-Runde entstehen gerade Karten.');
    this.end(id);
    if (readerId === null) { this.rounds.plan(id, withErrors(sortedRound(round), saved.errors)); changed(); return; }
    const token = Symbol(id);
    this.asking.set(id, token);
    changed();
    try {
      const agent = store.agent(readerId), settings = store.workflowAgentSettings(), usual = settings.agentId === readerId;
      const { team, projectId } = round.scope;
      const project = team ? await cloudBoard(this.parts.remote, round.scope, round) : ownBoard(store, projectId, round);
      const pictures = this.rounds.pictures(id).filter(({ id: picture }) => round.pictures.some(item => item.id === picture)).map(({ id: picture, path }) => ({ id: picture, ...this.parts.shrink(path) }));
      const plan = await withModelCalls(store.db, 'feedbackRound', projectId, () =>
        askForCards({ round, project, agent, settings: { model: usual ? settings.model : null, effort: usual ? settings.effort : null }, pictures }, execute));
      if (this.asking.get(id) === token) this.rounds.plan(id, withErrors(plan, saved.errors));
    } catch (reason) { if (this.asking.get(id) === token) this.failures.set(id, reason instanceof Error ? reason.message : String(reason)); }
    finally {
      if (this.asking.get(id) === token) this.asking.delete(id);
      changed();
    }
  }

  private drafts(round: SavedRound, input: unknown): FeedbackDraft[] {
    if (!Array.isArray(input) || !input.length || input.length > MAX_FEEDBACK_CARDS) throw new Error('Wähle mindestens eine Karte aus.');
    const pieces = new Set(round.pieces.map(({ id }) => id)), pictures = new Set(round.pictures.map(({ id }) => id));
    return (input as FeedbackDraft[]).map(draft => {
      const title = typeof draft?.title === 'string' ? draft.title.trim() : '', description = typeof draft?.description === 'string' ? draft.description.trim() : '';
      if (!title || title.length > FEEDBACK_TITLE || /[\x00-\x1f\x7f]/.test(title)) throw new Error('Jede Karte braucht einen kurzen Titel.');
      if (![draft.pieces, draft.pictures].every(Array.isArray) || !draft.pieces.every(id => pieces.has(id)) || !draft.pictures.every(id => pictures.has(id))) throw new Error('Diese Feedback-Runde hat sich geändert.');
      // The team server refuses it anyway, but only after the first cards are there.
      if (round.scope.team) { checkedCardDetails({ description, priority: 'none' }); if (withheldCardDescription(description)) throw new Error(CARD_DETAILS_PROTECTED); }
      return { key: String(draft.key), title, description, pieces: draft.pieces, pictures: [...new Set(draft.pictures)] };
    });
  }

  /** Only a click of the person gets here. No agent starts by itself. */
  async create(input: FeedbackCardsInput): Promise<FeedbackCardsResult> {
    const scope = this.checked(input), round = this.own(scope, input.roundId);
    if (!round.ended || this.creating.has(round.id)) throw new Error('Die Feedback-Runde läuft noch.');
    const saved = new Map(this.rounds.pictures(round.id).map(picture => [picture.id, picture]));
    const given = (draft: FeedbackDraft): GivenPicture[] => draft.pictures.flatMap(id => {
      const picture = saved.get(id);
      return picture ? [{ path: picture.path, marked: picture.marked, takenAt: picture.takenAt, said: wordsAround(picture.at, round.pieces.filter(piece => draft.pieces.includes(piece.id))) }] : [];
    });
    this.creating.add(round.id);
    this.end(round.id);
    try {
      const result = scope.team ? await this.createInCloud(round, input, given) : this.createHere(round, input, given);
      if (!result.failure) this.rounds.discard(round.id);
      return result;
    } finally { this.creating.delete(round.id); this.parts.changed(); }
  }

  private createHere(round: SavedRound, input: FeedbackCardsInput, given: (draft: FeedbackDraft) => GivenPicture[]): FeedbackCardsResult {
    const { store } = this.parts, { projectId } = round.scope;
    let cards: FeedbackCreated[];
    try {
      cards = store.db.transaction(() => this.drafts(round, input.drafts).map(draft => {
        const { id, title } = store.createCard({ projectId, columnId: input.columnId, title: draft.title, description: draft.description });
        givePictures(store, { cardId: id }, given(draft));
        return { key: draft.key, cardId: id, title };
      }))();
    } catch (reason) { sweepCardPictures(store); throw reason; }
    this.parts.boardChanged(projectId);
    return { cards };
  }

  /** Every card has its own command that is saved before it is sent. So nothing is created twice when the connection breaks. */
  private async createInCloud(round: SavedRound, input: FeedbackCardsInput, given: (draft: FeedbackDraft) => GivenPicture[]): Promise<FeedbackCardsResult> {
    const { store, remote } = this.parts, { projectId, team } = round.scope, workspaceId = team!.workspaceId;
    const work: Creating = this.rounds.creating<Creating>(round.id) ?? { columnId: input.columnId, cards: this.drafts(round, input.drafts).map(draft => ({ draft, mutationId: randomUUID() })) };
    this.rounds.saveCreating(round.id, work);
    let failure: string | undefined;
    try {
      for (const card of work.cards) {
        if (card.cardId) continue;
        const { cardId } = await remote.createCard({ workspaceId, projectId, expectedMemberId: team!.expectedMemberId, columnId: work.columnId, title: card.draft.title, mutationId: card.mutationId, manualOnly: true,
          details: { description: card.draft.description, priority: 'none' } }, false);
        const place = { cardId, workspaceId };
        if (!cardPictures(store, place).length) givePictures(store, place, given(card.draft));
        card.cardId = cardId;
        this.rounds.saveCreating(round.id, work);
      }
    } catch (reason) {
      failure = reason instanceof Error ? reason.message : String(reason);
      // The server does not want this card as it is. Then the person can change what is left. After any other failure the same command goes again.
      if (refused(reason)) {
        const open = work.cards.filter(({ cardId }) => !cardId).map(({ draft }) => draft);
        this.rounds.plan(round.id, { ...(round.plan ?? sortedRound(round)), drafts: open });
        if (round.errors) this.rounds.saveErrors(round.id, { ...round.errors, drafts: round.errors.drafts.filter(({ key }) => open.some(draft => draft.key === key)) });
        this.rounds.saveCreating(round.id, null);
      }
    }
    return { cards: work.cards.flatMap(({ draft, cardId }) => cardId ? [{ key: draft.key, cardId, title: draft.title }] : []), ...(failure && { failure }) };
  }

  picture(input: { roundId: string; pictureId: string } | (CardFeedbackScope & { pictureId: string })): Uint8Array {
    return 'roundId' in input ? this.rounds.pictureBytes(input.roundId, input.pictureId) : cardPictureBytes(this.parts.store, input, input.pictureId);
  }
  cardPictures(input: CardFeedbackScope): CardFeedbackPicture[] { return cardPictures(this.parts.store, input); }
  removeCardPicture(input: CardFeedbackScope & { pictureId: string }): CardFeedbackPicture[] {
    removeCardPicture(this.parts.store, input, input.pictureId);
    return this.cardPictures(input);
  }
}
