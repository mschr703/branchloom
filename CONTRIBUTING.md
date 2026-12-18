# Contributing to Branchloom

Branchloom welcomes bug reports, design feedback, documentation improvements, and pull requests. The current source is available under [PolyForm Noncommercial 1.0.0](LICENSE), which is not an OSI open-source license. Earlier MIT snapshots retain their original terms.

## Local development prerequisites (Windows 11)

- Windows 11 (64-bit), Node.js 24, and Git.
- Visual Studio C++ Build Tools if prebuilt native binaries for `better-sqlite3` or `node-pty` are unavailable on your machine.
- Install dependencies with `npm ci` and verify your environment with `npm run doctor`.

## Before opening a pull request

1. Open an issue for a substantial change so we can agree on its scope.
2. Keep changes focused and document the user flow and remaining limits.
3. Use code and assets that you have the right to contribute. Identify third-party material and its license in the pull request. Do not include API keys, private data, browser profiles, personal email addresses, or real user content.
4. For desktop app changes, run `npm run typecheck`, `npm test`, `npm run build`, `npm audit --audit-level=critical`, and `node scripts/check-public.mjs`. Explain any check you could not run.
5. For standalone marketing website changes (`website/`, when present), run `npm ci` and `npm run check` inside `website/` plus `node scripts/check-public.mjs` at the repository root.

## Reporting issues safely

- Use the structured [Bug Report](.github/ISSUE_TEMPLATE/bug_report.yml) or [Feature Request](.github/ISSUE_TEMPLATE/feature_request.yml) forms.
- Redact API keys, provider tokens, local usernames, and private logs before posting.
- For commercial licensing inquiries, read [docs/COMMERCIAL_LICENSING.md](docs/COMMERCIAL_LICENSING.md) first and avoid posting confidential business terms in public issues.

## Rights review before merge

The repository license governs contributions; it does not automatically grant the project a separate right to relicense submitted code. External pull requests therefore remain blocked from merge until the maintainer has verified the necessary rights from **every copyright holder** of the contribution. A checkbox in the pull request is not a signed contributor agreement.

Read [the rights-review process](docs/CONTRIBUTOR_RIGHTS.md) before submitting code. Do not post legal names, addresses, signatures, employment documents, or private agreements in a public pull request. The maintainer applies the `contribution-rights-verified` label only after recording the agreement outside this repository. The label is a review marker, not the agreement itself. New code or contributors added after verification require another review.

The project maintainer is exempt from the automated external-contribution gate; the maintainer's own rights still need to be kept in order. A pull request opened while the repository was MIT-licensed is assessed against the rights in force for that contribution, rather than assumed to be covered by a later agreement.
