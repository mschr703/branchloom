import type { FormEvent } from 'react';
import { X } from 'lucide-react';
import type { ProjectPackagePreview } from '../../shared/types';
import { languageText } from '../language';
import { useUiLanguage } from '../ui-language';
import { useEscape } from '../use-escape';
import { ProjectFolderField } from './ProjectFolderField';

const packageText = {
  de: {
    title: 'Projektpaket prüfen', name: 'Name', confirm: 'Als neues Projekt importieren',
    detail: (name: string) => `Das JSON-Paket „${name}“ enthält Karten, Notizen und andere Branchloom-Daten. Es enthält keinen App-Code. Wähle unten zusätzlich den vorhandenen Codeordner deiner App oder Website.`,
    counts: ({ columns, cards, notes, workflows, version }: ProjectPackagePreview) => `${columns} Spalten · ${cards} Karten · ${notes} Notizen · ${workflows} ${version === 3 ? 'Einzelabläufe' : 'Workflows'}`,
    graph: (templates: number, links: number) => `Vorlagen ${templates} · Kartenverbindungen ${links}`,
    linksOnly: 'Kartenverbindungen bleiben erhalten. Für abhängige Karten brauchst du neue Nachweise.',
    review: 'Prüfe unter „Workflows“ die Schrittaufträge, wähle lokale Profile oder manuelle Schritte und bestätige die Karten vor der Übernahme. Frühere Ergebnisse gelten hier nicht.',
    legacy: 'Älteres Paket ohne Vorlagen und Kartenverbindungen. Prüfe die Reihenfolge und verbinde die Karten vor dem Start erneut.',
    warning: 'Erstellt ein neues Projekt. Agenten, Autostart und Warteschlange bleiben ausgeschaltet. Workflows bleiben bis zur Freigabe Entwürfe. Sitzungsprotokolle, Browserdaten und Projektdateien sind nicht enthalten. Die JSON-Datei kann persönliche Karten und Notizen enthalten und ist nicht verschlüsselt.',
  },
  en: {
    title: 'Review project package', name: 'Name', confirm: 'Import as a new project',
    detail: (name: string) => `The JSON package “${name}” contains cards, notes and other Branchloom data. It contains no application code. Select the existing code folder for your app or website below.`,
    counts: ({ columns, cards, notes, workflows, version }: ProjectPackagePreview) => `Columns ${columns} · Cards ${cards} · Notes ${notes} · ${version === 3 ? 'Standalone workflows' : 'Workflows'} ${workflows}`,
    graph: (templates: number, links: number) => `Templates ${templates} · Card links ${links}`,
    linksOnly: 'Card links are preserved. Dependent cards require fresh evidence.',
    review: 'In Workflows, review the instructions, choose local profiles or manual steps and confirm the cards before applying. Previous results do not carry over.',
    legacy: 'This older package lacks templates and card links. Check the order and reconnect cards before starting.',
    warning: 'This creates a new project. Agents, automatic starts and the queue stay disabled. Workflows remain drafts until approved. Session logs, browser data and project files are excluded. The JSON file may contain private cards and notes and is unencrypted.',
  },
  fr: {
    title: 'Vérifier le paquet du projet', name: 'Nom', confirm: 'Importer dans un nouveau projet',
    detail: (name: string) => `Le paquet JSON « ${name} » contient des cartes, des notes et d’autres données Branchloom. Il ne contient pas de code. Sélectionnez ci-dessous le dossier de code de votre application ou de votre site web.`,
    counts: ({ columns, cards, notes, workflows, version }: ProjectPackagePreview) => `Colonnes ${columns} · Cartes ${cards} · Notes ${notes} · ${version === 3 ? 'Flux autonomes' : 'Flux de travail'} ${workflows}`,
    graph: (templates: number, links: number) => `Modèles ${templates} · Liens entre cartes ${links}`,
    linksOnly: 'Les liens entre cartes sont conservés. Les cartes dépendantes requièrent de nouvelles preuves.',
    review: 'Vérifiez les consignes du modèle, choisissez des profils locaux ou des étapes manuelles puis confirmez les cartes. Les résultats passés ne sont pas repris.',
    legacy: 'Cet ancien paquet ne contient ni modèles ni liens entre cartes. Vérifiez l’ordre et reliez les cartes avant de démarrer.',
    warning: 'L’importation crée un projet. Les agents, le démarrage automatique et la file d’attente restent désactivés. Les flux de travail sont des brouillons à approuver. Les journaux de session, les données du navigateur et les fichiers du projet sont exclus. Le fichier JSON peut contenir des cartes et notes privées. Il n’est pas chiffré.',
  },
  'zh-CN': {
    title: '检查项目包', name: '名称', confirm: '导入为新项目',
    detail: (name: string) => `JSON 项目包“${name}”包含卡片、笔记和其他 Branchloom 数据，不包含应用代码。请在下方选择应用或网站现有的代码文件夹。`,
    counts: ({ columns, cards, notes, workflows, version }: ProjectPackagePreview) => `${columns} 列 · ${cards} 张卡片 · ${notes} 条笔记 · ${workflows} 个${version === 3 ? '独立工作流' : '工作流'}`,
    graph: (templates: number, links: number) => `${templates} 个模板 · ${links} 个卡片关联`,
    linksOnly: '保留卡片关联。依赖其他卡片的任务需要新的验证记录。',
    review: '请检查模板中的步骤说明，选择本地配置或手动步骤，并在应用前确认卡片。以前的结果不会导入。',
    legacy: '旧版项目包中没有模板和卡片关联。启动前请检查顺序并重新关联卡片。',
    warning: '导入会创建新项目。智能体、自动启动和队列将保持关闭。工作流将作为需要审批的草稿导入。项目包不包含会话日志、浏览器数据和项目文件。JSON 文件可能包含私人卡片和笔记，且未加密。',
  },
  ru: {
    title: 'Проверить пакет проекта', name: 'Название', confirm: 'Импортировать как новый проект',
    detail: (name: string) => `Пакет JSON «${name}» содержит карточки, заметки и другие данные Branchloom. Код приложения в пакет не входит. Ниже выберите существующую папку с кодом приложения или сайта.`,
    counts: ({ columns, cards, notes, workflows, version }: ProjectPackagePreview) => `Столбцы ${columns} · Карточки ${cards} · Заметки ${notes} · ${version === 3 ? 'Отдельные процессы' : 'Процессы'} ${workflows}`,
    graph: (templates: number, links: number) => `Шаблоны ${templates} · Связи карточек ${links}`,
    linksOnly: 'Связи карточек сохраняются. Для зависимых карточек нужны новые подтверждения.',
    review: 'Проверьте инструкции в шаблоне, выберите локальные профили или ручные шаги и подтвердите карточки перед применением. Прошлые результаты не переносятся.',
    legacy: 'В старом пакете нет шаблонов и связей карточек. Проверьте порядок и заново свяжите карточки перед запуском.',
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
  useEscape(true, onClose);
  return <div className="modal-backdrop" onMouseDown={(event) => { if (event.target === event.currentTarget) onClose(); }}><form className="dialog wide" onSubmit={onImport}>
    <div className="dialog-heading"><h2>{text.title}</h2><button type="button" className="icon-button" onClick={onClose} aria-label={languageText(language, 'close')}><X size={18} aria-hidden /></button></div>
    <p className="field-help">{text.detail(preview.name)}</p>
    <p className="field-help">{text.counts(preview)}
      {preview.version === 3 && <><br />{text.graph(preview.templates ?? 0, preview.links ?? 0)}</>}</p>
    {preview.version === 3
      ? !!(preview.templates || preview.links) && <p className="field-help">{preview.templates ? text.review : text.linksOnly}</p>
      : (preview.workflows > 0 || preview.cards > 1) && <p className="field-help"><strong>{text.legacy}</strong></p>}
    <p className="field-help">{text.warning}</p>
    <label>{text.name}<input autoFocus required maxLength={200} value={target.name} onChange={(event) => onTarget({ ...target, name: event.target.value })} /></label>
    <ProjectFolderField id="import-project-folder" value={target.path} onChange={(path) => onTarget({ ...target, path })} onError={onError} />
    <div className="dialog-actions"><button type="button" className="secondary-button" onClick={onClose}>{languageText(language, 'cancel')}</button><button type="submit" className="primary-button">{text.confirm}</button></div>
  </form></div>;
}
