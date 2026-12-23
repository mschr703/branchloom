import { useUiLanguage } from '../ui-language';
import { projectActivityText } from '../team-project-language';
import { AgentIdentity } from './AgentIdentity';
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ArrowLeft, ArrowUpRight, Check, Copy, FileCode2, X } from 'lucide-react';
import type { ChangelogRunLink, ProjectChangelog } from '../../shared/changelog';
import { cardLabel, fullTime, type HistoryDetail } from '../changelog-layout';
import { useHistoryText } from './history-phrases-language';

type Props = {
  result: ProjectChangelog;
  detail: HistoryDetail;
  onClose: () => void;
  onOpenCard?: (id: string) => void;
  onOpenSession?: (id: string) => void;
};

export function ChangelogRevision({ hash }: { hash: string }) {
  const t = projectActivityText[useUiLanguage()];
  const [notice, setNotice] = useState('');
  useEffect(() => {
    if (!notice) return;
    const timer = setTimeout(() => setNotice(''), 3500);
    return () => clearTimeout(timer);
  }, [notice]);
  async function copy() {
    try { await navigator.clipboard.writeText(hash); setNotice(t.copied); }
    catch { setNotice(t.copyFailed); }
  }
  return <div className="cl-revision">
    <code title={hash}>{hash}</code>
    <button type="button" aria-label={t.copy} title={t.copy} onClick={() => void copy()}>
      {notice === t.copied ? <Check size={15} /> : <Copy size={15} />}</button>
    <span role="status">{notice}</span>
  </div>;
}

export function ChangelogInspector({ result, detail, onClose, onOpenCard, onOpenSession }: Props) {
  const t = useHistoryText();
  const [trail, setTrail] = useState<HistoryDetail[]>([]);
  const selected = trail.at(-1) ?? detail;
  function next(value: HistoryDetail) { setTrail((items) => [...items, value]); }
  function card(id: string, title: string) {
    return <button type="button" className="cl-link" key={id} disabled={!onOpenCard} title={id}
      onClick={() => { onClose(); onOpenCard?.(id); }}>{cardLabel(id)} · {title} <ArrowUpRight size={14} /></button>;
  }
  function agent(run: ChangelogRunLink) {
    return <AgentIdentity agentId={run.agentId} sessionId={run.sessionId} name={run.agentName} />;
  }
  function runButton(run: ChangelogRunLink) {
    return <button type="button" className="cl-link" key={run.sessionId} disabled={!onOpenSession}
      onClick={() => { onClose(); onOpenSession?.(run.sessionId); }}>
      {agent(run)} <span>{cardLabel(run.cardId)} · {t('Sitzung')} <ArrowUpRight size={13} /></span>
    </button>;
  }
  function content(value: HistoryDetail) {
    if (value.kind === 'run') {
      const current = result.agentRuns.find((run) => run.id === value.run.id);
      const run = current ?? value.run;
      const status = !current ? t('Nicht mehr im aktuellen Abruf') : run.state === 'running' ? t('Läuft') : run.state === 'stopped' ? t('Gestoppt')
        : run.state === 'failed' || (run.exitCode ?? 0) !== 0 ? t('Fehlgeschlagen') : t('Beendet');
      return <>
        <h3 tabIndex={-1}><AgentIdentity agentId={run.agentId} sessionId={run.id} name={run.agentName} /></h3>
        <dl><dt>{t('Karte')}</dt><dd title={run.cardId}>{cardLabel(run.cardId)} · {run.cardTitle}</dd>
          <dt>{t('Lauf')}</dt><dd>{status}{run.exitCode !== null && ` · ${t('Exit {0}', run.exitCode)}`}</dd>
          <dt>{t('Beginn')}</dt><dd>{fullTime(run.startedAt, t.language)}</dd>
          {run.lastOutputAt && <><dt>{t('Letzte Ausgabe')}</dt><dd>{fullTime(run.lastOutputAt, t.language)}</dd></>}
          {run.endedAt && <><dt>{t('Ende')}</dt><dd>{fullTime(run.endedAt, t.language)}</dd></>}
          <dt>{t('Quelle')}</dt><dd>{run.origin === 'queue' ? t('Projekt-Queue') : run.origin === 'workflow' ? t('Workflow') : t('Direkter Lauf')}</dd>
        </dl>
        {onOpenSession && <button className="cl-link" type="button" onClick={() => { onClose(); onOpenSession(run.id); }}>{t('Sitzung öffnen')} <ArrowUpRight size={14} /></button>}
        {onOpenCard && <button className="cl-link" type="button" onClick={() => { onClose(); onOpenCard(run.cardId); }}>{t('Karte öffnen')} <ArrowUpRight size={14} /></button>}
      </>;
    }
    if (value.kind === 'group') return <>
      <h3 tabIndex={-1}>{t('{0} Git-Ereignisse', value.points.length)}</h3>
      {value.points.map(({ at, push, commit }, index) => <button key={index} type="button" className="cl-link"
        onClick={() => next(push ? { kind: 'push', push } : { kind: 'commit', commit })}>
        <small>{fullTime(at, t.language)}</small> {push ? t('Push auf {0}', push.targetRef) : commit.subject}</button>)}
    </>;
    if (value.kind === 'push') {
      const { push } = value;
      const target = result.commits.find(c => c.hash === push.hash);
      const change = push.mainUpdate;
      const commits = change?.commits ?? (target ? [target] : []);
      const pusher = change?.pushedBy;
      const cards = new Map<string, string>();
      const runs = new Map<string, ChangelogRunLink>();
      for (const commit of commits) {
        for (const item of result.integrationReceipts) {
          if (item.integratedHead === commit.hash) cards.set(item.cardId, item.cardTitle);
        }
        for (const link of commit.linkedRuns ?? []) {
          cards.set(link.cardId, link.cardTitle);
          runs.set(link.sessionId, link);
        }
      }
      if (pusher) cards.set(pusher.cardId, pusher.cardTitle);
      return <>
        <h3 tabIndex={-1}>{t('Push auf {0}', push.targetRef)}</h3>
        <dl><dt>{t('Zeitpunkt')}</dt><dd>{fullTime(push.pushedAt, t.language)}</dd>
          <dt>{t('Gepusht von')}</dt><dd>{pusher ? agent(pusher) : t('Nicht belegt')}</dd>
          <dt>{t('Zielstand')}</dt><dd><ChangelogRevision key={push.hash} hash={push.hash} /></dd></dl>
        {commits.length ? <>
          <h4>{change?.baseHash ? t('Änderungen seit {0}', change.baseHash.slice(0, 7)) : t('Zielcommit')}</h4>
          {commits.map(commit => <button key={commit.hash} className="cl-link cl-push-change" type="button"
            onClick={() => next({ kind: 'commit', commit })}>
            <span>{commit.subject}<small><code>{commit.hash.slice(0, 7)}</code>
              {commit.authorName ? ` · ${t('Git-Autor {0}', commit.authorName)}` : ''}</small></span><ArrowUpRight size={14} /></button>)}
        </> : <p>{t('Der Zielcommit liegt außerhalb der geladenen Historie.')}</p>}
        {cards.size ? <><h4>{t('Beteiligte Karten')}</h4>{[...cards].map(([id, title]) => card(id, title))}</>
          : <p>{t('Keine verknüpften Karten belegt.')}</p>}
        {runs.size > 0 && <><h4>{t('Läufe mit passendem Endstand')}</h4>{[...runs.values()].map(runButton)}</>}
        <p>{change?.baseHash ? t('Verglichen mit dem vorherigen lokalen Stand auf der Hauptlinie.') :
          t('Der Zeitpunkt stammt aus dem lokalen Git-Reflog. Es zeigt den damaligen Zielstand.')}
          {pusher ? ` ${t('Der erfolgreiche Push-Befehl der Sitzung passt zu beiden Git-Ständen.')}` : ''}</p>
      </>;
    }
    const { commit } = value;
    const cards = new Map<string, string>();
    const branchOnly = result.scope === 'saved-worktrees' && !commit.sources?.some((source) => source.kind === 'project-head');
    if (branchOnly) for (const source of commit.sources ?? []) {
      if (source.cardId) cards.set(source.cardId, source.cardTitle || source.branch || t('Karte'));
    }
    for (const run of commit.linkedRuns ?? []) cards.set(run.cardId, run.cardTitle);
    for (const item of result.integrationReceipts) if (item.integratedHead === commit.hash) cards.set(item.cardId, item.cardTitle);
    return <>
      <h3 tabIndex={-1}>{commit.subject}</h3>
      <dl>
        {commit.authorName && <><dt>{t('Git-Autor')}</dt><dd>{commit.authorName}</dd></>}
        <dt>{t('Zeitpunkt')}</dt><dd>{fullTime(commit.committedAt, t.language)}</dd>
        <dt>{t('Commit')}</dt><dd><ChangelogRevision key={commit.hash} hash={commit.hash} /></dd>
        <dt>{t('Quelle')}</dt><dd>{branchOnly ? t('Karten-Worktree') : t('Projekt-HEAD')}</dd>
      </dl>
      {result.pushReceipts?.filter((p) => p.hash === commit.hash).map((push, i) =>
        <button key={i} className="cl-link" type="button" onClick={() => next({ kind: 'push', push })}>
          {t('Push auf {0}', push.targetRef)} · {fullTime(push.pushedAt, t.language)}</button>)}
      {[...cards].map(([id, title]) => card(id, title))}
      {commit.linkedRuns?.length ? <><h4>{t('Läufe mit passendem Endstand')}</h4>{commit.linkedRuns.map(runButton)}</> : null}
      <h4>{t('Geänderte Dateien')}{commit.fileCount !== undefined && ' · ' + commit.fileCount}</h4>
      {commit.files ? commit.files.map((file, i) => <div className="cl-file" key={i}>
        <FileCode2 size={15} aria-hidden="true" /><code>{file.path}</code>
        {file.additions === null || file.deletions === null ? <small>{t('Binärdatei')}</small>
          : <><span>+{file.additions}</span><span>−{file.deletions}</span></>}
      </div>) : <p>{t('Für diesen Commit sind keine Dateidetails verfügbar.')}</p>}
      {commit.fileCount !== undefined && commit.files && commit.fileCount > commit.files.length &&
        <p>{t('{0} weitere Dateien wurden nicht geladen.', commit.fileCount - commit.files.length)}</p>}
    </>;
  }
  return <ChangelogDrawer title={selected.kind === 'run' ? t('Agentenlauf') : selected.kind === 'commit' ? t('Commit') : 'Git'}
    onClose={onClose} onBack={trail.length ? () => setTrail(trail.slice(0, -1)) : undefined} focusKey={selected}>
    {content(selected)}
  </ChangelogDrawer>;
}

export function ChangelogDrawer({ title, onClose, onBack, focusKey, children }: {
  title: string; onClose: () => void; onBack?: () => void; focusKey?: unknown; children: ReactNode;
}) {
  const t = projectActivityText[useUiLanguage()];
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const node = ref.current!;
    node.showModal();
    return () => node.close();
  }, []);
  useEffect(() => {
    const node = ref.current!;
    node.scrollTop = 0;
    node.querySelector<HTMLElement>('h3')?.focus({ preventScroll: true });
  }, [focusKey]);
  return <dialog ref={ref} className="cl-inspector" aria-label={t.details}
    onCancel={onClose} onClick={(event) => {
      if (event.target === event.currentTarget && event.clientX < event.currentTarget.getBoundingClientRect().left) onClose();
    }}>
    <header>{onBack && <button type="button" aria-label={t.back} onClick={onBack}><ArrowLeft size={17} /></button>}
      {title}
      <button aria-label={t.close} type="button" onClick={onClose}><X size={18} /></button>
    </header>
    <div>{children}</div>
  </dialog>;
}
