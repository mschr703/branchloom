import { useEffect, useRef, useState } from 'react';
import { ArrowLeft, ExternalLink } from 'lucide-react';
import type { RoleScope } from '../../shared/custom-roles';
import { mayShareSkill, OWN_TERMS, skillKey, type PinnedSkill, type SkillFailure, type SkillPack, type SkillPreview, type SkillSourceRequest } from '../../shared/skill-library';
import { languageLocale, type LanguagePreference } from '../language';
import { textChanges } from '../text-changes';
import type { ExtensionFailure, SharedExtensions } from '../team-extensions';
import { askSkills, openSkillPage, sharedSkillEntry, sharedSkillItem, type SkillShelf } from '../use-skill-shelf';
import { extensionCopy } from './extension-copy';
import { skillLibraryCopy } from './skill-library-copy';

export interface SkillReviewRequest { title: string; text?: string; sources: SkillSourceRequest[]; pack?: SkillPack; /** The one skill this is about. */ skill?: Pick<PinnedSkill, 'repository' | 'path'> }
type Copy = ReturnType<typeof skillLibraryCopy>;
type Loaded = { preview: SkillPreview } | { error: SkillFailure };
export const licenseName = (license: string | null, t: Copy) => license === null ? t('noLicense') : license === OWN_TERMS ? t('ownTerms') : license;
const sourceKey = (source: SkillSourceRequest) => JSON.stringify(source);
/** GitHub answers quicker to a few questions at once, and a pack stays readable while it loads. */
const AT_ONCE = 4;
/** Asking again would bring the same answer. */
const FINAL: ReadonlySet<SkillFailure> = new Set(['withdrawn', 'unsafe', 'too-large']);

/** Everything a person needs to decide about one skill or a pack: where it is from, its fixed version, its licence and every word the agents read. */
export function SkillReview({ language, review, project, shared, shelf, plugins, busy, share: runShare, install: runInstall, onBack, onPlugins }: {
  language: LanguagePreference; review: SkillReviewRequest; project?: RoleScope; shared?: SharedExtensions; shelf: SkillShelf; plugins: Map<string, string>;
  busy: boolean; /** Each runs one change, shows why it failed and says whether it went through. */
  share: (task: () => Promise<ExtensionFailure | null>) => Promise<boolean>; install: (task: () => Promise<SkillFailure | null>) => Promise<boolean>;
  onBack: () => void; onPlugins: (id: string) => void;
}) {
  const t = skillLibraryCopy(language), heading = useRef<HTMLHeadingElement>(null);
  const [loaded, setLoaded] = useState<ReadonlyMap<string, Loaded>>(new Map()), [turn, setTurn] = useState(0);
  useEffect(() => { heading.current?.focus(); }, []);
  useEffect(() => {
    let live = true;
    const waiting = review.sources.filter(source => { const known = loaded.get(sourceKey(source)); return !known || 'error' in known; });
    const next = async (): Promise<void> => {
      const source = waiting.shift();
      if (!source || !live) return;
      const answer = await askSkills({ action: 'preview', scope: project ?? null, source }, 'preview');
      if (live) setLoaded(old => new Map(old).set(sourceKey(source), answer));
      return next();
    };
    for (let index = 0; index < AT_ONCE; index += 1) void next();
    return () => { live = false; };
  }, [review, turn]);
  const answers = review.sources.map(source => loaded.get(sourceKey(source))), done = answers.filter(Boolean).length, single = review.sources.length === 1;
  const previews = answers.flatMap(answer => answer && 'preview' in answer ? [answer.preview] : []), failed = answers.flatMap(answer => answer && 'error' in answer ? [answer.error] : []);
  const usedBy = (preview: SkillPreview, by: 'all' | 'mine') => { const use = shelf.use(preview.skill); return use?.by === by && use.digest === preview.skill.digest; };
  const canShare = !!shared?.list?.canAdd && !shared.readOnly;
  const forAll = previews.filter(({ skill }) => mayShareSkill(skill)), notForAll = previews.filter(({ skill }) => !mayShareSkill(skill));
  const missingAll = forAll.filter(preview => !usedBy(preview, 'all')), missingMine = previews.filter(preview => !usedBy(preview, 'all') && !usedBy(preview, 'mine'));
  const share = () => runShare(async () => {
    for (const { skill } of missingAll) {
      const reason = await shared!.change({ action: 'put', item: sharedSkillItem(skill), expected: sharedSkillEntry(shared, skill)?.stamp ?? null });
      if (reason) return reason;
    }
    return null;
  });
  const install = () => runInstall(() => shelf.install(missingMine.map(preview => preview.ticket)));
  const finish = (task: () => Promise<boolean>) => void task().then(good => { if (good) onBack(); });
  const use = review.skill && shelf.use(review.skill), entry = review.skill && sharedSkillEntry(shared, review.skill), update = previews.some(preview => preview.changed);
  const removeAll = use?.by === 'all' && entry?.canEdit && !shared?.readOnly ? () => runShare(() => shared!.change({ action: 'remove', kind: 'agent-skill', key: skillKey(review.skill!), expected: entry.stamp })) : undefined;
  const mine = review.skill && shelf.own.find(skill => skillKey(skill) === skillKey(review.skill!));
  const removeMine = use?.by === 'mine' && mine ? () => runInstall(() => shelf.remove(mine)) : undefined, ready = previews.length > 0 && done === review.sources.length;
  const sharing = ready && canShare && missingAll.length > 0, taking = ready && missingMine.length > 0, removal = removeAll ?? removeMine;
  const since = entry && [entry.addedBy && extensionCopy(language)('addedBy').replace('{name}', entry.addedBy), new Intl.DateTimeFormat(languageLocale(language), { day: 'numeric', month: 'short' }).format(entry.updatedAt)].filter(Boolean).join(' · ');
  return <div className="skill-review">
    <button type="button" className="text-button skill-back" disabled={busy} onClick={onBack}><ArrowLeft size={16} aria-hidden />{t('back')}</button>
    <h3 ref={heading} tabIndex={-1}><bdi>{review.title}</bdi></h3>
    {review.text && <p>{review.text}</p>}
    {review.pack?.plugins.filter(id => plugins.has(id)).map(id => <p key={id}><button type="button" className="text-button" disabled={busy} onClick={() => onPlugins(id)}>{t('goesWith', { name: plugins.get(id)! })}</button></p>)}
    {!!review.pack?.programs.length && <section aria-labelledby="skill-programs">
      <h4 id="skill-programs">{t('programs')}</h4><p>{t('programsInfo')}</p>
      <ul className="skill-programs">{review.pack.programs.map(program => <li key={program.id}>
        <button type="button" className="text-button" onClick={() => openSkillPage({ program: program.url })}>{program.name}<ExternalLink size={14} aria-hidden /></button>
        <span>{program.text[language]}{!program.required && ` (${t('optional')})`}</span></li>)}</ul>
    </section>}
    {done < review.sources.length && <p role="status" className="skill-loading">{t('loading', { n: done, m: review.sources.length })}</p>}
    {previews.map(preview => <Reviewed key={preview.skill.digest} preview={preview} single={single} t={t} about={shelf.listed(preview.skill)?.text[language]} since={single ? since : undefined} state={usedBy(preview, 'all') ? t('forAll') : usedBy(preview, 'mine') ? t('mine') : undefined} />)}
    {failed.length > 0 && <p role="alert">{[...new Set(failed)].map(reason => t.failure(reason)).join(' ')}{' '}
      {!failed.every(reason => FINAL.has(reason)) && <button type="button" className="text-button" disabled={busy || done < review.sources.length} onClick={() => {
        setLoaded(old => new Map([...old].filter(([, answer]) => 'preview' in answer))); setTurn(count => count + 1); }}>{t('retry')}</button>}</p>}
    {(ready || removal) && done === review.sources.length && <footer>
      {!project ? <p>{t('noProject')}</p> : <>
        {sharing || taking ? <p>{t('info')}{sharing && ' ' + t('allInfo')}{shared?.list && !canShare && !shared.readOnly && ' ' + t('leads')}</p>
          : ready && <p role="status">{t(previews.every(preview => usedBy(preview, 'all')) ? 'allUsed' : 'mineUsed')}</p>}
        {sharing && notForAll.length > 0 && <p>{t('onlyMine', { names: notForAll.map(({ skill }) => skill.title).join(', ') })}</p>}
        {(sharing || taking || removal) && <div>
          {sharing && <button type="button" className="primary-button" disabled={busy} onClick={() => finish(share)}>{t(update && use?.by === 'all' ? 'updateAll' : 'putAll')}</button>}
          {taking && !(update && use?.by === 'all') && <button type="button" className={sharing ? 'secondary-button' : 'primary-button'} disabled={busy}
            onClick={() => finish(install)}>{t(!shared ? update ? 'update' : 'put' : update ? 'updateMine' : 'putMine')}</button>}
          {removal && <button type="button" className={sharing || taking ? 'text-button' : 'secondary-button'} disabled={busy} onClick={() => finish(removal)}>{t(removeAll ? 'removeAll' : 'remove')}</button>}
        </div>}
      </>}
    </footer>}
  </div>;
}

function Reviewed({ preview, single, about, since, state, t }: { preview: SkillPreview; single: boolean; about?: string; since?: string; state?: string; t: Copy }) {
  const { skill, files, left, changed } = preview;
  const [open, setOpen] = useState(single);
  const body = <>
    {(single && about || preview.description) && <p><bdi>{single && about || preview.description}</bdi></p>}
    <dl>
      <div><dt>{t('source')}</dt><dd><bdi dir="ltr">{skill.repository}{skill.path && '/' + skill.path}</bdi>{' '}
        <button type="button" className="text-button" onClick={() => openSkillPage({ repository: skill.repository, revision: skill.revision, path: skill.path })}>{t('open')}<ExternalLink size={14} aria-hidden /></button></dd></div>
      <div><dt>{t('version')}</dt><dd><bdi dir="ltr" title={skill.revision}>{skill.revision.slice(0, 8)}</bdi>, {t('fixed')}</dd></div>
      <div><dt>{t('license')}</dt><dd>{licenseName(skill.license, t)}</dd></div>
      {since && <div><dt>{t('since')}</dt><dd>{since}</dd></div>}
    </dl>
    {changed && changed.length > 0 && <><h4>{t('changes')}</h4>{changed.map(file => <details key={file.path} className="skill-file" open={changed.length < 4}>
      <summary><bdi dir="ltr">{file.path}</bdi>{file.before === null ? ` (${t('added')})` : file.after === null ? ` (${t('removed')})` : ''}</summary>
      <pre className="skill-changes" dir="auto">{textChanges(file.before, file.after).map((line, index) => line.kind === 'gap' ? <span key={index} data-kind="gap">⋯</span>
        : <span key={index} data-kind={line.kind}><i aria-hidden>{line.kind === 'added' ? '+' : line.kind === 'removed' ? '−' : ' '}</i>{line.text || ' '}</span>)}</pre></details>)}</>}
    <h4>{t('files')}</h4>
    {files.map(file => <details key={file.path} className="skill-file" open={single && !changed && file.path === 'SKILL.md'}>
      <summary><bdi dir="ltr">{file.path}</bdi></summary><pre dir="auto">{file.text}</pre></details>)}
    {left.length > 0 && <p>{t('left')}: <bdi dir="ltr">{left.join(', ')}</bdi></p>}
  </>;
  return single ? <article className="skill-reviewed">{body}</article> : <article className="skill-reviewed">
    <details open={open} onToggle={event => setOpen(event.currentTarget.open)}><summary><strong><bdi>{skill.title}</bdi></strong>{state && <em>{state}</em>}
      <span>{about ?? skill.repository} · {licenseName(skill.license, t)}</span></summary>{open && body}</details></article>;
}
