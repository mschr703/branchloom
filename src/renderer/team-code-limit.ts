import type { LanguagePreference } from './language';

/** Why this person sees no code evidence in a shared project. */
export type CodeLimit = 'planning' | 'paused';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });
const labels = {
  planning: line('Code-Belege sind bei „Nur Planung“ gesperrt.', 'Code evidence is locked with “Planning only”.',
    'Les preuves liées au code ne sont pas accessibles avec « Planification seule ».', '“仅规划”权限无法查看代码凭证。',
    'С ролью «Только планирование» подтверждения по коду недоступны.'),
  paused: line('Code-Belege sind gesperrt, bis du ein GitHub-Konto bestätigst.', 'Code evidence is locked until you confirm a GitHub account.',
    'Les preuves liées au code ne sont pas accessibles tant que vous n’avez pas confirmé un compte GitHub.', '在你确认 GitHub 账号之前，无法查看代码凭证。',
    'Подтверждения по коду недоступны, пока вы не подтвердите аккаунт GitHub.'),
  files: line('Geänderte Dateien siehst du mit deinen Rechten nicht.', 'Your permissions do not include the changed files.',
    'Vos droits ne permettent pas de voir les fichiers modifiés.', '你的权限无法查看已更改的文件。', 'С вашими правами изменённые файлы не видны.'),
};
export const codeLimitText = (language: LanguagePreference, key: keyof typeof labels) => labels[key][language];

/** Missing marks come from an older coordinator, where every member could read results. */
export function codeLimitFor(member: { planningOnly?: boolean }, project: { canReadCode?: boolean }): CodeLimit | undefined {
  return project.canReadCode !== false ? undefined : member.planningOnly ? 'planning' : 'paused';
}
