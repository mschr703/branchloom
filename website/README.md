# Branchloom Marketing Website

Build the static site from a full Branchloom checkout with Node 24 and the lockfile in `website/`. The demo shares renderer source with the desktop app. The build needs neither Electron nor a desktop dependency install.

## Features & Architecture

- **10 core routes × 8 languages (80 published static routes + `404.html`):**
  - English at root URLs (`/`, `/demo/`, `/multi-agent-orchestration/`, `/team-collaboration/`, `/integrations/codex/`, `/integrations/claude-code/`, `/download/`, `/docs/`, `/compare/`, `/changelog/`).
  - Localized routes under `/de/`, `/fr/`, `/zh-cn/`, `/es/`, `/ja/`, `/pt-br/`, `/ru/` with per-language `<html lang>`, canonical URLs, reciprocal `hreflang` alternates + `x-default`, static no-JS `<details>` language switcher, and per-language docs search indexes.
  - Shared dynamic route registry (`src/content/routes-registry.mjs`) drives the build, `sitemap.xml`, `hreflang`, and checks with no hardcoded route limit.
- **Interactive Browser Demo (`/demo/`):** The desktop BoardView and PlannerTableView run in the browser with the fictional Atlas Trail Guide project (`demo.css` and `demo.js` load only on `/demo/` routes), plus a complete `<noscript>` static walkthrough.
- **Searchable Documentation Hub (`/docs/`) & Localized Offline Exports:** Fast local full-text search per language (`docs.css` and `docs-search.js` load only on `/docs/` routes), verified troubleshooting entries, and standalone offline HTML snapshots for all 8 languages (`/docs/branchloom-docs-offline.html` plus `/<lang>/docs/branchloom-docs-offline.html`, all `noindex` and excluded from `sitemap.xml`) usable directly via `file://`.
- **Multilingual Release Changelog (`/changelog/`):** Verified snapshot of published Windows releases (`releases-snapshot.json`) paired with fingerprint-verified short summaries in all 8 languages (`changelog-translations.mjs`) and collapsible verbatim GitHub notes marked with their original HTML `lang`. Unmatched future releases automatically fall back to marked original notes without reusing outdated translations.
- **Deterministic SHA-256 Asset Hashing:** `build.mjs` emits content-hashed CSS, JS, self-hosted `.woff2` fonts (rewritten in CSS before hashing), and per-language search indexes (`*.<8-hex>.*`) suitable for `Cache-Control: public, max-age=31536000, immutable`.
- Mobile layouts can use 720-pixel WebP stills. Playback temporarily disables both poster sizes. The full-resolution Atlas screenshots and recordings remain available.
- The sitemap omits modification dates because the installer verification date does not track individual page edits.

## Output Directory Isolation

- **Production build (`npm run build`):** writes exclusively to `website/dist/` (requires valid HTTPS `SITE_URL`).
- **Local preview build (`npm run build:preview` / `npm run dev`):** writes exclusively to `website/dist-preview/` (`noindex, nofollow`, served by `preview.mjs` on `http://127.0.0.1:4173/`).
- **Automated checks (`npm run check` / `npm run check:browser`):** run exclusively in isolated temporary directories under `os.tmpdir()/branchloom-*` and never modify or delete an existing `website/dist/` production build.

## Commands

Run all commands inside `website/`:

```powershell
Set-Location website
npm ci
```

### Local preview (safe `noindex` build)

```powershell
npm run dev
```

This builds `dist-preview/` in preview mode (`<meta name="robots" content="noindex, nofollow">` and `robots.txt` set to `Disallow: /`) and starts a localhost-only preview server at `http://127.0.0.1:4173/`.

### Interactive sample

The site bundles the desktop board, filters, keyboard commands, drag handlers and planner through `scripts/browser-board.mjs`. Its restricted adapter keeps edits and board preferences in memory. Reset or reload to start over. The card editor, whiteboard, parallel runs and review use sample data. They have no access to the Electron bridge, Git, an agent CLI or a team server. Some desktop labels fall back to English where the site covers additional languages.

The bundle includes license notices for React, React DOM, Scheduler, Lucide and Octicons. Run `npm run check:browser` after changing desktop board components as well as after website changes.

### Optional automatic release notes

After validating a production build, run `node scripts/prepare-release-pages.mjs <new-private-directory>` outside the public document tree. On Linux, run the prepared `scripts/refresh-release-pages.mjs <absolute-state-directory>` with Node 24 from a single scheduled service. Only expose the eight generated HTML pages at their respective changelog URLs. Keep the tools, state, templates and previous generations private. Prepare a new set of templates on every site deployment.

The updater requests the public release list with a conditional GET. It accepts published stable version tags, escapes notes and uses a translation only while the notes fingerprint matches. It keeps the last good pages on errors. The badge stays with the verified installer. Continue reviewing the download, checksum, signing state and feature claims separately.

### Updating release metadata (`release.json`) & changelog (`releases-snapshot.json`)

All installer references across the website are read from `website/src/content/release.json`, and published Windows release history on `/changelog/` is read from `website/src/content/releases-snapshot.json` (offline builds work without live GitHub API calls).

```powershell
# Preview updates from GitHub Releases without modifying files
npm run sync:release:dry-run
npm run sync:changelog:dry-run

# Write verified updates
npm run sync:release -- --signing-state=unsigned   # or --signing-state=signed
npm run sync:changelog
```

`sync-release.mjs` enforces strict consistency across `tag_name`, exact installer filename (`Branchloom-Setup-<version>.exe`), download URL, and SHA-256 digest (accepting only the installer asset's `asset.digest` or an exact-filename-bound checksum line — never a generic fallback). On any ambiguity, API error, or mismatch, both sync scripts abort without touching existing JSON files.

**Manual verification checklist after every new release:**
1. **Authenticode signing status:** New releases default to `signingState: "unverified"` until explicitly confirmed with `--signing-state=signed` or `--signing-state=unsigned`.
2. **Source-ahead-of-installer notes (`sourceAheadBaselineTag` / `sourceAuditCommit`):** Confirm whether features previously ahead of the older installer have now shipped in the new Windows installer.
3. **Preview feature boundaries:** Verify whether Team workspaces, the internal TestFlight iPhone companion, or the Antigravity CLI adapter changed preview status.

### Production build & release verification

```powershell
$env:SITE_URL = "https://your-confirmed-domain"
npm run build
npm run check:release
# Or explicitly confirm the expected origin via CLI flag (conflicting SITE_URL vs --expected-origin fails immediately):
# node scripts/check-release-package.mjs --expected-origin="https://your-confirmed-domain"
```

Note: Running `npm run check:release` without `SITE_URL` or `--expected-origin` runs a structural check only and clearly reports that no target production domain was confirmed. Before deploying, always confirm the expected origin explicitly.

Optional `GPTBot` policy for `robots.txt`:
- Default: `GPTBot` is disallowed while `Googlebot`, `Bingbot`, and `OAI-SearchBot` are allowed.
- Set `$env:ALLOW_GPTBOT = "true"` before `npm run build` if you explicitly choose to allow `GPTBot`.

For deployments with an operator notice, set `SITE_NOTICE_FILE` to an approved static HTML file outside the repository during both build and release verification. Include `<meta name="robots" content="noindex, follow">`, use `{{styles}}` for the shared stylesheet URL, and omit scripts. Production builds add a localized footer link and copy the page to `/legal.html` outside the sitemap. Leave this variable unset for development checks.

### Verification & quality checks

```powershell
npm run check                  # Build isolation, rmSync guards, SHA-256/changelog sync, SITE_URL, i18n, hashes, IndexNow diff, release-pkg tests
npm run check:browser          # Headless Chrome interactive /demo/, /docs/ search, responsive overflow (all 8 langs), JS-off & offline file:// test
npm run check:browser -- --live  # Opt in after deployment. Checks SITE_URL against the release package before browsing the public site.
npm run check:release          # Verifies dist/ origin consistency, exact 80-URL sitemap set (no duplicates), offline exports & privacy
npm run check:impeccable       # Static regex scan (src + dist-preview, works without Chrome)
npm run check:impeccable:dom   # Browser DOM scan across all EN page types + localized samples (pass -- --all for all 80 routes)
npm run check:impeccable:all   # Runs both static regex scan and browser DOM scan
npm run indexnow:dry-run       # Domain-isolated content-hash diff preview (never submits/mutates baseline; --dry-run and --submit are mutually exclusive)
```

### Re-rendering social preview images

```powershell
npm run render:social
```

Regenerates `docs/assets/branchloom-social-preview.png` (1280×640) and `website/src/assets/og-image.png` (1200×630) from `branchloom-mark.svg`, self-hosted IBM Plex Sans, and `atlas-board.png` using local headless Chromium.

### Third-party notices & font license

Self-hosted `IBM Plex Sans` font files (`@fontsource-variable/ibm-plex-sans`) are licensed under the SIL Open Font License 1.1; `npm run build` and `npm run build:preview` automatically copy the full license text to `assets/fonts/OFL-1.1.txt`. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
