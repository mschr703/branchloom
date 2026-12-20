import type { LanguagePreference } from '../language';

function row(de: string, en: string, fr: string, zh: string, ru: string) {
  return { de, en, fr, 'zh-CN': zh, ru };
}

const labels = {
  connect: row('Vorhandene Karten verbinden', 'Connect existing cards', 'Relier des cartes existantes', '关联已有卡片', 'Связать существующие карточки'),
  first: row('Zuerst', 'First', 'En premier', '首先', 'Сначала'),
  next: row('Danach', 'Then', 'Ensuite', '然后', 'Затем'),
  waiting: row('Die zweite Karte wartet auf das Ergebnis der ersten. Es startet kein Agent.',
    'The second card waits for the result of the first. No agent starts.',
    'La deuxième carte attend le résultat de la première. Aucun agent ne démarre.',
    '第二张卡片等待第一张的结果。不会启动智能体。',
    'Вторая карточка ждёт результата первой. Агент не запускается.'),
  swap: row('Reihenfolge umkehren', 'Reverse order', 'Inverser l’ordre', '交换顺序', 'Поменять местами'),
  enough: row('Du brauchst zwei offene Karten ohne laufenden Agenten.',
    'You need two open cards with no agents running.', 'Il faut deux cartes ouvertes sans agent en cours.',
    '需要两张没有智能体正在运行的未完成卡片。', 'Нужны две открытые карточки без работающих агентов.'),
  apply: row('Verbinden', 'Connect', 'Relier', '关联', 'Связать'),
  plan: row('Schritte planen', 'Plan steps', 'Planifier les étapes', '规划步骤', 'Запланировать шаги'),
  saved: row('Karten verbunden', 'Cards connected', 'Cartes reliées', '已关联卡片', 'Карточки связаны'),
  stale: row('Die Auswahl hat sich geändert. Wähle die beiden Karten erneut.',
    'The selection changed. Choose both cards again.', 'La sélection a changé. Sélectionnez à nouveau les deux cartes.',
    '所选卡片已更改。请重新选择两张卡片。', 'Выбор изменился. Выберите обе карточки заново.'),
  conflict: row('Diese Reihenfolge würde einen Kreis erzeugen.', 'This order would create a cycle.',
    'Cet ordre créerait une boucle.', '该顺序会形成循环。', 'Этот порядок создаст цикл.'),
  duplicate: row('Diese Verbindung besteht bereits.', 'These cards are already connected.',
    'Cette liaison existe déjà.', '此关联已存在。', 'Эта связь уже существует.'),
  busy: row('Der Ablauf ist gerade gesperrt. Prüfe laufende Agenten und die Projektpause.',
    'This workflow is locked. Check active agents and the project pause.',
    'Le flux est verrouillé. Vérifiez les agents actifs et la pause du projet.',
    '工作流已锁定。请检查正在运行的智能体和项目暂停状态。', 'Процесс заблокирован. Проверьте запущенных агентов и паузу проекта.'),
  current: row('Vorhandene Karten', 'Existing cards', 'Cartes existantes', '已有卡片', 'Существующие карточки'),
  created: row('Neue Karten', 'New cards', 'Nouvelles cartes', '新卡片', 'Новые карточки'),
  preview: row('Vorlage speichern und prüfen', 'Save template and review', 'Enregistrer et vérifier le modèle', '保存模板并检查', 'Сохранить шаблон и проверить'),
  bound: row('Der Inhalt bleibt auf der Karte.', 'The card keeps its content.', 'Le contenu de la carte est conservé.',
    '保留原卡片内容。', 'Содержимое карточки сохранится.'),
  missing: row('Wähle die Karte erneut oder verwende die Vorlage für eine neue Karte.',
    'Reselect the card or use the template for a new card.', 'Sélectionnez la carte à nouveau ou créez une carte à partir du modèle.',
    '请重新选择卡片或用模板创建一张新卡片。', 'Выберите карточку заново или создайте новую по шаблону.'),
};
export const linkLabels = (language: LanguagePreference) => (key: keyof typeof labels) => labels[key][language];
