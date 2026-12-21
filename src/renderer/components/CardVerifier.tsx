import type { BugScenario } from '../../shared/bug-replay';
import type { LanguagePreference } from '../language';
import { cardRequirements, type CardChecksSnapshot, type ScenarioRuns } from '../card-verifier';
import { useUiLanguage } from '../ui-language';
import { roleCopy } from './role-copy';

const labels = {
  inspect: ['Stand prüfen', 'Check evidence', 'Vérifier les preuves', '检查证据', 'Проверить данные'],
  pending: ['Prüfe Belege…', 'Checking evidence…', 'Vérification…', '正在检查…', 'Проверка…'],
  met: ['Pflichtprüfungen erfüllt', 'Required checks met', 'Contrôles obligatoires réussis', '已通过必需检查', 'Обязательные проверки пройдены'],
  open: ['Pflichtprüfungen offen', 'Required checks outstanding', 'Contrôles obligatoires en attente', '必需检查待完成', 'Есть незавершённые проверки'],
  optional: ['Keine Pflichtrolle', 'No required role', 'Aucun rôle obligatoire', '无必需角色', 'Нет обязательной роли'],
  failed: ['Fehlgeschlagen', 'Failed', 'Échec', '失败', 'Ошибка'],
  passed: ['Bestanden', 'Passed', 'Réussi', '通过', 'Пройдено'],
  documented: ['Belegt', 'Documented', 'Documenté', '已记录', 'Подтверждено'],
  stale: ['Stand prüfen', 'Check revision', 'Version à vérifier', '请检查版本', 'Проверьте версию'],
  historical: ['Ältere Kartenrevision', 'Earlier card revision', 'Ancienne version de la carte', '旧卡片版本', 'Предыдущая версия карточки'],
  profile: ['Profil fehlt oder geändert', 'Missing or changed profile', 'Profil absent ou modifié', '配置已更改或缺失', 'Профиль изменён или отсутствует'],
  missing: ['Beleg fehlt', 'Missing evidence', 'Preuve manquante', '缺少证据', 'Нет данных'],
  interrupted: ['Unterbrochen', 'Interrupted', 'Interrompu', '已中断', 'Прервано'],
  running: ['Läuft', 'Running', 'En cours', '运行中', 'Выполняется'],
  error: ['Nicht prüfbar', 'Unavailable', 'Non vérifiable', '无法检查', 'Невозможно проверить'],
  dirty: ['Offene Änderungen', 'Uncommitted changes', 'Modifications en attente', '有未提交的更改', 'Есть изменения'],
  integration: ['Integrationstest', 'Integration test', 'Test d’intégration', '集成测试', 'Интеграционный тест'],
  retry: ['Erneut vorbereiten', 'Prepare retry', 'Préparer un nouvel essai', '准备重试', 'Подготовить повтор'],
  scope: ['Einzelkarte vor Git-Übernahme. Kartenübergreifende Abläufe sind hier ungeprüft.',
    'Single card before Git adoption. Cross-card interactions are untested here.',
    'Une carte avant intégration Git. Interactions entre cartes non vérifiées ici.',
    '仅检查合并前的单张卡片。此处未测试跨卡片交互。', 'Одна карточка перед принятием в Git. Взаимодействие карточек здесь не проверено.'],
  problem: ['Belege nicht verfügbar. Prüfe den Karten-Worktree und lade den Stand erneut.',
    'Evidence unavailable. Check the card worktree and refresh.', 'Preuves indisponibles. Vérifiez le worktree et actualisez.',
    '证据不可用。请检查卡片工作树并刷新。', 'Данные недоступны. Проверьте рабочее дерево карточки и обновите.'],
} as const;

export const verificationCopy = (language: LanguagePreference) =>
  (key: keyof typeof labels) => labels[key][({de:0, en:1, fr:2,'zh-CN':3, ru:4} as const)[language]];

export function CardVerifier({ checks, scenarios, runs }: {
  checks: CardChecksSnapshot; scenarios: BugScenario[]; runs: ScenarioRuns;
}) {
  const language = useUiLanguage();
  const t = verificationCopy(language);
  const role = roleCopy(language);
  const { tools, passed, total, met } = cardRequirements(checks, scenarios, runs);
  const required = checks.roles.length > 0;
  return <div className="card-verifier" role="status">
    <strong>{t(!required ? 'optional' : met ? 'met' : 'open')}</strong>
    <span>{checks.roles.map(item => item.name).join(', ')}</span>
    <span>{new Date(checks.checkedAt).toLocaleTimeString(language)} · {t('scope')}</span>
    <span>Git · Worktree <code>{checks.source?.slice(0, 10) ?? t('missing')}</code>
      {checks.source && !checks.clean && ' · ' + t('dirty')}
      {checks.target && <> → <code>{checks.target.slice(0, 10)}</code></>}</span>
    <dl>
      <dt>{t('integration')}</dt><dd>{t(checks.integration)}</dd>
      <dt>{role('proof')}</dt><dd>{t(checks.proof.state)}</dd>
      <dt>{role('replay')}</dt><dd>{total ? passed + ' / ' + total : t('missing')}</dd>
    </dl>
    {required && <span>{role('required')} · {[t('integration'), ...Array.from(tools, item => role(item))].join(' + ')}</span>}
    <span>{checks.proof.observation} {checks.proof.question}</span>
  </div>;
}
