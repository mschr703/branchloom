import { useState, type FormEvent } from 'react';
import { ArrowLeft, Search } from 'lucide-react';
import { skillTopics, type CatalogSkill, type RepositoryListing, type SkillFailure, type SkillPack, type SkillSourceRequest, type SkillTopic } from '../../shared/skill-library';
import type { LanguagePreference } from '../language';
import { askSkills, type SkillShelf } from '../use-skill-shelf';
import { SkillCell, SkillGrid } from './SkillCells';
import { licenseName, type SkillReviewRequest } from './SkillReview';
import { skillLibraryCopy } from './skill-library-copy';

/** How many of one area the overview shows. The rest is one click away. */
const FEW = 4;
const topicKeys = skillTopics.filter(topic => topic !== 'other');

export function SkillLibrary({ language, shelf, query, plugins, onReview, onNarrow }: {
  language: LanguagePreference; shelf: SkillShelf; query: string; /** Names of the plugins this app knows. */ plugins: Map<string, string>;
  onReview: (review: SkillReviewRequest) => void; /** A listing or an area opened, so an old search no longer fits. */ onNarrow: () => void;
}) {
  const t = skillLibraryCopy(language);
  const [topic, setTopic] = useState<SkillTopic>(), [address, setAddress] = useState('');
  const [listing, setListing] = useState<RepositoryListing>(), [searching, setSearching] = useState<string>(), [failure, setFailure] = useState<SkillFailure>();
  const catalog = shelf.view?.catalog, wanted = query.trim().toLocaleLowerCase();
  const fits = (...fields: string[]) => fields.some(field => field.toLocaleLowerCase().includes(wanted));
  async function browse(where: string) {
    setSearching(where); setFailure(undefined);
    const answer = await askSkills({ action: 'browse', address: where }, 'listing');
    setSearching(undefined);
    if ('error' in answer) setFailure(answer.error); else { setListing(answer.listing); onNarrow(); }
  }
  if (listing) {
    const found = listing.skills.filter(skill => fits(skill.title, skill.path));
    return <div className="skill-library">
      <button type="button" className="text-button skill-back" autoFocus onClick={() => { setListing(undefined); onNarrow(); }}><ArrowLeft size={16} aria-hidden />{t('back')}</button>
      <section aria-labelledby="skill-listing">
        <h3 id="skill-listing">{t('found', { n: listing.skills.length, name: listing.repository })}</h3>
        <p>{t('license')}: {licenseName(listing.license, t)}</p>
        {found.length ? <SkillGrid>{found.map(skill => {
          const { repository, revision } = listing, use = shelf.use({ repository, path: skill.path });
          return <SkillCell key={skill.path} title={skill.title} text={skill.path} state={use && t(use.by === 'all' ? 'forAll' : 'mine')}
            onOpen={() => onReview({ title: skill.title, skill: { repository, path: skill.path }, sources: [{ from: 'repository', repository, revision, path: skill.path }] })} />;
        })}</SkillGrid> : <p role="status">{t('empty')}</p>}
        {listing.truncated && <p role="status">{t('cut')}</p>}
      </section>
    </div>;
  }
  if (!catalog) return <div className="skill-library" aria-busy="true" />;
  const skills = catalog.skills.filter(skill => (!topic || skill.topic === topic) && fits(skill.title, skill.author, skill.text[language], skill.repository, t.topic(skill.topic)));
  const packs = catalog.packs.filter(pack => (!topic || pack.topic === topic) && fits(pack.title[language], pack.text[language], t.topic(pack.topic)));
  const collections = topic ? [] : catalog.collections.filter(item => fits(item.repository, item.text[language]));
  const cell = (skill: CatalogSkill) => {
    const use = shelf.use(skill), update = use && use.digest !== skill.digest;
    return <SkillCell key={skill.id} title={skill.title} text={skill.text[language]} state={use && t(update ? 'update' : use.by === 'all' ? 'forAll' : 'mine')} fresh={update}
      note={`${skill.author} · ${licenseName(skill.license, t)}`} onOpen={() => onReview({ title: skill.title, skill, sources: [{ from: 'catalog', id: skill.id }] })} />;
  };
  /** Says after the installation, and on every later visit, that nothing of a pack is missing. */
  const packState = (pack: SkillPack) => {
    const uses = pack.skills.map(id => { const skill = catalog.skills.find(item => item.id === id), use = skill && shelf.use(skill); return use && { by: use.by, old: use.digest !== skill.digest }; });
    if (!uses.length || !uses.every(use => !!use)) return null;
    const old = uses.some(use => use.old);
    return <em data-fresh={old || undefined}>{t(old ? 'update' : uses.every(use => use.by === 'all') ? 'forAll' : 'packReady')}</em>;
  };
  const open = (pack: SkillPack) => onReview({ title: pack.title[language], text: pack.text[language], pack,
    sources: pack.skills.map((id): SkillSourceRequest => ({ from: 'catalog', id })) });
  const groups = skillTopics.map(key => ({ key, skills: skills.filter(skill => skill.topic === key) })).filter(group => group.skills.length);
  const overview = !topic && !wanted;
  return <div className="skill-library">
    <div className="skill-topics" role="group" aria-label={t('topics')}>
      {[undefined, ...topicKeys].map(key => <button key={key ?? 'all'} type="button" aria-pressed={topic === key} onClick={() => setTopic(key)}>{key ? t.topic(key) : t('all')}</button>)}
    </div>
    {shelf.view?.failed && <p role="status">{t('offline')}{' '}<button type="button" className="text-button" onClick={() => void shelf.refresh()}>{t('retry')}</button></p>}
    {packs.length > 0 && <section aria-labelledby="skill-packs">
      <h3 id="skill-packs">{t('packs')}</h3>
      <div className="skill-packs">{packs.map(pack => <button key={pack.id} type="button" onClick={() => open(pack)}>
        <span className="skill-pack-title"><strong>{pack.title[language]}</strong>{packState(pack)}</span><span>{pack.text[language]}</span>
        <small>{[t('count', { n: pack.skills.length }), ...pack.plugins.flatMap(id => plugins.has(id) ? [t('goesWith', { name: plugins.get(id)! })] : []),
          ...pack.programs.filter(program => program.required).map(program => t('needs', { name: program.name }))].join(' · ')}</small>
      </button>)}</div>
    </section>}
    {groups.map(group => <section key={group.key} aria-labelledby={'skill-topic-' + group.key}>
      <h3 id={'skill-topic-' + group.key}>{t.topic(group.key)}</h3>
      <SkillGrid>{(overview ? group.skills.slice(0, FEW) : group.skills).map(cell)}</SkillGrid>
      {overview && group.skills.length > FEW && <button type="button" className="text-button" onClick={() => setTopic(group.key)}
        aria-label={t.topic(group.key) + ': ' + t('showAll', { n: group.skills.length })}>{t('showAll', { n: group.skills.length })}</button>}
    </section>)}
    {!packs.length && !groups.length && !collections.length && <p role="status">{t('empty')}</p>}
    {!topic && (overview || collections.length > 0) && <section aria-labelledby="skill-github">
      <h3 id="skill-github">{t('more')}</h3>
      <p>{t('moreInfo')}</p>
      <form className="skill-address" onSubmit={(event: FormEvent) => { event.preventDefault(); if (address.trim() && !searching) void browse(address); }}>
        <label htmlFor="skill-address">{t('address')}</label>
        <input id="skill-address" type="text" value={address} placeholder="github.com/…" spellCheck={false} autoComplete="off" dir="ltr" onChange={event => { setAddress(event.target.value); setFailure(undefined); }} />
        <button type="submit" className="secondary-button" disabled={!!searching || !address.trim()}><Search size={15} aria-hidden />{t(searching === address ? 'searching' : 'search')}</button>
      </form>
      {failure && <p role="alert">{t.failure(failure)}</p>}
      <SkillGrid>{collections.map(item => <SkillCell key={item.repository} title={item.repository} text={item.text[language]} busy={!!searching}
        state={searching === item.repository ? t('searching') : undefined} onOpen={() => void browse(item.repository)} />)}</SkillGrid>
    </section>}
  </div>;
}
