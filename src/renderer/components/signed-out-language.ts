import type { LanguagePreference } from '../language';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });

const copy = {
  title: line('Du bist vom Team abgemeldet', 'You are signed out of your team', 'Votre session d’équipe est terminée',
    '你的团队登录已失效', 'Сеанс команды завершён'),
  reason: line('Deine Anmeldung ist nach einer längeren Pause abgelaufen oder wurde beendet.',
    'Your sign-in expired after a longer break or was ended.',
    'Votre connexion a expiré après une longue pause ou a été fermée.',
    '登录因长时间未使用而过期，或已被结束。',
    'Вход истёк после долгого перерыва или был завершён.'),
  next: line('Melde dich wieder an, dann öffnet sich dein letztes Projekt.',
    'Sign in again to return to your last project.',
    'Reconnectez-vous pour retrouver votre dernier projet.',
    '重新登录后会打开你上次的项目。',
    'Войдите снова, чтобы вернуться к последнему проекту.'),
  hide: line('Ausblenden', 'Hide', 'Masquer', '隐藏', 'Скрыть'),
};

export const signedOutText = (language: LanguagePreference) => (key: keyof typeof copy) => copy[key][language];
