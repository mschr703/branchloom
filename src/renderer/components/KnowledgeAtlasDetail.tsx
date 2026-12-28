import { useState, type Ref } from 'react';
import { ArrowUpRight, Telescope, X } from 'lucide-react';
import type { AtlasAlike, AtlasData, AtlasNode } from '../knowledge-atlas';
import type { AtlasTone } from '../knowledge-atlas-view';
import type { LanguagePreference } from '../language';
import { RelatedFacts } from './KnowledgeFacts';
import { atlasText, kindName, relationName, stateName } from './knowledge-atlas-language';

const longest = 620;
const excerpt = (text: string) => { const plain = text.replace(/\[\[([^\]]+)\]\]/g, '$1'), letters = [...plain]; return letters.length > longest ? letters.slice(0, longest).join('').trimEnd() + '…' : plain; };

/** What is stored about one source and what it hangs together with. */
export function KnowledgeAtlasDetail({ node, data, alike, tones, team, language, when, exploring, nameOf, onSelect, onExplore, onOpen, onClose, ref }: {
  node: AtlasNode; data: AtlasData; alike: readonly AtlasAlike[]; tones: ReadonlyMap<string, AtlasTone>; team: boolean; language: LanguagePreference;
  when: (date: string) => string; exploring: boolean; nameOf: (node: AtlasNode) => string;
  onSelect: (id: string) => void; onExplore: () => void; onOpen?: () => void; onClose: () => void; ref?: Ref<HTMLElement>;
}) {
  const t = (key: Parameters<typeof atlasText>[1], value?: string | number) => atlasText(language, key, value);
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const byId = new Map(data.nodes.map(item => [item.id, item]));
  const connected = new Map<string, AtlasNode[]>();
  for (const link of data.links) {
    if (link.from !== node.id && link.to !== node.id) continue;
    const outgoing = link.from === node.id, other = byId.get(outgoing ? link.to : link.from);
    if (!other) continue;
    const name = relationName(language, link.kind, outgoing);
    connected.set(name, [...connected.get(name) ?? [], other]);
  }
  for (const list of connected.values()) list.sort((a, b) => b.date.localeCompare(a.date));
  const similar = alike.flatMap(pair => { const other = pair.from === node.id ? byId.get(pair.to) : pair.to === node.id ? byId.get(pair.from) : undefined; return other ? [{ other, words: pair.words }] : []; });
  const meta = [node.kind === 'run' ? node.agent?.name : data.columns.find(column => column.id === node.column)?.name, node.state && stateName(language, node.state), node.date && when(node.date)].filter(Boolean);
  const peopleOf = (part: 'assigned' | 'worked') => (data.people ?? []).filter(person => person[part].includes(node.id)).map(person => person.name).join(', ');
  const topics = [...node.area ? [node.area] : [], ...node.labels];
  const entry = (other: AtlasNode, note?: string) => <li key={other.id}><button type="button" onClick={() => onSelect(other.id)}>
    <i className="atlas-dot" data-kind={other.kind} data-tone={tones.get(other.id)} data-state={other.state} aria-hidden="true" /><span>{nameOf(other)}{note && <small>{note}</small>}</span></button></li>;
  const text = excerpt(node.text), lead = node.kind === 'run' ? 'lastLines' : team ? 'nextStep' : null;
  return <aside className="atlas-detail" aria-label={node.title} ref={ref}>
    <header><i className="atlas-dot" data-kind={node.kind} data-tone={tones.get(node.id)} data-state={node.state} aria-hidden="true" /><span>{kindName(language, node.kind)}</span>
      <button type="button" className="icon-button" aria-label={t('close')} title={t('close')} onClick={onClose}><X size={16} aria-hidden="true" /></button></header>
    <h3>{node.title}</h3>
    {meta.length > 0 && <p className="atlas-meta">{meta.join(' · ')}</p>}
    {(['assigned', 'worked'] as const).map(part => { const names = peopleOf(part); return names && <p key={part} className="atlas-meta">{t(part, names)}</p>; })}
    {topics.length > 0 && <p className="atlas-topics">{topics.map((topic, index) => <span key={index}>{topic}</span>)}</p>}
    {text ? <>{lead && <h4>{t(lead)}</h4>}<p className="atlas-text" data-output={node.kind === 'run' || undefined}>{text}</p></>
      : team && node.kind === 'task' ? null : <p className="atlas-text is-missing">{t(node.kind === 'run' ? team ? 'teamOutput' : 'noOutput' : 'noText')}</p>}
    <div className="atlas-actions">
      {onOpen && <button type="button" className="primary-button" onClick={onOpen}>{t(node.kind === 'note' ? 'openNote' : node.kind === 'run' && !team ? 'openRun' : 'openTask')}<ArrowUpRight size={15} aria-hidden="true" /></button>}
      {!exploring && (connected.size > 0 || similar.length > 0) && <button type="button" className="secondary-button" onClick={onExplore}><Telescope size={15} aria-hidden="true" />{t('explore')}</button>}
    </div>
    <RelatedFacts node={node} />
    <h4>{t('connected')}</h4>
    {connected.size ? [...connected].map(([name, others]) => <section key={name} aria-label={name}><h5>{name}{others.length > 1 && <small>{others.length}</small>}</h5>
      <ul>{(open.has(name) ? others : others.slice(0, 4)).map(other => entry(other))}</ul>
      {!open.has(name) && others.length > 4 && <button type="button" className="text-button" onClick={() => setOpen(old => new Set(old).add(name))}>{t('more', others.length - 4)}</button>}
    </section>) : <p className="atlas-none">{t('alone')}</p>}
    {similar.length > 0 && <><h4>{t('sameWords')}</h4><ul className="is-alike">{similar.slice(0, 5).map(({ other, words }) => entry(other, t('share', words.join(', '))))}</ul></>}
  </aside>;
}
