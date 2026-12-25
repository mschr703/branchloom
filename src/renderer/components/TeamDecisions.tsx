import { useCallback, useEffect, useRef, useState } from 'react';
import { Handshake } from 'lucide-react';
import { DECISION_TEXT } from '../../shared/decisions';
import { plain } from '../../shared/telling-words';
import { TEAM_DECISION_REASON, type DecideForTeam, type DecisionPost, type TeamDecision, type TeamDecisionDraft, type TeamDecisionList as Decided, type TeamDecisions, type TeamDecisionScope } from '../../shared/team-decision';
import { useVisibleInboxRefresh } from '../inbox-refresh';
import { DECISIONS_CHANGED } from './DecisionDrafts';
import { decisionRowText } from './decision-row-language';
import { DecisionForm, useOwnDecision } from './OwnDecisions';
import { SuggestionDrafts } from './SuggestionDrafts';

/** Drafts and list look at the same moment. The server gets one question. */
const asking = new Map<string, Promise<TeamDecisions>>();
function read({ workspaceId, projectId, memberId }: TeamDecisionScope): Promise<TeamDecisions> | undefined {
  const key = JSON.stringify([workspaceId, projectId, memberId]), running = asking.get(key);
  if (running || !window.studio?.teamDecisions) return running;
  const answer = window.studio.teamDecisions({ workspaceId, projectId, memberId }).finally(() => { if (asking.get(key) === answer) asking.delete(key); });
  asking.set(key, answer);
  return answer;
}
/** An answer that is still under way does not know of it. */
const decide = (input: DecideForTeam) => window.studio.decideForTeam(input).finally(() => asking.clear());

const same = (scope: TeamDecisionScope) => [scope.workspaceId, scope.projectId, scope.memberId] as const;

/** What the manager read out of the chat as decided. Only the owner has them. */
export function TeamDecisionDrafts({ scope, answer }: { scope: TeamDecisionScope; /** Only what stands below this answer in the chat. */ answer?: string }) {
  const t = decisionRowText.useText();
  const look = useCallback(() => read(scope)?.then(({ drafts }) => drafts), same(scope));
  return <SuggestionDrafts<TeamDecisionDraft> read={look} changed={DECISIONS_CHANGED} limit={DECISION_TEXT} text={item => item.what} shows={answer === undefined ? undefined : item => item.answer === answer}
    decide={(id, choice) => decide({ ...scope, action: 'draft', id, ...(choice.accept ? { keep: true, ...(choice.text !== undefined && { what: choice.text }) } : { keep: false }) })}
    say={{ title: t('Als Entscheidung merken?'), field: t('Was ist entschieden?'), accept: t('Merken'), dismiss: t('Nicht merken'), kept: t('Gemerkt. Der Manager fragt das nicht noch einmal.'),
      hint: t('Das siehst nur du. Was du merkst, steht danach für alle im Team-Chat, und passende Karten bekommen es beim Start mit.') }}
    about={({ why, words, author, replaces, cards }) => <>
      {why && !plain(words).includes(plain(why).trim()) && <p>{t.rich('Warum: {0}', <bdi>{why}</bdi>)}</p>}
      {replaces.map(old => <p key={old.id}>{t.rich('Ersetzt: {0}', <s><bdi>{old.what}</bdi></s>)}</p>)}
      <p>{author === undefined ? t.rich('Du im Team-Chat: {0}', <q><bdi>{words}</bdi></q>) : <Said by={author} words={words} />}{cards.map(card => <span key={card.id}> · <bdi>{card.title}</bdi></span>)}</p>
    </>} />;
}

function Said({ by, words }: { by: string; words: string }) {
  return decisionRowText.useText().rich('{0} im Team-Chat: {1}', <bdi>{by}</bdi>, <q><bdi>{words}</bdi></q>);
}

/** What the whole team decided in this project. Everybody in it reads it, owner and admins decide. */
export function TeamDecisionList({ scope, canDecide }: { scope: TeamDecisionScope; canDecide: boolean }) {
  const t = decisionRowText.useText(), own = useOwnDecision(JSON.stringify(same(scope)));
  const [known, setKnown] = useState<Decided>(), [all, setAll] = useState(false), [busy, setBusy] = useState(false), [error, setError] = useState<{ by: DecideForTeam['action']; text: string }>();
  const latest = useRef(0);
  async function look() {
    const turn = ++latest.current, found = await read(scope)?.catch(() => null);
    if (found && turn === latest.current) setKnown(found);
  }
  useEffect(() => {
    const again = () => void look();
    again();
    window.addEventListener(DECISIONS_CHANGED, again);
    return () => { latest.current++; window.removeEventListener(DECISIONS_CHANGED, again); };
  }, same(scope));
  useVisibleInboxRefresh(() => { if (!busy) void look(); });
  async function tell(input: DecideForTeam) {
    setBusy(true); setError(undefined);
    try { await decide(input); return true; } catch (reason) { setError({ by: input.action, text: t.message(reason) }); return false; }
    finally { setBusy(false); window.dispatchEvent(new Event(DECISIONS_CHANGED)); }
  }
  if (!known || !canDecide && !known.current.length && !known.replaced.length) return null;
  const { current, replaced } = known, shown = all ? current : current.slice(0, 3), who = ({ by, byId }: TeamDecision) => byId === scope.memberId ? t('Du') : <bdi>{by}</bdi>;
  const effect = t('Der Manager fragt dann nicht noch einmal, und passende Karten bekommen sie beim Start mit.');
  return <section className="decision-finished own-decisions team-decisions" aria-label={t('Entscheidungen des Teams')}>
    <header><h3 data-glide>{t('Entscheidungen des Teams')}</h3>
      {canDecide && !own.open && <button type="button" className="secondary-button" onClick={() => { setError(undefined); own.start(); }}>{t('Entscheidung festhalten')}</button>}</header>
    {own.open && canDecide ? <DecisionForm place={JSON.stringify(same(scope))} known={current} longest={TEAM_DECISION_REASON} error={error?.by === 'keep' ? error.text : undefined} onClose={saved => { setError(undefined); own.close(saved); }}
      hint={`${t('Steht danach für alle im Team-Chat.')} ${effect}`} save={decision => tell({ ...scope, action: 'keep', ...decision })} /> : null}
    {own.saved && <p className="sr-only" role="status">{t('Festgehalten: {0}', own.saved)}</p>}
    {error && error.by !== 'keep' && <p className="inline-error" role="alert">{error.text}</p>}
    {!current.length && !replaced.length && !own.open && !own.saved && <p>{effect}</p>}
    {current.length > 0 && <ul>{shown.map(item => <li data-glide key={item.id}>
      <Handshake className="decision-icon" size={17} aria-hidden="true" />
      <div><strong><bdi>{item.what}</bdi></strong>
        {item.why ? <p><bdi>{item.why}</bdi></p> : item.said && <p><Said {...item.said} /></p>}
        <small>{who(item)} · <time dateTime={item.at}>{t.date(item.at, { dateStyle: 'medium' })}</time></small></div>
      {canDecide && <button type="button" className="text-button" disabled={busy} onClick={() => void tell({ ...scope, action: 'withdraw', id: item.id })}>{t('Gilt nicht mehr')}</button>}
    </li>)}</ul>}
    {current.length > shown.length && <button type="button" className="text-button" onClick={() => setAll(true)}>{t('{0} weitere zeigen', current.length - shown.length)}</button>}
    {replaced.length > 0 && <details><summary>{t('{0} frühere', replaced.length)}</summary><ul>{replaced.map(item => <li key={item.id}>
      <div><s><bdi>{item.what}</bdi></s><small>{item.replaced!.now ? t.rich('Jetzt: {0}', <bdi>{item.replaced!.now.what}</bdi>) : t.rich('Zurückgenommen von {0}', <bdi>{item.replaced!.by}</bdi>)}</small></div>
      {canDecide && <button type="button" className="text-button" disabled={busy} onClick={() => void tell({ ...scope, action: 'restore', id: item.id })}>{t('Gilt wieder')}</button>}
    </li>)}</ul></details>}
  </section>;
}

/** A message in the chat of the team that decides something. `replaced`: what became of it further down. */
export function TeamDecisionMessage({ post, replaced }: { post: DecisionPost; replaced?: TeamDecision['replaced'] }) {
  const t = decisionRowText.useText();
  if (post.kind === 'withdrawn') return <div className="chat-decision is-over"><small><Handshake size={14} aria-hidden="true" />{t('Gilt nicht mehr')}</small><s><bdi>{post.old.what}</bdi></s></div>;
  const what = <bdi>{post.what}</bdi>;
  return <div className={`chat-decision ${replaced ? 'is-over' : ''}`}><small><Handshake size={14} aria-hidden="true" />{t('Entschieden')}</small>
    {replaced ? <><s>{what}</s><p>{replaced.now ? t.rich('Jetzt: {0}', <bdi>{replaced.now.what}</bdi>) : t('Gilt nicht mehr')}</p></> : <strong>{what}</strong>}
    {post.why && <p><bdi>{post.why}</bdi></p>}
    {post.said && <p><Said {...post.said} /></p>}
    {post.replaces.map(old => <p key={old.id}>{t.rich('Ersetzt: {0}', <s><bdi>{old.what}</bdi></s>)}</p>)}
    {post.cards.length > 0 && <p>{t.rich('Für: {0}', <bdi>{post.cards.map(({ title }) => title).join(', ')}</bdi>)}</p>}
  </div>;
}
