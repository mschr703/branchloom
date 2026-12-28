import { useEffect, useId, useRef, useState } from 'react';
import { position, recommendation, sharedResponsibility, type TeamConflict } from '../../shared/team-conflict';
import { QUESTION_LIMIT, TOPIC_LIMIT, ruleForTopic, topicKey, type DecisionTopicChange } from '../../shared/team-decision-topics';
import type { TeamDecisions, TeamDecisionScope } from '../../shared/team-decision';
import type { TeamProjectMember } from '../../main/team-remote-client';
import { DECISIONS_CHANGED } from './DecisionDrafts';
import { TopicAnswer, TopicAssignment } from './TeamDecisionTopics';
import { decisionRowText } from './decision-row-language';
import { comparisonText } from './team-conflict-language';
import './team-conflict.css';

interface Props {
  conflict: TeamConflict; scope: TeamDecisionScope; groupId: string; lead: boolean; disabled: boolean;
  point: boolean; tested?: 'passed' | 'failed'; name: (id: string) => string; reload: () => void;
}

const clean = (text: string) => text.trim().replace(/\s+/gu, ' ');

export function TeamConflictComparison(props: Props) {
  const { conflict, point, tested, name } = props, t = comparisonText.useText();
  const [expanded, setExpanded] = useState(false);
  const proposed = [position(conflict.first)!, position(conflict.second)!], suggested = recommendation(conflict);
  const settled = conflict.state === 'decided' || conflict.state === 'revise';
  return <section className="team-conflict">
    {conflict.state === 'revise' ? <p>{t('Die Projektleitung muss die geänderte Absprache bestätigen.')}</p>
      : !settled && <p>{t('Nur die abhängigen Schritte warten.')}</p>}
    <details onToggle={event => setExpanded(event.currentTarget.open)}>
      <summary>{t('Vorschläge vergleichen')}</summary>
      <div className="team-conflict-options">{conflict.cards.map((id, i) => {
        const side = proposed[i]!;
        return <div key={id}><small><bdi>{name(id)}</bdi></small>
          <strong><bdi>{side.proposal}</bdi></strong>
          <dl><dt>{t('Einschränkung')}</dt><dd><bdi>{side.constraint}</bdi></dd>
            <dt>{t('Folge')}</dt><dd><bdi>{side.impact}</bdi></dd></dl>
        </div>;
      })}</div>
      {!settled && <>
        {suggested === null ? <p>{t('Vorerst bei der Absprache bleiben. Vergleicht, wie viel geprüfte Arbeit jede Variante verändert.')}</p>
          : <p><strong>{t.rich('Empfehlung · {0}', <bdi>{proposed[suggested]!.proposal}</bdi>)}</strong>{' '}
            {t('Nur dieser Vorschlag hält laut Agent die Absprache ein. Prüft, ob die bisherige Arbeit erhalten bleibt.')}</p>}
        {point ? <p>{conflict.measurements === 'match' ? t('Beide Messdateien passen zum vereinbarten Anschluss.')
          : conflict.measurements === 'differ' ? t('Die Messungen weichen vom vereinbarten Anschluss ab.')
          : t('Für den Anschluss fehlen vergleichbare Messungen.')}{' '}{t('Prüft die Verbindung in der Praxis. Gleiche Maße belegen keine Testfahrt.')}</p>
          : !tested && <p>{t('Für die Vorschläge fehlt ein gemeinsamer Test.')}</p>}
        {conflict.state === 'review' && <p role="status">{t('Der Stand hat sich geändert. Prüft beide Vorschläge erneut.')}</p>}
      </>}
      {expanded && <JointQuestion {...props} options={[proposed[0]!.proposal, proposed[1]!.proposal]} />}
    </details>
  </section>;
}

function JointQuestion({ conflict, scope, groupId, options, name, lead, disabled, reload }: Props & { options: [string, string] }) {
  const { workspaceId, projectId, memberId } = scope;
  const t = comparisonText.useText(), d = decisionRowText.useText(), list = useId();
  const [known, setKnown] = useState<TeamDecisions>(), [members, setMembers] = useState<TeamProjectMember[]>([]);
  const [subjects, setSubjects] = useState<string[]>(conflict.topics), [question, setQuestion] = useState('');
  const [assign, setAssign] = useState<number>(), [failed, setFailed] = useState(false), [retry, setRetry] = useState(0);
  const [saving, setSaving] = useState(false), sending = useRef(false), busy = disabled || saving;
  useEffect(() => {
    let current = true;
    Promise.all([window.studio.teamDecisions({ workspaceId, projectId, memberId }),
      window.studio.teamProjectMembers({ workspaceId, projectId, expectedMemberId: memberId })]).then(([result, people]) => {
      if (!current) return;
      if (!result.topics) { setFailed(true); return; }
      setKnown(result);
      setMembers(people.filter(m => m.canEditDraft && m.role !== 'viewer'));
      const prior = result.topics.questions.find(q => q.id === conflict.questionId);
      if (prior) setQuestion(prior.question);
    }, () => { if (current) setFailed(true); });
    return () => { current = false; };
  }, [workspaceId, projectId, memberId, conflict.questionId, retry]);

  async function send(change: DecisionTopicChange) {
    if (sending.current || disabled || failed) return false;
    sending.current = true;
    setSaving(true);
    try {
      const result = await window.studio.decideForTeam({ ...scope, action: 'topic', change });
      setKnown(result);
      window.dispatchEvent(new Event(DECISIONS_CHANGED));
      reload();
      return true;
    } catch { setFailed(true); return false; }
    finally { sending.current = false; setSaving(false); }
  }

  if (failed) return <p role="alert">{d('Prüfe die aktuelle Frage und die Zuständigkeit vor einem neuen Versuch.')}
    <button className="text-button" type="button" onClick={() => {
      setKnown(undefined); setFailed(false); setAssign(undefined); setRetry(value => value + 1); reload();
    }}>{d('Erneut laden')}</button></p>;
  const topics = known?.topics;
  if (!topics || !known) return null;
  const item = topics.questions.find(entry => entry.id === conflict.questionId);
  const winner = known.outcome ?? known.current.find(entry => entry.id === item?.decision);
  if (winner) return <p role="status">{t.rich('Beschlossen · {0}', <bdi>{winner.what} · {winner.by}</bdi>)}</p>;
  if (conflict.state === 'open' && item && !item.decision)
    return <TopicAnswer item={{ ...item, pair: item.pair === 'review' ? 'review' : undefined }} topics={topics} members={members} memberId={memberId} lead={false} send={send} busy={busy} revise={() => {}} />;
  if (!lead || !['review', 'compare'].includes(conflict.state)) return null;
  const rules = subjects.map(topic => ruleForTopic(topics.rules, topic));
  const [first, second] = rules, same = sharedResponsibility(first, second);
  if (assign !== undefined) {
    const topic = clean(subjects[assign]!);
    return <TopicAssignment members={members} previous={topics.rules.find(rule => topicKey(rule.topic) === topicKey(topic))}
      initialTopic={topic} send={send} busy={busy} close={() => setAssign(undefined)} />;
  }
  return <form className="own-decision" onSubmit={event => {
    event.preventDefault();
    if (!same || !first || !second || !subjects.every(clean) || !clean(question)) return;
    void send({ kind: 'ask', topic: clean(subjects[0]!), rule: first.id, question: clean(question), options,
      previous: conflict.questionId ? { id: conflict.questionId, decision: null } : null,
      conflict: { groupId, stamp: conflict.stamp, otherTopic: clean(subjects[1]!), otherRule: second.id } });
  }}>
    <datalist id={list}>{topics.rules.map(rule => rule.topic && <option key={rule.id} value={rule.topic} />)}</datalist>
    {conflict.cards.map((id, i) => <fieldset disabled={busy} key={id}>
      <legend>{t('Thema für {0}', name(id))}</legend>
      <input aria-label={t('Thema für {0}', name(id))} list={list} readOnly={!!conflict.topics[i]} maxLength={TOPIC_LIMIT}
        value={subjects[i]} onChange={event => setSubjects(subjects.map((value, j) => i === j ? event.target.value : value))} />
      <p><bdi>{members.filter(member => rules[i]?.members.includes(member.id)).map(member => member.displayName).join(' · ')}</bdi>
        {!same && clean(subjects[i]!) && <button className="text-button" type="button" onClick={() => setAssign(i)}>{d('Zuständigkeit festlegen')}</button>}</p>
    </fieldset>)}
    {!same ? <p>{t('Für beide Themen müssen dieselben Personen zuständig sein.')}</p> : <>
      <label>{d('Frage')}<input maxLength={QUESTION_LIMIT} value={question} disabled={busy} onChange={event => setQuestion(event.target.value)} /></label>
      <div><p>{t('Das Team sieht beide Vorschläge, Folgen und die Empfehlung. Der Beschluss enthält auch die gewählte Begründung.')}</p>
        <button type="submit" className="secondary-button" disabled={busy || !subjects.every(clean) || !clean(question)}>{t('Gemeinsame Frage vorlegen')}</button></div>
    </>}
  </form>;
}
