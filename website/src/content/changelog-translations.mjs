import { createHash } from 'node:crypto';

/**
 * Computes a deterministic fingerprint over the official GitHub Release text
 * so localized summaries NEVER silently carry over if a future release or edited
 * release body changes its official notes.
 */
export function computeReleaseNotesFingerprint(rel) {
  const payload = JSON.stringify({
    summary: typeof rel?.summary === 'string' ? rel.summary : '',
    highlights: Array.isArray(rel?.highlights) ? rel.highlights : [],
  });
  return createHash('sha256').update(payload, 'utf8').digest('hex').slice(0, 16);
}

/**
 * Detects whether official release notes are written in German or English
 * (used when snapshot metadata does not explicitly specify originalLang).
 */
export function detectOriginalReleaseLang(rel) {
  if (rel?.originalLang === 'de' || rel?.originalLang === 'en') {
    return rel.originalLang;
  }
  const combined = `${rel?.summary || ''} ${(rel?.highlights || []).join(' ')}`;
  if (!combined.trim()) return 'en';
  if (/[äöüßÄÖÜ]|\b(?:kannst|bleiben|Projekte|Einladung|Konto|Aufgabe|Whiteboard rückt)\b/.test(combined)) {
    return 'de';
  }
  return 'en';
}

export const CHANGELOG_LOCALIZED_UI = {
  en: {
    langNames: { de: 'German', en: 'English' },
    translatedSummaryBadge: (langName) => `Translated summary (original notes in ${langName})`,
    originalNotesBadge: (langName) => `Original GitHub release notes (${langName})`,
    fallbackOriginalNotice: (langName) =>
      `Original GitHub release notes shown in ${langName} (no localized summary added yet for this release).`,
    showOriginalLabel: (langName) => `Show original release notes (${langName})`,
  },
  de: {
    langNames: { de: 'Deutsch', en: 'Englisch' },
    translatedSummaryBadge: (langName) => `Übersetzte Zusammenfassung (Original auf ${langName})`,
    originalNotesBadge: (langName) => `Originale GitHub-Release-Notes (${langName})`,
    fallbackOriginalNotice: (langName) =>
      `Originale GitHub-Release-Notes auf ${langName} (für dieses Release liegt noch keine übersetzte Zusammenfassung vor).`,
    showOriginalLabel: (langName) => `Originale Release-Notes anzeigen (${langName})`,
  },
  fr: {
    langNames: { de: 'allemand', en: 'anglais' },
    translatedSummaryBadge: (langName) => `Résumé traduit (notes originales en ${langName})`,
    originalNotesBadge: (langName) => `Notes de version GitHub originales (${langName})`,
    fallbackOriginalNotice: (langName) =>
      `Notes de version GitHub originales affichées en ${langName} (aucun résumé traduit n’est encore disponible pour cette version).`,
    showOriginalLabel: (langName) => `Afficher les notes originales (${langName})`,
  },
  'zh-cn': {
    langNames: { de: '德语', en: '英语' },
    translatedSummaryBadge: (langName) => `翻译摘要（官方原文为${langName}）`,
    originalNotesBadge: (langName) => `官方 GitHub 发布说明原文（${langName}）`,
    fallbackOriginalNotice: (langName) =>
      `当前显示官方 GitHub 发布说明原文（${langName}，该版本暂无中文摘要）。`,
    showOriginalLabel: (langName) => `查看官方原文（${langName}）`,
  },
  es: {
    langNames: { de: 'alemán', en: 'inglés' },
    translatedSummaryBadge: (langName) => `Resumen traducido (notas originales en ${langName})`,
    originalNotesBadge: (langName) => `Notas de versión originales de GitHub (${langName})`,
    fallbackOriginalNotice: (langName) =>
      `Se muestran las notas originales de GitHub en ${langName} (aún no hay un resumen traducido para esta versión).`,
    showOriginalLabel: (langName) => `Mostrar notas originales (${langName})`,
  },
  ja: {
    langNames: { de: 'ドイツ語', en: '英語' },
    translatedSummaryBadge: (langName) => `翻訳サマリー（公式原文：${langName}）`,
    originalNotesBadge: (langName) => `GitHub 公式リリースノート原文（${langName}）`,
    fallbackOriginalNotice: (langName) =>
      `GitHub 公式リリースノートを原文（${langName}）で表示しています（このバージョンの日本語サマリーはまだありません）。`,
    showOriginalLabel: (langName) => `公式原文を表示（${langName}）`,
  },
  'pt-br': {
    langNames: { de: 'alemão', en: 'inglês' },
    translatedSummaryBadge: (langName) => `Resumo traduzido (notas originais em ${langName})`,
    originalNotesBadge: (langName) => `Notas oficiais do GitHub no original (${langName})`,
    fallbackOriginalNotice: (langName) =>
      `Exibindo notas oficiais do GitHub no original em ${langName} (ainda não há resumo traduzido para esta versão).`,
    showOriginalLabel: (langName) => `Mostrar notas originais (${langName})`,
  },
  ru: {
    langNames: { de: 'немецком', en: 'английском' },
    translatedSummaryBadge: (langName) => `Переведённая сводка (оригинал на ${langName})`,
    originalNotesBadge: (langName) => `Оригинальные заметки о релизе GitHub (на ${langName})`,
    fallbackOriginalNotice: (langName) =>
      `Показаны оригинальные заметки о релизе GitHub на ${langName} (переведённая сводка для этой версии ещё не добавлена).`,
    showOriginalLabel: (langName) => `Показать оригинальный текст (на ${langName})`,
  },
};

/**
 * Verified short summaries strictly derived from the official GitHub Release notes.
 * Each tag is bound to its exact SHA-256 `sourceHash` so future releases or edited
 * notes NEVER inherit outdated or mismatched translations.
 */
export const CHANGELOG_TRANSLATIONS = {
  'v0.1.26': {
    originalLang: 'en',
    sourceHash: 'ef0624bd308c223a',
    summaries: {
      de: { summary: 'Die Release-Notizen beschreiben die neue mehrsprachige Website, die interaktive Board-Demo im Browser und die überarbeiteten Beiträge zur Projektdokumentation.', highlights: [] },
      fr: { summary: 'Les notes de version présentent le site multilingue, la démonstration interactive du tableau dans le navigateur et les nouveaux guides de contribution.', highlights: [] },
      'zh-cn': { summary: '发布说明介绍了多语言网站、可在浏览器中操作的看板演示和更新后的贡献指南。', highlights: [] },
      es: { summary: 'Las notas de la versión presentan el sitio multilingüe, la demo interactiva del tablero en el navegador y las guías de contribución actualizadas.', highlights: [] },
      ja: { summary: 'リリースノートでは、多言語サイト、ブラウザーで操作できるボードのデモ、更新されたコントリビューションガイドを紹介しています。', highlights: [] },
      'pt-br': { summary: 'As notas da versão apresentam o site multilíngue, a demonstração interativa do quadro no navegador e as orientações atualizadas para contribuições.', highlights: [] },
      ru: { summary: 'В примечаниях к выпуску описаны многоязычный сайт, интерактивная демонстрация доски в браузере и обновлённое руководство для участников проекта.', highlights: [] },
    },
  },
  'v0.1.25': {
    originalLang: 'de',
    sourceHash: 'b1a0b1b1b1c038f6',
    summaries: {
      en: {
        summary:
          'Redeem team invitations by entering an invite code to review the project and role, or sign in with an existing account. Local projects still require no account.',
        highlights: [
          'Team owners on supported servers can create and individually share additional team projects under Team → Members → Manage team projects.',
          'Additional team projects can be archived and restored when slots are available; authorized members retain read access while open invitations expire upon archiving.',
          'The project switcher marks archived projects and re-checks which projects remain shared with the signed-in account when switching.',
          'Additional team projects also support setting a shared Git starting point and enabling agent launches for individual members.',
        ],
      },
      fr: {
        summary:
          'Utilisez « Utiliser une invitation » pour saisir votre code et vérifier le projet et le rôle, ou connectez-vous avec un compte existant. Aucun compte n’est requis pour les projets locaux.',
        highlights: [
          'Sur les serveurs compatibles, les propriétaires d’équipe peuvent créer et partager individuellement d’autres projets d’équipe.',
          'Les projets supplémentaires peuvent être archivés puis restaurés si une place est libre ; les membres autorisés gardent l’accès en lecture et les invitations ouvertes expirent à l’archivage.',
          'Le sélecteur de projet signale les archives et revérifie les projets accessibles au compte lors du changement.',
          'Les projets d’équipe supplémentaires permettent aussi de définir un point de départ Git commun et d’autoriser le lancement d’agents par membre.',
        ],
      },
      'zh-cn': {
        summary:
          '打开邀请兑换页面输入邀请码即可核对项目和角色，也可直接登录已有账号；本地项目依然无需账号。',
        highlights: [
          '在受支持的服务器上，团队所有者可新建更多团队项目并逐一授权共享。',
          '额外团队项目支持归档与在有空位时恢复；授权成员可只读查看归档内容，归档时未使用的邀请会自动失效。',
          '项目切换器会标注已归档项目，并在切换时重新校验该账号有权访问的项目。',
          '额外团队项目同样支持设置共享 Git 起点，并为单个成员开启智能体启动权限。',
        ],
      },
      es: {
        summary:
          'Abre el canje de invitación, introduce tu código y revisa el proyecto y el rol, o inicia sesión con una cuenta existente. Los proyectos locales siguen sin requerir cuenta.',
        highlights: [
          'En servidores compatibles, los propietarios de equipo pueden crear y compartir individualmente proyectos de equipo adicionales.',
          'Los proyectos adicionales se pueden archivar y restaurar cuando hay espacio disponible; los miembros autorizados conservan lectura y las invitaciones abiertas caducan al archivar.',
          'El selector de proyectos marca los archivos y vuelve a comprobar qué proyectos siguen autorizados para la cuenta al cambiar.',
          'Los proyectos de equipo adicionales también permiten definir el punto de partida Git común y habilitar el inicio de agentes por miembro.',
        ],
      },
      ja: {
        summary:
          '招待コードを入力してプロジェクトと役割を確認して参加できるほか、既存アカウントでのサインインにも対応しています。ローカルプロジェクトでは引き続きアカウント不要です。',
        highlights: [
          '対応サーバーでは、チームオーナーが追加のチームプロジェクトを作成し、個別に共有できます。',
          '追加プロジェクトはアーカイブでき、空き枠があれば復元可能です。権限のあるメンバーは閲覧でき、未承認の招待はアーカイブ時に失効します。',
          'プロジェクト切替メニューにアーカイブ状態が表示され、切替時にアカウントの利用権限を再確認します。',
          '追加のチームプロジェクトでも共通の Git 開始点を設定でき、メンバーごとのエージェント起動許可を行えます。',
        ],
      },
      'pt-br': {
        summary:
          'Abra o resgate de convite, informe seu código e confira o projeto e a função, ou entre com uma conta existente. Projetos locais continuam sem exigir conta.',
        highlights: [
          'Em servidores compatíveis, proprietários da equipe podem criar e compartilhar individualmente projetos de equipe adicionais.',
          'Projetos adicionais podem ser arquivados e restaurados quando houver vaga; membros autorizados mantêm leitura e convites abertos expiram ao arquivar.',
          'O seletor de projetos destaca itens arquivados e verifica novamente quais projetos permanecem liberados para a conta ao alternar.',
          'Projetos de equipe adicionais também permitem definir o ponto de partida Git comum e autorizar o início de agentes por membro.',
        ],
      },
      ru: {
        summary:
          'Откройте активацию приглашения, введите код и проверьте проект и роль, либо войдите под существующей учётной записью. Для локальных проектов аккаунт по-прежнему не нужен.',
        highlights: [
          'На поддерживаемых серверах владельцы команд могут создавать дополнительные командные проекты и открывать к ним доступ по отдельности.',
          'Дополнительные проекты можно архивировать и восстанавливать при наличии слота; уполномоченные участники сохраняют доступ на чтение, а открытые приглашения истекают при архивации.',
          'Переключатель проектов помечает архивы и при переключении повторно проверяет доступные аккаунту проекты.',
          'В дополнительных командных проектах также можно задать общую стартовую точку Git и разрешить запуск агентов для отдельных участников.',
        ],
      },
    },
  },
  'v0.1.24': {
    originalLang: 'de',
    sourceHash: 'd38c05a5977db1af',
    summaries: {
      en: {
        summary:
          'Use the same Windows app solo or join a hosted Branchloom team. Local projects continue to work without an account.',
        highlights: [
          'The join page opens an empty invitation dialog on click, keeping the invite code out of URLs.',
          'Invite codes are masked by default; revealing a code automatically hides again after 15 seconds or on window switch.',
          'Project search, Safe Pause, and the team profile remain reachable in narrow app windows.',
        ],
      },
      fr: {
        summary:
          'Utilisez la même application Windows en solo ou rejoignez une équipe Branchloom hébergée. Les projets locaux fonctionnent toujours sans compte.',
        highlights: [
          'La page d’accès ouvre une fenêtre d’invitation vide au clic, sans inclure le code dans le lien.',
          'Le code est masqué par défaut ; l’affichage temporaire s’arrête après 15 secondes ou lors d’un changement de fenêtre.',
          'La recherche de projet, la pause sécurisée et le profil d’équipe restent accessibles dans les fenêtres étroites.',
        ],
      },
      'zh-cn': {
        summary:
          '同一款 Windows 应用既可单人本地使用，也可加入托管的 Branchloom 团队；本地项目仍然无需账号。',
        highlights: [
          '加入页面点击后仅打开空白邀请窗口，避免在链接中携带邀请码。',
          '应用默认隐藏邀请码，手动显示后会在 15 秒或切换窗口时自动重新隐藏。',
          '在较窄窗口中，项目搜索、安全暂停和团队资料依然保持可访问。',
        ],
      },
      es: {
        summary:
          'Usa la misma aplicación de Windows en solitario o únete a un equipo alojado de Branchloom. Los proyectos locales siguen funcionando sin cuenta.',
        highlights: [
          'La página de acceso abre el diálogo de invitación vacío al hacer clic, manteniendo el código fuera del enlace.',
          'La app oculta el código por defecto; al mostrarlo, vuelve a ocultarse tras 15 segundos o al cambiar de ventana.',
          'La búsqueda de proyectos, la pausa segura y el perfil de equipo siguen accesibles en ventanas estrechas.',
        ],
      },
      ja: {
        summary:
          '同じ Windows アプリで単独作業もホストされた Branchloom チームへの参加も行えます。ローカルプロジェクトは引き続きアカウント不要です。',
        highlights: [
          '参加ページからのクリックで空の招待ダイアログが開き、招待コードはリンクに含めません。',
          'コードは既定で非表示になっており、表示しても 15 秒後またはウィンドウ切替時に自動で隠れます。',
          '狭いウィンドウ幅でもプロジェクト検索、安全一時停止、チームプロフィールにアクセスできます。',
        ],
      },
      'pt-br': {
        summary:
          'Use o mesmo app Windows individualmente ou entre em uma equipe Branchloom hospedada. Projetos locais continuam sem exigir conta.',
        highlights: [
          'A página de entrada abre o diálogo de convite vazio ao clicar, mantendo o código fora do link.',
          'O app oculta o código por padrão; ao exibi-lo, ele volta a ficar oculto após 15 segundos ou ao trocar de janela.',
          'A busca do projeto, a pausa segura e o perfil da equipe continuam acessíveis em janelas estreitas.',
        ],
      },
      ru: {
        summary:
          'Используйте одно и то же приложение Windows локально в одиночку или подключайтесь к команде Branchloom. Для локальных проектов аккаунт по-прежнему не требуется.',
        highlights: [
          'Страница присоединения по клику открывает пустое окно приглашения, не передавая код в ссылке.',
          'Код скрыт по умолчанию; показ автоматически отключается через 15 секунд или при переключении окна.',
          'Поиск по проекту, безопасная пауза и профиль команды остаются доступными в узких окнах.',
        ],
      },
    },
  },
  'v0.1.23': {
    originalLang: 'de',
    sourceHash: '4aafe6451c0828b1',
    summaries: {
      en: {
        summary:
          'Start with just a local project folder: create tasks, switch between Kanban and Table views, and sketch ideas on the Whiteboard with no account required.',
        highlights: [
          'The Whiteboard scrolls selected drafts into view while keeping drawing tools anchored in place.',
          'Unsaved calendar edits are protected when switching between dates.',
          'Text in the Design view stays preserved if you switch away to configure an agent.',
          'Project views show more clearly which card a capture belongs to and whether it comes from an earlier review.',
        ],
      },
      fr: {
        summary:
          'Un simple dossier local suffit pour démarrer : créez une tâche, basculez entre Kanban et Tableau et rassemblez vos idées sur le tableau blanc sans compte.',
        highlights: [
          'Le tableau blanc centre les brouillons sélectionnés tout en gardant les outils de dessin à leur place.',
          'Dans le calendrier, les saisies non enregistrées restent protégées lors du changement d’événement.',
          'Dans l’espace Design, votre texte est conservé si vous configurez un agent entre-temps.',
          'Les vues projet indiquent plus clairement à quelle carte appartient une capture et si elle provient d’une revue précédente.',
        ],
      },
      'zh-cn': {
        summary:
          '只需一个本地项目文件夹即可上手：创建任务、在看板与表格间切换并在白板上整理想法，全程无需账号。',
        highlights: [
          '白板会将选中的草稿定位到视野中，绘制时工具栏位置保持固定。',
          '在日历中切换日程时，未保存的输入内容会受到保护。',
          '中途去配置智能体时，设计区已输入的文本会保留不丢失。',
          '项目视图更清晰地标明截图/录屏所属的卡片，以及是否来自先前的审查。',
        ],
      },
      es: {
        summary:
          'Basta una carpeta de proyecto local para empezar: crea tareas, alterna entre Kanban y Tabla y reúne ideas en la pizarra sin necesidad de cuenta.',
        highlights: [
          'La pizarra enfoca los borradores seleccionados y mantiene fijas las herramientas al dibujar.',
          'En el calendario se protegen las entradas no guardadas al cambiar entre citas.',
          'En el área de diseño se conserva tu texto si configuras un agente mientras tanto.',
          'Las vistas de proyecto muestran con más claridad a qué tarjeta pertenece una captura y si procede de una revisión anterior.',
        ],
      },
      ja: {
        summary:
          'ローカルのプロジェクトフォルダーだけで始められます。タスク作成、カンバン／表の切替、ホワイトボードでのアイデア整理をアカウント不要で行えます。',
        highlights: [
          'ホワイトボードで選択中の下書きが画面内に入り、描画中もツールバー位置が固定されます。',
          'カレンダーで予定を切り替える際、未保存の入力が保護されます。',
          '途中でエージェントを設定しても、デザイン画面の入力テキストが保持されます。',
          'プロジェクトビューで録画・キャプチャがどのカードのものか、過去のレビュー由来かが分かりやすくなりました。',
        ],
      },
      'pt-br': {
        summary:
          'Basta uma pasta local de projeto para começar: crie tarefas, alterne entre Kanban e Tabela e organize ideias no quadro branco sem precisar de conta.',
        highlights: [
          'O quadro branco centraliza rascunhos selecionados e mantém as ferramentas fixas durante o desenho.',
          'No calendário, edições não salvas ficam protegidas ao alternar entre compromissos.',
          'Na área de Design, seu texto é preservado se você pausar para configurar um agente.',
          'As visualizações do projeto mostram com mais clareza a qual cartão cada captura pertence e se veio de uma revisão anterior.',
        ],
      },
      ru: {
        summary:
          'Для начала достаточно локальной папки проекта: создавайте задачи, переключайтесь между Канбаном и Таблицей и собирайте идеи на белой доске без учётной записи.',
        highlights: [
          'Белая доска прокручивает выбранные черновики в область видимости, а инструменты рисования остаются на месте.',
          'В календаре несохранённый ввод защищён при переключении между событиями.',
          'В разделе дизайна текст сохраняется, если вы отвлеклись на настройку агента.',
          'Представления проекта понятнее показывают, к какой карточке относится запись и осталась ли она от прошлой проверки.',
        ],
      },
    },
  },
  'v0.1.20': {
    originalLang: 'en',
    sourceHash: '399e56002f4f274e',
    summaries: {
      de: {
        summary:
          'Branchloom 0.1.20 bringt das Planungsboard sowie die ersten Team-Koordinationsabläufe in den Windows-Installer.',
        highlights: [
          'Dieselben gespeicherten Karten in Kanban- oder Tabellenansicht nach Planungsbereich oder Arbeitsphase planen; lokale Ansichtsoptionen bleiben im eigenen Profil.',
          'Gemeinsamen Teamkalender und Planungsfelder teilen; Mitglieder können Änderungen zur Prüfung durch Owner oder Projekt-Admin vorschlagen.',
          'Quellenverknüpfte Team-Entscheidungen, Agentenaktivität, gespeicherte Lauf-Ereignisse und persönliche Kalendererinnerungen im Kontext sehen.',
          'Freigegebene lokale Projektwarteschlangen innerhalb eines begrenzten Zeitfensters fortsetzen; Agentenschritte, Browser-QA und lokale Integration bleiben an konfigurierte Prüfpunkte gebunden.',
          'Experimentelle iPhone-Begleit-App und kompatible Over-the-Air-Updates (erfordert eigene iPhone-Installation und erreichbaren privaten Team-Koordinator).',
        ],
      },
      fr: {
        summary:
          'Branchloom 0.1.20 intègre le tableau de planification et les premiers flux de coordination d’équipe dans l’installeur Windows.',
        highlights: [
          'Planifiez les mêmes cartes enregistrées en vue Kanban ou Tableau, groupées par domaine ou étape ; les préférences locales restent dans votre profil.',
          'Partagez un calendrier d’équipe et des champs de planification ; les membres peuvent proposer des modifications à valider.',
          'Consultez en contexte les décisions d’équipe liées aux sources, l’activité des agents, les événements d’exécution et les rappels.',
          'Poursuivez des files de projet locales dans une fenêtre de temps bornée tout en gardant les portes de validation actives.',
          'Compagnon iPhone expérimental et mises à jour compatibles (nécessite son propre installeur iPhone et un coordinateur d’équipe privé joignable).',
        ],
      },
      'zh-cn': {
        summary:
          'Branchloom 0.1.20 将规划看板与首批团队协作流程引入 Windows 安装包。',
        highlights: [
          '在同一组已保存卡片上自由切换看板与表格视图，按规划领域或工作阶段分组，本地视图设置保存在当前配置中。',
          '共享团队日历与卡片规划字段；成员可提交修改建议供所有者或项目管理员审核。',
          '在上下文中查看关联来源的团队决策、智能体活动、已保存运行事件与个人日历提醒。',
          '在限定时间窗口内继续已启用的本地项目队列；智能体步骤、浏览器 QA 与本地集成仍受配置关卡约束。',
          '支持实验性 iPhone 配套应用及兼容更新（仍需独立安装 iPhone 端并连接可访问的私有团队协调器）。',
        ],
      },
      es: {
        summary:
          'Branchloom 0.1.20 incorpora el tablero de planificación y los primeros flujos de coordinación de equipo al instalador de Windows.',
        highlights: [
          'Planifica las mismas tarjetas guardadas en Kanban o Tabla agrupadas por área o etapa; las preferencias locales permanecen en tu perfil.',
          'Comparte calendario de equipo y campos de planificación; los miembros pueden proponer cambios para revisión.',
          'Consulta en contexto decisiones de equipo con fuente, actividad de agentes, eventos guardados y recordatorios personales.',
          'Continúa colas locales activadas dentro de una ventana de tiempo acotada manteniendo los controles de revisión.',
          'Incluye compatibilidad con la app experimental para iPhone (requiere su propia instalación y un coordinador de equipo privado accesible).',
        ],
      },
      ja: {
        summary:
          'Branchloom 0.1.20 では、計画ボードと初期のチーム連携フローが Windows インストーラーに導入されました。',
        highlights: [
          '保存された同じカードをカンバンまたは表ビューで領域・段階別に計画でき、ローカル表示設定は現在のプロファイルに保持されます。',
          'チームカレンダーとカードの計画項目を共有し、メンバーはオーナーや管理者のレビュー用に変更を提案できます。',
          'ソースに紐づくチーム決定、エージェント活動、保存済み実行イベント、個人リマインダーを文脈内で確認できます。',
          '有効化したローカルプロジェクトのキューを制限時間内で継続実行しつつ、各種ゲート審査を維持します。',
          '実験的な iPhone コンパニオンと互換アップデートに対応（別途 iPhone インストールと到達可能なプライベート・チームコーディネーターが必要です）。',
        ],
      },
      'pt-br': {
        summary:
          'Branchloom 0.1.20 traz o quadro de planejamento e os primeiros fluxos de coordenação em equipe para o instalador do Windows.',
        highlights: [
          'Planeje os mesmos cartões salvos em Kanban ou Tabela, agrupados por área ou etapa; escolhas locais ficam no perfil atual.',
          'Compartilhe calendário da equipe e campos de planejamento; membros podem propor alterações para revisão.',
          'Veja em contexto decisões da equipe vinculadas à origem, atividade de agentes, eventos salvos e lembretes pessoais.',
          'Continue filas locais habilitadas dentro de uma janela de tempo limitada mantendo os portões de verificação configurados.',
          'Compatível com o aplicativo experimental para iPhone (exige instalação própria no iPhone e um coordenador de equipe privado acessível).',
        ],
      },
      ru: {
        summary:
          'Branchloom 0.1.20 добавляет доску планирования и первые сценарии командной координации в установщик для Windows.',
        highlights: [
          'Планируйте одни и те же карточки в Канбане или Таблице с группировкой по областям или этапам; локальные настройки вида остаются в профиле.',
          'Делитесь командным календарём и полями планирования; участники могут предлагать правки на проверку.',
          'Просматривайте командные решения со ссылками на источники, активность агентов, события запусков и личные напоминания в едином контексте.',
          'Продолжайте разрешённые локальные очереди проектов в ограниченном временном окне с сохранением всех проверочных ворот.',
          'Поддержка экспериментального компаньона для iPhone (требуется отдельная установка на iPhone и доступный приватный координатор команды).',
        ],
      },
    },
  },
};

/**
 * Resolves how a single release entry should be displayed for `targetLang`.
 * Guarantees:
 * - Empty releases never receive invented notes.
 * - Translated summaries are used ONLY when the official release text SHA-256 matches `sourceHash`.
 * - Missing or stale translations fall back cleanly to clearly marked original notes with HTML `lang`.
 */
export function resolveReleaseLocalization(rel, targetLang = 'en') {
  const originalSummary = typeof rel?.summary === 'string' ? rel.summary.trim() : '';
  const originalHighlights = Array.isArray(rel?.highlights) ? rel.highlights.filter(Boolean) : [];

  if (!originalSummary && originalHighlights.length === 0) {
    return { kind: 'empty', originalLang: null };
  }

  const originalLang = detectOriginalReleaseLang(rel);
  const ui = CHANGELOG_LOCALIZED_UI[targetLang] || CHANGELOG_LOCALIZED_UI.en;
  const origLangDisplay = ui.langNames[originalLang] || originalLang;

  if (targetLang === originalLang) {
    return {
      kind: 'native',
      originalLang,
      badge: ui.originalNotesBadge(origLangDisplay),
      summary: originalSummary,
      highlights: originalHighlights,
    };
  }

  const currentHash = computeReleaseNotesFingerprint(rel);
  const entry = CHANGELOG_TRANSLATIONS[rel.tag];
  if (entry && entry.sourceHash === currentHash && entry.summaries && entry.summaries[targetLang]) {
    const translated = entry.summaries[targetLang];
    return {
      kind: 'translated',
      originalLang,
      badge: ui.translatedSummaryBadge(origLangDisplay),
      showOriginalLabel: ui.showOriginalLabel(origLangDisplay),
      summary: translated.summary,
      highlights: translated.highlights,
      originalSummary,
      originalHighlights,
    };
  }

  return {
    kind: 'fallback-original',
    originalLang,
    notice: ui.fallbackOriginalNotice(origLangDisplay),
    originalSummary,
    originalHighlights,
  };
}
