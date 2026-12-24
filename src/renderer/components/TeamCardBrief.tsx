import { useEffect, useState } from 'react';
import type { LanguagePreference } from '../language';
import type { TeamCardBriefRequest as Scope } from '../../shared/team-card-brief';
import { CardText } from './CardText';
import { cardDetailLabels } from './card-detail-language';

function row(de: string, en: string, fr: string, zh: string, ru: string) {
  return { de, en, fr, 'zh-CN': zh, ru };
}
const labels = {
  title: row('Beschreibung', 'Description', 'Description', '描述', 'Описание'),
  current: row('Bestätigt', 'Approved', 'Approuvée', '已确认', 'Утверждено'),
  draft: row('Gemeinsamer Entwurf', 'Shared draft', 'Brouillon partagé', '共享草稿', 'Общий черновик'),
  draftHint: row('Noch nicht als Beschreibung übernommen.', 'Pending approval as the card description.', 'En attente de validation comme description.', '尚未确认为卡片描述。', 'Ещё не принято как описание карточки.'),
  write: row('Änderung der Beschreibung vorschlagen …', 'Suggest a change to the description…', 'Proposer une modification de la description…', '建议修改描述…', 'Предложите изменение описания…'),
  next: row('Nächster Schritt', 'Next step', 'Prochaine étape', '下一步', 'Следующий шаг'),
  empty: row('Noch keine Beschreibung.', 'No description yet.', 'Pas encore de description.', '暂无描述。', 'Описание пока не добавлено.'),
  hidden: row('Geschützte Inhalte ausgeblendet.', 'Protected content hidden.', 'Contenu protégé masqué.', '受保护的内容已隐藏。', 'Защищённое содержимое скрыто.'),
  loading: row('Wird geladen …', 'Loading…', 'Chargement…', '正在加载…', 'Загрузка…'),
  unavailable: row('Beschreibung derzeit nicht verfügbar.', 'Description currently unavailable.', 'Description indisponible pour le moment.', '描述暂不可用。', 'Описание сейчас недоступно.'),
  retry: row('Erneut laden', 'Reload', 'Recharger', '重新加载', 'Перезагрузить'),
  old: row('Der Teamserver unterstützt diese Ansicht noch nicht.', 'The team server does not yet support this view.', 'Le serveur de l’équipe ne prend pas encore en charge cette vue.', '团队服务器暂不支持此视图。', 'Сервер команды пока не поддерживает это представление.'),
  more: row('Vollständig anzeigen', 'Show full description', 'Afficher en entier', '显示全部', 'Показать полностью'),
  less: row('Weniger anzeigen', 'Show less', 'Réduire', '收起', 'Свернуть'),
};
export const detailCopy = (language: LanguagePreference) => (key: keyof typeof labels) => labels[key][language];

type Result = { state: 'loading' | 'old' | 'unavailable' | 'hidden' | 'denied' } | { state: 'ready'; text: string };

/**
 * Reads the approved text for exactly this member, card and revision. The team server decides who may see it.
 * A changed right to start agents asks again, because the answer depends on it.
 */
/** Without a connection (`paused`) the last answer stays, also a refusal, so nothing above the text field moves. Nothing is asked for. */
export function useCardBrief(scope: Scope | null, mayStart: boolean, paused = false): [Result | null, () => void] {
  const { workspaceId, projectId, expectedMemberId, cardId, expectedRevision } = scope ?? {};
  // An answer for another account or card is never painted. A new revision of the same card replaces its text once it has arrived.
  const card = scope && JSON.stringify([workspaceId, projectId, expectedMemberId, cardId]);
  const [result, setResult] = useState<{ card: string | null; value: Result }>({ card: null, value: { state: 'loading' } });
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (paused || !card || !workspaceId || !projectId || !expectedMemberId || !cardId || expectedRevision === undefined) return;
    let live = true;
    const settle = (value: Result) => { if (live) setResult({ card, value }); };
    setResult(old => old.card === card && old.value.state === 'ready' ? old : { card, value: { state: 'loading' } });
    async function read(request: Scope) {
      try {
        if (typeof window.studio.teamCardBrief !== 'function') return settle({ state: 'old' });
        const response = await window.studio.teamCardBrief(request);
        if (!response) return settle({ state: 'old' });
        if (response.memberId !== request.expectedMemberId || response.workspaceId !== request.workspaceId || response.projectId !== request.projectId ||
            response.cardId !== request.cardId || response.revision !== request.expectedRevision) return settle({ state: 'unavailable' });
        settle(response.description === null ? { state: 'hidden' } : { state: 'ready', text: response.description });
      } catch (reason) {
        settle({ state: /not permitted/i.test(reason instanceof Error ? reason.message : String(reason)) ? 'denied' : 'unavailable' });
      }
    }
    void read({ workspaceId, projectId, expectedMemberId, cardId, expectedRevision });
    return () => { live = false; };
  }, [card, expectedRevision, mayStart, attempt, paused]);
  if (!card) return [null, () => undefined];
  if (paused) return [result.card === card && !['loading', 'unavailable'].includes(result.value.state) ? result.value : null, () => undefined];
  return [result.card === card ? result.value : { state: 'loading' }, () => setAttempt(value => value + 1)];
}

export function ApprovedText({ text, language }: { text: string; language: LanguagePreference }) {
  const t = detailCopy(language);
  const [expanded, setExpanded] = useState(false);
  const long = text.length > 420 || text.split('\n').filter(line => line.trim()).length > 7;
  return <div className="team-card-brief">
    <div className={long && !expanded ? 'is-short' : undefined}><CardText text={text} /></div>
    {long && <button type="button" className="text-button" aria-expanded={expanded}
      onClick={() => setExpanded(old => !old)}>{t(expanded ? 'less' : 'more')}</button>}
  </div>;
}

export function BriefState({ state, language, reload }: { state: Exclude<Result['state'], 'ready'> | 'empty'; language: LanguagePreference; reload?: () => void }) {
  const t = detailCopy(language);
  return <p className="brief-state" role="status">{state === 'denied' ? cardDetailLabels(language)('denied') : t(state)}
    {state === 'unavailable' && reload && <> <button className="text-button" type="button" onClick={reload}>{t('retry')}</button></>}</p>;
}
