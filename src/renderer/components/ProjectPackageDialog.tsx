import type { FormEvent } from 'react';
import type { ProjectPackagePreview } from '../../shared/types';
import { languageText } from '../language';
import { useUiLanguage } from '../ui-language';
import { ProjectFolderField } from './ProjectFolderField';

const packageText = {
  de: {
    title: 'Projektpaket prüfen', name: 'Name', confirm: 'Als neues Projekt importieren',
    detail: (name: string) => `Das JSON-Paket „${name}“ enthält Karten, Notizen und andere Branchloom-Daten. Es enthält keinen App-Code. Wähle unten zusätzlich den vorhandenen Codeordner deiner App oder Website.`,
    counts: ({ columns, cards, notes, workflows }: ProjectPackagePreview) => `${columns} Spalten · ${cards} Karten · ${notes} Notizen · ${workflows} Workflows`,
    warning: 'Erstellt ein neues Projekt. Agenten, Autostart und Warteschlange bleiben ausgeschaltet. Workflows starten als Entwürfe mit Freigabe. Sitzungsprotokolle, Browserdaten und Projektdateien sind nicht enthalten. Die JSON-Datei kann persönliche Karten und Notizen enthalten und ist nicht verschlüsselt.',
  },
  en: {
    title: 'Review project package', name: 'Name', confirm: 'Import as a new project',
    detail: (name: string) => `The JSON package “${name}” contains cards, notes and other Branchloom data. It contains no application code. Select the existing code folder for your app or website below.`,
    counts: ({ columns, cards, notes, workflows }: ProjectPackagePreview) => `Columns: ${columns} · Cards: ${cards} · Notes: ${notes} · Workflows: ${workflows}`,
    warning: 'This creates a new project. Agents, automatic starts and the queue stay disabled. Workflows start as drafts that require approval. Session logs, browser data and project files are excluded. The JSON file may contain private cards and notes and is unencrypted.',
  },
  fr: {
    title: 'Vérifier le paquet du projet', name: 'Nom', confirm: 'Importer dans un nouveau projet',
    detail: (name: string) => `Le paquet JSON « ${name} » contient des cartes, des notes et d’autres données Branchloom. Il ne contient pas de code. Sélectionnez ci-dessous le dossier de code de votre application ou de votre site web.`,
    counts: ({ columns, cards, notes, workflows }: ProjectPackagePreview) => `Colonnes : ${columns} · Cartes : ${cards} · Notes : ${notes} · Flux de travail : ${workflows}`,
    warning: 'L’importation crée un projet. Les agents, le démarrage automatique et la file d’attente restent désactivés. Les flux de travail sont des brouillons à approuver. Les journaux de session, les données du navigateur et les fichiers du projet sont exclus. Le fichier JSON peut contenir des cartes et notes privées. Il n’est pas chiffré.',
  },
  'zh-CN': {
    title: '检查项目包', name: '名称', confirm: '导入为新项目',
    detail: (name: string) => `JSON 项目包“${name}”包含卡片、笔记和其他 Branchloom 数据，不包含应用代码。请在下方选择应用或网站现有的代码文件夹。`,
    counts: ({ columns, cards, notes, workflows }: ProjectPackagePreview) => `${columns} 列 · ${cards} 张卡片 · ${notes} 条笔记 · ${workflows} 个工作流`,
    warning: '导入会创建新项目。智能体、自动启动和队列将保持关闭。工作流将作为需要审批的草稿导入。项目包不包含会话日志、浏览器数据和项目文件。JSON 文件可能包含私人卡片和笔记，且未加密。',
  },
  ru: {
    title: 'Проверить пакет проекта', name: 'Название', confirm: 'Импортировать как новый проект',
    detail: (name: string) => `Пакет JSON «${name}» содержит карточки, заметки и другие данные Branchloom. Код приложения в пакет не входит. Ниже выберите существующую папку с кодом приложения или сайта.`,
    counts: ({ columns, cards, notes, workflows }: ProjectPackagePreview) => `Столбцы: ${columns} · Карточки: ${cards} · Заметки: ${notes} · Процессы: ${workflows}`,
    warning: 'Будет создан новый проект. Агенты, автозапуск и очередь останутся отключёнными. Процессы будут импортированы как черновики для утверждения. Журналы сеансов, данные браузера и файлы проекта не входят в пакет. Файл JSON может содержать личные карточки и заметки. Он не зашифрован.',
  },
};

export function ProjectPackageDialog({ preview, target, onTarget, onClose, onImport, onError }: {
  preview: ProjectPackagePreview;
  target: { name: string; path: string };
  onTarget: (value: { name: string; path: string }) => void;
  onClose: () => void;
  onImport: (event: FormEvent<HTMLFormElement>) => void;
  onError: (message: string) => void;
}) {
  const language = useUiLanguage();
  const text = packageText[language];
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><form className="dialog" onSubmit={onImport}>
    <div className="dialog-heading"><div><h2>{text.title}</h2></div><button type="button" className="icon-button" onClick={onClose} aria-label={languageText(language, 'close')}>×</button></div>
    <p className="field-help">{text.detail(preview.name)}</p>
    <p className="field-help">{text.counts(preview)}</p>
    <p className="field-help">{text.warning}</p>
    <label>{text.name}<input autoFocus required maxLength={200} value={target.name} onChange={(event) => onTarget({ ...target, name: event.target.value })} /></label>
    <ProjectFolderField id="import-project-folder" value={target.path} onChange={(path) => onTarget({ ...target, path })} onError={onError} />
    <div className="dialog-actions"><button type="button" className="secondary-button" onClick={onClose}>{languageText(language, 'cancel')}</button><button type="submit" className="primary-button">{text.confirm}</button></div>
  </form></div>;
}
