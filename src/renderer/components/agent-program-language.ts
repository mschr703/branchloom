import type { LanguagePreference } from '../language';

const labels = {
  path: { de: 'Vorhandenen Pfad wählen', en: 'Choose existing program', fr: 'Choisir le programme installé', 'zh-CN': '选择已有程序路径', ru: 'Выбрать установленную программу' },
  invalidPath: {
    de: 'Wähle die ausführbare Datei der CLI oder einen unterstützten Startbefehl.',
    en: 'Choose the CLI executable or a supported launcher.',
    fr: 'Sélectionnez le fichier exécutable de la CLI ou un lanceur compatible.',
    'zh-CN': '请选择 CLI 可执行文件或支持的启动程序。',
    ru: 'Выберите исполняемый файл CLI или поддерживаемую программу запуска.',
  },
  guide: { de: 'Anbieteranleitung', en: 'Provider guide', fr: 'Guide du fournisseur', 'zh-CN': '服务商指南', ru: 'Инструкция поставщика' },
  checking: { de: 'Anmeldung wird geprüft …', en: 'Checking sign-in…', fr: 'Vérification de la connexion…', 'zh-CN': '正在检查登录状态…', ru: 'Проверка входа…' },
  checkLogin: { de: 'Anmeldung prüfen', en: 'Check sign-in', fr: 'Vérifier la connexion', 'zh-CN': '检查登录状态', ru: 'Проверить вход' },
  login: { de: 'Beim Anbieter anmelden', en: 'Sign in with provider', fr: 'Se connecter au fournisseur', 'zh-CN': '登录服务商账户', ru: 'Войти у поставщика' },
  terminal: {
    de: 'Führe diesen Befehl in einem neuen Terminal aus und folge den Schritten des Anbieters. Gib keine Zugangsdaten in Branchloom ein.',
    en: 'Run this command in a new terminal and follow the provider’s instructions. Keep credentials out of Branchloom.',
    fr: 'Exécutez cette commande dans un nouveau terminal et suivez les instructions du fournisseur. Ne saisissez aucun identifiant dans Branchloom.',
    'zh-CN': '在新终端中运行此命令，按服务商提示完成登录。请勿在 Branchloom 中输入凭据。',
    ru: 'Выполните команду в новом терминале и следуйте инструкциям поставщика. Не вводите учётные данные в Branchloom.',
  },
  customPath: {
    de: 'Nutze dafür den Programmpfad aus deinem Profil.',
    en: 'Use the program path from your profile.',
    fr: 'Utilisez le chemin du programme indiqué dans votre profil.',
    'zh-CN': '请使用配置中指定的程序路径。',
    ru: 'Используйте путь к программе из профиля.',
  },
  pending: { de: 'Anmeldung und Einsatz ungeprüft', en: 'Sign-in and readiness unverified', fr: 'Connexion et disponibilité non vérifiées', 'zh-CN': '尚未验证登录状态和可用性', ru: 'Вход и готовность не проверены' },
  unavailable: { de: 'Nicht einsatzbereit', en: 'Not ready', fr: 'Non disponible', 'zh-CN': '暂不可用', ru: 'Не готов' },
  signedIn: {
    de: 'CLI meldet Anmeldung · Modellzugriff ungeprüft',
    en: 'CLI reports signed in · Model access unverified',
    fr: 'Connexion confirmée par la CLI · Accès au modèle non vérifié',
    'zh-CN': 'CLI 显示已登录 · 尚未验证模型访问权限',
    ru: 'CLI подтверждает вход · Доступ к модели не проверен',
  },
  unconfirmed: {
    de: 'Anmeldung nicht bestätigt. Melde dich beim Anbieter an und prüfe erneut.',
    en: 'Sign-in unconfirmed. Sign in with the provider and check again.',
    fr: 'Connexion non confirmée. Connectez-vous auprès du fournisseur et réessayez.',
    'zh-CN': '未能确认登录。请登录服务商账户后重新检查。',
    ru: 'Вход не подтверждён. Войдите у поставщика и повторите проверку.',
  },
  notChecked: {
    de: 'Prüfe Anmeldung und Modellzugriff direkt in der CLI.',
    en: 'Check sign-in and model access directly in the CLI.',
    fr: 'Vérifiez votre connexion et l’accès au modèle dans la CLI.',
    'zh-CN': '请在 CLI 中直接检查登录状态和模型访问权限。',
    ru: 'Проверьте вход и доступ к модели в CLI.',
  },
  installing: { de: 'Installation läuft …', en: 'Installing…', fr: 'Installation en cours…', 'zh-CN': '正在安装…', ru: 'Идёт установка…' },
  installed: {
    de: 'WinGet hat die Installation abgeschlossen. Falls das Programm weiter fehlt, wähle den Pfad oder starte Branchloom neu.',
    en: 'WinGet finished installing. If the program is still missing, choose its path or restart Branchloom.',
    fr: 'WinGet a terminé l’installation. Si le programme reste introuvable, sélectionnez son chemin ou redémarrez Branchloom.',
    'zh-CN': 'WinGet 已完成安装。若仍找不到程序，请选择程序路径或重启 Branchloom。',
    ru: 'WinGet завершил установку. Если программа не найдена, выберите путь или перезапустите Branchloom.',
  },
  alreadyInstalled: {
    de: 'Die Standardinstallation ist vorhanden. Prüfe den Programmpfad im Profil.',
    en: 'A standard installation exists. Check the program path in the profile.',
    fr: 'Une installation existe déjà. Vérifiez le chemin du programme dans le profil.',
    'zh-CN': '已检测到标准安装。请检查配置中的程序路径。',
    ru: 'Найдена стандартная установка. Проверьте путь к программе в профиле.',
  },
  manual: {
    de: 'Installiere die CLI nach der Anbieteranleitung und prüfe das Programm erneut.',
    en: 'Install the CLI using the provider guide, then check the program again.',
    fr: 'Installez la CLI selon le guide du fournisseur, puis vérifiez à nouveau le programme.',
    'zh-CN': '请按照服务商指南安装 CLI，然后重新检查程序。',
    ru: 'Установите CLI по инструкции поставщика и повторите проверку.',
  },
  gemini: {
    de: 'Google stellt Gemini CLI auf Antigravity um. Prüfe vor der Installation, ob dein Konto Gemini CLI nutzen kann.',
    en: 'Google is moving Gemini CLI to Antigravity. Check whether your account supports Gemini CLI before installing.',
    fr: 'Google remplace Gemini CLI par Antigravity. Vérifiez si votre compte prend en charge Gemini CLI avant l’installation.',
    'zh-CN': 'Google 正将 Gemini CLI 迁移至 Antigravity。安装前请确认你的账户能否使用 Gemini CLI。',
    ru: 'Google переводит Gemini CLI на Antigravity. Перед установкой проверьте доступность Gemini CLI для вашего аккаунта.',
  },
  busy: { de: 'Eine Installation läuft bereits.', en: 'An installation is already running.', fr: 'Une installation est déjà en cours.', 'zh-CN': '已有安装任务正在运行。', ru: 'Установка уже выполняется.' },
  installFailed: {
    de: 'WinGet konnte die Installation nicht abschließen. Nutze die Anbieteranleitung und prüfe danach erneut.',
    en: 'WinGet could not finish. Follow the provider guide and check again.',
    fr: 'WinGet n’a pas pu terminer. Suivez le guide du fournisseur et réessayez.',
    'zh-CN': 'WinGet 未能完成安装。请按服务商指南操作后重新检查。',
    ru: 'WinGet не завершил установку. Следуйте инструкции поставщика и повторите проверку.',
  },
  timeout: {
    de: 'Zeitlimit erreicht. Prüfe den aktuellen Stand im Terminal, bevor du es erneut versuchst.',
    en: 'Timed out. Check the current state in a terminal before retrying.',
    fr: 'Délai dépassé. Vérifiez l’état actuel dans un terminal avant de réessayer.',
    'zh-CN': '操作超时。请在终端中检查当前状态后再重试。',
    ru: 'Время ожидания истекло. Перед повтором проверьте состояние в терминале.',
  },
  failed: {
    de: 'Aktion fehlgeschlagen. Prüfe die CLI im Terminal und versuche es erneut.',
    en: 'Action failed. Check the CLI in a terminal and try again.',
    fr: 'Échec de l’action. Vérifiez la CLI dans un terminal et réessayez.',
    'zh-CN': '操作失败。请在终端中检查 CLI 后重试。',
    ru: 'Не удалось выполнить действие. Проверьте CLI в терминале и повторите попытку.',
  },
} satisfies Record<string, Record<LanguagePreference, string>>;

export function programLabels(language: LanguagePreference) {
  return (key: keyof typeof labels) => labels[key][language];
}
