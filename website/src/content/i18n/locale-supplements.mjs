import { SITE_FACTS } from '../site-config.mjs';

/**
 * Centralized i18n hardening supplements merged cleanly into every locale bundle.
 * Eliminates hardcoded English fallbacks in footer signing status, interactive demo
 * runtime UI/ARIA/sample cards, docs search suggestions/errors, changelog disclaimers,
 * and cross-locale technical honesty parity.
 */
export const LOCALE_SUPPLEMENTS = {
  en: {
    footerSigningLabels: {
      unsigned: 'unsigned',
      signed: 'signed',
      unverified: 'signing unverified',
    },
    docsLoadError: 'Could not load the local search index. Use the topic links on this page instead.',
    changelogDisclaimer:
      'Where available, verified short summaries are shown in the page language alongside collapsible verbatim GitHub release notes (marked with their original language). Releases containing only a GitHub commit comparison link directly to GitHub without invented bullet points.',
    demoRuntime: {
      boardModeAria: 'Board display mode',
      unassigned: 'Unassigned',
      noAiManual: 'No AI (manual)',
      priorities: { High: 'High', Medium: 'Medium', Low: 'Low' },
      newTaskNextStep: 'Ready for scoping or worktree run',
      promotedNextStep: 'Refined from Whiteboard draft',
      runsActiveStatus:
        '{aOwner} ({aAgent}) & {bOwner} ({bAgent}) running in 2 isolated simulated worktrees.',
      defaultReturnFeedback: 'Needs revision before merge',
      gridPos: 'Grid ({col}, {row})',
      progressAria: '{owner} ({agent}) progress',
      touchedFilesPrefix: 'Touched (simulated):',
    },
  },
  de: {
    footerSigningLabels: {
      unsigned: 'unsigniert',
      signed: 'signiert',
      unverified: 'Signierung ungeprüft',
    },
    docsLoadError: 'Der lokale Suchindex konnte nicht geladen werden. Nutze stattdessen die Themenlinks auf dieser Seite.',
    docsSuggestions: ['Worktree', 'Codex', 'SmartScreen', 'Konfliktprüfung', 'Spracheingabe'],
    docsMemoryLinkLabel: 'Project Memory & Team Memory (GitHub)',
    changelogDisclaimer:
      'Wo offizielle Release-Notes vorliegen, zeigen wir geprüfte kurze Zusammenfassungen in der Seitensprache sowie den aufklappbaren Originaltext von GitHub (mit Sprachkennzeichnung). Releases mit reinem Commit-Vergleich verlinken ohne erfundene Stichpunkte direkt auf GitHub.',
    codexReadOnlyBoundaryBullet:
      'Ehrliche Grenze: Die Windows-Read-Only-Sandbox beschränkt Schreibzugriffe, bietet aber keine vollständige OS-Isolation gegen lokale Lesezugriffe oder geerbte Host-Umgebungsvariablen; nutze vertrauenswürdige lokale Profile und prüfe Diffs vor der Integration.',
    demoRuntime: {
      boardModeAria: 'Board-Ansichtsmodus',
      unassigned: 'Nicht zugewiesen',
      noAiManual: 'Ohne KI (manuell)',
      priorities: { High: 'Hoch', Medium: 'Mittel', Low: 'Niedrig' },
      newTaskNextStep: 'Bereit für Planung oder Worktree-Lauf',
      promotedNextStep: 'Aus Whiteboard-Entwurf übernommen',
      runsActiveStatus:
        '{aOwner} ({aAgent}) & {bOwner} ({bAgent}) laufen in 2 isolierten simulierten Worktrees.',
      defaultReturnFeedback: 'Vor dem Merge überarbeiten',
      gridPos: 'Raster ({col}, {row})',
      progressAria: 'Fortschritt von {owner} ({agent})',
      touchedFilesPrefix: 'Berührte Dateien (simuliert):',
    },
    demoSampleTasks: [
      {
        title: 'Offline-Kartenkachel-Cache bauen',
        nextStep: 'MBTiles-Index in src/offline/trail-store.ts speichern',
      },
      {
        title: 'Offline-Hinweisbanner & Routen-Umschalter ergänzen',
        nextStep: 'Zwischengespeicherten Routenstatus aus src/offline/trail-store.ts lesen',
      },
      {
        title: 'Offline-GPX-Exportformat dokumentieren',
        nextStep: 'Wegpunktfelder vor dem Agentenlauf klären',
      },
    ],
    demoSampleNotes: [
      {
        title: 'Kartenkacheln lokal zwischenspeichern',
        detail: 'Begrenzte Kartenausschnitte pro Tour sichern, bevor der Empfang abreißt.',
      },
      {
        title: 'Netzabbruch erkennen',
        detail: 'Kartenebene sauber umschalten, sobald am Berg das Signal wegfällt.',
      },
      {
        title: 'Fallback-Höhenlegende',
        detail: 'Gespeicherte Höhenlinien-Übersicht und Zeitstempel offline anzeigen.',
      },
    ],
  },
  fr: {
    footerSigningLabels: {
      unsigned: 'non signé',
      signed: 'signé',
      unverified: 'signature non vérifiée',
    },
    docsLoadError: 'Impossible de charger l’index de recherche local. Utilisez les liens de sections sur cette page.',
    docsSuggestions: ['worktree', 'Codex', 'SmartScreen', 'divergentes', 'vocale'],
    docsMemoryLinkLabel: 'Mémoire projet et Mémoire d’équipe (GitHub)',
    changelogDisclaimer:
      'Lorsque des notes officielles existent, des résumés vérifiés sont affichés dans la langue de la page avec le texte original GitHub dépliable (balisé dans sa langue d’origine). Les versions contenant uniquement un lien de comparaison renvoient directement vers GitHub sans points inventés.',
    codexReadOnlyBoundaryBullet:
      'Limite transparente : le bac à sable Windows en lecture seule limite les écritures sans fournir une isolation système complète contre les lectures locales ou les variables d’environnement héritées ; utilisez des profils locaux de confiance et vérifiez les diffs avant intégration.',
    demoRuntime: {
      boardModeAria: 'Mode d’affichage du tableau',
      unassigned: 'Non assigné',
      noAiManual: 'Sans IA (manuel)',
      priorities: { High: 'Haute', Medium: 'Moyenne', Low: 'Basse' },
      newTaskNextStep: 'Prêt pour le cadrage ou une exécution en worktree',
      promotedNextStep: 'Affiné depuis un brouillon du tableau blanc',
      runsActiveStatus:
        '{aOwner} ({aAgent}) et {bOwner} ({bAgent}) s’exécutent dans 2 worktrees simulés isolés.',
      defaultReturnFeedback: 'Révision nécessaire avant fusion',
      gridPos: 'Grille ({col}, {row})',
      progressAria: 'Progression de {owner} ({agent})',
      touchedFilesPrefix: 'Fichiers modifiés (simulés) :',
    },
    demoSampleTasks: [
      {
        title: 'Créer le cache hors ligne des tuiles de sentier',
        nextStep: 'Enregistrer l’index MBTiles dans src/offline/trail-store.ts',
      },
      {
        title: 'Ajouter la bannière hors ligne et le sélecteur d’itinéraire',
        nextStep: 'Lire l’état de l’itinéraire en cache depuis src/offline/trail-store.ts',
      },
      {
        title: 'Documenter le format d’export GPX hors ligne',
        nextStep: 'Confirmer les champs de points de passage avant de lancer un agent',
      },
    ],
    demoSampleNotes: [
      {
        title: 'Mettre les tuiles en cache localement',
        detail: 'Stocker une zone bornée de tuiles par randonnée avant la perte de réseau.',
      },
      {
        title: 'Détecter la perte de réseau',
        detail: 'Basculer proprement la couche de carte lorsque la couverture disparaît.',
      },
      {
        title: 'Légende d’altitude de secours',
        detail: 'Afficher le résumé des courbes en cache et l’horodatage hors ligne.',
      },
    ],
  },
  'zh-cn': {
    footerSigningLabels: {
      unsigned: '未签名',
      signed: '已签名',
      unverified: '签名状态未核验',
    },
    docsLoadError: '无法加载本地搜索索引，请改用本页的章节导航链接。',
    docsSuggestions: ['工作树', 'Codex', 'SmartScreen', '分叉', '语音'],
    changelogDisclaimer:
      '对于包含官方发布说明的版本，本页提供经核验的中文摘要，并在下方保留可展开的 GitHub 官方原文（标注原文语言）。仅含提交对比链接的版本直接跳转至 GitHub，不编造变更条目。',
    codexReadOnlyBoundaryBullet:
      '透明边界：Windows 只读沙盒主要限制写入操作，并不提供针对本地文件读取或宿主环境变量继承的完整操作系统隔离；请使用受信任的本地配置，并在集成前审查 diff。',
    demoRuntime: {
      boardModeAria: '看板显示模式',
      unassigned: '未分配',
      noAiManual: '不使用 AI（手动）',
      priorities: { High: '高', Medium: '中', Low: '低' },
      newTaskNextStep: '已就绪，可细化范围或启动工作树运行',
      promotedNextStep: '由白板草稿转化而来',
      runsActiveStatus: '{aOwner}（{aAgent}）与 {bOwner}（{bAgent}）正在 2 个隔离的模拟工作树中运行。',
      defaultReturnFeedback: '合并前需修改',
      gridPos: '网格 ({col}, {row})',
      progressAria: '{owner}（{agent}）进度',
      touchedFilesPrefix: '涉及文件（模拟）：',
    },
    demoSampleTasks: [
      {
        title: '构建离线徒步地图瓦片缓存',
        nextStep: '在 src/offline/trail-store.ts 中持久化 MBTiles 索引',
      },
      {
        title: '添加离线地图横幅与路线切换',
        nextStep: '从 src/offline/trail-store.ts 读取已缓存的路线状态',
      },
      {
        title: '编写离线 GPX 导出格式文档',
        nextStep: '在启动智能体运行前确认航点字段',
      },
    ],
    demoSampleNotes: [
      {
        title: '本地缓存地图瓦片',
        detail: '在离开信号覆盖区前按徒步路线缓存限定范围瓦片。',
      },
      {
        title: '检测网络中断',
        detail: '在山区失去信号时平滑切换至离线地图图层。',
      },
      {
        title: '离线等高线图例回退',
        detail: '离线时展示已缓存的等高线摘要与时间戳。',
      },
    ],
  },
  es: {
    footerSigningLabels: {
      unsigned: 'sin firmar',
      signed: 'firmado',
      unverified: 'firma sin verificar',
    },
    docsLoadError: 'No se pudo cargar el índice de búsqueda local. Usa los enlaces de secciones de esta página.',
    docsSuggestions: ['worktree', 'Codex', 'SmartScreen', 'divergente', 'voz'],
    changelogDisclaimer:
      'Cuando existen notas oficiales, se muestran resúmenes breves verificados en el idioma de la página junto con el texto original desplegable de GitHub (marcado con su idioma de origen). Las versiones con solo enlace de comparación remiten directamente a GitHub sin inventar puntos.',
    codexReadOnlyBoundaryBullet:
      'Límite transparente: el entorno de solo lectura de Windows restringe escrituras, pero no ofrece aislamiento total del sistema operativo frente a lecturas locales ni variables de entorno heredadas; usa perfiles locales de confianza y revisa los diffs antes de integrar.',
    demoRuntime: {
      boardModeAria: 'Modo de vista del tablero',
      unassigned: 'Sin asignar',
      noAiManual: 'Sin IA (manual)',
      priorities: { High: 'Alta', Medium: 'Media', Low: 'Baja' },
      newTaskNextStep: 'Listo para acotar o ejecutar en worktree',
      promotedNextStep: 'Refinado desde un borrador de la pizarra',
      runsActiveStatus:
        '{aOwner} ({aAgent}) y {bOwner} ({bAgent}) ejecutándose en 2 worktrees simulados aislados.',
      defaultReturnFeedback: 'Requiere revisión antes de fusionar',
      gridPos: 'Cuadrícula ({col}, {row})',
      progressAria: 'Progreso de {owner} ({agent})',
      touchedFilesPrefix: 'Archivos tocados (simulado):',
    },
    demoSampleTasks: [
      {
        title: 'Crear caché sin conexión de teselas de senderos',
        nextStep: 'Guardar índice MBTiles en src/offline/trail-store.ts',
      },
      {
        title: 'Añadir aviso sin conexión y selector de ruta',
        nextStep: 'Leer el estado de ruta en caché desde src/offline/trail-store.ts',
      },
      {
        title: 'Documentar el formato de exportación GPX sin conexión',
        nextStep: 'Confirmar los campos de puntos de paso antes de abrir una ejecución',
      },
    ],
    demoSampleNotes: [
      {
        title: 'Guardar teselas localmente',
        detail: 'Almacenar un área acotada de teselas por ruta antes de perder señal.',
      },
      {
        title: 'Detectar pérdida de red',
        detail: 'Cambiar limpiamente la capa del mapa al perder cobertura en montaña.',
      },
      {
        title: 'Leyenda de elevación de respaldo',
        detail: 'Mostrar resumen de curvas en caché y marca de tiempo sin conexión.',
      },
    ],
  },
  ja: {
    footerSigningLabels: {
      unsigned: '未署名',
      signed: '署名済み',
      unverified: '署名未確認',
    },
    docsLoadError: 'ローカル検索インデックスを読み込めませんでした。このページの目次リンクをご利用ください。',
    docsSuggestions: ['worktree', 'Codex', 'SmartScreen', '分岐', '音声'],
    changelogDisclaimer:
      '公式リリースノートがあるバージョンでは、検証済みの日本語サマリーを表示し、開閉式の GitHub 公式原文（原文言語タグ付き）もあわせて確認できます。コミット比較リンクのみのバージョンでは変更点を創作せず GitHub へ直接リンクします。',
    codexReadOnlyBoundaryBullet:
      '透明な境界：Windows の読み取り専用サンドボックスは書き込みを制限するものであり、ローカルファイルの読み取りやホスト環境変数の継承に対する完全な OS 分離ではありません。信頼できるローカル設定を使い、統合前に必ず差分を確認してください。',
    demoRuntime: {
      boardModeAria: 'ボード表示モード',
      unassigned: '未割り当て',
      noAiManual: 'AI なし（手動）',
      priorities: { High: '高', Medium: '中', Low: '低' },
      newTaskNextStep: 'スコープ整理または worktree 実行の準備完了',
      promotedNextStep: 'ホワイトボード下書きから昇格',
      runsActiveStatus:
        '{aOwner}（{aAgent}）と {bOwner}（{bAgent}）が 2 つの分離された模擬 worktree で実行中です。',
      defaultReturnFeedback: 'マージ前に修正が必要',
      gridPos: 'グリッド ({col}, {row})',
      progressAria: '{owner}（{agent}）の進捗',
      touchedFilesPrefix: '変更ファイル（模擬）：',
    },
    demoSampleTasks: [
      {
        title: 'オフライン登山地図タイルキャッシュを構築',
        nextStep: 'src/offline/trail-store.ts に MBTiles インデックスを永続化',
      },
      {
        title: 'オフライン地図バナーとルート切替を追加',
        nextStep: 'src/offline/trail-store.ts からキャッシュ済みルート状態を読み込む',
      },
      {
        title: 'オフライン GPX エクスポート形式を文書化',
        nextStep: 'エージェント実行前にウェイポイント項目を確認',
      },
    ],
    demoSampleNotes: [
      {
        title: '地図タイルをローカル保存',
        detail: '電波が途切れる前にルート単位で範囲限定タイルをキャッシュ。',
      },
      {
        title: '回線切断を検知',
        detail: '山間部で圏外になった際にオフライン地図レイヤーへ円滑に切替。',
      },
      {
        title: '標高凡例のフォールバック',
        detail: 'オフライン時にキャッシュ済み等高線サマリーと更新時刻を表示。',
      },
    ],
  },
  'pt-br': {
    footerSigningLabels: {
      unsigned: 'não assinado',
      signed: 'assinado',
      unverified: 'assinatura não verificada',
    },
    docsLoadError: 'Não foi possível carregar o índice de busca local. Use os links de seções desta página.',
    docsSuggestions: ['worktree', 'Codex', 'SmartScreen', 'divergente', 'voz'],
    changelogDisclaimer:
      'Quando há notas oficiais, exibimos resumos curtos verificados no idioma da página acompanhados do texto original do GitHub expansível (marcado com o idioma de origem). Versões com apenas link de comparação apontam diretamente ao GitHub sem inventar itens.',
    codexReadOnlyBoundaryBullet:
      'Limite transparente: a sandbox somente leitura no Windows restringe gravações, mas não oferece isolamento completo do sistema operacional contra leituras locais ou variáveis de ambiente herdadas; use perfis locais confiáveis e revise os diffs antes da integração.',
    demoRuntime: {
      boardModeAria: 'Modo de exibição do quadro',
      unassigned: 'Não atribuído',
      noAiManual: 'Sem IA (manual)',
      priorities: { High: 'Alta', Medium: 'Média', Low: 'Baixa' },
      newTaskNextStep: 'Pronto para escopo ou execução em worktree',
      promotedNextStep: 'Refinado a partir de rascunho do quadro branco',
      runsActiveStatus:
        '{aOwner} ({aAgent}) e {bOwner} ({bAgent}) executando em 2 worktrees simulados isolados.',
      defaultReturnFeedback: 'Precisa de revisão antes do merge',
      gridPos: 'Grade ({col}, {row})',
      progressAria: 'Progresso de {owner} ({agent})',
      touchedFilesPrefix: 'Arquivos tocados (simulado):',
    },
    demoSampleTasks: [
      {
        title: 'Criar cache offline de blocos de mapa de trilhas',
        nextStep: 'Persistir índice MBTiles em src/offline/trail-store.ts',
      },
      {
        title: 'Adicionar banner offline e alternador de rota',
        nextStep: 'Ler estado da rota em cache de src/offline/trail-store.ts',
      },
      {
        title: 'Documentar formato de exportação GPX offline',
        nextStep: 'Confirmar campos de pontos de referência antes de iniciar um agente',
      },
    ],
    demoSampleNotes: [
      {
        title: 'Armazenar blocos do mapa localmente',
        detail: 'Salvar blocos limitados por trilha antes de perder o sinal.',
      },
      {
        title: 'Detectar queda de rede',
        detail: 'Alternar camada do mapa com segurança ao perder cobertura na montanha.',
      },
      {
        title: 'Legenda de elevação alternativa',
        detail: 'Exibir resumo de curvas em cache e data/hora quando offline.',
      },
    ],
  },
  ru: {
    footerSigningLabels: {
      unsigned: 'без подписи',
      signed: 'подписан',
      unverified: 'подпись не проверена',
    },
    docsLoadError: 'Не удалось загрузить локальный поисковый индекс. Воспользуйтесь ссылками разделов на этой странице.',
    docsSuggestions: ['worktree', 'Codex', 'SmartScreen', 'расхождения', 'голос'],
    changelogDisclaimer:
      'Для релизов с официальным описанием показана проверенная краткая сводка на языке страницы и раскрываемый оригинальный текст из GitHub (с указанием исходного языка). Релизы только со ссылкой сравнения ведут напрямую на GitHub без выдуманных пунктов.',
    codexReadOnlyBoundaryBullet:
      'Честная граница: режим только для чтения в Windows ограничивает запись, но не обеспечивает полной изоляции ОС от локального чтения или унаследованных переменных среды; используйте доверенные локальные профили и проверяйте diff перед интеграцией.',
    demoRuntime: {
      boardModeAria: 'Режим отображения доски',
      unassigned: 'Не назначено',
      noAiManual: 'Без ИИ (вручную)',
      priorities: { High: 'Высокий', Medium: 'Средний', Low: 'Низкий' },
      newTaskNextStep: 'Готово к уточнению или запуску в worktree',
      promotedNextStep: 'Перенесено из черновика белой доски',
      runsActiveStatus:
        '{aOwner} ({aAgent}) и {bOwner} ({bAgent}) работают в 2 изолированных симулированных worktree.',
      defaultReturnFeedback: 'Требуется доработка перед слиянием',
      gridPos: 'Сетка ({col}, {row})',
      progressAria: 'Прогресс {owner} ({agent})',
      touchedFilesPrefix: 'Затронутые файлы (симуляция):',
    },
    demoSampleTasks: [
      {
        title: 'Собрать офлайн-кэш тайлов маршрутных карт',
        nextStep: 'Сохранить индекс MBTiles в src/offline/trail-store.ts',
      },
      {
        title: 'Добавить баннер офлайн-режима и переключатель маршрута',
        nextStep: 'Считать кэшированное состояние маршрута из src/offline/trail-store.ts',
      },
      {
        title: 'Описать формат офлайн-экспорта GPX',
        nextStep: 'Подтвердить поля путевых точек до запуска агента',
      },
    ],
    demoSampleNotes: [
      {
        title: 'Локально кэшировать тайлы маршрута',
        detail: 'Сохранять ограниченную область тайлов на поход до потери связи.',
      },
      {
        title: 'Определять потерю сети',
        detail: 'Корректно переключать слой карты при пропадании сигнала в горах.',
      },
      {
        title: 'Резервная легенда высот',
        detail: 'Показывать кэшированную сводку горизонталей и метку времени офлайн.',
      },
    ],
  },
};

export function applyLocaleSupplement(code, baseBundle) {
  const sup = LOCALE_SUPPLEMENTS[code];
  if (!sup) return baseBundle;

  const signingState = SITE_FACTS.signingState || 'unverified';
  const footerSigningLabel =
    sup.footerSigningLabels?.[signingState] || sup.footerSigningLabels?.unverified || SITE_FACTS.footerSigningLabel;

  const chrome = {
    ...(baseBundle.chrome || {}),
    footerSigningLabel,
  };

  // Clone mutable sections cleanly so shared EN objects are never mutated across locales
  const pages = {
    ...baseBundle.pages,
    changelog: {
      ...baseBundle.pages.changelog,
      notesLanguageDisclaimer: sup.changelogDisclaimer || baseBundle.pages.changelog.notesLanguageDisclaimer,
    },
  };

  if (sup.codexReadOnlyBoundaryBullet && pages.codexIntegration?.sections?.[2]) {
    const sec2 = pages.codexIntegration.sections[2];
    if (sec2.bullets.length < 4) {
      pages.codexIntegration = {
        ...pages.codexIntegration,
        sections: pages.codexIntegration.sections.map((s, idx) =>
          idx === 2 ? { ...s, bullets: [...s.bullets, sup.codexReadOnlyBoundaryBullet] } : s,
        ),
      };
    }
  }

  const docsHub = {
    ...baseBundle.docsHub,
    searchUi: {
      ...baseBundle.docsHub.searchUi,
      loadError: sup.docsLoadError || baseBundle.docsHub.searchUi.loadError,
      suggestions: sup.docsSuggestions || baseBundle.docsHub.searchUi.suggestions,
    },
    topicGroups: baseBundle.docsHub.topicGroups.map((g, idx) => {
      if (idx === 2 && sup.docsMemoryLinkLabel && Array.isArray(g.links)) {
        return {
          ...g,
          links: g.links.map((lk, lIdx) => (lIdx === 2 ? { ...lk, label: sup.docsMemoryLinkLabel } : lk)),
        };
      }
      return g;
    }),
  };

  const baseTasks = baseBundle.demo.initialData.tasks;
  const localizedTasks = sup.demoSampleTasks
    ? baseTasks.map((t, idx) => ({
        ...t,
        title: sup.demoSampleTasks[idx]?.title || t.title,
        nextStep: sup.demoSampleTasks[idx]?.nextStep || t.nextStep,
      }))
    : baseTasks;

  const baseNotes = baseBundle.demo.initialData.notes;
  const localizedNotes = sup.demoSampleNotes
    ? baseNotes.map((n, idx) => ({
        ...n,
        title: sup.demoSampleNotes[idx]?.title || n.title,
        detail: sup.demoSampleNotes[idx]?.detail || n.detail,
      }))
    : baseNotes;

  const demo = {
    ...baseBundle.demo,
    ui: {
      ...baseBundle.demo.ui,
      runtime: sup.demoRuntime || LOCALE_SUPPLEMENTS.en.demoRuntime,
    },
    initialData: {
      ...baseBundle.demo.initialData,
      tasks: localizedTasks,
      notes: localizedNotes,
    },
  };

  return {
    ...baseBundle,
    chrome,
    pages,
    docsHub,
    demo,
  };
}
