import type { ReactNode } from 'react';
import type { QuestionTeam } from '../../shared/card-questions';
import { MEMBER_CODE_REQUIRED, type MemberStartRequest, type StartPartChoice } from '../../shared/start-package';
import type { AgentPreset } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { failureText } from '../failure-text';
import { memberRunReport } from '../member-run-report';
import { questionStartKey } from '../start-asker';
import { cardQuestionText } from './card-questions-language';
import { startPhrases, useStartPreviewText } from './card-start-language';
import { teamRunText } from './team-run-phrases-language';
import { useStartPreview } from './CardStartPreview';
import { TeamReplayStart } from './TeamReplayStart';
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
  start: (leaveOut?: StartPartChoice[], expectedRules?: string, expectedMemberTask?: string, replayRunId?: string, replayOnly?: true) => void;
  /** Somebody pressed start in the chat, and the question is here. */
  came?: () => void;
}
const nobody = { id: '', projectId: '', title: '' };
const staysHere = (language: LanguagePreference) => cardQuestionText.text(language, 'Das bleibt auf diesem Gerät. Nur dein Agent bekommt es.');

/** What the own agent was told before it began, for the time when the form above is away. */
export function SettledQuestions({ card, revision, language }: { card: AskedStart['card']; revision: string; language: LanguagePreference }) {
  return <CardQuestionNotes view={useCardQuestions(card, revision)} locked note={staysHere(language)} />;
}

export interface TeamCardStartProps {
  request: MemberStartRequest | null; revision: string; language: LanguagePreference; disabled: boolean;
  /** Belongs to a team agreement, which counts in the version of the start. */
  agreement: boolean; fallback: string; note?: string; code: TeamCode; asked?: AskedStart;
  children: (start: { blocked: boolean; decisionLabel?: string; press: () => void }) => ReactNode;
  replay?: { runId: string; cancel: () => void };
}

/** A comparison requires its own consent. A reply to an earlier question cannot start it. */
export function TeamCardStart(props: TeamCardStartProps) {
  if (props.replay || props.request?.replayRunId)
    return <TeamReplayStart key={JSON.stringify([props.replay?.runId, props.request, props.revision])} {...props} />;
  return <RegularStart {...props} />;
}

/** What the agent of this device gets with a team card, right before the button that starts it.
 * An older team server may give us the brief alone. */
function RegularStart({ request, revision, language, disabled, agreement, fallback, note = '', code, asked, children }: TeamCardStartProps) {
  const read = typeof window.studio.previewTeamMemberStart === 'function' ? (input: MemberStartRequest) => window.studio.previewTeamMemberStart(input) : undefined;
  const questions = useCardQuestions(asked?.card ?? null, revision);
  const t = useStartPreviewText();
  const { request: start, blocked: pending, memberCodeBlocked, memberApartTask, refresh, reset, view, missing } = useStartPreview(request,
    { revision, questions: questions.questions }, disabled, { read, message: (error) => memberRunReport(language, failureText(error)) });
  const blocked = pending || !!(memberApartTask && (agreement || !asked || !missing.length));
  const launch = (decision?: string) => {
    // An earlier question or a message in chat cannot consent to a newly missing file.
    if (asked?.locked || blocked || decision !== memberApartTask) return;
    reset();
    const stamp = memberApartTask ?? start?.expectedMemberTask;
    if (stamp) asked?.start(start?.leaveOut, start?.expectedRules, stamp);
    else asked?.start(start?.leaveOut, start?.expectedRules);
  };
  // A question can outlive a change of profile, model, selection or team evidence.
  // The answers themselves may change. No return from a question consents to missing files.
  const context = JSON.stringify([revision, agreement, missing, memberApartTask]);
  const before = useStartQuestions<{ choice: string; context?: string }>({ ...(asked?.card ?? nobody), description: '' }, questions, {
    active: asked?.active === true, said: false, agent: asked?.agent, came: asked?.came, fromChat: choice => ({ choice }),
    start: pressed => {
      if (pressed && (!start || pressed.choice !== questionStartKey(start) ||
        (pressed.context === undefined ? missing.length > 0 : pressed.context !== context))) return;
      launch();
    }
  });
  const known = code.here ? missing : missing.filter(({ reason }) => reason !== 'unknown');
  return <>
    {!before.waits && <CardQuestionNotes view={questions} locked={!asked?.active} note={staysHere(language)} />}
    {view ?? <p className="remote-card-receives">{[fallback, note].filter(Boolean).join(' ')}</p>}
    {!view && request && <p className="field-help">{startPhrases.text(language, 'Ohne vollständige Vorschau lässt sich nicht prüfen, welche Regeln der Agent erhält.')}</p>}
    {view && note && <p className="field-help">{note}</p>}
    {view && agreement && <p className="field-help">{startPhrases.text(language, 'Die Team-Absprache kommt beim Start dazu.')}</p>}
    {known.length > 0 && <MissingCodeNote missing={known} team={code} blocked={memberCodeBlocked ? {
      message: memberRunReport(language, MEMBER_CODE_REQUIRED), label: teamRunText.text(language, 'Erneut prüfen'), refresh, disabled
    } : undefined} />}
    {before.block(blocked || asked?.locked === true) ?? children({ blocked, ...(memberApartTask && { decisionLabel: t('Trotzdem starten') }), press: () => {
      if (!blocked && !before.holds({ choice: start ? questionStartKey(start) : '', context })) launch(memberApartTask);
    } })}
    {before.hint && !blocked && !asked?.locked && <p className="field-help">{before.hint}</p>}
  </>;
}
