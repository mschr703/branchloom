import type { SpecialistRole } from './card-specialists';
import type { ConversationScope } from './conversation-agent';

export type ReviewScope = Omit<ConversationScope, 'role'> & { assignmentId?: string; assignmentRevision?: number };
export type ReviewerPreference = Partial<Record<'design' | 'disclosure', string | null>>;
export type ReviewSkill = {
  role: SpecialistRole;
  criteria: string[];
  source: 'built-in' | 'file' | 'github';
  /** The source revision and content digest stay on this device. */
  origin?: string;
  digest: string;
};
export type SkillLanguage = 'de' | 'en' | 'fr' | 'zh-CN' | 'ru';
export type SkillLibrary = { revision: number; active: ReviewSkill[]; reviewers?: ReviewerPreference };
export type SkillDraft = ReviewSkill & { ticket: string };
export type SkillRequest = ReviewScope & (
  | { action: 'list' }
  | { action: 'reviewer'; revision: number; role: keyof ReviewerPreference; agentId: string | null; managerRevision: number; managerId: string }
  | { action: 'preview'; role: SpecialistRole; from:
    { source: 'built-in'; language: SkillLanguage } | { source: 'file'; markdown: string } | { source: 'github'; url: string } }
  | { action: 'activate'; revision: number; ticket: string; selected: number[]; confirmed: true }
  | { action: 'remove'; revision: number; role: SpecialistRole }
);

export interface SkillResponse extends SkillLibrary { draft?: SkillDraft }
export type ReviewCriteria = Pick<ReviewSkill, 'role' | 'criteria'>;
export const maxSkillLength = 65_536;
export const maxCriteria = 3;
export const maxCriteriaLength = 480;

/** Translated criteria become part of the approval, even after a language switch. */
export const builtInReviews: Record<SpecialistRole, Record<SkillLanguage, string[]>> = {
  design: {
    de: ['Ist die wichtigste Aktion auf einem schmalen Bildschirm ohne horizontales Scrollen erreichbar?', 'Bleibt der Tastaturfokus in jedem Zustand sichtbar?', 'Sind Fehler und Auswahl auch ohne Farbe eindeutig?'],
    en: ['Is the main action reachable on a narrow screen without horizontal scrolling?', 'Is keyboard focus visible in every state?', 'Can people identify errors and selection without relying on colour?'],
    fr: ['L’action principale reste-t-elle accessible sur petit écran sans défilement horizontal ?', 'Le focus clavier reste-t-il visible à chaque étape ?', 'Les erreurs et la sélection sont-elles claires sans la couleur ?'],
    'zh-CN': ['在窄屏上能否无需横向滚动就使用主要操作？', '在所有状态下都能看到键盘焦点吗？', '能否在不依赖颜色的情况下识别错误和选中状态？'],
    ru: ['Доступно ли главное действие на узком экране без горизонтальной прокрутки?', 'Всегда ли виден фокус клавиатуры?', 'Можно ли распознать ошибки и выбор без подсказки цветом?'],
  },
  disclosure: {
    de: ['Welche Rolle darf die Daten sehen, bearbeiten und weitergeben?', 'Was bleibt nach einem Rechteentzug sichtbar?', 'Welche vertraulichen Angaben fehlen bewusst in Protokollen und Exporten?'],
    en: ['Which roles can view, edit and share the data?', 'What remains visible when access is revoked?', 'Which sensitive fields are excluded from logs and exports?'],
    fr: ['Quels rôles peuvent lire, modifier et partager les données ?', 'Que reste-t-il après la révocation de l’accès ?', 'Quels champs sensibles sont exclus des journaux et exports ?'],
    'zh-CN': ['哪些角色可以查看、编辑和分享数据？', '撤销权限后还能看到哪些内容？', '日志和导出文件中排除了哪些敏感字段？'],
    ru: ['Каким ролям доступен просмотр, изменение и передача данных?', 'Что остается видно после отзыва доступа?', 'Какие конфиденциальные поля исключены из журналов и экспорта?'],
  },
  qa: {
    de: ['Welcher Nachweis bezieht sich genau auf die geprüfte Version?', 'Was passiert bei Abbruch und erneutem Versuch?', 'Bleibt das Ergebnis nach dem Neustart vorhanden?'],
    en: ['Which evidence matches this exact version?', 'What happens on cancellation and retry?', 'Does the result survive a restart?'],
    fr: ['Quelle preuve correspond exactement à cette version ?', 'Que se passe-t-il après annulation et nouvel essai ?', 'Le résultat est-il conservé après redémarrage ?'],
    'zh-CN': ['哪项证据与当前版本完全一致？', '取消后重试会发生什么？', '重启后是否保留结果？'],
    ru: ['Какие данные относятся именно к этой версии?', 'Что происходит при отмене и повторной попытке?', 'Сохраняется ли результат после перезапуска?'],
  },
  architecture: {
    de: ['Welche Schnittstelle verbindet die beteiligten Aufgaben?', 'Wie reagiert eine ältere Version auf die Änderung?', 'Wie erkennt die Anwendung einen veralteten Datenstand?'],
    en: ['Which interface connects the tasks?', 'How does an older version handle this change?', 'How does the app detect stale data?'],
    fr: ['Quelle interface relie les tâches ?', 'Comment une version antérieure traite-t-elle la modification ?', 'Comment détecter les données périmées ?'],
    'zh-CN': ['哪些接口将任务连接起来？', '旧版本如何处理此变更？', '应用如何检测过期数据？'],
    ru: ['Какой интерфейс связывает задачи?', 'Как предыдущая версия обрабатывает изменение?', 'Как приложение определяет, что данные устарели?'],
  },
};
