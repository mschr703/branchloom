import { resolveReleaseLocalization } from '../content/changelog-translations.mjs';
import { escapeHtml } from './escape.mjs';

export function releaseEntries(snapshot, langCode, ui, verifiedTag = snapshot.latestTag) {
  return snapshot.releases
    .map((rel) => {
      const latestPill =
        rel.tag === verifiedTag ? `<span class="release-latest-pill">${escapeHtml(ui.changelogLatestBadge)}</span>` : '';
      const resolved = resolveReleaseLocalization(rel, langCode);

      let notesHtml = '';
      if (resolved.kind === 'empty') {
        notesHtml = `<p>${escapeHtml(ui.changelogCompareOnlyNote)}</p>`;
      } else if (resolved.kind === 'native') {
        const sHtml = resolved.summary ? `<p>${escapeHtml(resolved.summary)}</p>` : '';
        const hHtml =
          resolved.highlights.length > 0
            ? `<ul class="clean-list">${resolved.highlights.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}</ul>`
            : '';
        notesHtml = `<p class="release-lang-note">${escapeHtml(resolved.badge)}</p>
  <div lang="${escapeHtml(resolved.originalLang)}">${sHtml}${hHtml}</div>`;
      } else if (resolved.kind === 'translated') {
        const sHtml = resolved.summary ? `<p>${escapeHtml(resolved.summary)}</p>` : '';
        const hHtml =
          resolved.highlights.length > 0
            ? `<ul class="clean-list">${resolved.highlights.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}</ul>`
            : '';
        const origSHtml = resolved.originalSummary ? `<p>${escapeHtml(resolved.originalSummary)}</p>` : '';
        const origHHtml =
          resolved.originalHighlights.length > 0
            ? `<ul class="clean-list">${resolved.originalHighlights.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}</ul>`
            : '';
        notesHtml = `<p class="release-lang-note">${escapeHtml(resolved.badge)}</p>
  ${sHtml}
  ${hHtml}
  <details class="release-original">
    <summary>${escapeHtml(resolved.showOriginalLabel)}</summary>
    <div class="release-original-body" lang="${escapeHtml(resolved.originalLang)}">
      ${origSHtml}
      ${origHHtml}
    </div>
  </details>`;
      } else {
        const origSHtml = resolved.originalSummary ? `<p>${escapeHtml(resolved.originalSummary)}</p>` : '';
        const origHHtml =
          resolved.originalHighlights.length > 0
            ? `<ul class="clean-list">${resolved.originalHighlights.map((h) => `<li>${escapeHtml(h)}</li>`).join('')}</ul>`
            : '';
        notesHtml = `<p class="release-lang-note">${escapeHtml(resolved.notice)}</p>
  <div class="release-original-body" lang="${escapeHtml(resolved.originalLang)}">
    ${origSHtml}
    ${origHHtml}
  </div>`;
      }

      return `<article class="release-entry" id="release-${escapeHtml(rel.tag)}">
  <div class="release-entry-head">
    <div class="release-entry-tag">
      <h2>${escapeHtml(rel.tag)}</h2>
      ${latestPill}
    </div>
    <span class="release-entry-date">${escapeHtml(ui.changelogReleasedLabel)}: ${escapeHtml(rel.publishedAt)}</span>
  </div>
  ${notesHtml}
  <div class="release-entry-meta tabular">
    ${rel.installerName ? `<span>${escapeHtml(ui.changelogInstallerLabel)}: <code>${escapeHtml(rel.installerName)}</code>${rel.installerSizeLabel ? ` (${escapeHtml(rel.installerSizeLabel)})` : ''}</span>` : ''}
    ${rel.installerSha256 ? `<span>${escapeHtml(ui.changelogShaLabel)}: <code>${escapeHtml(rel.installerSha256)}</code></span>` : ''}
  </div>
  <div class="demo-links">
    <a class="text-link" href="${escapeHtml(rel.releaseUrl)}" target="_blank" rel="noopener noreferrer" data-track="github_release_click">${escapeHtml(ui.changelogViewGithub)}</a>
  </div>
</article>`;
    })
    .join('');
}
