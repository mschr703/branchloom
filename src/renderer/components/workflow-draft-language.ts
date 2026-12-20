import type { LanguagePreference } from '../language';

function line(de: string, en: string, fr: string, zh: string, ru: string) {
  return { de, en, fr, 'zh-CN': zh, ru };
}

const labels = {
  copy: line('Als neue Vorlage', 'Copy as template', 'Copier comme modèle', '复制为新模板', 'Создать шаблон из копии'),
  prefix: line('Kopie', 'Copy', 'Copie', '副本', 'Копия'),
  detached: line('Eigener Entwurf ohne Karten oder Freigaben. Der ursprüngliche Ablauf bleibt unverändert.',
    'This draft has no linked cards or approvals. The original workflow stays unchanged.',
    'Ce brouillon ne reprend ni cartes ni autorisations. Le flux d’origine reste intact.',
    '新草稿未关联卡片，也不含已有批准。原工作流保持不变。',
    'Новый черновик без привязанных карточек и разрешений. Исходный процесс останется без изменений.'),
  assign: line('Wähle für jeden Agentenschritt ein Profil oder bestätige einen manuellen Schritt.',
    'Choose a profile for each agent step or switch to a manual step.',
    'Choisissez un profil pour chaque étape d’agent ou passez à une étape manuelle.',
    '请为智能体步骤选择配置，或改为手动步骤。', 'Для каждого шага агента выберите профиль или ручное выполнение.'),
  undo: line('Rückgängig', 'Undo', 'Annuler la modification', '撤销', 'Отменить правку'),
  redo: line('Wiederholen', 'Redo', 'Rétablir', '重做', 'Повторить правку'),
  connections: line('Verbindungen der Aufgabe', 'Task connections', 'Liens de la tâche', '任务连接', 'Связи задачи'),
  insert: line('Aufgabe dazwischen', 'Insert task between', 'Intercaler une tâche', '在中间插入任务', 'Вставить задачу между ними'),
  disconnect: line('Im Entwurf trennen', 'Disconnect in draft', 'Dissocier dans le brouillon', '在草稿中断开', 'Разорвать связь в черновике'),
  remaining: line('Nach dem Trennen', 'After disconnecting', 'Après dissociation', '断开后', 'После удаления связи'),
  bound: line('Schon in einem Ablauf', 'Already in a workflow', 'Déjà dans un flux', '已在工作流中', 'Уже в процессе'),
  boundHint: line('Eine gewählte Karte gehört schon zu einem Ablauf. Du kannst die Reihenfolge festlegen oder andere Karten für eine neue Vorlage wählen.',
    'A selected card already belongs to a workflow. You can set the order or choose different cards for a new template.',
    'Une carte est déjà liée à un flux. Définissez l’ordre ou choisissez d’autres cartes pour un nouveau modèle.',
    '所选卡片已在工作流中。可设定先后顺序，或选择其他卡片创建新模板。',
    'Одна из карточек уже в процессе. Задайте порядок или выберите другие карточки для нового шаблона.'),
  affected: line('Geänderte Folgeaufgaben im Entwurf', 'Affected follow-up tasks in this draft',
    'Tâches suivantes concernées dans ce brouillon', '草稿中受影响的后续任务', 'Изменятся следующие задачи черновика'),
  unchanged: line('Bestehende Kartenverbindungen bleiben auf dem Board erhalten.',
    'Existing card links stay on the board.', 'Les liens entre cartes restent sur le tableau.',
    '看板中的卡片连接保持不变。', 'Связи карточек на доске сохранятся.'),
};
export const draftLabels = (language: LanguagePreference) => (key: keyof typeof labels) => labels[key][language];
