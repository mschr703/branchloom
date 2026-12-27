import { useState } from 'react';
import type { ChatCardSplitDraft, ProjectChatSuggestion } from '../../shared/project-chat';
import type { ProjectSnapshot } from '../../shared/types';
import type { LanguagePreference } from '../language';
import { phraseBook } from '../phrase-book';
import { CardSplitPanel } from './CardSplitPanel';
import { NextPlannedCard } from './NextPlannedCard';
import { useCardText } from './card-phrases-language';

const copy = phraseBook({
  'Karte aufteilen': ['Split card', 'Diviser la carte', '拆分卡片', 'Разделить карточку'],
  'Die ursprüngliche Karte bleibt erhalten. Du kannst die Aufteilung hier bearbeiten oder mir im Chat sagen, was du ändern möchtest.': [
    'The original card stays as it is. Edit the split here or tell me in chat what you want to change.',
    'La carte d’origine reste intacte. Modifie la répartition ici ou dis-moi dans la discussion ce que tu veux changer.',
    '原卡片会保留。你可以在这里编辑，也可以在聊天里告诉我想怎么调整。', 'Исходная карточка сохранится. Измени разбивку здесь или напиши в чате, что поправить.'],
  'Die Ausgangskarte hat sich geändert. Lass die Aufteilung erneut planen.': [
    'The original card changed. Ask for a new split.', 'La carte d’origine a changé. Demande une nouvelle répartition.',
    '原卡片已更改，请重新规划拆分。', 'Исходная карточка изменилась. Попроси разбить её заново.'],
  'Teilkarten angelegt. Kein Agent wurde gestartet.': ['Cards created. No agent started.', 'Sous-cartes créées. Aucun agent n’a démarré.', '已创建子卡片，未启动智能体。', 'Подкарточки созданы. Агенты не запущены.'],
});
export const splitHeading = (language: LanguagePreference) => copy.text(language, 'Karte aufteilen');

interface Props {
  draft: ProjectChatSuggestion;
  split: ChatCardSplitDraft;
  snapshot: ProjectSnapshot;
  disabled: boolean;
  onEdit: (next: ProjectChatSuggestion) => void;
  onSaved: (saved: boolean) => void;
  onDiscard: () => void;
  onChanged?: () => unknown;
  onOpenCard?: (id: string) => void;
}

/** The preview and the final confirmation are the same ones as in the card drawer. */
export function ChatCardSplit({ draft, split, snapshot, disabled, onEdit, onSaved, onDiscard, onChanged, onOpenCard }: Props) {
  const t = copy.useText(), common = useCardText();
  const [created, setCreated] = useState<string[]>();
  const card = snapshot.cards.find(row => row.id === split.cardId && row.projectId === snapshot.project.id && !row.archivedAt);
  const cancel = <button type="button" className="text-button" disabled={disabled} onClick={onDiscard}>{common('Abbrechen')}</button>;
  if (!card || snapshot.team || !created && (card.updatedAt !== split.updatedAt || snapshot.references?.includes(card.id))) {
    return <><p role="status">{t('Die Ausgangskarte hat sich geändert. Lass die Aufteilung erneut planen.')}</p>{cancel}</>;
  }
  const title = card.title + ' (#' + card.id.slice(0, 6) + ')';
  return <>
    <p className="chat-change-card">{onOpenCard ? <button type="button" className="text-button" onClick={() => onOpenCard(card.id)}>{title}</button> : <strong>{title}</strong>}</p>
    {created ? <><p role="status">{t('Teilkarten angelegt. Kein Agent wurde gestartet.')}</p>
      <NextPlannedCard snapshot={snapshot} ids={created} onOpenCard={onOpenCard} /></>
      : <p>{t('Die ursprüngliche Karte bleibt erhalten. Du kannst die Aufteilung hier bearbeiten oder mir im Chat sagen, was du ändern möchtest.')}</p>}
    <CardSplitPanel card={card} columns={snapshot.columns} queue={snapshot.queue} onOpenCard={onOpenCard ?? (() => undefined)}
      proposal={{ ...split, disabled, onDiscard, onCreated: ids => { setCreated(ids); onSaved(true); },
        onEdit: items => onEdit({ ...draft, split: { ...split, items }, steps: items.map(item => item.title) }) }}
      mutate={async action => {
        const result = await action();
        // A refresh failure must never turn a committed split back into a draft.
        void onChanged?.();
        return result;
      }} />
  </>;
}
