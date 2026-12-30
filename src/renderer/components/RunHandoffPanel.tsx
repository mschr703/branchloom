import { useEffect, useRef, useState, type FormEvent } from 'react';
import { HANDOFF_LIMIT, handoffFields, handoffLength, type HandoffGit, type HandoffNotes, type RunHandoff } from '../../shared/run-handoff';
import { languageLocale } from '../language';
import { handoffLabels, useHandoffText } from './run-handoff-language';
import { useTypedText } from '../typed-text';
import './session-evidence.css';
import './run-handoff.css';

/** Notes of the agent apart from facts of Git, the same for every place that shows a handoff. */
export function HandoffFacts({ notes, git }: { notes: HandoffNotes | null; git: (Omit<HandoffGit, 'preexisting' | 'lines'> & Partial<HandoffGit>) | null }) {
  const t = useHandoffText();
  const amount = (count: number) => count.toLocaleString(languageLocale(t.language));
  const gitFacts = ({ head, committed, dirty, preexisting, fileCount, lines }: NonNullable<typeof git>) => {
    const changed = t('{0} {0|Datei|Dateien} geändert', fileCount);
    return [committed ? t('Commit {0}', head.slice(0, 10)) : t('Kein neuer Commit'), dirty && t('Änderungen ohne Commit'),
      fileCount > 0 && (lines ? t('{0} (+{1} −{2})', changed, amount(lines.added), amount(lines.removed)) : changed),
      preexisting && t('Im Ordner lagen schon vorher Änderungen')].filter(Boolean).join(' · ');
  };
  return <dl className="session-evidence-facts">
    {handoffFields.map((field) => notes?.[field] && <div key={field}><dt>{t(handoffLabels[field])}</dt><dd>{notes[field]}</dd></div>)}
    {git && <div><dt>Git</dt><dd>{gitFacts(git)}{git.files.length > 0 && <ul>{git.files.map((file) => <li key={file}><code>{file}</code></li>)}
      {git.fileCount > git.files.length && <li>{t('und {0} weitere', amount(git.fileCount - git.files.length))}</li>}</ul>}</dd></div>}
  </dl>;
}

/** What the last runs of a card left: notes of the agent, facts from Git. `revision` changes with the runs of the card. */
export function RunHandoffPanel({ projectId, cardId, archived, revision, team = false }: { projectId: string; cardId: string; archived: boolean; revision: string; team?: boolean }) {
  const t = useHandoffText();
  const [runs, setRuns] = useState<RunHandoff[]>([]);
  const [choice, setChoice] = useState('');
  const [draft, setDraft] = useState<{ sessionId: string; notes: HandoffNotes } | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const asked = useRef(0);

  useEffect(() => {
    const load = () => {
      const request = ++asked.current;
      window.studio.runHandoffs({ projectId, cardId }).then((found) => { if (request === asked.current) setRuns(found); },
        (reason: unknown) => { if (request === asked.current) setError(t.message(reason)); });
    };
    setChoice('');
    load();
    const unsubscribe = window.studio.onSessionEvent((event) => { if (event.cardId === cardId && event.type !== 'output') load(); });
    return () => { asked.current += 1; unsubscribe(); };
  }, [projectId, cardId, revision, t]);

  const run = runs.find((item) => item.sessionId === (draft?.sessionId ?? choice)) ?? runs[0];
  useTypedText(!!draft && handoffFields.some(field => draft.notes[field] !== run?.notes?.[field]));
  if (!run) return error ? <p className="inline-error" role="alert">{error}</p> : null;
  const { notes, git } = run;

  async function apply(action: () => Promise<RunHandoff[]>) {
    setBusy(true); setError('');
    asked.current += 1;
    try { setRuns(await action()); setDraft(null); }
    catch (reason) { setError(t.message(reason)); }
    finally { setBusy(false); }
  }
  const save = (event: FormEvent) => {
    event.preventDefault();
    if (draft) void apply(() => window.studio.editRunHandoff({ projectId, ...draft }));
  };
  const remove = () => {
    if (window.confirm(t('Text dieser Übergabe löschen? Der nächste Lauf bekommt dann nur noch die Angaben aus Git.')))
      void apply(() => window.studio.deleteRunHandoff({ projectId, sessionId: run.sessionId }));
  };
  const amount = (count: number) => count.toLocaleString(languageLocale(t.language));
  const length = draft ? handoffLength(draft.notes) : 0;
  const state = [t.date(run.startedAt, { dateStyle: 'medium', timeStyle: 'short' }),
    run.state === 'running' ? t('Lauf ist noch nicht beendet') : !run.finished && t('Nicht abgeschlossen'),
    !notes && t('Kein Bericht vom Agenten'), run.editedAt && t('Von dir geändert')].filter(Boolean).join(' · ');

  return <details className="session-evidence run-handoff" open>
    <summary>{t('Übergabe')} <span>{run.agentName} · {state}</span></summary>
    <div className="session-evidence-body">
      {runs.length > 1 && <label className="session-evidence-select">{t('Lauf')}<select value={run.sessionId} disabled={busy || Boolean(draft)} onChange={(event) => setChoice(event.target.value)}>
        {runs.map((item) => <option key={item.sessionId} value={item.sessionId}>{t.date(item.startedAt, { dateStyle: 'medium', timeStyle: 'short' })} · {item.agentName}</option>)}</select></label>}
      {draft ? <form onSubmit={save}>
        {handoffFields.map((field) => <label key={field} className="field-label">{t(handoffLabels[field])}<textarea rows={3} value={draft.notes[field]} disabled={busy}
          onChange={(event) => setDraft({ ...draft, notes: { ...draft.notes, [field]: event.target.value } })} /></label>)}
        <p className={length > HANDOFF_LIMIT ? 'inline-error' : 'field-help'} role="status">{t('{0} von {1} Zeichen', amount(length), amount(HANDOFF_LIMIT))}</p>
        <div className="agent-actions"><button type="submit" className="primary-button" disabled={busy || length > HANDOFF_LIMIT}>{t('Speichern')}</button>
          <button type="button" className="secondary-button" disabled={busy} onClick={() => { setDraft(null); setError(''); }}>{t('Abbrechen')}</button></div>
      </form> : <>
        <HandoffFacts notes={notes} git={git} />
        {!archived && run === runs[0] && run.state !== 'running' && <p>{t('Der nächste Lauf dieser Karte bekommt diese Übergabe als ungeprüfte Angabe mit.')}</p>}
        {team && notes && <p>{t(run.bare ? 'Das ist die letzte Nachricht des Agenten. Sie bleibt auf diesem Gerät, solange du sie nicht änderst.'
          : 'Berichte dieser Karte können im Team alle lesen, die im Projekt Agenten starten dürfen.')}</p>}
        {!archived && notes && run.state !== 'running' && <div className="agent-actions">
          <button type="button" className="secondary-button" disabled={busy} onClick={() => { setDraft({ sessionId: run.sessionId, notes }); setError(''); }}>{t('Ändern')}</button>
          <button type="button" className="text-button" disabled={busy} onClick={remove}>{t('Löschen')}</button></div>}
      </>}
      {error && <p className="inline-error" role="alert">{error}</p>}
    </div>
  </details>;
}
