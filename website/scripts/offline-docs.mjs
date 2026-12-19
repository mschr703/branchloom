import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { SITE_FACTS } from '../src/content/site-config.mjs';
import { escapeHtml } from '../src/templates/layout.mjs';

const OFFLINE_CHROME = {
  en: {
    brandTitle: 'Branchloom — Offline Documentation Snapshot',
    navAria: 'Offline sections',
    pageTitle: (tag) => `Branchloom Offline Documentation Snapshot (${tag})`,
    heroHeading: 'Branchloom Documentation (Offline Copy)',
    heroLead: (tag, verified) =>
      `Self-contained reference snapshot generated from verified public Branchloom documentation (${tag}, verified ${verified}). Readable locally via file:// without a web server or internet connection.`,
    navTopics: 'Topics',
    navVisual: 'Visual Reference',
    boardCaption: 'Atlas Sample — Kanban Board & Table',
    boardAlt: 'Branchloom Kanban board for Atlas sample project',
    wbCaption: 'Atlas Sample — Visual Architecture Whiteboard',
    wbAlt: 'Branchloom Whiteboard for Atlas sample project',
    factsHeading: 'Canonical product facts',
    factsSub: (tag) => `Verified against the public Branchloom repository and release snapshot ${tag}.`,
    attrCol: 'Attribute',
    statusCol: 'Verified status',
    faqHeading: 'Frequently asked questions',
    footerLeft: (tag, verified) => `Branchloom offline docs snapshot (${tag}, verified ${verified})`,
    footerRight: (lic) => `Source license: ${lic} · Not OSI open source`,
  },
  de: {
    brandTitle: 'Branchloom — Offline-Dokumentation',
    navAria: 'Offline-Abschnitte',
    pageTitle: (tag) => `Branchloom Offline-Dokumentation (${tag})`,
    heroHeading: 'Branchloom-Dokumentation (Offline-Kopie)',
    heroLead: (tag, verified) =>
      `Eigenständige Referenzkopie der geprüften öffentlichen Branchloom-Dokumentation (${tag}, geprüft ${verified}). Lokal per file:// ohne Webserver oder Internetverbindung lesbar.`,
    navTopics: 'Themen',
    navVisual: 'Ansichten',
    boardCaption: 'Atlas-Beispiel — Kanban-Board & Tabelle',
    boardAlt: 'Branchloom Kanban-Board des Atlas-Beispielprojekts',
    wbCaption: 'Atlas-Beispiel — Architektur-Whiteboard',
    wbAlt: 'Branchloom Architektur-Whiteboard des Atlas-Beispielprojekts',
    factsHeading: 'Verbindliche Produktfakten',
    factsSub: (tag) => `Geprüft gegen das öffentliche Branchloom-Repository und Release-Snapshot ${tag}.`,
    attrCol: 'Merkmal',
    statusCol: 'Geprüfter Stand',
    faqHeading: 'Häufige Fragen',
    footerLeft: (tag, verified) => `Branchloom Offline-Doku-Snapshot (${tag}, geprüft ${verified})`,
    footerRight: (lic) => `Quelllizenz: ${lic} · Kein OSI Open Source`,
  },
  fr: {
    brandTitle: 'Branchloom — Documentation hors ligne',
    navAria: 'Sections hors ligne',
    pageTitle: (tag) => `Branchloom Documentation hors ligne (${tag})`,
    heroHeading: 'Documentation Branchloom (copie hors ligne)',
    heroLead: (tag, verified) =>
      `Instantané de référence autonome généré depuis la documentation publique vérifiée de Branchloom (${tag}, vérifié le ${verified}). Lisible localement via file:// sans serveur ni connexion Internet.`,
    navTopics: 'Thèmes',
    navVisual: 'Aperçus',
    boardCaption: 'Exemple Atlas — Tableau Kanban et vue Tableau',
    boardAlt: 'Tableau Kanban Branchloom pour le projet exemple Atlas',
    wbCaption: 'Exemple Atlas — Tableau blanc d’architecture',
    wbAlt: 'Tableau blanc d’architecture Branchloom pour le projet exemple Atlas',
    factsHeading: 'Faits produit vérifiés',
    factsSub: (tag) => `Vérifié sur le dépôt public Branchloom et l’instantané de version ${tag}.`,
    attrCol: 'Attribut',
    statusCol: 'Statut vérifié',
    faqHeading: 'Questions fréquentes',
    footerLeft: (tag, verified) => `Documentation hors ligne Branchloom (${tag}, vérifié ${verified})`,
    footerRight: (lic) => `Licence source : ${lic} · Non open source OSI`,
  },
  'zh-cn': {
    brandTitle: 'Branchloom — 离线文档快照',
    navAria: '离线章节导航',
    pageTitle: (tag) => `Branchloom 离线文档快照（${tag}）`,
    heroHeading: 'Branchloom 文档（离线副本）',
    heroLead: (tag, verified) =>
      `基于已核验的 Branchloom 公开文档生成的独立参考副本（${tag}，核验于 ${verified}）。可直接通过 file:// 本地阅读，无需服务器或网络连接。`,
    navTopics: '核心主题',
    navVisual: '界面参考',
    boardCaption: 'Atlas 示例 — 看板与表格视图',
    boardAlt: 'Branchloom Atlas 示例项目的看板界面',
    wbCaption: 'Atlas 示例 — 架构白板',
    wbAlt: 'Branchloom Atlas 示例项目的架构白板',
    factsHeading: '权威产品事实',
    factsSub: (tag) => `对照 Branchloom 公开仓库及发布快照 ${tag} 核验。`,
    attrCol: '属性',
    statusCol: '已核验状态',
    faqHeading: '常见问题',
    footerLeft: (tag, verified) => `Branchloom 离线文档快照（${tag}，核验于 ${verified}）`,
    footerRight: (lic) => `源码许可：${lic} · 非 OSI 开源许可`,
  },
  es: {
    brandTitle: 'Branchloom — Documentación sin conexión',
    navAria: 'Secciones sin conexión',
    pageTitle: (tag) => `Branchloom Documentación sin conexión (${tag})`,
    heroHeading: 'Documentación de Branchloom (copia sin conexión)',
    heroLead: (tag, verified) =>
      `Copia de referencia autónoma generada desde la documentación pública verificada de Branchloom (${tag}, verificado el ${verified}). Legible localmente mediante file:// sin servidor ni Internet.`,
    navTopics: 'Temas',
    navVisual: 'Referencia visual',
    boardCaption: 'Ejemplo Atlas — Tablero Kanban y Tabla',
    boardAlt: 'Tablero Kanban de Branchloom para el proyecto de ejemplo Atlas',
    wbCaption: 'Ejemplo Atlas — Pizarra de arquitectura',
    wbAlt: 'Pizarra de arquitectura de Branchloom para el proyecto de ejemplo Atlas',
    factsHeading: 'Datos verificados del producto',
    factsSub: (tag) => `Verificado frente al repositorio público de Branchloom y la versión ${tag}.`,
    attrCol: 'Atributo',
    statusCol: 'Estado verificado',
    faqHeading: 'Preguntas frecuentes',
    footerLeft: (tag, verified) => `Documentación sin conexión de Branchloom (${tag}, verificado ${verified})`,
    footerRight: (lic) => `Licencia de fuente: ${lic} · No es open source OSI`,
  },
  ja: {
    brandTitle: 'Branchloom — オフラインドキュメント',
    navAria: 'オフライン目次',
    pageTitle: (tag) => `Branchloom オフラインドキュメント (${tag})`,
    heroHeading: 'Branchloom ドキュメント（オフライン版）',
    heroLead: (tag, verified) =>
      `検証済みの Branchloom 公開ドキュメントから生成した単一ファイル版リファレンスです（${tag}、検証日 ${verified}）。Web サーバーやインターネット接続なしで file:// から直接閲覧できます。`,
    navTopics: 'トピック',
    navVisual: '画面リファレンス',
    boardCaption: 'Atlas サンプル — カンバンボードと表ビュー',
    boardAlt: 'Atlas サンプルプロジェクトの Branchloom カンバンボード',
    wbCaption: 'Atlas サンプル — アーキテクチャホワイトボード',
    wbAlt: 'Atlas サンプルプロジェクトの Branchloom ホワイトボード',
    factsHeading: '検証済み製品情報',
    factsSub: (tag) => `Branchloom 公開リポジトリおよびリリース ${tag} に基づいて検証済み。`,
    attrCol: '項目',
    statusCol: '検証済みステータス',
    faqHeading: 'よくある質問',
    footerLeft: (tag, verified) => `Branchloom オフラインドキュメント（${tag}、検証日 ${verified}）`,
    footerRight: (lic) => `ソースライセンス: ${lic} · OSI オープンソースではありません`,
  },
  'pt-br': {
    brandTitle: 'Branchloom — Documentação offline',
    navAria: 'Seções offline',
    pageTitle: (tag) => `Branchloom Documentação offline (${tag})`,
    heroHeading: 'Documentação do Branchloom (cópia offline)',
    heroLead: (tag, verified) =>
      `Cópia de referência autônoma gerada a partir da documentação pública verificada do Branchloom (${tag}, verificado em ${verified}). Legível localmente via file:// sem servidor ou conexão com a Internet.`,
    navTopics: 'Tópicos',
    navVisual: 'Referência visual',
    boardCaption: 'Exemplo Atlas — Quadro Kanban e Tabela',
    boardAlt: 'Quadro Kanban do Branchloom para o projeto de exemplo Atlas',
    wbCaption: 'Exemplo Atlas — Quadro branco de arquitetura',
    wbAlt: 'Quadro branco de arquitetura do Branchloom para o projeto de exemplo Atlas',
    factsHeading: 'Fatos canônicos do produto',
    factsSub: (tag) => `Verificado com base no repositório público do Branchloom e na versão ${tag}.`,
    attrCol: 'Atributo',
    statusCol: 'Status verificado',
    faqHeading: 'Perguntas frequentes',
    footerLeft: (tag, verified) => `Documentação offline do Branchloom (${tag}, verificado ${verified})`,
    footerRight: (lic) => `Licença do código-fonte: ${lic} · Não é open source OSI`,
  },
  ru: {
    brandTitle: 'Branchloom — Офлайн-документация',
    navAria: 'Разделы офлайн-документации',
    pageTitle: (tag) => `Branchloom Офлайн-документация (${tag})`,
    heroHeading: 'Документация Branchloom (офлайн-копия)',
    heroLead: (tag, verified) =>
      `Автономный справочный снимок, собранный из проверенной публичной документации Branchloom (${tag}, проверено ${verified}). Открывается локально через file:// без веб-сервера и интернета.`,
    navTopics: 'Темы',
    navVisual: 'Скриншоты',
    boardCaption: 'Пример Atlas — Канбан-доска и Таблица',
    boardAlt: 'Канбан-доска Branchloom на примере проекта Atlas',
    wbCaption: 'Пример Atlas — Архитектурная белая доска',
    wbAlt: 'Белая доска Branchloom на примере проекта Atlas',
    factsHeading: 'Проверенные факты о продукте',
    factsSub: (tag) => `Проверено по публичному репозиторию Branchloom и релизу ${tag}.`,
    attrCol: 'Параметр',
    statusCol: 'Проверенный статус',
    faqHeading: 'Частые вопросы',
    footerLeft: (tag, verified) => `Офлайн-документация Branchloom (${tag}, проверено ${verified})`,
    footerRight: (lic) => `Лицензия исходного кода: ${lic} · Не OSI open source`,
  },
};

function inlineImageDataUri(websiteRoot, relAssetPath) {
  const fullPath = join(websiteRoot, 'src', 'assets', relAssetPath);
  const b64 = readFileSync(fullPath).toString('base64');
  const mime = relAssetPath.endsWith('.webp') ? 'image/webp' : 'image/png';
  return `data:${mime};base64,${b64}`;
}

/**
 * Generates a self-contained, single-file offline readable HTML copy of the Branchloom
 * documentation hub in any published website language, reusing the existing locale bundle
 * directly without duplicating documentation sources.
 */
export function buildOfflineDocsHtml(websiteRoot, langDef, bundle) {
  const code = langDef.code;
  const htmlLang = langDef.htmlLang;
  const chrome = OFFLINE_CHROME[code] || OFFLINE_CHROME.en;
  const docsPage = bundle.pages.docs;
  const hub = bundle.docsHub;
  const ui = bundle.ui || {};

  const sourcePrefix = ui.sourcePrefix || 'Source:';
  const symptomLabel = ui.symptom || 'Symptom';
  const causeLabel = ui.cause || 'Cause';
  const fixLabel = ui.fix || 'Fix';
  const verifyLabel = ui.verification || 'Verification';
  const attrCol = ui.attrCol || chrome.attrCol;
  const statusCol = ui.statusCol || chrome.statusCol;
  const factsHeading = ui.canonicalFactsHeading || chrome.factsHeading;
  const faqHeading = ui.faqHeading || chrome.faqHeading;
  const topicsHeading = ui.docsTopicsHeading || chrome.navTopics;

  // Strip @font-face external woff2 URLs so offline file:// never attempts missing relative font fetches
  const baseCss = readFileSync(join(websiteRoot, 'src', 'styles', 'styles.css'), 'utf8').replace(
    /@font-face\s*\{[\s\S]*?\}\s*/g,
    '',
  );
  const docsCss = readFileSync(join(websiteRoot, 'src', 'styles', 'docs.css'), 'utf8');
  const boardDataUri = inlineImageDataUri(websiteRoot, join('media', 'atlas-board.webp'));
  const whiteboardDataUri = inlineImageDataUri(websiteRoot, join('media', 'atlas-whiteboard.webp'));

  const gs = hub.topicGroups[0];
  const otherGroups = hub.topicGroups.slice(1);

  const gettingStartedHtml = (gs.steps || [])
    .map(
      (st) => `<li class="sequence-item">
  <h3>${escapeHtml(st.title)}</h3>
  <p>${escapeHtml(st.body)}</p>
</li>`,
    )
    .join('');

  const topicCardsHtml = otherGroups
    .map(
      (group) => `<article class="docs-topic-card" id="${escapeHtml(group.id)}">
  <h3>${escapeHtml(group.heading)}</h3>
  <p>${escapeHtml(group.summary)}</p>
  <ul class="guide-list">
    ${(group.links || [])
      .map(
        (link) => `<li>
      <strong>${escapeHtml(link.label)}</strong>
      <span class="guide-note">${escapeHtml(link.note)}</span>
    </li>`,
      )
      .join('')}
  </ul>
</article>`,
    )
    .join('');

  const tsHtml = hub.troubleshooting.items
    .map(
      (item) => `<article class="ts-card" id="${escapeHtml(item.id)}">
  <h3>${escapeHtml(item.title)}</h3>
  <span class="ts-source">${escapeHtml(sourcePrefix)} ${escapeHtml(item.sourceRef)}</span>
  <dl class="ts-dl">
    <div><dt>${escapeHtml(symptomLabel)}</dt><dd>${escapeHtml(item.symptom)}</dd></div>
    <div><dt>${escapeHtml(causeLabel)}</dt><dd>${escapeHtml(item.cause)}</dd></div>
    <div><dt>${escapeHtml(fixLabel)}</dt><dd>${escapeHtml(item.fix)}</dd></div>
    <div><dt>${escapeHtml(verifyLabel)}</dt><dd>${escapeHtml(item.verification)}</dd></div>
  </dl>
</article>`,
    )
    .join('');

  const factsRows = docsPage.productFacts
    .map(
      (row) => `<tr>
  <th scope="row">${escapeHtml(row.label)}</th>
  <td class="tabular">${escapeHtml(row.value)}</td>
</tr>`,
    )
    .join('');

  const faqHtml = docsPage.faq
    .map(
      (item) => `<article class="qa-item">
  <h3>${escapeHtml(item.question)}</h3>
  <p>${escapeHtml(item.answer)}</p>
</article>`,
    )
    .join('');

  return `<!doctype html>
<html lang="${escapeHtml(htmlLang)}">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <meta name="robots" content="noindex, nofollow">
  <title>${escapeHtml(chrome.pageTitle(SITE_FACTS.releaseTag))}</title>
  <style>
${baseCss}
${docsCss}
  </style>
</head>
<body>
  <header class="site-header">
    <div class="container header-inner">
      <strong class="brand-link">${escapeHtml(chrome.brandTitle)}</strong>
      <nav aria-label="${escapeHtml(chrome.navAria)}">
        <ul class="nav-list">
          <li><a class="nav-link" href="#${escapeHtml(gs.id)}">${escapeHtml(gs.category)}</a></li>
          <li><a class="nav-link" href="#docs-topics">${escapeHtml(chrome.navTopics)}</a></li>
          <li><a class="nav-link" href="#${escapeHtml(hub.troubleshooting.id)}">${escapeHtml(hub.troubleshooting.heading)}</a></li>
          <li><a class="nav-link" href="#product-facts">${escapeHtml(factsHeading)}</a></li>
          <li><a class="nav-link" href="#faq">${escapeHtml(faqHeading)}</a></li>
        </ul>
      </nav>
    </div>
  </header>
  <main id="main">
    <section class="page-hero">
      <div class="container">
        <h1>${escapeHtml(chrome.heroHeading)}</h1>
        <p>${escapeHtml(chrome.heroLead(SITE_FACTS.releaseTag, SITE_FACTS.verifiedDate))}</p>
      </div>
    </section>

    <section class="section" id="${escapeHtml(gs.id)}">
      <div class="container">
        <div class="section-header">
          <h2>${escapeHtml(gs.heading)}</h2>
          <p>${escapeHtml(gs.summary)}</p>
        </div>
        <ol class="sequence-list">
          ${gettingStartedHtml}
        </ol>
      </div>
    </section>

    <section class="section section--muted" id="docs-topics">
      <div class="container">
        <div class="section-header">
          <h2>${escapeHtml(topicsHeading)}</h2>
        </div>
        <div class="docs-topic-grid">
          ${topicCardsHtml}
        </div>
      </div>
    </section>

    <section class="section" id="visual-reference">
      <div class="container content-stack">
        <figure class="media-stage">
          <div class="media-bar"><span class="media-label">${escapeHtml(chrome.boardCaption)}</span></div>
          <div class="media-frame"><img src="${boardDataUri}" width="1384" height="884" alt="${escapeHtml(chrome.boardAlt)}"></div>
        </figure>
        <figure class="media-stage">
          <div class="media-bar"><span class="media-label">${escapeHtml(chrome.wbCaption)}</span></div>
          <div class="media-frame"><img src="${whiteboardDataUri}" width="1384" height="884" alt="${escapeHtml(chrome.wbAlt)}"></div>
        </figure>
      </div>
    </section>

    <section class="section section--muted" id="${escapeHtml(hub.troubleshooting.id)}">
      <div class="container">
        <div class="section-header">
          <h2>${escapeHtml(hub.troubleshooting.heading)}</h2>
          <p>${escapeHtml(hub.troubleshooting.intro)}</p>
        </div>
        <div class="ts-list">
          ${tsHtml}
        </div>
      </div>
    </section>

    <section class="section" id="product-facts">
      <div class="container">
        <div class="section-header">
          <h2>${escapeHtml(factsHeading)}</h2>
          <p>${escapeHtml(chrome.factsSub(SITE_FACTS.releaseTag))}</p>
        </div>
        <div class="table-wrap table-wrap--facts">
          <table class="data-table">
            <thead><tr><th scope="col">${escapeHtml(attrCol)}</th><th scope="col">${escapeHtml(statusCol)}</th></tr></thead>
            <tbody>${factsRows}</tbody>
          </table>
        </div>
      </div>
    </section>

    <section class="section section--muted" id="faq">
      <div class="container">
        <div class="section-header">
          <h2>${escapeHtml(faqHeading)}</h2>
        </div>
        <div class="qa-list">
          ${faqHtml}
        </div>
      </div>
    </section>
  </main>
  <footer class="site-footer">
    <div class="container">
      <div class="footer-bottom">
        <span>${escapeHtml(chrome.footerLeft(SITE_FACTS.releaseTag, SITE_FACTS.verifiedDate))}</span>
        <span>${escapeHtml(chrome.footerRight(SITE_FACTS.licenseName))}</span>
      </div>
    </div>
  </footer>
</body>
</html>
`;
}
