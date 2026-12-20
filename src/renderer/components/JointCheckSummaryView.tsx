import { useState, type ReactNode } from 'react';
import type { CheckCounts, JointCheckStatus, JointCheckSummary, LocalCheckSelection, SetJointCheckStatus } from '../../shared/team-joint-check-status';
import type { JointScope } from '../../shared/team-joint-result';
import { languageLocale } from '../language';
import { useUiLanguage } from '../ui-language';
import { workflowLabels } from './workflow-language';
import './team-joint-checks.css';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });
const labels = {
  local: line('Letzte lokale Proben', 'Latest local checks', 'Derniers essais locaux', '最新本地检查', 'Последние локальные проверки'),
  shared: line('Vom Owner gemeldete Proben', 'Checks reported by owner', 'Essais déclarés par le propriétaire', '所有者报告的检查', 'Проверки со слов владельца'),
  desktop: line('Desktop · statische Seiten', 'Desktop · static pages', 'Ordinateur · pages statiques', '桌面端 · 静态页面', 'Компьютер · статические страницы'),
  mobile: line('Mobil · statische Seiten', 'Mobile · static pages', 'Mobile · pages statiques', '移动端 · 静态页面', 'Телефон · статические страницы'),
  manual: line('Manuelle Probe', 'Manual observation', 'Observation manuelle', '人工观察', 'Ручная проверка'),
  none: line('Keine Angabe', 'Not reported', 'Non renseigné', '未报告', 'Нет данных'),
  passed: line('wie erwartet', 'as expected', 'conformes', '符合预期', 'как ожидалось'),
  failed: line('abweichend', 'failed', 'en écart', '有差异', 'с отклонением'),
  open: line('offen', 'open', 'en attente', '待确认', 'открыто'),
  share: line('Prüfstatus teilen …', 'Share check status…', 'Partager le bilan…', '分享检查状态…', 'Поделиться результатами…'),
  replace: line('Prüfstatus ersetzen …', 'Replace check status…', 'Remplacer le bilan…', '替换检查状态…', 'Заменить результаты…'),
  confirm: line('Jetzt teilen', 'Share now', 'Partager maintenant', '立即分享', 'Поделиться'),
  withdraw: line('Prüfstatus zurückziehen', 'Withdraw check status', 'Retirer le bilan', '撤回检查状态', 'Отозвать результаты'),
  hint: line('Das Team sieht die gezeigten Zählwerte, Prüfzeiten und den Stand. Notizen, Bilder und Pfade bleiben lokal. Das ersetzt den bisherigen Kurzbeleg.',
    'The team sees these counts, times and revision. Notes, images and paths stay local. This replaces any previous summary.',
    'L’équipe verra ces totaux, dates et la version. Notes, images et chemins restent locaux. Le bilan précédent sera remplacé.',
    '团队将看到这些统计、时间和版本。笔记、图片和路径保留在本地。之前的摘要将被替换。',
    'Команда увидит эти числа, время и версию вместо прошлой сводки. Заметки, изображения и пути останутся на этом устройстве.'),
  remove: line('Nur dieser Kurzbeleg entfällt. Git-Bericht, Dateifreigaben und lokale Details bleiben erhalten.',
    'This removes only the summary. The Git report, file permissions and local details stay intact.',
    'Seul ce bilan sera retiré. Le rapport Git, les autorisations et les détails locaux restent disponibles.',
    '只移除此摘要，保留 Git 报告、文件授权和本地详情。', 'Будет удалена только сводка. Отчёт Git, доступ к файлам и локальные данные сохранятся.'),
  old: line('Auf diesem Server bleiben die Proben lokal.', 'Checks stay local on this server.', 'Sur ce serveur, les essais restent locaux.',
    '此服务器仅支持本地检查。', 'На этом сервере проверки остаются локальными.'),
  first: line('Teile zuerst den Git-Bericht, wenn du diese Proben separat melden möchtest.',
    'Share the Git report first to report these checks separately.', 'Partagez le rapport Git avant de transmettre ce bilan séparément.',
    '先分享 Git 报告，再单独报告这些检查。', 'Сначала поделитесь отчётом Git, затем отдельно отправьте результаты.'),
};
export type SetChecks = (change: SetJointCheckStatus) => void;

type Props = {
  scope: JointScope;
  commit: string;
  fingerprint: string;
  status?: JointCheckStatus;
  reported?: boolean;
  local?: LocalCheckSelection;
  disabled: boolean;
  submit?: SetChecks;
};

/** History receives counts only. There is deliberately no command or local probe in this interface. */
export function ReportedChecks({ commit, status }: { commit: string; status: JointCheckStatus }) {
  return status.summary && <CheckReadout commit={commit} sharedAt={status.sharedAt} summary={status.summary} />;
}

function CheckReadout({ commit, summary, sharedAt, local, children }: {
  commit: string; summary: JointCheckSummary; sharedAt?: string | null; local?: boolean; children?: ReactNode;
}) {
  const language = useUiLanguage();
  const t = (key: keyof typeof labels) => labels[key][language];
  const format = (time: string) => new Date(time).toLocaleString(languageLocale(language), { dateStyle: 'short', timeStyle: 'medium' });

  function row(label: string, counts?: CheckCounts, time?: string) {
    return <div><dt>{label}</dt><dd data-failed={!!counts?.failed}>{counts && time ? <>
      <span>{counts.passed} {t('passed')} · {counts.failed} {t('failed')} · {counts.open} {t('open')}</span>
      <time dateTime={time}>{format(time)}</time>
    </> : t('none')}</dd></div>;
  }
  return <section className="joint-check-summary" aria-label={t(local ? 'local' : 'shared')}>
    <strong>{t(local ? 'local' : 'shared')} · <code title={commit}>{commit.slice(0, 10)}</code>
      {!local && sharedAt && <> · <time dateTime={sharedAt}>{format(sharedAt)}</time></>}</strong>
    <dl>
      {row(t('desktop'), summary.route?.desktop, summary.route?.checkedAt)}
      {row(t('mobile'), summary.route?.mobile, summary.route?.checkedAt)}
      {row(t('manual'), summary.manual?.counts, summary.manual?.checkedAt)}
    </dl>
    {children}
  </section>;
}

export function JointCheckSummaryView({ scope, commit, fingerprint, status, reported, local, disabled, submit }: Props) {
  const language = useUiLanguage();
  const t = (key: keyof typeof labels) => labels[key][language];
  const [confirm, setConfirm] = useState(false);
  const summary = local?.summary ?? status?.summary;
  if (!summary || (local && JSON.stringify(summary) === JSON.stringify(status?.summary))) return null;
  const action = local ? t(status?.summary ? 'replace' : 'share') : t('withdraw');
  function apply() {
    if (!status || !submit || disabled) return;
    const target = { ...scope, fingerprint, commit, expectedRevision: status.revision, confirmed: true as const };
    submit(local ? { ...target, action: 'share-checks', reviewed: local } : { ...target, action: 'withdraw-checks' });
    setConfirm(false);
  }

  return <CheckReadout commit={commit} sharedAt={status?.sharedAt} summary={summary} local={!!local}>
    {status && submit ? confirm ? <>
      <p role="status">{t(local ? 'hint' : 'remove')}</p>
      <div className="joint-actions">
        <button type="button" className="secondary-button" disabled={disabled} onClick={apply}>{local ? t('confirm') : action}</button>
        <button type="button" className="text-button" disabled={disabled} onClick={() => setConfirm(false)}>{workflowLabels(language)('cancel')}</button>
      </div>
    </> : <button type="button" className="text-button" disabled={disabled} onClick={() => setConfirm(true)}>
      {action}{!local && ' …'}
    </button> : local && <p>{t(reported ? 'old' : 'first')}</p>}
  </CheckReadout>;
}
