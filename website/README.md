# Branchloom Marketing Website

Standalone static site for Branchloom (`website/`), completely independent from the Electron desktop app build and dependencies.

## Output Directory Isolation

- **Production build (`npm run build`):** writes exclusively to `website/dist/` (requires valid HTTPS `SITE_URL`).
- **Local preview build (`npm run build:preview` / `npm run dev`):** writes exclusively to `website/dist-preview/` (`noindex, nofollow`, served by `preview.mjs` on `http://127.0.0.1:4173/`).
- **Automated checks (`npm run check`):** run exclusively in isolated temporary directories under `os.tmpdir()/branchloom-*` and never modify or delete an existing `website/dist/` production build.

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

### Updating release metadata (`release.json`)

All installer references across the website (version tag, published date, installer filename, download URL, byte size, SHA-256 checksum, signing status, and release notes URL) are read from one file: `website/src/content/release.json`.

After publishing a new Windows release on GitHub, refresh `release.json` explicitly before building:

```powershell
# Preview the update from GitHub Releases without modifying files
npm run sync:release:dry-run

# Write the verified release snapshot to src/content/release.json
npm run sync:release

# If Authenticode signing status is verified for the new release, pass it explicitly:
npm run sync:release -- --signing-state=signed
# or
npm run sync:release -- --signing-state=unsigned
```

`sync-release.mjs` is opt-in and never runs during offline builds or CI checks. It enforces strict consistency across `tag_name`, exact installer filename (`Branchloom-Setup-<version>.exe`), download URL, and SHA-256 digest (accepting only the installer asset's `asset.digest` or an exact-filename-bound checksum line — never a generic fallback that could match `Portable.zip`). On any ambiguity or mismatch, it aborts without touching `release.json`.

**Manual verification checklist after every new release:**
1. **Authenticode signing status:** New releases default to `signingState: "unverified"` until explicitly confirmed with `--signing-state=signed` or `--signing-state=unsigned`. Never ship an unverified signing label without checking the built installer.
2. **Source-ahead-of-installer notes (`sourceAheadBaselineTag` / `sourceAuditCommit`):** Confirm whether features previously ahead of the older installer (such as desktop Atlas recordings, 5-language UI localization, or unified team access updates) have now shipped in the new Windows installer, and update `sourceAheadBaselineTag`, `sourceAuditCommit`, and inline labels in `src/content/pages.mjs` and `src/content/llms-content.mjs`.
3. **Preview feature boundaries:** Verify whether Team workspaces, the internal TestFlight iPhone companion, or the Antigravity CLI adapter changed preview status.

### Production build (requires canonical `SITE_URL`)

Production builds refuse to run without an explicit root-level public HTTPS `SITE_URL` and reject IPv4/IPv6 literals, loopback hosts, reserved TLDs, placeholder domains, credentials, non-default ports, subpaths, queries, and fragments:

```powershell
$env:SITE_URL = "https://your-confirmed-domain"
npm run build
```

Optional `GPTBot` policy for `robots.txt`:
- Default: `GPTBot` is disallowed while `Googlebot`, `Bingbot`, and `OAI-SearchBot` are allowed.
- Set `$env:ALLOW_GPTBOT = "true"` before `npm run build` if you explicitly choose to allow `GPTBot`.

### Verification & quality checks

```powershell
npm run check
npm run check:impeccable       # Static regex scan (source + dist-preview, works without Chrome)
npm run check:impeccable:dom   # Full browser DOM scan across all 8 routes (requires Chrome/Playwright)
npm run check:impeccable:all   # Runs both static regex scan and full 8-route DOM scan
```

- `npm run check` validates build isolation (`dist/` untouched), `rmSync` proof-of-ownership and symlink/junction guards (refusing recursive deletion of pre-existing non-empty `branchloom-*` temp dirs without `.branchloom-temp-build-marker`), `release.json` schema and strict SHA-256 positive/negative sync regressions (including same-line duplicate-hash ambiguity), comprehensive `SITE_URL` validation, distinct click-tracking hooks (`download_page_click`, `installer_download_click`, `github_release_click`, `github_repository_click`), HTML without JavaScript, status codes (`200`, canonical `301` trailing-slash redirects, and real `404`), internal links, WebP/PNG/GIF assets, `OFL-1.1.txt`, unique titles/descriptions, heading hierarchy, canonicals, Open Graph tags, 2026-compliant JSON-LD (verifying `WebSite`, `SoftwareApplication`, `BreadcrumbList` parity, zero `FAQPage` rich-result schema, and zero fabricated ratings/prices), `sitemap.xml`, `robots.txt`, `llms.txt`, IndexNow dry-run validation, no inline CSS/JS, and anti-slop rules.
- `npm run check:impeccable` (static regex check) builds `dist-preview/` and runs `impeccable detect src dist-preview` without touching production `dist/`. Because static mode only runs regex checks, use `npm run check:impeccable:dom` for the full browser DOM audit across all 8 public routes.
- `npm run indexnow:dry-run` previews the IndexNow payload for a production `dist/sitemap.xml` without submitting anything (pass `--submit` with `INDEXNOW_KEY` only after deploying to your live domain).

### Re-rendering social preview images

```powershell
npm run render:social
```

Regenerates `docs/assets/branchloom-social-preview.png` (1280×640) and `website/src/assets/og-image.png` (1200×630) from `branchloom-mark.svg`, self-hosted IBM Plex Sans, and `atlas-board.png` using local headless Chromium.

### Third-party notices & font license

Self-hosted `IBM Plex Sans` font files (`@fontsource-variable/ibm-plex-sans`) are licensed under the SIL Open Font License 1.1; `npm run build` and `npm run build:preview` automatically copy the full license text to `assets/fonts/OFL-1.1.txt`. See [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md).
