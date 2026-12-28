import { useId, useState } from 'react';
import { CHOICE_LIMIT, QUESTION_LIMIT, TOPIC_LIMIT, ruleForTopic, topicKey,
  type DecisionQuestion, type DecisionRule, type DecisionTopicChange, type DecisionTopics } from '../../shared/team-decision-topics';
import type { TeamProjectMember } from '../../main/team-remote-client';
import { DELIVERY_WINDOW } from '../../shared/topic-delegation';
import { delegationText } from './delegation-language';
import { comparisonText } from './team-conflict-language';
import { decisionRowText } from './decision-row-language';

type Person = Pick<TeamProjectMember, 'id' | 'displayName' | 'role' | 'roleRevision' | 'canEditDraft'>;
type Send = (change: DecisionTopicChange) => Promise<boolean>;
interface Props { topics: DecisionTopics; members: Person[]; memberId: string; lead: boolean; busy: boolean; send: Send }
const clean = (text: string) => text.trim().replace(/\s+/gu, ' ');

export function TopicAssignment({ members, previous, initialTopic, close, busy, send, canDelegate }: Pick<Props, 'members' | 'busy' | 'send'> & { previous?: DecisionRule; initialTopic?: string; canDelegate?: boolean; close: () => void }) {
  const t = decisionRowText.useText(), [topic, setTopic] = useState(previous?.topic ?? initialTopic ?? '');
  const d = delegationText.useText();
  const [now, setNow] = useState(!!previous?.delegation?.now), [wait, setWait] = useState(!!previous?.delegation?.minutes);
  const [minutes, setMinutes] = useState(String(previous?.delegation?.minutes ?? 60));
  const allow = canDelegate && !!clean(topic);
  const [picked, setPicked] = useState(() => members.filter(m => previous?.members.includes(m.id)));
  const valid = (!allow || !wait || Number.isInteger(+minutes) && +minutes >= 1 && +minutes <= 1440) && picked.length > 0 && picked.every(p => members.some(m => m.id === p.id && m.roleRevision === p.roleRevision));
  return <form className="own-decision" onSubmit={async event => {
    event.preventDefault();
    if (valid && !busy && await send({ kind: 'assign', topic: clean(topic), previous: previous?.id ?? null,
      ...(allow && (now || wait) && { delegation: { now, minutes: wait ? +minutes : null } }),
      members: picked.map(({ id, roleRevision }) => ({ id, roleRevision })) })) close();
  }}>
    <label>{t('Thema')} <span>{t('Leer lassen für den Projektstandard.')}</span>
      <input maxLength={TOPIC_LIMIT} value={topic} readOnly={!!previous || !!initialTopic} onChange={event => setTopic(event.target.value)} /></label>
    <fieldset disabled={busy}><legend>{t('Eine oder zwei Personen auswählen. Eine Entscheidung reicht.')}</legend>
      {members.map(person => {
        const checked = picked.some(p => p.id === person.id);
        return <label key={person.id}><input type="checkbox" checked={checked} disabled={!checked && picked.length >= 2}
          onChange={() => setPicked(checked ? picked.filter(p => p.id !== person.id) : [...picked, person])} /><bdi>{person.displayName}</bdi></label>;
      })}
    </fieldset>
    {allow && <fieldset disabled={busy}><legend>{d('Geprüfte Anschlüsse im Entwurf')}</legend>
      <label><input type="checkbox" checked={now} onChange={event => setNow(event.target.checked)} />{d('Sofort beibehalten')}</label>
      <label><input type="checkbox" checked={wait} onChange={event => setWait(event.target.checked)} />{d('Nach Wartezeit beibehalten')}</label>
      {wait && <label>{d('Wartezeit in Minuten (1–1440)')}
        <input type="number" min={1} max={1440} required value={minutes} onChange={event => setMinutes(event.target.value)} /></label>}
      <p>{now || wait ? d('Nur für den geprüften Anschluss. Pläne und Freigaben bleiben unverändert.') : d('Immer fragen')}</p>
    </fieldset>}
    <div><p>{t('Planübernahmen brauchen weiterhin die Freigabe der Projektleitung.')}</p>
      <button type="button" className="text-button" disabled={busy} onClick={close}>{t('Abbrechen')}</button>
      <button type="submit" className="secondary-button" disabled={busy || !valid}>{t('Zuständigkeit speichern')}</button></div>
  </form>;
}

const names = (rule: DecisionRule | undefined, members: Person[]) => members.filter(m => rule?.members.includes(m.id)).map(m => m.displayName).join(' · ');

function Question({ topics, members, previous, close, busy, send }: Pick<Props, 'topics' | 'members' | 'busy' | 'send'> & { previous?: DecisionQuestion; close: () => void }) {
  const t = decisionRowText.useText(), list = useId(), [topic, setTopic] = useState(previous?.topic ?? '');
  const [question, setQuestion] = useState(previous?.question ?? ''), [first, setFirst] = useState(previous?.options[0] ?? ''), [second, setSecond] = useState(previous?.options[1] ?? '');
  const rule = ruleForTopic(topics.rules, topic), who = names(rule, members);
  const ready = !!who && clean(topic) && clean(question) && clean(first) && clean(second) && topicKey(first) !== topicKey(second);
  return <form className="own-decision" onSubmit={async event => {
    event.preventDefault();
    if (ready && rule && !busy && await send({ kind: 'ask', topic: clean(topic), question: clean(question), rule: rule.id, options: [clean(first), clean(second)],
      previous: previous ? { id: previous.id, decision: previous.decision } : null })) close();
  }}>
    <label>{t('Thema')}<input autoFocus={!previous} list={list} readOnly={!!previous} maxLength={TOPIC_LIMIT} value={topic} onChange={event => setTopic(event.target.value)} /></label>
    <datalist id={list}>{topics.rules.map(item => item.topic && <option key={item.id} value={item.topic} />)}</datalist>
    <p>{who ? t.rich('Zuständig · {0}. Eine Entscheidung reicht.', <bdi>{who}</bdi>) : t('Bitte zuerst die Zuständigkeit klären.')}</p>
    <label>{t('Frage')}<input autoFocus={!!previous} maxLength={QUESTION_LIMIT} value={question} onChange={event => setQuestion(event.target.value)} /></label>
    <label>{t('Option A')}<input maxLength={CHOICE_LIMIT} value={first} onChange={event => setFirst(event.target.value)} /></label>
    <label>{t('Option B')}<input maxLength={CHOICE_LIMIT} value={second} onChange={event => setSecond(event.target.value)} /></label>
    <div><p>{previous?.decision || previous?.replaces ? t('Der bisherige Beschluss gilt bis zur neuen Entscheidung.') : t('Alle im Projekt sehen Frage und Optionen.')}</p>
      <button type="button" className="text-button" disabled={busy} onClick={close}>{t('Abbrechen')}</button>
      <button type="submit" className="secondary-button" disabled={busy || !ready}>{previous ? t('Erneut vorlegen') : t('Frage vorlegen')}</button></div>
  </form>;
}

export function TopicAnswer({ item, topics, members, memberId, send, busy, lead, revise }: Props & { item: DecisionQuestion; revise: () => void }) {
  const t = decisionRowText.useText(), [choice, setChoice] = useState<0 | 1>(), group = useId();
  const c = comparisonText.useText(), d = delegationText.useText();
  const options = item.deadline ? [d('Im Entwurf beibehalten'), d('Anschluss erneut prüfen')] : item.options;
  const rule = ruleForTopic(topics.rules, item.topic), active = rule?.id === item.rule ? rule : undefined;
  const who = names(active, members), canAnswer = item.pair !== 'review' && active?.members.includes(memberId) && members.some(m => m.id === memberId);
  return <form className="own-decision decision-question" onSubmit={event => {
    event.preventDefault();
    if (canAnswer && !busy && choice !== undefined) void send({ kind: 'answer', id: item.id, option: choice });
  }}>
    <strong><bdi>{item.topic}</bdi> · <bdi>{item.question}</bdi></strong>
    <p>{who ? t.rich('Zuständig · {0}. Eine Entscheidung reicht.', <bdi>{who}</bdi>) : t('Bitte zuerst die Zuständigkeit klären.')}</p>
    {(item.deadline?.state === 'pending' || item.deadline?.state === 'delivery') && item.deadline.due && <div>
      <p>{item.deadline.state === 'delivery'
        ? d('Eine laufende Managerantwort kann noch bis {0} eintreffen.', new Date(item.deadline.due + DELIVERY_WINDOW).toLocaleString())
        : d('Der geöffnete Manager darf ab {0} entscheiden.', new Date(item.deadline.due).toLocaleString())}</p>
      {(canAnswer || topics.canDelegate) && <>
        <button type="button" className="secondary-button" disabled={busy}
          onClick={() => void send({ kind: 'wait', id: item.id, reason: 'wait' })}>{d('Warten')}</button>
        <button type="button" className="text-button" disabled={busy}
          onClick={() => void send({ kind: 'wait', id: item.id, reason: 'object' })}>{d('Widersprechen')}</button>
      </>}
    </div>}
    {(item.deadline?.state === 'wait' || item.deadline?.state === 'object') && <p role="status">{d('Automatik gestoppt. Eine zuständige Person entscheidet.')}</p>}
    {item.deadline?.state === 'expired' && <p>{d('Wartezeit abgelaufen. Bitte selbst entscheiden.')}</p>}
    {item.pair === 'review' && <p>{c('Der Stand hat sich geändert. Prüft beide Vorschläge erneut.')}</p>}
    {typeof item.pair === 'object' && <>
      <p>{c('Erwartete Folgen laut Agenten')}</p>
      {item.pair.impacts.map((impact, i) => <p key={i}><strong><bdi>{item.options[i]}</bdi></strong> · <bdi>{impact}</bdi></p>)}
      {/* Older servers also send a preference for a bare agent claim. Only the comparison carries the measurements. */}
      <p>{c('Diese Frage enthält keine Prüfbelege. Vergleicht beide Vorschläge vor der Wahl.')}</p>
    </>}
    {canAnswer ? <fieldset disabled={busy}><legend>{t('Option wählen')}</legend>
      {([0, 1] as const).map(index => <label key={index}><input type="radio" name={group}
        checked={choice === index} onChange={() => setChoice(index)} /><bdi>{options[index]}</bdi></label>)}
    </fieldset> : <p><bdi>{options[0]}</bdi> · <bdi>{options[1]}</bdi></p>}
    <div>{canAnswer && <p>{t('Planübernahmen brauchen weiterhin die Freigabe der Projektleitung.')}</p>}
      {item.deadline && topics.canDelegate && <button type="button" className="text-button" disabled={busy}
        onClick={() => void send({ kind: 'retire', id: item.id })}>{d('Frage ohne Beschluss schließen')}</button>}
      {lead && !item.pair && !item.deadline && <button type="button" className="text-button" disabled={busy} onClick={revise}>{t('Frage ändern')}</button>}
      {canAnswer && <button type="submit" className="secondary-button" disabled={busy || choice === undefined}>{t('Verbindlich entscheiden')}</button>}</div>
  </form>;
}

export function TeamDecisionTopics(props: Props & { revision?: DecisionQuestion; closeRevision: () => void }) {
  const t = decisionRowText.useText(), { topics, lead, busy, send, revision, closeRevision } = props;
  const members = props.members.filter(m => m.canEditDraft && m.role !== 'viewer');
  const [editing, edit] = useState<{ kind: 'assign'; prior?: DecisionRule } | { kind: 'ask'; prior?: DecisionQuestion }>();
  const close = () => { edit(undefined); closeRevision(); };
  const drafting = revision ? { kind: 'ask' as const, prior: revision } : editing;
  const canManage = lead && members.some(m => m.id === props.memberId && (m.role === 'owner' || m.role === 'admin'));
  return <>
    {canManage && !drafting && <>
      <details><summary>{t('Zuständigkeiten')}</summary>
        <ul>{topics.rules.map(rule => <li key={rule.id}><div><bdi>{rule.topic || t('Projektstandard')}</bdi>
          <small><bdi>{names(rule, members) || t('Bitte zuerst die Zuständigkeit klären.')}</bdi></small></div>
          <button type="button" className="text-button" disabled={busy} onClick={() => edit({ kind: 'assign', prior: rule })}>{t('Ändern')}</button></li>)}</ul>
        <button type="button" className="text-button" disabled={busy} onClick={() => edit({ kind: 'assign' })}>{t('Zuständigkeit festlegen')}</button>
      </details>
      {!!topics.rules.length && <button type="button" className="text-button" disabled={busy} onClick={() => edit({ kind: 'ask' })}>{t('Frage vorlegen')}</button>}
    </>}
    {canManage && drafting && <div>{drafting.kind === 'assign'
      ? <TopicAssignment members={members} canDelegate={topics.canDelegate} previous={drafting.prior} close={close} busy={busy} send={send} />
      : <Question key={drafting.prior?.id} topics={topics} members={members} previous={drafting.prior} close={close} busy={busy} send={send} />}</div>}
    {topics.questions.map(item => !item.decision && <TopicAnswer key={item.id} {...props} members={members} item={item}
      lead={canManage && !drafting} revise={() => edit({ kind: 'ask', prior: item })} />)}
  </>;
}
