import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, ChevronRight, Download, FolderOpen, GitBranch, Globe, LockKeyhole, Plus, RefreshCw } from 'lucide-react';
import type { ProjectRepository, RepoCheck, RepoInfo, RepoScope, RepoView } from '../../shared/project-repositories';
import { ActualAccess, needText, planOf, RepositoryPlan, RepositoryState, withoutGrant } from './RepositoryPlan';
import { filled } from './repository-language';
import { useRepositories, type RepositorySession } from './useRepositories';

type Text = RepositorySession['t'];
type ItemProps = { session: RepositorySession; repo: ProjectRepository };

function Visibility({ t, value }: { t: Text; value: RepoInfo['visibility'] }) {
  const Icon = value === 'public' ? Globe : LockKeyhole;
  return <span className="repo-meta"><Icon aria-hidden size={14} />{t(value)}</span>;
}

function RepositoryEditor({ session, initial, close }: {
  session: RepositorySession; initial?: ProjectRepository; close: () => void;
}) {
  const { t, run, pending, view } = session;
  const [name, setName] = useState(initial?.fullName ?? '');
  const [checked, setChecked] = useState<RepoInfo>();
  const [rules, setRules] = useState(initial?.rules ?? '');
  const [paths, setPaths] = useState(initial?.privatePaths.join('\n') ?? '');
  const fullName = name.trim().replace(/^https:\/\/github\.com\//i, '').replace(/\/$/, '').replace(/\.git$/i, '');
  const privatePaths = paths.split(/\r?\n/).map(x => x.trim()).filter(Boolean);
  const validPaths = privatePaths.length <= 20 && privatePaths.every(p => p.length <= 160 &&
    !/(?:^|\/)\.{1,2}(?:$|\/)|^\/|\/\/|[!\[\]{}\\:\x00-\x1f\x7f]/.test(p));
  const repo = checked ?? initial;
  const stale = repo && (initial ? !view?.repositories.some(r => r.id === initial.id && r.revision === initial.revision)
    : view?.repositories.some(r => r.id === repo.id));

  async function submit() {
    if (!repo) {
      const result = await run({ action: 'inspect', fullName });
      if (result?.inspected) setChecked(result.inspected);
      return;
    }
    const { id, ownerType, fullName: canonicalName, visibility, defaultBranch } = repo;
    const result = await run({ action: 'save', repo: { id, ownerType, fullName: canonicalName, visibility, defaultBranch },
      rules: rules.trim(), privatePaths, expectedRevision: initial?.revision ?? 0 });
    if (result?.repositories.some(r => r.id === id && r.revision > (initial?.revision ?? 0))) close();
  }

  return <form className="repo-form" onSubmit={event => { event.preventDefault(); void submit(); }}>
    {repo ? <>
      <div className="repo-line"><strong>{repo.fullName}</strong><Visibility t={t} value={repo.visibility} />
        <span className="repo-meta"><GitBranch aria-hidden size={14} />{repo.defaultBranch}</span></div>
      <label>{t('rules')}<textarea value={rules} autoFocus disabled={!!pending} autoComplete="off" maxLength={2000}
        placeholder={t('rulesHint')} rows={3} onChange={event => setRules(event.currentTarget.value)} />
        <small>{t('guidance')}</small></label>
      <label>{t('paths')}<textarea value={paths} disabled={!!pending} autoComplete="off" spellCheck={false} rows={2}
        placeholder={'internal/\nnotes/*.md'} aria-invalid={!validPaths} onChange={event => setPaths(event.currentTarget.value)} />
        <small className={validPaths ? '' : 'repo-alert'}>{t('pathHint')}</small></label>
      {stale && <span className="repo-alert" role="alert">{t('reviewError')}</span>}
      <small>{t('pinned')}</small>
    </> : <label>{t('repo')}<input value={name} onChange={event => setName(event.currentTarget.value)}
      autoComplete="off" autoFocus placeholder="owner/repository" disabled={!!pending} spellCheck={false} maxLength={166} /></label>}
    <div className="repo-line">
      <button type="submit" className="primary-button"
        disabled={!!pending || stale || !validPaths || (!repo && (fullName.length > 140 || !/^[\w.-]+\/[\w.-]+$/.test(fullName)))}>
        {repo ? t('save') : t('inspect')}</button>
      <button type="button" className="text-button" disabled={!!pending} onClick={close}>{t('cancel')}</button>
    </div>
  </form>;
}

function Preflight({ t, report }: { t: Text; report: RepoCheck }) {
  return <div className="repo-stack" role="status">
    <strong className={report.allowed || report.reason === 'unchanged' ? '' : 'repo-alert'}>
      {t(report.reason === 'private' ? 'blockedPath' : report.reason)}</strong>
    <small>{t('noPush')}</small>
    {report.commit && <code>{report.base ? report.base.slice(0, 8) + ' → ' : ''}{report.commit.slice(0, 8)} · {report.commits}</code>}
    {report.files.length > 0 && <details><summary>{t('changed')} · {report.files.length}</summary>
      {report.files.map(file => <div key={file}><code>{file}</code></div>)}</details>}
  </div>;
}

function RepoPermission({ session, grant }: { session: RepositorySession; grant: RepoView['grants'][number] }) {
  const { t, run, pending, view } = session;
  const [confirm, setConfirm] = useState(false);
  const target = grant.memberId ? { memberId: grant.memberId } : grant.inviteId ? { inviteId: grant.inviteId } : null;
  const action = grant.status === 'invited' ? 'revoke' : 'forget';
  const name = view?.people?.find(person => person.id === grant.memberId)?.displayName;
  // Two of the states need the reason next to them. The others say everything.
  const detail = !grant.state || ['pending', 'failed', 'manual'].includes(grant.status) ? ' · ' + t(grant.status) : '';
  return <div className="repo-person">
    <div className="repo-line"><strong>{name ?? '@' + grant.login}</strong><RepositoryState t={t} state={grant.state} />
      <small>{name && '@' + grant.login + ' · '}{t(grant.access)}{detail}</small>
      {!confirm && target && <button type="button" className="text-button" disabled={!!pending}
        onClick={() => setConfirm(true)}>{t(action)}</button>}
    </div>
    <ActualAccess t={t} {...grant} />
    {grant.status === 'invited' && grant.state === 'missing' && grant.permission === 'none' && <small>{t('closedInvite')}</small>}
    {confirm && target && <div className="repo-line">
      <small>{t(action === 'revoke' ? 'revokeHint' : 'forgetHint')}</small>
      <button type="button" className="secondary-button" disabled={!!pending} onClick={async () => {
        await run({ action, target, repositoryIds: [grant.repositoryId] });
        setConfirm(false);
      }}>{t(action)}</button>
      <button type="button" className="text-button" disabled={!!pending} onClick={() => setConfirm(false)}>{t('cancel')}</button>
    </div>}
  </div>;
}

function RepositoryRow({ session, repo, selected, toggle }: ItemProps & { selected: boolean; toggle: () => void }) {
  const { t, run, pending, view } = session;
  const [more, setMore] = useState(false);
  const [dialog, setDialog] = useState<'edit' | 'remove'>();
  const [preview, setPreview] = useState<RepoCheck>();
  const [accepted, setAccepted] = useState(false);
  const id = useId();
  if (!view) return null;
  const grants = view.grants.filter(g => g.repositoryId === repo.id && g.status !== 'removed');
  const plan = planOf(view, repo.id), own = view.own?.[repo.id];
  const lacking = view.owner ? withoutGrant(view, repo).length + grants.filter(g => g.state === 'missing').length : 0;
  const offer = !view.owner && !accepted && own?.state !== 'setup' && own?.state !== 'connected' && grants.find(g => !g.accepted && (g.status === 'invited' || g.status === 'untracked'));
  const local = view.local[repo.id];
  const issue = view.problems?.find(row => row.repositoryId === repo.id);
  const active = view.activeId === repo.id;
  const matching = !!local && !!repo.commit && local.commit === repo.commit;
  const protectedAccess = grants.some(g => g.status === 'invited' || g.status === 'manual' || g.status === 'pending');
  return <div className="repo-entry">
    <div className="repo-row">
      {local ? <Check size={18} aria-hidden /> : <input type="checkbox" checked={selected} disabled={!!pending} onChange={toggle}
        aria-label={t('selectRepo') + ' · ' + repo.fullName} />}
      <button type="button" className="repo-expand" aria-expanded={more} aria-controls={id} disabled={!!pending}
        onClick={() => { setMore(!more); setDialog(undefined); setPreview(undefined); }}>
        <strong>{repo.fullName}</strong>
        <span className="repo-line">
          <Visibility t={t} value={repo.visibility} />
          <span className="repo-meta"><GitBranch size={14} aria-hidden />{repo.defaultBranch}</span>
          {repo.commit && <code title={repo.commit}>{repo.commit.slice(0, 8)}</code>}
          {plan && <span className="repo-meta">{t(needText[plan.need])}</span>}
          {own?.state ? <RepositoryState t={t} state={own.state} /> : !active && (local ? <span className="repo-meta">{t('local')}</span>
            : !view.owner && (accepted || grants.some(g => g.accepted)) && <span className="repo-meta">{t('secured')}</span>)}
          {active && <span className="repo-active">{t('active')}</span>}
          {lacking > 0 && <span className="repo-meta">{filled(t('lacking'), { count: lacking })}</span>}
        </span>
        {more ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}
      </button>
      {(active || matching) && <button type="button" className={active ? 'text-button' : 'secondary-button'} disabled={!!pending}
        aria-label={t(active ? 'unselect' : 'use') + ' · ' + repo.fullName}
        onClick={() => void run({ action: active ? 'unselect' : 'use', repositoryId: repo.id, expectedRevision: repo.revision })}>
        {t(active ? 'unselect' : 'use')}</button>}
    </div>
    {local && !matching && <small className="repo-version-hint">{t('mismatch')} {view.owner && t('repin')}</small>}
    {offer && !local && <div className="repo-line repo-offer"><small>@{offer.login} · {t(offer.access)}</small>
      <button type="button" className="secondary-button" disabled={!!pending} onClick={async () => {
        const result = await run({ action: 'accept', repositoryIds: [repo.id] });
        if (result && !result.cancelled && !result.problems?.length) setAccepted(true);
      }}>{t('accept')}</button></div>}
    {issue && <small className="repo-alert">{issue.reason === 'long-path' || issue.reason === 'manual' || issue.reason === 'unchecked' ? t(issue.reason) : t('error')}</small>}
    {more && <div id={id} className="repo-body">
      {dialog === 'edit' ? <RepositoryEditor session={session} initial={repo} close={() => setDialog(undefined)} />
        : dialog === 'remove' ? <div className="repo-line">
          <small>{t('disconnectHint')}</small>
          <button type="button" className="secondary-button" disabled={!!pending} onClick={() => void run({
            action: 'disconnect', repositoryId: repo.id, expectedRevision: repo.revision,
          })}>{t('disconnect')}</button>
          <button type="button" className="text-button" disabled={!!pending} onClick={() => setDialog(undefined)}>{t('cancel')}</button>
        </div> : <>
          {repo.rules && <p className="repo-lines">{repo.rules}</p>}
          {repo.privatePaths.length > 0 && <small>{t('paths')} · {repo.privatePaths.join(', ')}</small>}
          {local && <small>{local.path} · {local.commit.slice(0, 8)}</small>}
          <div className="repo-line">
            <button type="button" className="text-button" disabled={!!pending}
              onClick={() => { setPreview(undefined); void run({ action: 'locate', repositoryId: repo.id }); }}>
              <FolderOpen size={15} aria-hidden />{t('locate')}</button>
            {local && repo.visibility === 'public' && <button type="button" className="text-button" disabled={!!pending}
              onClick={async () => setPreview((await run({ action: 'preview', repositoryId: repo.id }))?.preview)}>
              {t('preview')}</button>}
            {view.owner && <>
              <button type="button" className="text-button" disabled={!!pending} onClick={() => setDialog('edit')}>{t('edit')}</button>
              <button type="button" className="text-button" disabled={!!pending || protectedAccess}
                title={protectedAccess ? t('locked') : undefined} onClick={() => setDialog('remove')}>{t('disconnect')}</button>
            </>}
          </div>
          {preview && preview === view.preview && <Preflight t={t} report={preview} />}
          <RepositoryPlan session={session} repo={repo}>
            {view.owner && grants.map(g => <RepoPermission key={JSON.stringify([g.login, g.inviteId, g.memberId, g.status])}
              session={session} grant={g} />)}
          </RepositoryPlan>
        </>}
    </div>}
  </div>;
}

export function ProjectRepositories(props: RepoScope & { covered?: boolean }) {
  return <Repositories key={JSON.stringify([props.workspaceId, props.projectId, props.expectedMemberId])} {...props} />;
}

function Repositories({ covered, ...scope }: RepoScope & { covered?: boolean }) {
  const session = useRepositories(scope);
  const { t, key, pending, view, run, message } = session;
  const [open, setOpen] = useState<boolean>();
  const [adding, setAdding] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [login, setLogin] = useState(false);
  const id = useId();
  const wasCovered = useRef(covered);
  useEffect(() => {
    if (wasCovered.current && !covered) void run({ action: 'list' });
    wasCovered.current = covered;
  }, [covered]);
  if (!key || !view && !message) return null;
  const repos = view?.repositories ?? [];
  const waiting = view?.waiting ?? 0;
  if (view && !view.owner && !view.connectRequired && !repos.length && !waiting) return null;
  const missing = repos.filter(r => !view?.local[r.id]);
  const selected = missing.filter(r => chosen.includes(r.id)).map(r => r.id);
  const expanded = open ?? (!!session.failure && session.failure !== 'list' ||
    !!(view && !view.owner && (missing.length || view.connectRequired || waiting)));
  const signedIn = view?.identity;
  const current = repos.find(r => r.id === view?.activeId);
  return <section className="project-repositories" aria-label={t('title')}>
    <div className="repo-head">
      <button type="button" className="repo-title" aria-expanded={expanded} aria-controls={id} disabled={!!pending}
        onClick={() => setOpen(!expanded)}><GitBranch aria-hidden size={17} />{t('title')}
        {!!repos.length && <small>{repos.length}</small>}
        {!expanded && current && <span className="repo-active">{current.fullName}</span>}
        {expanded ? <ChevronDown size={16} aria-hidden /> : <ChevronRight size={16} aria-hidden />}</button>
      {view?.owner && !adding && repos.length < 16 && <button type="button" className="text-button" disabled={!!pending}
        onClick={() => { setOpen(true); setAdding(true); }}><Plus size={15} aria-hidden />{t('add')}</button>}
      {expanded && <button type="button" className="icon-button" disabled={!!pending} title={t('refresh')} aria-label={t('refresh')}
        onClick={() => { setChosen([]); void run({ action: 'list' }); }}><RefreshCw size={15} aria-hidden /></button>}
    </div>
    <div className="repo-content" hidden={!expanded} id={id}>
      {view?.owner && !repos.length && !adding && <small>{t('welcome')}</small>}
      {view?.connectRequired && <small>{t('connectHint')}</small>}
      {waiting > 0 && <p className="repo-waiting">{filled(t(waiting === 1 ? 'waitingOne' : 'waitingMany'), { count: waiting })} <small>{t('waitingHint')}</small></p>}
      <div className="repo-line">
        {signedIn && <span className="repo-meta">@{signedIn.login}</span>}
        <button type="button" className="text-button" disabled={!!pending} onClick={async () => {
          const result = await run({ action: 'identity' });
          if (result?.identity) setLogin(false);
        }}>{t('identity')}</button>
        {(!signedIn || view?.connectRequired) && <button type="button" className="secondary-button" disabled={!!pending} onClick={async () => {
          if (await run({ action: 'login' })) setLogin(true);
        }}>{t('login')}</button>}
        {login && !signedIn && <small role="status">{t('signing')}</small>}
      </div>
      {adding && view?.owner && <RepositoryEditor session={session} close={() => setAdding(false)} />}
      {!!missing.length && !adding && <small>{t('readyHint')}</small>}
      {repos.map(repo => <RepositoryRow key={JSON.stringify([repo.id, repo.revision, signedIn?.id])} repo={repo} session={session}
        selected={selected.includes(repo.id)} toggle={() => setChosen(rows => rows.includes(repo.id)
          ? rows.filter(id => id !== repo.id) : [...rows, repo.id])} />)}
      {selected.length > 0 && <button type="button" className="primary-button" disabled={!!pending} onClick={async () => {
        const result = await run({ action: 'setup', repositoryIds: selected });
        if (result && !result.cancelled) setChosen(selected.filter(id => !result.local[id]));
      }}><Download size={15} aria-hidden />{t('setup')} · {selected.length}</button>}
      {pending && <small role="status">{t('working')}</small>}
    </div>
    {expanded && message && <small role="alert" className="repo-alert">{message}</small>}
  </section>;
}
