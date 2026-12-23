import { CARD_PREVIEW_ENDED } from '../../shared/browser-space';
import type { LanguagePreference } from '../language';
import { browserSpaceCopy } from './browser-space-language';

type Copy = [de: string, en: string, fr: string, zh: string, ru: string];
const order: LanguagePreference[] = ['de', 'en', 'fr', 'zh-CN', 'ru'];

const copy = {
  preview: ['Vorschau', 'Preview', 'Aperçu', '预览', 'Просмотр'],
  label: ['Vorschau der Karte „{0}“', 'Preview of the card “{0}”', 'Aperçu de la carte « {0} »', '卡片“{0}”的预览', 'Просмотр карточки «{0}»'],
  address: ['Adresse', 'Address', 'Adresse', '地址', 'Адрес'],
  open: ['Öffnen', 'Open', 'Ouvrir', '打开', 'Открыть'],
  back: ['Zurück', 'Back', 'Précédent', '后退', 'Назад'],
  forward: ['Vorwärts', 'Forward', 'Suivant', '前进', 'Вперёд'],
  reload: ['Neu laden', 'Reload', 'Recharger', '重新加载', 'Обновить'],
  enlarge: ['Vergrößern', 'Enlarge', 'Agrandir', '放大', 'Увеличить'],
  shrink: ['Neben der Karte zeigen', 'Show next to the card', 'Afficher à côté de la carte', '在卡片旁显示', 'Показать рядом с карточкой'],
  close: ['Vorschau schließen', 'Close preview', 'Fermer l’aperçu', '关闭预览', 'Закрыть просмотр'],
  full: ['In der Webvorschau öffnen', 'Open in the web preview', 'Ouvrir dans l’aperçu web', '在网页预览中打开', 'Открыть в веб-просмотре'],
  own: ['Laufende Vorschau dieser Karte', 'Running preview of this card', 'Aperçu en cours de cette carte', '此卡片正在运行的预览', 'Запущенный просмотр этой карточки'],
  project: ['Startseite des Projekts', 'Start page of the project', 'Page de départ du projet', '项目起始页', 'Стартовая страница проекта'],
  session: ['Eigene Sitzung dieser Karte. Anmeldungen darin enden mit Branchloom.', 'A session for this card alone. Logins in it end with Branchloom.', 'Session propre à cette carte. Ses connexions prennent fin avec Branchloom.', '此卡片的独立会话。其中的登录在 Branchloom 退出时结束。', 'Отдельная сессия этой карточки. Входы в ней заканчиваются вместе с Branchloom.'],
  choose: ['Was soll neben der Karte stehen?', 'What should appear next to the card?', 'Que faut-il afficher à côté de la carte ?', '要在卡片旁显示什么？', 'Что показать рядом с карточкой?'],
  chooseHint: ['Gib oben eine Adresse ein, zum Beispiel localhost:5173.', 'Enter an address above, for example localhost:5173.', 'Saisissez une adresse ci-dessus, par exemple localhost:5173.', '请在上方输入地址，例如 localhost:5173。', 'Введите адрес выше, например localhost:5173.'],
  ownDevice: ['„localhost“ meint immer dein Gerät. Den Server dort startest du selbst.', '“localhost” always means your device. You start the server there yourself.', '« localhost » désigne toujours votre appareil. Vous y lancez le serveur vous-même.', '“localhost”始终指你的设备。那里的服务器需要你自己启动。', '«localhost» всегда означает ваше устройство. Сервер на нём вы запускаете сами.'],
  noWeb: ['Hat das Projekt keine Weboberfläche, nutze die Ausgabe in der Karte und die Ansicht „Ergebnisse“.', 'If the project has no web interface, use the output in the card and the “Results” view.', 'Si le projet n’a pas d’interface web, utilisez la sortie dans la carte et la vue « Résultats ».', '如果项目没有网页界面，请使用卡片中的输出和“结果”视图。', 'Если у проекта нет веб-интерфейса, используйте вывод в карточке и раздел «Результаты».'],
  start: ['Vorschau dieser Karte starten', 'Start the preview of this card', 'Démarrer l’aperçu de cette carte', '启动此卡片的预览', 'Запустить просмотр этой карточки'],
  starting: ['Die Vorschau startet …', 'The preview is starting…', 'L’aperçu démarre…', '预览正在启动…', 'Просмотр запускается…'],
  startFailed: ['Die Vorschau ist nicht gestartet. Die Ausgabe steht in der Karte unter „Karten-Vorschau“.', 'The preview did not start. Its output is in the card under “Karten-Vorschau”.', 'L’aperçu n’a pas démarré. Sa sortie se trouve dans la carte, sous « Karten-Vorschau ».', '预览未启动。其输出位于卡片的“Karten-Vorschau”中。', 'Просмотр не запустился. Его вывод есть в карточке в разделе «Karten-Vorschau».'],
  silent: ['Unter {0} antwortet gerade nichts. Prüfe, ob der Server läuft.', 'Nothing answers at {0} right now. Check whether the server is running.', 'Rien ne répond à l’adresse {0} pour le moment. Vérifiez que le serveur est lancé.', '{0} 目前没有响应。请检查服务器是否正在运行。', 'По адресу {0} сейчас никто не отвечает. Проверьте, запущен ли сервер.'],
  failed: ['Die Seite ließ sich nicht öffnen ({0}).', 'The page could not be opened ({0}).', 'La page n’a pas pu s’ouvrir ({0}).', '无法打开页面（{0}）。', 'Не удалось открыть страницу ({0}).'],
  retry: ['Erneut versuchen', 'Try again', 'Réessayer', '重试', 'Повторить'],
  runs: ['Startet auf diesem Gerät:', 'Runs on this device:', 'Lance sur cet appareil :', '将在此设备上运行：', 'Запускает на этом устройстве:'],
  homeHint: ['Karten ohne eigene Vorschau öffnen diese Seite. Sie gilt nur auf diesem Gerät.', 'Cards without a preview of their own open this page. It applies to this device only.', 'Les cartes sans aperçu propre ouvrent cette page. Elle ne vaut que sur cet appareil.', '没有自己预览的卡片会打开此页面。仅适用于此设备。', 'Карточки без своего просмотра открывают эту страницу. Действует только на этом устройстве.'],
  homeSet: ['Diese Seite als Startseite merken', 'Use this page as the start page', 'Utiliser cette page comme page de départ', '将此页面设为起始页', 'Сделать эту страницу стартовой'],
  detach: ['In eigenem Fenster öffnen', 'Open in its own window', 'Ouvrir dans une fenêtre séparée', '在单独的窗口中打开', 'Открыть в отдельном окне'],
  away: ['Diese Seite ist in einem eigenen Fenster offen.', 'This page is open in its own window.', 'Cette page est ouverte dans une fenêtre séparée.', '此页面已在单独的窗口中打开。', 'Эта страница открыта в отдельном окне.'],
  awayHint: ['Das Fenster bleibt offen, auch wenn du die Karte schließt oder das Projekt wechselst.', 'The window stays open even if you close the card or switch projects.', 'La fenêtre reste ouverte même si vous fermez la carte ou changez de projet.', '即使关闭卡片或切换项目，该窗口也会保持打开。', 'Окно останется открытым, даже если вы закроете карточку или смените проект.'],
  showWindow: ['Fenster zeigen', 'Show window', 'Afficher la fenêtre', '显示窗口', 'Показать окно'],
  dock: ['Hier zeigen', 'Show here', 'Afficher ici', '在此处显示', 'Показать здесь'],
  homeRemove: ['Startseite entfernen', 'Remove start page', 'Retirer la page de départ', '移除起始页', 'Убрать стартовую страницу'],
} satisfies Record<string, Copy>;

export const cardPageCopy = (language: LanguagePreference) => (key: keyof typeof copy, value = '') => copy[key][order.indexOf(language)]!.replace('{0}', () => value);

const SILENT = /ERR_(?:CONNECTION|NAME_NOT_RESOLVED|ADDRESS|TIMED_OUT|EMPTY_RESPONSE|INTERNET_DISCONNECTED)/u;
/** Why a page is missing, in words a person can act on. */
export function pageProblem(language: LanguagePreference, { url, error }: { url: string; error: string }): string {
  if (error === CARD_PREVIEW_ENDED) return browserSpaceCopy(language)('ended');
  return SILENT.test(error) ? cardPageCopy(language)('silent', url) : cardPageCopy(language)('failed', error);
}
