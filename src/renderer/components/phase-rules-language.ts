import type { LanguagePreference } from '../language';

const text = {
  title: ['Regeln dieser Spalte', 'Rules of this column', 'Règles de cette colonne', '此列的规则', 'Правила этого столбца'],
  start: ['Wenn eine Karte hier ankommt', 'When a card arrives here', 'Quand une carte arrive ici', '卡片到达此列时', 'Когда карточка попадает сюда'],
  none: ['Nichts starten', 'Start nothing', 'Ne rien démarrer', '不启动', 'Ничего не запускать'],
  ask: ['Start anbieten, ich gebe ihn frei', 'Offer the start, I approve it', 'Proposer le démarrage, je l’approuve', '提供启动，由我批准', 'Предложить запуск, я его разрешу'],
  auto: ['Agent sofort starten', 'Start the agent at once', 'Démarrer l’agent aussitôt', '立即启动智能体', 'Сразу запустить агента'],
  access: ['Rechte des Agenten', 'Rights of the agent', 'Droits de l’agent', '智能体权限', 'Права агента'],
  profile: ['Wie im Agentenprofil', 'As in the agent profile', 'Comme dans le profil de l’agent', '与智能体配置相同', 'Как в профиле агента'],
  readOnly: ['Nur lesen', 'Read only', 'Lecture seule', '只读', 'Только чтение'],
  needsAgent: ['Wähle oben zuerst einen Agenten. Dann lässt sich sein Start regeln.', 'Choose an agent above first. Then you can set how it starts.', 'Choisissez d’abord un agent ci-dessus. Vous pourrez ensuite régler son démarrage.', '请先在上方选择智能体，然后再设置启动方式。', 'Сначала выберите агента выше. Тогда можно настроить его запуск.'],
  onlySome: ['„Nur lesen“ geht nur bei Codex und Claude.', '“Read only” works only with Codex and Claude.', '« Lecture seule » ne fonctionne qu’avec Codex et Claude.', '“只读”仅适用于 Codex 和 Claude。', '«Только чтение» работает лишь с Codex и Claude.'],
  readHint: ['Agenten lesen und planen hier, ändern aber keine Dateien. Das gilt auch für Abläufe und die Warteschlange.', 'Agents read and plan here but change no files. This also applies to workflows and the queue.', 'Ici, les agents lisent et planifient sans modifier de fichiers. Cela vaut aussi pour les workflows et la file d’attente.', '智能体在此列只读取和规划，不更改文件。工作流和队列同样如此。', 'Здесь агенты читают и планируют, но не меняют файлы. Это касается и процессов, и очереди.'],
  mcpHint: ['Eigene MCP-Server aus deiner Codex-Konfiguration schränkt das nicht ein.', 'It does not restrict your own MCP servers from the Codex configuration.', 'Cela ne limite pas vos propres serveurs MCP configurés dans Codex.', '这不会限制您在 Codex 配置中的 MCP 服务器。', 'Ваши MCP-серверы из конфигурации Codex это не ограничивает.'],
  preview: ['So läuft es ab', 'What happens', 'Déroulement', '运行方式', 'Как это работает'],
  example: ['Beispielkarte', 'Example card', 'Carte d’exemple', '示例卡片', 'Пример карточки'],
  noCard: ['Ohne Karte', 'No card', 'Sans carte', '无卡片', 'Без карточки'],
  entry: ['Eintritt', 'Arrival', 'Arrivée', '进入', 'Вход'],
  turnEnd: ['Ende eines Agentenzugs', 'End of an agent turn', 'Fin d’un tour de l’agent', '智能体回合结束', 'Конец хода агента'],
  leave: ['Austritt', 'Leaving', 'Départ', '离开', 'Выход'],
  nothing: ['Die Karte wird einsortiert. Es startet kein Agent.', 'The card is filed here. No agent starts.', 'La carte est classée ici. Aucun agent ne démarre.', '卡片归入此列，不启动智能体。', 'Карточка просто попадает сюда. Агент не запускается.'],
  asks: ['Die Karte wartet hier. {agent} startet erst, wenn du es an der Karte freigibst.', 'The card waits here. {agent} starts only once you approve it on the card.', 'La carte attend ici. {agent} ne démarre qu’après votre accord sur la carte.', '卡片在此等待。您在卡片上批准后，{agent} 才会启动。', 'Карточка ждёт здесь. {agent} запустится, только когда вы разрешите это на карточке.'],
  starts: ['{agent} startet sofort. Jedes Verschieben startet höchstens einen Lauf.', '{agent} starts at once. Each move starts one run at most.', '{agent} démarre aussitôt. Chaque déplacement lance au plus une exécution.', '{agent} 立即启动。每次移动最多启动一次运行。', '{agent} запускается сразу. Каждое перемещение запускает не больше одного сеанса.'],
  here: ['Diese Karte liegt schon hier. Die Regel gilt erst, wenn sie neu ankommt.', 'This card is already here. The rule applies when it arrives again.', 'Cette carte est déjà ici. La règle s’appliquera à sa prochaine arrivée.', '此卡片已在此列。规则在它再次到达时生效。', 'Эта карточка уже здесь. Правило сработает, когда она попадёт сюда снова.'],
  reference: ['Diese Karte ist eine Referenz. Sie startet nie einen Agenten.', 'This card is a reference. It never starts an agent.', 'Cette carte est une référence. Elle ne démarre jamais d’agent.', '此卡片是参考资料，从不启动智能体。', 'Это справочная карточка. Она никогда не запускает агента.'],
  anyAgent: ['Der Agent', 'The agent', 'L’agent', '智能体', 'Агент'],
  fixed: ['an der Karte fest gewählt', 'fixed on the card', 'fixé sur la carte', '在卡片上固定', 'закреплён за карточкой'],
  own: ['Eigener Ordner', 'Own folder', 'Dossier séparé', '独立文件夹', 'Отдельная папка'],
  project: ['Projektordner', 'Project folder', 'Dossier du projet', '项目文件夹', 'Папка проекта'],
  blockedAuto: ['Gerade lässt sich die Karte nicht hierher verschieben:', 'Right now the card cannot be moved here:', 'Pour le moment, la carte ne peut pas être déplacée ici :', '目前无法将卡片移至此列：', 'Сейчас карточку нельзя переместить сюда:'],
  blockedAsk: ['Vor dem Start fehlt noch:', 'Still missing before the start:', 'Il manque encore avant le démarrage :', '启动前还缺少：', 'До запуска ещё не хватает:'],
  stays: ['Die Karte bleibt hier. Ein beendeter Zug allein gilt nicht als fertige Arbeit.', 'The card stays here. A finished turn alone does not count as finished work.', 'La carte reste ici. La fin d’un tour ne signifie pas que le travail est terminé.', '卡片留在此列。仅回合结束并不代表工作完成。', 'Карточка остаётся здесь. Завершённый ход сам по себе не означает готовую работу.'],
  moves: ['Nach einem Einzellauf mit neuer Änderung geht die Karte nach „{column}“. Dort startet nichts.', 'After a single run with a new change, the card moves to “{column}”. Nothing starts there.', 'Après une exécution unique avec une nouvelle modification, la carte passe dans « {column} ». Rien n’y démarre.', '单次运行产生新更改后，卡片移至“{column}”。那里不会启动任何内容。', 'После одиночного запуска с новым изменением карточка переходит в «{column}». Там ничего не запускается.'],
  free: ['Du verschiebst die Karte selbst weiter.', 'You move the card on yourself.', 'Vous déplacez vous-même la carte.', '由您自行移动卡片。', 'Дальше карточку перемещаете вы.'],
  reviewed: ['Vor dem Abschluss fehlen noch Pflichtprüfungen: {open}.', 'Required reviews still missing before completion: {open}.', 'Vérifications obligatoires manquantes avant la fin : {open}.', '完成前仍缺少必需审核：{open}。', 'До завершения не хватает обязательных проверок: {open}.'],
  unread: ['Die Vorschau ließ sich nicht lesen.', 'The preview could not be read.', 'Impossible de lire l’aperçu.', '无法读取预览。', 'Не удалось прочитать предпросмотр.'],
  again: ['Erneut lesen', 'Read again', 'Relire', '重新读取', 'Прочитать снова'],
  waits: ['Diese Karte wartet auf deine Freigabe. {agent} startet danach einmal.', 'This card waits for your approval. {agent} then starts once.', 'Cette carte attend votre accord. {agent} démarre ensuite une fois.', '此卡片等待您的批准。之后 {agent} 启动一次。', 'Карточка ждёт вашего разрешения. После этого {agent} запустится один раз.'],
  approve: ['Freigeben und starten', 'Approve and start', 'Approuver et démarrer', '批准并启动', 'Разрешить и запустить'],
  starting: ['Startet …', 'Starting …', 'Démarrage…', '正在启动…', 'Запуск…'],
  cardReads: ['Diese Spalte erlaubt nur Lesen. Der Agent kann hier keine Dateien ändern.', 'This column only allows reading. The agent cannot change files here.', 'Cette colonne n’autorise que la lecture. L’agent ne peut pas modifier de fichiers ici.', '此列仅允许读取。智能体无法在此更改文件。', 'Этот столбец разрешает только чтение. Агент не может менять здесь файлы.'],
  moveAsk: ['Der Agent wartet dort auf deine Freigabe.', 'The agent waits there for your approval.', 'L’agent y attend votre accord.', '智能体在那里等待您的批准。', 'Агент будет ждать там вашего разрешения.'],
  moveReads: ['Der Agent darf dort nur lesen.', 'The agent may only read there.', 'L’agent ne peut y faire que de la lecture.', '智能体在那里只能读取。', 'Агенту там разрешено только чтение.'],
  tileWaits: ['wartet auf Freigabe', 'waits for approval', 'attend un accord', '等待批准', 'ждёт разрешения'],
  headerAsk: ['mit Freigabe', 'with approval', 'avec accord', '需批准', 'с разрешением'],
} as const;

const order: LanguagePreference[] = ['de', 'en', 'fr', 'zh-CN', 'ru'];

export function phaseRulesCopy(language: LanguagePreference) {
  const index = order.indexOf(language);
  return (key: keyof typeof text, values: Record<string, string> = {}): string =>
    text[key][index]!.replace(/\{(\w+)\}/g, (whole, name: string) => values[name] ?? whole);
}
