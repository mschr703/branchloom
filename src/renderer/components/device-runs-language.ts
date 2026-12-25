import type { DevicePaused, DeviceProjectLimit, DeviceRunOverview, DeviceWaitReason } from '../../shared/device-runs';
import { russianCountForm, type LanguagePreference } from '../language';

interface DeviceRunCopy {
  title: string; intro: string; close: string; open: string; answer: string; idle: string;
  running: string; waiting: string; paused: string; limits: string;
  limit: string; limitHint: string; noLimit: string; saveFailed: string; loadFailed: string; staleData: string;
  occupied: (used: number, limit: number) => string; unlimited: (used: number) => string;
  since: string; output: string; noOutput: string; stopping: string; question: string; memberRun: string; memberHint: string;
  place: (position: number) => string; behind: (count: number) => string; older: (count: number) => string;
  atMost: (value: number) => string; now: (count: number) => string;
  reasons: Record<DeviceWaitReason, string>; pauses: Record<DevicePaused['reason'], string>;
  sources: Record<DeviceProjectLimit['effective']['source'], string>;
  summary: (running: number, waiting: number) => string; all: string;
}

const copy: Record<LanguagePreference, DeviceRunCopy> = {
  de: {
    title: 'Läufe auf diesem Gerät', intro: 'Alle lokalen Projekte auf diesem Computer.', close: 'Schließen', open: 'Öffnen', answer: 'Antworten',
    idle: 'Gerade läuft, wartet und pausiert hier nichts.',
    running: 'Läuft', waiting: 'Wartet', paused: 'Pausiert', limits: 'Wirksame Grenze je Projekt',
    limit: 'Höchstens gleichzeitig',
    limitHint: 'Gilt nur für diesen Computer und ist kein Limit deines Anbieters. Laufende Arbeit wird nicht abgebrochen, wenn du die Zahl senkst.',
    noLimit: 'Keine eigene Grenze', saveFailed: 'Die Grenze wurde nicht gespeichert.', loadFailed: 'Die Läufe konnten nicht gelesen werden.',
    staleData: 'Die Anzeige wird gerade nicht aktualisiert.',
    occupied: (used, limit) => `${used} von ${limit} Plätzen belegt`,
    unlimited: used => `${used} ${used === 1 ? 'Lauf' : 'Läufe'} aktiv, keine eigene Grenze`,
    since: 'seit', output: 'letzte Ausgabe', noOutput: 'noch keine Ausgabe', stopping: 'Stopp angefordert. Der Platz ist bis zum Prozessende belegt.',
    question: 'Wartet auf deine Antwort', memberRun: 'Teamlauf', memberHint: 'Die Karte gehört zu einem Teamprojekt auf einem anderen Gerät oder in der Cloud.',
    place: position => `Platz ${position} in der Reihe`,
    behind: count => count === 1 ? 'dahinter 1 weitere Karte' : `dahinter ${count} weitere Karten`,
    older: count => count === 1 ? 'und 1 ältere Pause' : `und ${count} ältere Pausen`,
    atMost: value => `höchstens ${value} gleichzeitig`, now: count => count === 1 ? '1 läuft' : `${count} laufen`,
    reasons: {
      device: 'Wartet auf einen freien Platz auf diesem Gerät', project: 'Alle Plätze dieses Projekts sind belegt', review: 'Wartet auf die Prüfung der Vorgängerkarte', studio: 'Wartet auf Roblox Studio',
      step: 'Folgt auf die vorige Karte desselben Schritts', queue: 'Die Warteschlange bearbeitet eine Karte nach der anderen',
      prerequisite: 'Eine Voraussetzung fehlt', retry: 'Ein neuer Startversuch folgt', integration: 'Vorarbeit ist noch nicht in Git übernommen',
    },
    pauses: {
      approval: 'Wartet auf deine Freigabe', manual: 'Manueller Schritt wartet auf deine Bestätigung', review: 'Ergebnis muss geprüft werden',
      wireframe: 'Wireframe ist noch nicht freigegeben', haltpoint: 'Haltepunkt erreicht', user: 'Angehalten',
      interrupted: 'Lauf wurde unterbrochen und noch nicht geprüft', queue: 'Warteschlange pausiert', project: 'Neue Läufe im Projekt pausiert', answer: 'Wartet auf deine Antwort', limit: 'Nutzungslimit erreicht',
    },
    sources: { device: 'begrenzt durch dieses Gerät', project: 'begrenzt durch die Projekteinstellung', queue: 'begrenzt durch die Warteschlange' },
    summary: (running, waiting) => `Gerät: ${running} ${running === 1 ? 'läuft' : 'laufen'}${waiting ? `, ${waiting} ${waiting === 1 ? 'wartet' : 'warten'}` : ''}`,
    all: 'Alle Läufe dieses Geräts',
  },
  en: {
    title: 'Runs on this device', intro: 'All local projects on this computer.', close: 'Close', open: 'Open', answer: 'Answer',
    idle: 'Nothing is running, waiting or paused here right now.',
    running: 'Running', waiting: 'Waiting', paused: 'Paused', limits: 'Effective limit per project',
    limit: 'At most at the same time',
    limitHint: 'Applies to this computer only and is not a limit set by your provider. Active work continues when you lower the number.',
    noLimit: 'No limit of its own', saveFailed: 'The limit was not saved.', loadFailed: 'The runs could not be read.',
    staleData: 'The view is not updating right now.',
    occupied: (used, limit) => `${used} of ${limit} slots in use`,
    unlimited: used => `${used} active ${used === 1 ? 'run' : 'runs'}, no limit of its own`,
    since: 'since', output: 'last output', noOutput: 'no output yet', stopping: 'Stop requested. The slot stays taken until the process ends.',
    question: 'Waiting for your answer', memberRun: 'Team run', memberHint: 'The card belongs to a team project on another device or in the cloud.',
    place: position => `Place ${position} in line`,
    behind: count => count === 1 ? '1 more card behind it' : `${count} more cards behind it`,
    older: count => count === 1 ? 'and 1 older pause' : `and ${count} older pauses`,
    atMost: value => `at most ${value} at the same time`, now: count => `${count} running`,
    reasons: {
      device: 'Waiting for a free slot on this device', project: 'All slots of this project are in use', review: 'Waiting for the check of the prerequisite card', studio: 'Waiting for Roblox Studio',
      step: 'Follows the previous card of the same step', queue: 'The queue works on one card at a time',
      prerequisite: 'A prerequisite is missing', retry: 'Another start attempt follows', integration: 'Earlier work is not in Git yet',
    },
    pauses: {
      approval: 'Waiting for your approval', manual: 'A manual step waits for your confirmation', review: 'The result needs a review',
      wireframe: 'The wireframe is not approved yet', haltpoint: 'Breakpoint reached', user: 'On hold',
      interrupted: 'The run was interrupted and has not been checked yet', queue: 'Queue paused', project: 'New runs in the project are paused', answer: 'Waiting for your answer', limit: 'Usage limit reached',
    },
    sources: { device: 'limited by this device', project: 'limited by the project setting', queue: 'limited by the queue' },
    summary: (running, waiting) => `Device: ${running} running${waiting ? `, ${waiting} waiting` : ''}`,
    all: 'All runs on this device',
  },
  fr: {
    title: 'Exécutions sur cet appareil', intro: 'Tous les projets locaux de cet ordinateur.', close: 'Fermer', open: 'Ouvrir', answer: 'Répondre',
    idle: 'Rien n’est en cours, en attente ou en pause ici.',
    running: 'En cours', waiting: 'En attente', paused: 'En pause', limits: 'Limite effective par projet',
    limit: 'Maximum en même temps',
    limitHint: 'Valable uniquement pour cet ordinateur. Ce n’est pas une limite de votre fournisseur. Le travail en cours continue si vous baissez le nombre.',
    noLimit: 'Aucune limite propre', saveFailed: 'La limite n’a pas été enregistrée.', loadFailed: 'Impossible de lire les exécutions.',
    staleData: 'L’affichage n’est pas actualisé pour le moment.',
    occupied: (used, limit) => `${used} place${used > 1 ? 's' : ''} sur ${limit} occupée${used > 1 ? 's' : ''}`,
    unlimited: used => `${used} ${used > 1 ? 'exécutions actives' : 'exécution active'}, aucune limite propre`,
    since: 'depuis', output: 'dernière sortie', noOutput: 'aucune sortie pour l’instant', stopping: 'Arrêt demandé. La place reste occupée jusqu’à la fin du processus.',
    question: 'Attend votre réponse', memberRun: 'Exécution d’équipe', memberHint: 'La carte appartient à un projet d’équipe sur un autre appareil ou dans le cloud.',
    place: position => `Place ${position} dans la file`,
    behind: count => count === 1 ? '1 autre carte derrière' : `${count} autres cartes derrière`,
    older: count => count === 1 ? 'et 1 pause plus ancienne' : `et ${count} pauses plus anciennes`,
    atMost: value => `au maximum ${value} en même temps`, now: count => `${count} en cours`,
    reasons: {
      device: 'Attend une place libre sur cet appareil', project: 'Toutes les places de ce projet sont occupées', review: 'Attend la vérification de la carte prérequise', studio: 'Attend Roblox Studio',
      step: 'Suit la carte précédente de la même étape', queue: 'La file traite une carte à la fois',
      prerequisite: 'Une condition préalable manque', retry: 'Une nouvelle tentative va suivre', integration: 'Le travail précédent n’est pas encore intégré dans Git',
    },
    pauses: {
      approval: 'Attend votre validation', manual: 'Une étape manuelle attend votre confirmation', review: 'Le résultat doit être vérifié',
      wireframe: 'La maquette n’est pas encore validée', haltpoint: 'Point d’arrêt atteint', user: 'Suspendu',
      interrupted: 'L’exécution a été interrompue et n’est pas encore vérifiée', queue: 'File en pause', project: 'Nouvelles exécutions du projet en pause', answer: 'Attend votre réponse', limit: 'Limite d’utilisation atteinte',
    },
    sources: { device: 'limité par cet appareil', project: 'limité par le réglage du projet', queue: 'limité par la file' },
    summary: (running, waiting) => `Appareil : ${running} en cours${waiting ? `, ${waiting} en attente` : ''}`,
    all: 'Toutes les exécutions de cet appareil',
  },
  'zh-CN': {
    title: '此设备上的运行', intro: '这台电脑上的所有本地项目。', close: '关闭', open: '打开', answer: '回答',
    idle: '目前没有运行、等待或暂停的任务。',
    running: '运行中', waiting: '等待中', paused: '已暂停', limits: '每个项目的实际上限',
    limit: '最多同时运行', limitHint: '仅适用于这台电脑，并非服务商的限额。调低数字不会中断正在进行的工作。',
    noLimit: '不单独限制', saveFailed: '上限未保存。', loadFailed: '无法读取运行情况。', staleData: '当前显示未能更新。',
    occupied: (used, limit) => `已占用 ${used}/${limit} 个位置`, unlimited: used => `${used} 个运行中，未单独限制`,
    since: '开始于', output: '最近输出', noOutput: '尚无输出', stopping: '已请求停止。进程结束前仍占用位置。',
    question: '正在等待你的回答', memberRun: '团队运行', memberHint: '该卡片属于另一台设备或云端的团队项目。',
    place: position => `排队第 ${position} 位`, behind: count => `后面还有 ${count} 张卡片`, older: count => `另有 ${count} 个较早的暂停`,
    atMost: value => `最多同时 ${value} 个`, now: count => `${count} 个运行中`,
    reasons: {
      device: '等待此设备上的空闲位置', project: '该项目的位置已全部占用', review: '等待前置卡片的检查', studio: '等待 Roblox Studio', step: '排在同一步骤的上一张卡片之后', queue: '队列每次只处理一张卡片',
      prerequisite: '缺少前置条件', retry: '稍后会再次尝试启动', integration: '前置工作尚未并入 Git',
    },
    pauses: {
      approval: '等待你批准', manual: '手动步骤等待你确认', review: '结果需要检查', wireframe: '线框图尚未批准', haltpoint: '已到达断点', user: '已暂停',
      interrupted: '运行被中断，尚未检查', queue: '队列已暂停', project: '项目中的新运行已暂停', answer: '正在等待你的回答', limit: '已达到使用上限',
    },
    sources: { device: '受此设备限制', project: '受项目设置限制', queue: '受队列限制' },
    summary: (running, waiting) => `设备：${running} 个运行中${waiting ? `，${waiting} 个等待` : ''}`,
    all: '此设备上的所有运行',
  },
  ru: {
    title: 'Запуски на этом устройстве', intro: 'Все локальные проекты на этом компьютере.', close: 'Закрыть', open: 'Открыть', answer: 'Ответить',
    idle: 'Сейчас здесь ничего не выполняется, не ожидает и не приостановлено.',
    running: 'Выполняется', waiting: 'Ожидает', paused: 'Приостановлено', limits: 'Действующий предел по проектам',
    limit: 'Не больше одновременно',
    limitHint: 'Действует только на этом компьютере и не является лимитом поставщика. Если уменьшить число, текущая работа продолжится.',
    noLimit: 'Без отдельного предела', saveFailed: 'Предел не сохранён.', loadFailed: 'Не удалось прочитать запуски.',
    staleData: 'Данные сейчас не обновляются.',
    occupied: (used, limit) => `Занято мест: ${used} из ${limit}`, unlimited: used => `Активных запусков: ${used}, отдельного предела нет`,
    since: 'с', output: 'последний вывод', noOutput: 'вывода ещё нет', stopping: 'Запрошена остановка. Место занято до завершения процесса.',
    question: 'Ждёт вашего ответа', memberRun: 'Командный запуск', memberHint: 'Карточка относится к командному проекту на другом устройстве или в облаке.',
    place: position => `Место в очереди: ${position}`,
    behind: count => `за ней ещё ${count} ${russianCountForm(count, 'карточка', 'карточки', 'карточек')}`,
    older: count => `и ещё ${count} ${russianCountForm(count, 'более ранняя пауза', 'более ранние паузы', 'более ранних пауз')}`,
    atMost: value => `не больше ${value} одновременно`, now: count => `выполняется: ${count}`,
    reasons: {
      device: 'Ждёт свободного места на этом устройстве', project: 'Все места этого проекта заняты', review: 'Ждёт проверки предшествующей карточки', studio: 'Ждёт Roblox Studio', step: 'Следует за предыдущей карточкой того же шага',
      queue: 'Очередь обрабатывает по одной карточке', prerequisite: 'Не выполнено предварительное условие', retry: 'Будет новая попытка запуска',
      integration: 'Предыдущая работа ещё не внесена в Git',
    },
    pauses: {
      approval: 'Ждёт вашего одобрения', manual: 'Ручной шаг ждёт вашего подтверждения', review: 'Нужно проверить результат',
      wireframe: 'Макет ещё не одобрен', haltpoint: 'Достигнута точка остановки', user: 'Остановлено',
      interrupted: 'Запуск был прерван и ещё не проверен', queue: 'Очередь приостановлена', project: 'Новые запуски в проекте приостановлены', answer: 'Ждёт вашего ответа', limit: 'Лимит использования достигнут',
    },
    sources: { device: 'ограничено этим устройством', project: 'ограничено настройкой проекта', queue: 'ограничено очередью' },
    summary: (running, waiting) => `Устройство: выполняется ${running}${waiting ? `, ожидает ${waiting}` : ''}`,
    all: 'Все запуски этого устройства',
  },
};

export const deviceRunCopy = (language: LanguagePreference): DeviceRunCopy => copy[language];

/** Counts recorded work only. Without a reading the line names just the view it opens. */
export function deviceRunSummary(overview: DeviceRunOverview | null, language: LanguagePreference): string {
  const t = copy[language];
  return overview && overview.running.length + overview.waiting.length
    ? t.summary(overview.running.length, overview.waiting.length) : t.all;
}
