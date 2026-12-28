import type { ReactNode } from 'react';
import type { QuestionTeam } from '../../shared/card-questions';
import type { MemberStartRequest, StartPartChoice } from '../../shared/start-package';
import type { AgentPreset } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { failureText } from '../failure-text';
import { memberRunReport } from '../member-run-report';
import { cardQuestionText } from './card-questions-language';
import { startPhrases } from './card-start-language';
import { useStartPreview } from './CardStartPreview';
import { MissingCodeNote, type TeamCode } from './MissingPredecessorCode';
import { CardQuestionNotes, useCardQuestions, useStartQuestions } from './StartQuestions';

/** The start itself, for whoever lets the manager ask before it. */
export interface AskedStart {
  card: { id: string; projectId: string; title: string; team: QuestionTeam };
  /** The one that would start. */
  agent?: AgentPreset;
  /** No agent works on the card, and one could begin here. */
  active: boolean;
  /** Something else still holds the start back. */
  locked: boolean;
  start: (leaveOut?: StartPartChoice[], expectedRules?: string) => void;
  /** Somebody pressed start in the chat, and the question is here. */
  came?: () => void;
}
const nobody = { id: '', projectId: '', title: '' };
const staysHere = (language: LanguagePreference) => cardQuestionText.text(language, 'Das bleibt auf diesem Gerät. Nur dein Agent bekommt es.');

/** What the own agent was told before it began, for the time when the form above is away. */
export function SettledQuestions({ card, revision, language }: { card: AskedStart['card']; revision: string; language: LanguagePreference }) {
  return <CardQuestionNotes view={useCardQuestions(card, revision)} locked note={staysHere(language)} />;
}

/** What the agent of this device gets with a team card, right before the button that starts it.
 * An older team server may give us the brief alone. */
export function TeamCardStart({ request, revision, language, disabled, agreement, fallback, note = '', code, asked, children }: {
  request: MemberStartRequest | null; revision: string; language: LanguagePreference; disabled: boolean;
  /** Belongs to a team agreement, which counts in the version of the start. */
  agreement: boolean; fallback: string; note?: string; code: TeamCode; asked?: AskedStart;
  children: (start: { blocked: boolean; press: () => void }) => ReactNode;
}) {
  const read = typeof window.studio.previewTeamMemberStart === 'function' ? (input: MemberStartRequest) => window.studio.previewTeamMemberStart(input) : undefined;
  const questions = useCardQuestions(asked?.card ?? null, revision);
  const { request: start, blocked, reset, view, missing } = useStartPreview(request, JSON.stringify([revision, questions.questions]), disabled,
    { read, message: (error) => memberRunReport(language, failureText(error)) });
  const before = useStartQuestions({ ...(asked?.card ?? nobody), description: '' }, questions, { active: asked?.active === true, said: false, agent: asked?.agent, came: asked?.came, start: () => { if (asked?.locked || blocked) return; reset(); asked?.start(start?.leaveOut, start?.expectedRules); } });
  const known = code.here ? missing : missing.filter(({ reason }) => reason !== 'unknown');
  return <>
    {!before.waits && <CardQuestionNotes view={questions} locked={!asked?.active} note={staysHere(language)} />}
    {view ?? <p className="remote-card-receives">{[fallback, note].filter(Boolean).join(' ')}</p>}
    {!view && request && <p className="field-help">{startPhrases.text(language, 'Ohne vollständige Vorschau lässt sich nicht prüfen, welche Regeln der Agent erhält.')}</p>}
    {view && note && <p className="field-help">{note}</p>}
    {view && agreement && <p className="field-help">{startPhrases.text(language, 'Die Team-Absprache kommt beim Start dazu.')}</p>}
    {known.length > 0 && <MissingCodeNote missing={known} team={code} />}
    {before.block(blocked || asked?.locked === true) ?? children({ blocked, press: () => { if (!before.holds()) { reset(); asked?.start(start?.leaveOut, start?.expectedRules); } } })}
    {before.hint && !blocked && !asked?.locked && <p className="field-help">{before.hint}</p>}
  </>;
}
