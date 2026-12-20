(() => {
  const root = document.querySelector('[data-docs-search-root]');
  const configEl = document.getElementById('docs-search-config');
  if (!root || !configEl) return;

  let config;
  try {
    config = JSON.parse(configEl.textContent || '{}');
  } catch {
    return;
  }

  const UI = config.ui || {};
  const indexUrl = config.indexUrl;
  if (!indexUrl) return;

  const input = root.querySelector('[data-docs-search-input]');
  const clearBtn = root.querySelector('[data-docs-search-clear]');
  const statusEl = root.querySelector('[data-docs-search-status]');
  const listEl = root.querySelector('[data-docs-search-results]');
  const emptyEl = root.querySelector('[data-docs-search-empty]');
  if (!input || !statusEl || !listEl || !emptyEl) return;

  let indexPromise = null;
  let searchRevision = 0;
  let activeIdx = -1;
  let currentMatches = [];

  let indexLoadFailed = false;
  function loadIndex() {
    if (!indexPromise) {
      indexLoadFailed = false;
      indexPromise = fetch(indexUrl, { credentials: 'same-origin' })
        .then((res) => {
          if (!res.ok) throw new Error(`HTTP ${res.status}`);
          return res.json();
        })
        .catch(() => {
          indexLoadFailed = true;
          indexPromise = null;
          return null;
        });
    }
    return indexPromise;
  }

  function appendHighlighted(container, text, tokens) {
    if (!tokens.length) {
      container.appendChild(document.createTextNode(text));
      return;
    }
    const lower = text.toLowerCase();
    let cursor = 0;
    while (cursor < text.length) {
      let bestPos = -1;
      let bestLen = 0;
      for (const tok of tokens) {
        const idx = lower.indexOf(tok, cursor);
        if (idx !== -1 && (bestPos === -1 || idx < bestPos)) {
          bestPos = idx;
          bestLen = tok.length;
        }
      }
      if (bestPos === -1) {
        container.appendChild(document.createTextNode(text.slice(cursor)));
        break;
      }
      if (bestPos > cursor) {
        container.appendChild(document.createTextNode(text.slice(cursor, bestPos)));
      }
      const mark = document.createElement('mark');
      mark.textContent = text.slice(bestPos, bestPos + bestLen);
      container.appendChild(mark);
      cursor = bestPos + bestLen;
    }
  }

  function scoreItem(item, tokens) {
    const titleL = (item.title || '').toLowerCase();
    const catL = (item.category || '').toLowerCase();
    const bodyL = (item.keywords || '').toLowerCase();
    let score = 0;
    for (const tok of tokens) {
      if (titleL.includes(tok)) score += 6;
      else if (catL.includes(tok)) score += 3;
      else if (bodyL.includes(tok)) score += 1;
      else return 0; // require all tokens to match for crisp precision
    }
    return score;
  }

  function renderEmptySuggestions(query) {
    emptyEl.textContent = '';
    const p = document.createElement('p');
    p.className = 'docs-search-hint';
    p.textContent = (UI.noResults || 'No matches for "{query}".').replace('{query}', query);
    emptyEl.appendChild(p);

    const wrap = document.createElement('div');
    wrap.className = 'docs-suggestions';
    for (const term of UI.suggestions || []) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'docs-suggestion-btn';
      btn.textContent = term;
      btn.addEventListener('click', () => {
        input.value = term;
        runSearch(term);
        input.focus();
      });
      wrap.appendChild(btn);
    }
    emptyEl.appendChild(wrap);
  }

  function syncActiveHighlight() {
    const links = listEl.querySelectorAll('.docs-search-result-link');
    links.forEach((a, idx) => {
      a.classList.toggle('is-active', idx === activeIdx);
      if (idx === activeIdx) {
        a.setAttribute('aria-current', 'true');
        a.scrollIntoView({ block: 'nearest' });
        statusEl.textContent = currentMatches[idx].title;
      } else {
        a.removeAttribute('aria-current');
      }
    });
  }

  async function runSearch(rawQuery) {
    const revision = ++searchRevision;
    const q = rawQuery.trim();
    listEl.textContent = '';
    emptyEl.textContent = '';
    activeIdx = -1;
    currentMatches = [];

    if (!q) {
      statusEl.textContent = '';
      if (clearBtn) clearBtn.hidden = true;
      return;
    }
    if (clearBtn) clearBtn.hidden = false;

    const tokens = q.toLowerCase().split(/\s+/).filter(Boolean).slice(0, 6);
    const docs = await loadIndex();
    // Keystrokes and resets can share an in-flight index download.
    if (revision !== searchRevision) return;
    if (!Array.isArray(docs) || indexLoadFailed) {
      statusEl.textContent =
        UI.loadError || 'Could not load the local search index. Use the topic links on this page instead.';
      return;
    }
    const scored = docs
      .map((item) => ({ item, score: scoreItem(item, tokens) }))
      .filter((x) => x.score > 0)
      .sort((a, b) => b.score - a.score)
      .slice(0, 8);

    currentMatches = scored.map((x) => x.item);
    statusEl.textContent = (UI.resultsCount || '{count} matching sections').replace(
      '{count}',
      String(currentMatches.length),
    );

    if (currentMatches.length === 0) {
      renderEmptySuggestions(q);
      return;
    }

    currentMatches.forEach((item, idx) => {
      const li = document.createElement('li');
      const a = document.createElement('a');
      a.className = 'docs-search-result-link';
      a.href = item.href;
      a.setAttribute('data-result-idx', String(idx));
      if (item.external) {
        a.target = '_blank';
        a.rel = 'noopener noreferrer';
      }

      const meta = document.createElement('span');
      meta.className = 'docs-search-result-meta';
      meta.textContent = item.category;

      const title = document.createElement('span');
      title.className = 'docs-search-result-title';
      appendHighlighted(title, item.title, tokens);

      const snippet = document.createElement('span');
      snippet.className = 'docs-search-result-snippet';
      const trimmed = (item.snippet || '').length > 170 ? `${item.snippet.slice(0, 167)}…` : item.snippet || '';
      appendHighlighted(snippet, trimmed, tokens);

      a.appendChild(meta);
      a.appendChild(title);
      a.appendChild(snippet);
      li.appendChild(a);
      listEl.appendChild(li);
    });
  }

  input.addEventListener('input', () => {
    runSearch(input.value);
  });

  input.addEventListener('keydown', (e) => {
    if (e.isComposing) return;
    if (e.key === 'Escape') {
      input.value = '';
      runSearch('');
      return;
    }
    if (!currentMatches.length) return;
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      activeIdx = (activeIdx + 1) % currentMatches.length;
      syncActiveHighlight();
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      activeIdx = (activeIdx - 1 + currentMatches.length) % currentMatches.length;
      syncActiveHighlight();
    } else if (e.key === 'Enter' && activeIdx >= 0) {
      e.preventDefault();
      const target = listEl.querySelector(`[data-result-idx="${activeIdx}"]`);
      if (target) target.click();
    }
  });

  if (clearBtn) {
    clearBtn.hidden = true;
    clearBtn.addEventListener('click', () => {
      input.value = '';
      runSearch('');
      input.focus();
    });
  }

  // Global "/" shortcut when not typing in another field
  document.addEventListener('keydown', (e) => {
    if (e.isComposing || e.key !== '/' || e.ctrlKey || e.metaKey || e.altKey) return;
    const tag = document.activeElement?.tagName;
    if (tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT') return;
    e.preventDefault();
    input.focus();
  });
})();
