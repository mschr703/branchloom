import type { LanguagePreference } from '../language';

const line = (de: string, en: string, fr: string, zh: string, ru: string) => ({ de, en, fr, 'zh-CN': zh, ru });
const texts = {
  help: line('Hilfe', 'Help', 'Aide', '帮助', 'Помощь'),
  guide: line('Anleitung', 'Guide', 'Guide', '使用指南', 'Руководство'),
  guideHint: line('Alles, was Branchloom kann, zum Nachschlagen.', 'Everything Branchloom can do, to look up.', 'Tout ce que Branchloom sait faire, à consulter.', '可在此查阅 Branchloom 的全部功能。', 'Всё, что умеет Branchloom, в одном месте.'),
  issues: line('Fehler melden', 'Report a bug', 'Signaler un problème', '报告问题', 'Сообщить об ошибке'),
  issuesHint: line('Öffentlich auf GitHub. Schreib nichts Vertrauliches hinein.', 'Public on GitHub. Do not include anything confidential.', 'Public sur GitHub. N’y écrivez rien de confidentiel.', '在 GitHub 上公开显示。请勿填写机密内容。', 'Публично на GitHub. Не пишите там ничего конфиденциального.'),
  discord: line('Discord', 'Discord', 'Discord', 'Discord', 'Discord'),
  discordHint: line('Fragen stellen und Neues erfahren.', 'Ask questions and hear what is new.', 'Poser des questions et suivre les nouveautés.', '提问并了解最新动态。', 'Задать вопрос и узнать новости.'),
  open: line('Öffnen', 'Open', 'Ouvrir', '打开', 'Открыть'),
  failed: line('Die Seite ließ sich nicht öffnen. Versuche es noch einmal.', 'The page could not be opened. Try again.', 'La page n’a pas pu s’ouvrir. Réessayez.', '无法打开页面。请重试。', 'Не удалось открыть страницу. Попробуйте ещё раз.'),

  storage: line('Wo deine Arbeit liegt', 'Where your work is stored', 'Où se trouve votre travail', '你的工作保存在哪里', 'Где хранится ваша работа'),
  own: line('Eigene Projekte', 'Your own projects', 'Vos propres projets', '你自己的项目', 'Ваши проекты'),
  ownHint: line('Karten, Whiteboards, Notizen und Verlauf.', 'Cards, whiteboards, notes and history.', 'Cartes, tableaux blancs, notes et historique.', '卡片、白板、笔记和历史记录。', 'Карточки, доски, заметки и история.'),
  ownPlace: line('Dieser Computer', 'This computer', 'Cet ordinateur', '此电脑', 'Этот компьютер'),
  shared: line('Gemeinsame Projekte', 'Shared projects', 'Projets partagés', '共享项目', 'Общие проекты'),
  sharedHint: line('Alles, was ihr im Team teilt.', 'Everything you share with your team.', 'Tout ce que vous partagez en équipe.', '你与团队共享的全部内容。', 'Всё, чем вы делитесь в команде.'),
  sharedPlace: line('Teamserver', 'Team server', 'Serveur d’équipe', '团队服务器', 'Сервер команды'),
  agents: line('Arbeit der Agenten', 'Work of the agents', 'Travail des agents', '智能体的工作', 'Работа агентов'),
  agentsHint: line('Was ein Agent liest, geht über dein Konto an seinen Anbieter.', 'What an agent reads goes to its provider through your account.', 'Ce qu’un agent lit est envoyé à son fournisseur via votre compte.', '智能体读取的内容会通过你的账户发送给其提供商。', 'Прочитанное агентом уходит его поставщику через ваш аккаунт.'),
  agentsPlace: line('Anbieter des Agenten', 'Provider of the agent', 'Fournisseur de l’agent', '智能体提供商', 'Поставщик агента'),

  license: line('Lizenz', 'License', 'Licence', '许可', 'Лицензия'),
  licenseHint: line('Gewerbliche Nutzung braucht eine eigene schriftliche Lizenz.', 'Commercial use needs a separate written license.', 'L’usage commercial nécessite une licence écrite distincte.', '商业用途需要单独的书面许可。', 'Для коммерческого использования нужна отдельная письменная лицензия.'),
  software: line('Verwendete Software', 'Software used', 'Logiciels utilisés', '使用的软件', 'Используемые программы'),
  softwareHint: line('Bausteine anderer Projekte und ihre Lizenzen.', 'Parts from other projects and their licenses.', 'Éléments d’autres projets et leurs licences.', '来自其他项目的组件及其许可。', 'Компоненты других проектов и их лицензии.'),
};

export const appInfoText = (language: LanguagePreference) => (key: keyof typeof texts) => texts[key][language];
