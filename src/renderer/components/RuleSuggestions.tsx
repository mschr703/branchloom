import { useCallback, useContext, useState } from 'react';
import type { DeviceManagerScope } from '../../shared/device-manager';
import type { CorrectionSource, RuleSuggestion } from '../../shared/rule-suggestions';
import { SharedProject } from '../shared-project';
import { RuleAim } from './RuleAim';
import { ruleSuggestionText, type RuleSuggestionPhrase } from './rule-suggestion-language';
import { SuggestionDrafts, type DraftChoice } from './SuggestionDrafts';

/** Also tells the list of rules. */
export const RULES_CHANGED = 'branchloom:rules-changed';

const spoken = { message: 'Du an den Agenten', comment: 'Dein Kommentar zur Änderung', change: 'Dein Grund für die neue Aufgabe', manager: 'Du an den Manager' } as const satisfies Record<CorrectionSource, RuleSuggestionPhrase>;
const chosen = (choice: DraftChoice) => choice.accept ? { accept: true as const, ...(choice.text !== undefined && { body: choice.text }) } : { accept: false as const };

/** Rules that rest on a correction of the person. */
export function RuleSuggestions({ projectId, team, answer, cardId, ids, stamp, onOpenCard }: {
  projectId: string;
  /** A shared project. The drafts come from its chat, and what its owner accepts holds for the agents of everyone. */ team?: DeviceManagerScope;
  /** Only what stands below this answer in the chat of the team. */ answer?: string;
  /** Only what was said on this card. */ cardId?: string;
  /** Only what belongs to one answer. */ ids?: readonly string[];
  stamp?: string;
  onOpenCard?: (cardId: string) => void;
}) {
  const t = ruleSuggestionText.useText(), asks = !useContext(SharedProject) && !team;
  /** Only about how the agent writes to the person. */
  const [talk, setTalk] = useState<readonly string[]>([]);
  const read = useCallback(() => team ? window.studio?.teamRuleSuggestions?.(team) : window.studio?.ruleSuggestions?.(projectId), [projectId, team?.workspaceId, team?.memberId]);
  return <SuggestionDrafts<RuleSuggestion> read={read} changed={RULES_CHANGED} stamp={stamp} limit={2000} text={item => item.body}
    decide={(id, choice) => team ? window.studio.decideTeamRuleSuggestion({ ...team, id, ...chosen(choice) }) : window.studio.decideRuleSuggestion({ projectId, id, ...chosen(choice), ...(asks && choice.accept && { talkOnly: talk.includes(id) }) })}
    ask={asks ? ({ id }, busy) => <RuleAim talkOnly={talk.includes(id)} disabled={busy} onChange={only => setTalk(old => only ? [...old, id] : old.filter(item => item !== id))} /> : undefined}
    shows={item => (cardId === undefined || item.cardId === cardId) && (!ids || ids.includes(item.id)) && (!answer || item.answer === answer)}
    say={{ title: t('Als Projektregel merken?'), field: t('Regeltext'), accept: t('Übernehmen'), dismiss: t('Verwerfen'), kept: t('Gemerkt. Neue Agenten in diesem Projekt bekommen sie beim Start mit.'),
      hint: t(team ? 'Das siehst nur du. Was du übernimmst, bekommt jeder neue Agent in diesem Projekt beim Start mit, egal wer im Team ihn startet.' : 'Was du übernimmst, bekommt jeder neue Agent in diesem Projekt beim Start mit.') }}
    about={item => <p>{t.rich('{0}: {1}', !team ? t(spoken[item.source]) : item.author ? t.rich('{0} im Team-Chat', <bdi>{item.author}</bdi>) : t('Du im Team-Chat'), <q><bdi>{item.words}</bdi></q>)}
      {cardId === undefined && item.cardId && item.cardTitle ? <> · {onOpenCard ? <button type="button" onClick={() => onOpenCard(item.cardId!)}><bdi>{item.cardTitle}</bdi></button> : <bdi>{item.cardTitle}</bdi>}</> : null}</p>} />;
}
