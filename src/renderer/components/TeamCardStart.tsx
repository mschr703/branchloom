import type { ReactNode } from 'react';
import type { MemberStartRequest, StartPartChoice } from '../../shared/start-package';
import type { LanguagePreference } from '../language';
import { failureText } from '../failure-text';
import { memberRunReport } from '../member-run-report';
import { startPhrases } from './card-start-language';
import { useStartPreview } from './CardStartPreview';
import { MissingCodeNote, type TeamCode } from './MissingPredecessorCode';

/** What the agent of this device gets with a team card, right before the button that starts it.
 * A team server that cannot tell yet leaves the plain sentence in its place. */
export function TeamCardStart({ request, revision, language, disabled, agreement, fallback, note = '', code, children }: {
  request: MemberStartRequest | null; revision: string; language: LanguagePreference; disabled: boolean;
  /** Belongs to a team agreement, which counts in the version of the start. */
  agreement: boolean; fallback: string; note?: string; code: TeamCode;
  children: (start: { blocked: boolean; leaveOut?: StartPartChoice[]; reset: () => void }) => ReactNode;
}) {
  const read = typeof window.studio.previewTeamMemberStart === 'function' ? (input: MemberStartRequest) => window.studio.previewTeamMemberStart(input) : undefined;
  const { request: start, blocked, reset, view, missing } = useStartPreview(request, revision, disabled,
    { read, message: (error) => memberRunReport(language, failureText(error)) });
  const known = code.here ? missing : missing.filter(({ reason }) => reason !== 'unknown');
  return <>
    {view ?? <p className="remote-card-receives">{[fallback, note].filter(Boolean).join(' ')}</p>}
    {view && note && <p className="field-help">{note}</p>}
    {view && agreement && <p className="field-help">{startPhrases.text(language, 'Die Team-Absprache kommt beim Start dazu.')}</p>}
    {known.length > 0 && <MissingCodeNote missing={known} team={code} />}
    {children({ blocked, leaveOut: start?.leaveOut, reset })}
  </>;
}
