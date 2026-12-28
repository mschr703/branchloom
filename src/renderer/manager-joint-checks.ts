import type { CollaborativeTeamBoard } from '../main/team-remote-client';
import type { TeamManagerGroupStatus } from '../shared/team-manager-coordination';
import { validManagerJointChecks } from '../shared/team-manager-joint-checks';
import type { LanguagePreference } from './language';
import { reviewableGroup } from './team-manager-evidence';

type Card = CollaborativeTeamBoard['cards'][number];
const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });
const labels = {
  title: line('Abweichung im Prüfbericht', 'Discrepancy in the report', 'Écart dans le rapport', '检查报告存在差异', 'Расхождение в отчёте'),
  joinOk: line('Die Messwerte stimmen überein.', 'Measurements match.', 'Les mesures concordent.', '测量值一致。', 'Замеры совпадают.'),
  joinFailed: line('Der Anschluss passt nicht.', 'Connection mismatch.', 'Raccord incompatible.', '连接点不匹配。', 'Стык не совпадает.'),
  passed: line('JSON-Felder stimmen überein.', 'JSON fields match.', 'Les champs JSON concordent.', 'JSON 字段匹配。', 'Поля JSON совпадают.'),
  failed: line('JSON-Felder weichen ab.', 'JSON fields differ.', 'Les champs JSON divergent.', 'JSON 字段不匹配。', 'Поля JSON различаются.'),
  manual: line('Manuelle Probe', 'Manual check', 'Essai manuel', '人工检查', 'Ручная проверка'),
  mobile: line('Mobile Linkfolge', 'Mobile links', 'Liens sur mobile', '移动端链接', 'Ссылки на телефоне'),
  desktop: line('Desktop-Linkfolge', 'Desktop links', 'Liens sur ordinateur', '桌面端链接', 'Ссылки на компьютере'),
  count: line('abweichend', 'failed', 'en écart', '项有差异', 'с отклонением'),
  links: line('Die Linkfolge prüft statische Seiten und Verweise. Ein Funktionstest bleibt offen.',
    'The link check covers static pages and links. Functionality still needs testing.',
    'Le contrôle porte sur les pages statiques et les liens. Le test fonctionnel reste à faire.',
    '链接检查仅覆盖静态页面和链接。功能仍需测试。', 'Проверены статические страницы и ссылки. Работу функций ещё нужно проверить.'),
  repeat: line('Wiederhole die betroffene Probe am gemeldeten Stand.', 'Repeat the affected check on the reported revision.',
    'Répétez l’essai sur la version indiquée.', '请在报告的版本上重新检查。', 'Повторите проверку на указанной версии.'),
  open: line('Prüfbericht ansehen', 'View report', 'Voir le rapport', '查看检查报告', 'Открыть отчёт'),
};
export const jointLabels = (language: LanguagePreference) => ({
  title: labels.title[language], open: labels.open[language],
});

/** Cross-check the independently refreshed board before treating an owner's report as current. */
export function jointDiscrepancy(group: TeamManagerGroupStatus, cards: ReadonlyMap<string, Card>, language: LanguagePreference) {
  const checks = group.sharedChecks;
  if (!checks || !validManagerJointChecks(checks, !!group.check) || !reviewableGroup(group) ||
    Date.now() - Date.parse(checks.reportSharedAt) >= 86_400_000 ||
    (group.check ? group.state !== 'passed' || group.runs.some(run => !run.digest) : group.state !== 'unchecked') ||
    group.cardIds.some(id => {
      const card = cards.get(id);
      return !card || group.expectedCards[id] !== card.revision || card.memberRun || card.runningSince ||
        card.coordination?.id !== group.groupId || card.coordination.openQuestions ||
        card.coordination.reportSharedAt !== checks.reportSharedAt;
    })) return;
  const { manual, route } = checks.status.summary;
  const failures = (['manual', 'mobile', 'desktop'] as const).flatMap(source => {
    const n = source === 'manual' ? manual?.counts.failed : route?.[source].failed;
    return n ? [labels[source][language] + ' ' + n + ' ' + labels.count[language]] : [];
  });
  if (!failures.length && checks.outcome !== 'fields-failed') return;
  const fields = checks.outcome === 'assembled' ? '' : group.check?.point
    ? labels[checks.outcome === 'fields-passed' ? 'joinOk' : 'joinFailed'][language] : labels[checks.outcome === 'fields-passed' ? 'passed' : 'failed'][language];
  const short = checks.commit.slice(0, 10);
  return { title: labels.title[language] + ' · Git ' + short,
    reason: [fields, failures.join(' · ')].filter(Boolean).join(' '),
    next: (route?.desktop.failed || route?.mobile.failed ? labels.links : labels.repeat)[language] };
}
