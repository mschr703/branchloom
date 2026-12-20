import type { LanguagePreference } from '../language';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });
const copy = {
  title: line('Anmeldung in zwei Schritten', 'Two-step sign-in', 'Connexion en deux étapes', '两步登录', 'Двухэтапный вход'),
  active: line('Aktiv', 'On', 'Activée', '已开启', 'Включено'),
  start: line('Einrichten', 'Set up', 'Configurer', '设置', 'Настроить'),
  remove: line('Zweiten Faktor entfernen', 'Remove second factor', 'Retirer le second facteur', '移除第二重验证', 'Отключить второй фактор'),
  code: line('Authenticator-Code', 'Authenticator code', 'Code de l’application', '身份验证器验证码', 'Код из приложения'),
  fresh: line('Nutze einen neuen sechsstelligen Code.', 'Use a fresh six-digit code.', 'Utilisez un nouveau code à six chiffres.', '请使用新的六位验证码。', 'Введите новый шестизначный код.'),
  key: line('Schlüssel in deiner Authenticator-App eingeben', 'Enter this key in your authenticator app', 'Saisissez cette clé dans votre application', '在身份验证器中输入此密钥', 'Введите ключ в приложении для аутентификации'),
  enable: line('Code prüfen und aktivieren', 'Verify and enable', 'Vérifier et activer', '验证并启用', 'Проверить и включить'),
  save: line('Bewahre diesen einmaligen Ersatzcode sicher auf. Du siehst ihn nur jetzt.', 'Store this single-use recovery code securely. It is only shown once.', 'Conservez ce code de secours à usage unique en lieu sûr. Il ne sera affiché qu’une fois.', '请安全保存此一次性恢复码，仅显示一次。', 'Сохраните одноразовый резервный код в надёжном месте. Он показывается один раз.'),
  saved: line('Ersatzcode gesichert', 'I saved the code', 'Code sauvegardé', '已保存恢复码', 'Код сохранён'),
  backup: line('Ersatzcode', 'Recovery code', 'Code de secours', '恢复码', 'Резервный код'),
  lost: line('Authenticator verloren?', 'Lost your authenticator?', 'Application inaccessible ?', '无法使用身份验证器？', 'Нет доступа к приложению?'),
  reset: line('Mit Ersatzcode zurücksetzen', 'Reset with recovery code', 'Réinitialiser avec le code de secours', '使用恢复码重置', 'Сбросить с резервным кодом'),
  warn: line('Damit entfernst du den zweiten Faktor und meldest alle Geräte ab.', 'This removes the second factor and signs out all devices.', 'Cette opération retire le second facteur et déconnecte tous les appareils.', '此操作将移除第二重验证并注销所有设备。', 'Второй фактор будет отключён. Будет выполнен выход на всех устройствах.'),
  done: line('Zweiter Faktor entfernt. Melde dich erneut an.', 'Second factor removed. Sign in again.', 'Second facteur retiré. Reconnectez-vous.', '已移除第二重验证。请重新登录。', 'Второй фактор отключён. Войдите снова.'),
  sessions: line('Die Änderung meldet alle anderen Geräte ab.', 'This change signs out all other devices.', 'Les autres appareils seront déconnectés.', '此更改会注销其他所有设备。', 'Будет выполнен выход на остальных устройствах.'),
  timeout: line('Einrichtung abgelaufen. Starte sie erneut.', 'Setup expired. Start again.', 'La configuration a expiré. Recommencez.', '设置已过期，请重新开始。', 'Время настройки истекло. Начните заново.'),
  retry: line('Prüfe deine Angaben und versuche es erneut.', 'Check your details and try again.', 'Vérifiez vos données et réessayez.', '请检查信息后重试。', 'Проверьте данные и повторите попытку.'),
  back: line('Zurück zur Anmeldung', 'Back to sign-in', 'Retour à la connexion', '返回登录', 'Вернуться ко входу'),
};

export const factorText = (language: LanguagePreference) => (key: keyof typeof copy) => copy[key][language];
