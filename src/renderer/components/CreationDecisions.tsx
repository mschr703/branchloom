import { useRef, useState } from 'react';
import type { CreationScope } from '../../shared/creations';
import { creationPhrases } from '../creations-language';
import { notifyInboxChanged } from '../decision-navigation';
import { useUiLanguage } from '../ui-language';
import { makesCreations, useCreations } from '../use-creations';
import { NotYet } from './CreationChecks';
import { CreationDetail, type CardChoice } from './CreationDetail';
import { CreationThing, kindNames, ListenButton } from './CreationThing';
import { useDecisionPart } from './DecisionParts';
import { DecisionRow } from './DecisionRow';
import { ListGlide } from './ListGlide';

interface Props { scope: CreationScope; /** The team, on the device that holds its project. */ host?: string; cards?: readonly CardChoice[]; onOpenCard?: (cardId: string) => void }

/** What waits in the collection for somebody to say that it fits. Only those see it who may say so. */
export function CreationDecisions(props: Props) { return <Waiting key={JSON.stringify(props.scope)} {...props} />; }

function Waiting({ scope, host, cards, onOpenCard }: Props) {
  const language = useUiLanguage(), t = creationPhrases.useText(), creations = useCreations(scope, host), { view, error, busy, run } = creations;
  const [open, setOpen] = useState<string>(), [back, setBack] = useState<string>(), [playError, setPlayError] = useState<unknown>(), list = useRef<HTMLDivElement>(null);
  const waiting = view?.checks?.may ? view.collection.filter(({ waits, notYet }) => waits && notYet === undefined) : [], detail = waiting.find(({ id }) => id === open), titles = new Map(cards?.map(card => [card.id, card.title])), failure = error ?? playError;
  useDecisionPart(waiting.length || failure !== undefined ? 'open' : view || !makesCreations() ? 'quiet' : 'loading');
  if (!waiting.length && failure === undefined) return null;
  const decide = async (step: Parameters<typeof run>[0]) => { if (await run(step)) { setOpen(undefined); setBack(undefined); notifyInboxChanged(); } };
  const pass = (creationId: string) => void decide({ action: 'passCreation', creationId }), giveBack = (creationId: string, say?: string) => void decide({ action: 'returnCreation', creationId, ...(say && { say }) });
  const answer = (id: string, which: string) => list.current?.querySelector<HTMLElement>(`[data-creation="${id}"] ${which}`);

  return <section className="decision-review-section" aria-label={t('Zu prüfen')}><h3>{t('Zu prüfen')}</h3>
    {waiting.length > 0 && <div className="decision-list" ref={list}>{waiting.map(item => <DecisionRow key={item.id} className="creation-decision" data-creation={item.id} heading="h4" language={language} icon="design" title={item.name} kind={t(kindNames[item.kind])}
      context={[item.by && t('Von {0}', item.by), item.cards.flatMap(id => titles.get(id) ?? []).join(', ')].filter(Boolean).join(' · ') || undefined}
      sign={<button type="button" className="decision-sign" tabIndex={-1} aria-hidden onClick={() => setOpen(item.id)}><CreationThing scope={scope} item={item} /></button>}
      actions={<><ListenButton scope={scope} item={item} onOpen={() => void run({ action: 'openSound', creationId: item.id })} onError={setPlayError} />
        <button type="button" className="decision-subaction" aria-haspopup="dialog" aria-label={t('„{0}“ ansehen', item.name)} onClick={() => setOpen(item.id)}>{t('Ansehen')}</button>
        <button type="button" className="secondary-button" data-not-yet aria-expanded={back === item.id} disabled={busy} aria-label={t('„{0}“ passt noch nicht', item.name)} onClick={() => setBack(back === item.id ? undefined : item.id)}>{t('Noch nicht')}</button>
        <button type="button" className="primary-button" disabled={busy} aria-label={t('„{0}“ passt', item.name)} onClick={() => pass(item.id)}>{t('Passt')}</button></>}>
      {back === item.id && <NotYet busy={busy} onSend={say => giveBack(item.id, say)} onClose={() => { setBack(undefined); answer(item.id, '[data-not-yet]')?.focus(); }} />}
    </DecisionRow>)}</div>}
    {!detail && failure !== undefined && <p role="alert" className="inline-error">{t.message(failure)}</p>}
    {detail && <CreationDetail key={detail.id} {...{ scope, cards, creations, onOpenCard }} item={detail} may={view!.may} needs={(view!.needs ?? []).filter(need => !need.creationId)} returnTo={() => answer(detail.id, '.decision-subaction')}
      onPass={() => pass(detail.id)} onReturn={say => giveBack(detail.id, say)} onClose={() => setOpen(undefined)} />}
    <ListGlide on={waiting.map(({ id }) => id).join()} within=".decision-page, .team-project-reviews" />
  </section>;
}
