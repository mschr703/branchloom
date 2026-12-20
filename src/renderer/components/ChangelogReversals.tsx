import { useState } from 'react';
import { ArrowUpRight, RotateCcw } from 'lucide-react';
import type { ChangelogCommit, ChangelogReversal, ProjectChangelog } from '../../shared/changelog';
import { languageLocale, type LanguagePreference } from '../language';
import { useUiLanguage } from '../ui-language';
import { teamCardNumbers } from '../team-card-numbers';
import './changelog-reversals.css';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });
const copy = {
  heading: line('Wiederhergestellte Git-Stände', 'Restored Git trees', 'États Git rétablis', '还原的 Git 状态', 'Восстановленные состояния Git'),
  review: line('Zu prüfen', 'To review', 'À examiner', '待检查', 'Требуют проверки'),
  hint: line('Vergleiche die Kartenaufträge und die verknüpften Läufe. Soll die letzte Änderung bleiben?',
    'Compare the card instructions and the linked runs. Should the latest change stay?',
    'Comparez les consignes des cartes et les exécutions liées. Faut-il garder le dernier changement ?',
    '请对比卡片要求和关联的运行。要保留最近的更改吗？',
    'Сравните задания карточек и связанные запуски. Нужно ли сохранить последнее изменение?'),
  evidence: line('Der gesamte versionierte Dateistand war schon einmal identisch. Die Commits wurden bei den angegebenen Läufen beobachtet. Wer sie erstellt hat, bleibt offen.',
    'The entire tracked tree matches an earlier revision. These commits were observed during the listed runs. Authorship is unknown.',
    'Tous les fichiers suivis correspondent à un état antérieur. Les commits ont été observés pendant ces exécutions. Leur auteur reste inconnu.',
    '所有已跟踪的文件都与之前的版本一致。下列运行期间观察到了这些提交，无法据此确定作者。',
    'Все отслеживаемые файлы совпадают с прежним состоянием. Коммиты зафиксированы во время указанных запусков. Авторство не установлено.'),
  initial: line('Ausgangsstand', 'Starting tree', 'État initial', '初始状态', 'Исходное состояние'),
  changed: line('Änderung', 'Change', 'Modification', '更改', 'Изменение'),
  returned: line('Zurück zum Ausgangsstand', 'Back to the starting tree', 'Retour à l’état initial', '回到初始状态', 'Возврат к исходному состоянию'),
  repeated: line('Änderung wiederhergestellt', 'Change restored', 'Modification rétablie', '恢复更改', 'Изменение восстановлено'),
  run: line('Lauf öffnen', 'Open run', 'Voir l’exécution', '打开运行', 'Открыть запуск'),
  revision: line('Kartenrevision', 'Card revision', 'Révision de carte', '卡片版本', 'Версия карточки'),
  now: line('jetzt', 'now', 'actuellement', '当前', 'сейчас'),
  intentional: line('Als beabsichtigt markiert', 'Marked as intentional', 'Retour volontaire', '已标为有意操作', 'Отмечено как намеренное'),
  mark: line('Als beabsichtigt markieren', 'Mark as intentional', 'Marquer ce retour comme volontaire', '标为有意操作', 'Отметить как намеренное'),
  undo: line('Markierung entfernen', 'Remove mark', 'Retirer la mention', '移除标记', 'Снять отметку'),
  local: line('Gilt nur für diese Folge auf diesem Gerät. Git und Karten bleiben unverändert.',
    'Applies only to this sequence on this device. Git and cards stay unchanged.',
    'Uniquement pour cette séquence sur cet appareil. Git et les cartes restent inchangés.',
    '仅适用于此设备上的这段记录，不会更改 Git 或卡片。', 'Только для этой последовательности на этом устройстве. Git и карточки останутся без изменений.'),
  stale: line('Der Stand ließ sich nicht bestätigen. Aktualisiere den Changelog vor einer neuen Entscheidung.',
    'Could not verify this revision. Refresh the changelog before deciding again.',
    'Impossible de confirmer cette version. Actualisez le journal avant de réessayer.',
    '无法确认当前版本。请刷新更改日志后再试。', 'Не удалось подтвердить состояние. Обновите журнал и повторите решение.'),
};
const labels = (language: LanguagePreference) => (key: keyof typeof copy) => copy[key][language];

type Props = {
  report: ProjectChangelog;
  onOpenCommit: (commit: ChangelogCommit) => void;
  onOpenCard?: (id: string) => void;
  onOpenSession?: (id: string) => void;
  onRefresh?: () => void;
};

function Sequence({ report, item, onOpenCard, onOpenSession, onOpenCommit, onRefresh }: Props & { item: ChangelogReversal }) {
  const language = useUiLanguage();
  const t = labels(language);
  const [saving, setSaving] = useState(false);
  const [failedAt, setFailedAt] = useState<string>();
  const error = failedAt === report.checkedAt;
  const numbers = teamCardNumbers([...new Set(item.steps.map(step => step.cardId))].map(id => ({ id })));
  const revision = (hash: string) => {
    const source = report.commits.find(c => c.hash === hash);
    return source ? <button type="button" className="cl-link" title={hash} onClick={() => onOpenCommit(source)}>
      <code>{hash.slice(0, 12)}</code><ArrowUpRight size={14} aria-hidden /></button> : <code title={hash}>{hash.slice(0, 12)}</code>;
  };
  const submit = async () => {
    if (!report.head || saving || !onRefresh) return;
    setSaving(true);
    try {
      await window.studio.setChangelogReversalIntent({ projectId: report.projectId, expectedHead: report.head,
        reviewKey: item.reviewKey, intentional: !item.intentional });
      onRefresh();
    } catch { setSaving(false); setFailedAt(report.checkedAt); }
  };
  return <section className="cl-reversal-sequence">
    <div>{t('initial')} {revision(item.steps[0]!.before)}</div>
    <ol>{item.steps.map((step, index) => <li key={step.sessionId}>
      <div>
        <strong>{t(!index ? 'changed' : index % 2 ? 'returned' : 'repeated')}</strong>
        {revision(step.after)}
        <time dateTime={step.observedAt}>{new Date(step.observedAt).toLocaleString(languageLocale(language))}</time>
      </div>
      <div>
        <button type="button" disabled={!onOpenCard} className="cl-link" onClick={() => onOpenCard?.(step.cardId)}>
          <bdi>{numbers.get(step.cardId)} · {step.cardTitle}</bdi><ArrowUpRight size={14} aria-hidden /></button>
        <small>{t('revision')} {step.cardRevision}{step.currentRevision !== step.cardRevision && <> · {t('now')} {step.currentRevision}</>}</small>
        <button type="button" disabled={!onOpenSession} className="cl-link" title={step.sessionId}
          onClick={() => onOpenSession?.(step.sessionId)}><bdi>{step.agentName}</bdi> · {t('run')} <ArrowUpRight size={14} aria-hidden /></button>
      </div>
    </li>)}</ol>
    <div>
      {item.intentional && <strong role="status">{t('intentional')}</strong>}
      {onRefresh && !error && <button className="secondary-button" type="button" disabled={saving} onClick={() => void submit()}>
        {t(item.intentional ? 'undo' : 'mark')}</button>}
      {error ? <span role="alert">{t('stale')}</span> : <small>{t('local')}</small>}
    </div>
  </section>;
}

export function ChangelogReversals(props: Props) {
  const t = labels(useUiLanguage());
  const items = props.report.reversals?.filter(item => item.steps.length >= 2);
  if (!items?.length || !props.report.head) return null;
  const open = items.filter(item => !item.intentional).length;
  return <details className="cl-reversals">
    <summary><RotateCcw size={15} aria-hidden />{t('heading')} · {open ? <span>{t('review')} {open}</span> : t('intentional')}</summary>
    <p>{t('evidence')} {t('hint')}</p>
    {items.map(item => <Sequence {...props} key={item.reviewKey} item={item} />)}
  </details>;
}
