import { useEffect, useState } from 'react';
import type { LanguagePreference } from '../language';
import type { TeamCardBriefRequest as Scope } from '../../shared/team-card-brief';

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

type Result = { state: 'loading' | 'old' | 'unavailable' | 'hidden' } | { state: 'ready'; text: string };

export function TeamCardBrief({ scope, language }: { scope: Scope; language: LanguagePreference }) {
  // Remount across accounts, cards and revisions before a prior response can be painted.
  const key = JSON.stringify([scope.workspaceId, scope.projectId, scope.expectedMemberId, scope.cardId, scope.expectedRevision]);
  return <Description key={key} {...scope} language={language} />;
}

function Description({ workspaceId, projectId, expectedMemberId, cardId, expectedRevision, language }: Scope & { language: LanguagePreference }) {
  const t = detailCopy(language);
  const [result, setResult] = useState<Result>({ state: 'loading' });
  const [expanded, setExpanded] = useState(false);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    setResult({ state: 'loading' });
    async function read() {
      try {
        const response = await window.studio.teamCardBrief({ workspaceId, projectId, expectedMemberId, cardId, expectedRevision });
        if (!live) return;
        if (!response) return setResult({ state: 'old' });
        if (response.memberId !== expectedMemberId || response.workspaceId !== workspaceId || response.projectId !== projectId ||
            response.cardId !== cardId || response.revision !== expectedRevision) return setResult({ state: 'unavailable' });
        setResult(response.description === null ? { state: 'hidden' } : { state: 'ready', text: response.description });
      } catch {
        if (live) setResult({ state: 'unavailable' });
      }
    }
    void read();
    return () => { live = false; };
  }, [workspaceId, projectId, expectedMemberId, cardId, expectedRevision, attempt]);
  const text = result.state === 'ready' ? result.text : '';
  const long = text.length > 420 || text.split('\n').length > 8;
  return <section className="team-card-brief" aria-label={t('title')}>
    <h4>{t('title')}{result.state === 'ready' && text && <small>{t('current')}</small>}</h4>
    {result.state === 'ready' && text ? <>
      <p className={long && !expanded ? 'is-short' : undefined}><bdi>{text}</bdi></p>
      {long && <button type="button" className="text-button" aria-expanded={expanded}
        onClick={() => setExpanded(old => !old)}>{t(expanded ? 'less' : 'more')}</button>}
    </> : <p className="brief-state" role="status">{t(result.state === 'ready' ? 'empty' : result.state)}</p>}
    {result.state === 'unavailable' && <button className="text-button" type="button"
      onClick={() => setAttempt(x => x + 1)}>{t('retry')}</button>}
  </section>;
}
