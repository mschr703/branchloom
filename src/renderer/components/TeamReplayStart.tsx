import { useLayoutEffect, useRef, useState } from 'react';
import type { MemberReplayPreview, MemberStartRequest } from '../../shared/start-package';
import { useStartPreview } from './CardStartPreview';
import type { TeamCardStartProps } from './TeamCardStart';
import { replayProblem, replayText } from './team-replay-language';
import './team-replay-start.css';

type Text = ReturnType<typeof replayText.speak>;
type Ready = Extract<MemberReplayPreview, { status: 'ready' }>;

function Comparison({ t, files }: { t: Text; files: Ready['files'] }) {
  const block = (name: string, value: string) => <div><strong>{name}</strong>
    {value ? <pre tabIndex={0} aria-label={name}>{value}</pre> : <p>{t('Leere Datei')}</p>}</div>;
  return <>{files.map(({ path, before, after, combined }) => <details key={path} className="team-replay-file">
    <summary><bdi>{path}</bdi>{combined ? <small>{t('Mit Teamänderungen zusammengeführt')}</small>
      : before === null ? <small>{t('Neue Datei')}</small> : null}</summary>
    <div>{before !== null && block(t('Aktueller Teamstand'), before)}{block(t('In der neuen Arbeitskopie'), after)}</div>
  </details>)}</>;
}

const names = (paths: string[]) => <ul>{paths.map(path => <li key={path}><bdi>{path}</bdi></li>)}</ul>;

/** This deliberate start cannot be substituted by a standard launch, an answer in chat or a start with missing files. */
export function TeamReplayStart({ request, replay, asked, language, disabled, agreement, revision, children, note }: TeamCardStartProps) {
  const t = replayText.speak(language);
  const [withAgent, setWithAgent] = useState(false);
  const card = asked?.card;
  const valid = request && replay && request.replayRunId === replay.runId && !!replay.runId && card &&
    request.cardId === card.id && request.projectId === card.projectId && request.workspaceId === card.team.workspaceId &&
    request.expectedMemberId === card.team.expectedMemberId && request.expectedRevision === card.team.expectedRevision &&
    !agreement && !request.workflowStep && !request.readOnly && !request.allowSupplements && !request.expectedStudioKey;
  const read = typeof window.studio.previewTeamMemberStart === 'function'
    ? (input: MemberStartRequest) => window.studio.previewTeamMemberStart(input) : undefined;
  const input = valid ? { ...request } : null;
  if (input) {
    // Bind approval only to the new preview, even if an old request was restored.
    delete input.expectedMemberTask;
    delete input.expectedRules;
    if (withAgent) delete input.replayOnly;
    else { input.replayOnly = true; delete input.knowledge; }
  }
  const preview = useStartPreview<MemberStartRequest>(input, { revision: JSON.stringify([revision, withAgent]) }, disabled,
    { read, message: error => replayProblem(language, error) });
  const result = preview.replay, stamp = preview.request?.expectedMemberTask;
  const ready = valid && result?.status === 'ready' && result.files.length > 0 && !!stamp &&
    !preview.blocked && !preview.memberApartTask && !preview.missing.length && !preview.checking;
  const [confirmed, setConfirmed] = useState<string>();
  const started = useRef(false);
  const allowed = !!ready && !disabled && asked?.active === true && !asked.locked;
  useLayoutEffect(() => { started.current = false; setConfirmed(undefined); }, [allowed, stamp]);
  const blocked = !allowed || confirmed !== stamp;
  const press = () => {
    if (blocked || !stamp || !replay || !asked || started.current) return;
    started.current = true;
    asked.start(preview.request?.leaveOut, preview.request?.expectedRules, stamp, replay.runId, withAgent ? undefined : true);
  };

  return <section className="team-replay-start" aria-label={t('Dein Beitrag auf dem aktuellen Teamstand')}>
    <header><strong>{t('Dein Beitrag auf dem aktuellen Teamstand')}</strong>
      {replay && <button className="text-button" type="button" onClick={replay.cancel} disabled={disabled}>{t('Vergleich abbrechen')}</button>}</header>
    <div><label><input type="checkbox" checked={withAgent} disabled={disabled || !valid}
      onChange={event => {
        setConfirmed(undefined);
        preview.reset();
        preview.refresh();
        setWithAgent(event.currentTarget.checked);
      }} />
      {t('Anschließend einen Agenten in der neuen Kopie starten')}</label></div>
    {!withAgent && <p>{t('Der Vergleich bleibt lokal. Beim Bestätigen entsteht eine neue Kopie ohne KI. Prüfe und sende das Ergebnis anschließend separat.')}</p>}
    {result?.status === 'conflict' ? <>
      <p role="alert">{t('Diese Dateien lassen sich nicht automatisch zusammenführen. Nenne die Dateinamen im Kartengespräch und kläre die Änderungen mit dem Owner. Beide Fassungen bleiben erhalten.')}</p>
      {names(result.paths)}
    </> : result?.status === 'unsupported' ? <>
      <p role="alert">{t('Dieser Beitrag lässt sich nicht automatisch vergleichen. Das geht mit bis zu 24 Textdateien, je höchstens 256 KB und zusammen 512 KB. Ausgenommen sind Bilder, Programme, versteckte Dateien, Ordner wie „users“ oder „home“ und alles, was nach Zugangsdaten aussieht.')}</p>
      {result.paths.length > 0 && names(result.paths)}
      <p>{t('Brich den Vergleich ab und starte die Karte auf dem aktuellen Teamstand neu. Deine bisherige Kopie bleibt erhalten.')}</p>
    </> : result?.status === 'unchanged' ? <p role="status">{t('Dein Beitrag ist bereits vollständig enthalten. Es ist kein neuer Lauf nötig.')}</p>
      : result?.status === 'ready' && <>{withAgent && <p>{t('Beim Start erhält der Agent eine neue Arbeitskopie mit den gezeigten Änderungen. Deine bisherige Kopie und der Teamstand bleiben erhalten. Das Ergebnis wird danach separat geprüft und übernommen.')}</p>}
        <Comparison t={t} files={result.files} /></>}
    {(withAgent || !preview.hasPackage) && preview.view}
    {note && <p className="field-help">{note}</p>}
    {(!preview.view || (result?.status === 'ready' && !ready) || (preview.hasPackage && !result && !preview.checking)) &&
      <p className="field-help" role="status">{!request && asked && !asked.agent
        ? t('Wähle für den Vergleich oben einen Agenten aus.') : replayProblem(language, '')}</p>}
    {valid && read && <button type="button" className="text-button" disabled={disabled || preview.checking}
      onClick={() => { setConfirmed(undefined); preview.refresh(); }}>{t('Erneut vergleichen')}</button>}
    {ready && <label><input type="checkbox" checked={allowed && confirmed === stamp} disabled={!allowed}
      onChange={event => setConfirmed(event.currentTarget.checked ? stamp : undefined)} />
      {t('Ich habe den Vergleich geprüft und möchte diese Änderungen in der neuen Arbeitskopie verwenden.')}</label>}
    {children({ blocked, press, decisionLabel: withAgent ? t('Agent in neuer Kopie starten') : t('Ohne Agent auf aktuellen Stand bringen') })}
  </section>;
}
