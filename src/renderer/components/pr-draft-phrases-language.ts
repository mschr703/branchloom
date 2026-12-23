import { phraseBook } from '../phrase-book';

export const prDraftText = phraseBook({
  'PR-Entwurf': ['Pull request draft', 'Brouillon de pull request', '拉取请求草稿', 'Черновик пул-реквеста'],
  'Liest Kartenauftrag, Git-Commits, Dateinamen und gespeicherte Browser-QA. Der Text ist editierbar. Er erstellt keinen Pull Request und belegt keine Tests oder Reviews.': [
    'Reads the card task, Git commits, file names and saved browser QA. You can edit the text. It does not create a pull request and is no evidence of tests or reviews.',
    'Lit la tâche de la carte, les commits Git, les noms de fichiers et les tests du navigateur enregistrés. Le texte est modifiable. Il ne crée pas de pull request et ne prouve ni tests ni revues.',
    '读取卡片任务、Git 提交、文件名和已保存的浏览器测试。文本可以编辑。它不会创建拉取请求，也不能证明已做过测试或审查。',
    'Читает задание карточки, коммиты Git, имена файлов и сохранённые проверки в браузере. Текст можно менять. Он не создаёт пул-реквест и не подтверждает тесты или ревью.'],
  'Lese Git-Stand…': ['Reading the Git state…', 'Lecture de l’état Git…', '正在读取 Git 状态…', 'Чтение состояния Git…'],
  'Entwurf erstellen': ['Create draft', 'Créer le brouillon', '生成草稿', 'Создать черновик'],
  'Entwurf neu laden': ['Reload draft', 'Recharger le brouillon', '重新加载草稿', 'Загрузить черновик заново'],
  'Quelle {0} · Ziel {1} · {2} lokale QA-Berichte. Änderungen am Text bleiben bis zum erneuten Laden hier sichtbar.': [
    'Source {0} · target {1} · {2} local QA {2|report|reports}. Your changes to the text stay visible here until you reload.',
    'Source {0} · cible {1} · {2} {2|rapport de test local|rapports de test locaux}. Vos modifications du texte restent visibles ici jusqu’au prochain chargement.',
    '来源 {0} · 目标 {1} · {2} 份本地测试报告。对文本的更改会保留在这里，直到重新加载。',
    'Источник {0} · цель {1} · {2} {2|локальный отчёт|локальных отчёта|локальных отчётов} о проверке. Ваши изменения текста видны здесь до следующей загрузки.'],
  'Markdown-Entwurf': ['Markdown draft', 'Brouillon Markdown', 'Markdown 草稿', 'Черновик Markdown'],
  'Markdown kopieren': ['Copy Markdown', 'Copier le Markdown', '复制 Markdown', 'Копировать Markdown'],
  'Markdown kopiert': ['Markdown copied', 'Markdown copié', 'Markdown 已复制', 'Markdown скопирован'],
}, {
  'Git-Stand hat sich geändert. Entwurf neu laden und Änderungen erneut prüfen.': ['The Git state has changed. Reload the draft and check the changes again.', 'L’état Git a changé. Rechargez le brouillon et vérifiez à nouveau les modifications.', 'Git 状态已更改。请重新加载草稿并再次检查更改。', 'Состояние Git изменилось. Загрузите черновик заново и ещё раз проверьте изменения.'],
  'Im Karten-Worktree gibt es noch keinen neuen Commit für einen PR-Entwurf.': ['The card worktree has no new commit for a pull request draft yet.', 'Le worktree de la carte n’a pas encore de nouveau commit pour un brouillon de pull request.', '卡片工作树中还没有可用于拉取请求草稿的新提交。', 'В рабочем дереве карточки ещё нет нового коммита для черновика пул-реквеста.'],
  'PR-Entwurf: Git-Daten nicht lesbar: {0}': ['Pull request draft: Git data could not be read: {0}', 'Brouillon de pull request : données Git illisibles : {0}', '拉取请求草稿：无法读取 Git 数据：{0}', 'Черновик пул-реквеста: не удалось прочитать данные Git: {0}'],
});

export const { useText: usePrDraftText } = prDraftText;
