import type { LanguagePreference } from '../language';

const labels = {
  agents: { de: '{n} Agenten', en: '{n} agents', fr: '{n} agents', 'zh-CN': '{n} 个智能体', ru: 'Агентов: {n}' },
  unknown: { de: 'Anbieter nicht bekannt', en: 'Providers not known', fr: 'Fournisseurs inconnus', 'zh-CN': '服务商未知', ru: 'Поставщики неизвестны' },
  setUp: { de: 'eingerichtet', en: 'set up', fr: 'configuré', 'zh-CN': '已设置', ru: 'настроен' },
  latest: { de: 'zuletzt {name}', en: 'last used {name}', fr: 'dernier : {name}', 'zh-CN': '最近使用 {name}', ru: 'последний: {name}' },
  used: { de: 'zuletzt benutzt', en: 'last used', fr: 'utilisé le', 'zh-CN': '上次使用', ru: 'использован' },
  usedHint: {
    de: 'Start des letzten Laufs an einer Karte dieses Projekts.', en: 'Start of the latest run on a card of this project.',
    fr: 'Début de la dernière exécution sur une carte de ce projet.', 'zh-CN': '最近一次在此项目卡片上运行的开始时间。',
    ru: 'Начало последнего запуска для карточки этого проекта.',
  },
  unusedHint: {
    de: 'Noch kein Lauf an einer Karte dieses Projekts.', en: 'No run on a card of this project yet.',
    fr: 'Aucune exécution sur une carte de ce projet pour le moment.', 'zh-CN': '尚未在此项目的卡片上运行。', ru: 'Запусков для карточек этого проекта ещё не было.',
  },
  goneHint: {
    de: 'Zurzeit meldet kein Gerät diesen Anbieter.', en: 'No device reports this provider at the moment.',
    fr: 'Aucun appareil ne signale ce fournisseur actuellement.', 'zh-CN': '目前没有设备报告此服务商。', ru: 'Сейчас ни одно устройство не сообщает об этом поставщике.',
  },
  hidden: { de: 'Anbieter für das Team ausgeblendet', en: 'Providers hidden from the team', fr: 'Fournisseurs masqués pour l’équipe', 'zh-CN': '已对团队隐藏服务商', ru: 'Поставщики скрыты от команды' },
  visibility: { de: 'Sichtbarkeit', en: 'Visibility', fr: 'Visibilité', 'zh-CN': '可见性', ru: 'Видимость' },
  changeVisibility: {
    de: 'Sichtbarkeit deiner Anbieter ändern', en: 'Change who sees your providers', fr: 'Modifier la visibilité de vos fournisseurs',
    'zh-CN': '更改服务商的可见性', ru: 'Изменить видимость поставщиков',
  },
  title: { de: 'Deine Anbieter im Team', en: 'Your providers in the team', fr: 'Vos fournisseurs dans l’équipe', 'zh-CN': '你在团队中的服务商', ru: 'Ваши поставщики в команде' },
  show: { de: 'Anbieter im Team zeigen', en: 'Show providers to the team', fr: 'Montrer les fournisseurs à l’équipe', 'zh-CN': '向团队显示服务商', ru: 'Показывать поставщиков команде' },
  saving: { de: 'Wird gespeichert …', en: 'Saving…', fr: 'Enregistrement…', 'zh-CN': '正在保存…', ru: 'Сохранение…' },
  explain: {
    de: 'Dein Team sieht, welche Anbieter auf deinen Geräten eingerichtet sind und wann zuletzt einer an einer Karte des Projekts lief. Konto, E-Mail, Tarif und Profilnamen bleiben auf deinem Gerät.',
    en: 'Your team sees which providers are set up on your devices and when one last ran on a card of the project. Account, email, plan and profile names stay on your device.',
    fr: 'Votre équipe voit les fournisseurs configurés sur vos appareils et la date de la dernière exécution sur une carte du projet. Compte, e-mail, forfait et noms de profil restent sur votre appareil.',
    'zh-CN': '团队可以看到你的设备上设置了哪些服务商，以及最近一次在项目卡片上运行的时间。账户、邮箱、套餐和配置名称只保留在你的设备上。',
    ru: 'Команда видит, какие поставщики настроены на ваших устройствах и когда один из них последний раз работал с карточкой проекта. Аккаунт, почта, тариф и имена профилей остаются на вашем устройстве.',
  },
  scope: {
    de: 'Das gilt für alle deine Geräte in diesem Team. Läuft ein Agent an einer Teamkarte, bleibt das dort sichtbar.',
    en: 'This applies to all your devices in this team. An agent working on a team card stays visible there.',
    fr: 'Cela vaut pour tous vos appareils dans cette équipe. Un agent actif sur une carte d’équipe y reste visible.',
    'zh-CN': '此设置适用于你在该团队中的所有设备。正在处理团队卡片的智能体仍会在卡片上显示。',
    ru: 'Это действует для всех ваших устройств в этой команде. Агент, работающий с карточкой команды, остаётся виден на ней.',
  },
  failed: {
    de: 'Nicht gespeichert. Prüfe deine Verbindung und versuche es erneut.', en: 'Not saved. Check your connection and try again.',
    fr: 'Non enregistré. Vérifiez la connexion et réessayez.', 'zh-CN': '未保存。请检查连接后重试。', ru: 'Не сохранено. Проверьте подключение и повторите попытку.',
  },
  left: { de: '{rest} übrig', en: '{rest} left', fr: 'reste {rest}', 'zh-CN': '剩余 {rest}', ru: 'осталось {rest}' },
  measured: { de: 'Stand', en: 'as of', fr: 'mesuré le', 'zh-CN': '测量于', ru: 'на' },
  reset: { de: 'Reset am', en: 'resets on', fr: 'réinitialisation le', 'zh-CN': '重置于', ru: 'сброс' },
  showUsage: {
    de: 'Rest deines Codex-Limits zeigen', en: 'Show what is left of your Codex limit', fr: 'Montrer ce qui reste de votre limite Codex',
    'zh-CN': '显示你的 Codex 剩余额度', ru: 'Показывать остаток вашего лимита Codex',
  },
  usageExplain: {
    de: 'Das gilt nur für dieses Gerät. Codex misst den Rest bei jeder Antwort in Branchloom, auch in deinen anderen Projekten. Die Uhrzeit steht dabei, weil spätere Nutzung bis zur nächsten Messung fehlt. Andere Anbieter liefern noch keinen belegten Wert.',
    en: 'This applies to this device only. Codex measures the rest with every answer in Branchloom, also in your other projects. The time is shown because later use is missing until the next measurement. Other providers do not supply a proven value yet.',
    fr: 'Cela vaut uniquement pour cet appareil. Codex mesure le reste à chaque réponse dans Branchloom, y compris dans vos autres projets. L’heure est indiquée, car l’utilisation ultérieure manque jusqu’à la mesure suivante. Les autres fournisseurs ne donnent pas encore de valeur vérifiable.',
    'zh-CN': '仅适用于此设备。Codex 在 Branchloom 中每次回答时都会测量剩余额度，包括你的其他项目。之后的用量要到下次测量才会计入，因此会显示测量时间。其他服务商尚未提供可核实的数值。',
    ru: 'Действует только для этого устройства. Codex измеряет остаток при каждом ответе в Branchloom, в том числе в других ваших проектах. Время указано, потому что последующий расход не учтён до следующего измерения. Другие поставщики пока не дают подтверждённого значения.',
  },
  usagePreview: { de: 'Das Team würde sehen:', en: 'The team would see:', fr: 'L’équipe verrait :', 'zh-CN': '团队将看到：', ru: 'Команда увидит:' },
  usageNow: { de: 'Das Team sieht jetzt:', en: 'The team now sees:', fr: 'L’équipe voit maintenant :', 'zh-CN': '团队现在看到：', ru: 'Команда сейчас видит:' },
  usageMissing: {
    de: 'Auf diesem Gerät gibt es noch keinen aktuellen Messwert. Er entsteht mit der nächsten Antwort in einem interaktiven Codex-Lauf.',
    en: 'This device has no current measurement yet. The next answer in an interactive Codex run creates one.',
    fr: 'Cet appareil n’a pas encore de mesure actuelle. La prochaine réponse dans une exécution interactive de Codex en créera une.',
    'zh-CN': '此设备还没有最新的测量值。下次在交互式 Codex 运行中得到回答时会生成。',
    ru: 'На этом устройстве пока нет актуального измерения. Оно появится со следующим ответом в интерактивном запуске Codex.',
  },
  usageOffline: {
    de: 'Auf diesem Gerät ausgeschaltet. Der Teamserver ist gerade nicht erreichbar. Der letzte Wert verschwindet dort mit der nächsten Verbindung, spätestens beim Reset.',
    en: 'Turned off on this device. The team server cannot be reached right now. The last value disappears there with the next connection, or at the reset at the latest.',
    fr: 'Désactivé sur cet appareil. Le serveur d’équipe est injoignable pour le moment. La dernière valeur y disparaîtra à la prochaine connexion, au plus tard à la réinitialisation.',
    'zh-CN': '已在此设备上关闭。目前无法连接团队服务器。最后的数值会在下次连接时从服务器上消失，最迟在重置时消失。',
    ru: 'Отключено на этом устройстве. Сервер команды сейчас недоступен. Последнее значение исчезнет там при следующем подключении, самое позднее при сбросе.',
  },
  close: { de: 'Schließen', en: 'Close', fr: 'Fermer', 'zh-CN': '关闭', ru: 'Закрыть' },
} satisfies Record<string, Record<LanguagePreference, string>>;

export const providersText = (language: LanguagePreference) => (key: keyof typeof labels): string => labels[key][language];
