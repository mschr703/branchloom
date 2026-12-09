# CI and release checks

Branchloom uses three GitHub Actions workflows:

| Workflow | Trigger | Purpose |
| --- | --- | --- |
| `CI` | Every push and pull request | Required `verify` check. Documentation-only changes run changed-line and public-content checks. Code changes also run the audit, typecheck, build, affected Vitest tests, and a visible Board smoke. Mobile checks run when the mobile client, shared types, or root package manifests change. |
| `Full CI` | Manual **Run workflow** | The complete Vitest suite, team and Electron smokes, Windows installer, portable package, and package scans. Run this before a milestone or when a quick check leaves uncertainty. |
| `Windows release` | Version tag `v*` | Repeats full release verification, builds and checks the installer, then publishes it with update metadata. |

The fast check is a feedback gate, not a claim that every interaction passed. Vitest selects tests related to changed files; a missing comparison commit falls back to the full test suite. A documentation-only change does not install dependencies or build Windows packages. The `verify` job remains present because branch protection requires it.

To run the full workflow without publishing a release, open **Actions → Full CI → Run workflow** on `main`, or use:

```powershell
gh workflow run full-ci.yml --repo mschr703/branchloom --ref main
```

Before a public push, contributors still review the diff and run the relevant local tests, typecheck, build, audit, and public scan as described in `AGENTS.md`. A passing fast check does not replace that local review or the full release gate.
