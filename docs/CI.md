# CI and release checks

Branchloom uses three GitHub Actions workflows:

| Workflow | Trigger | Purpose |
| --- | --- | --- |
| `CI` | Every push and pull request | Required `verify` check. Documentation-only changes run changed-line and public-content checks. Code changes also run the audit, typecheck, build, affected Vitest tests on three parallel Windows shards, and a visible Board smoke. Mobile checks run when the mobile client, shared types, or root package manifests change. |
| `Full CI` | Manual **Run workflow** | The complete Vitest suite on two parallel Windows shards, team and Electron smokes, Windows installer, portable package, and package scans. Run this before a milestone or when a quick check leaves uncertainty. |
| `Windows release` | Version tag `v*` | Repeats full release verification, builds and checks the installer, then publishes it with update metadata. |

The fast check is a feedback gate, not a claim that every interaction passed. A change-scope job runs the diff and public-content checks first. For code changes, build/audit/mobile checks and three shards of Vitest tests related to changed files then run in parallel. A missing comparison commit falls back to the full test suite. A documentation-only change skips the npm and code jobs. The required `verify` job succeeds only after the scope check and every applicable parallel job succeed; it also fails if one was cancelled or unexpectedly skipped.

The first broad code push after the CI split selected 203 of 425 test files. Its single-job affected-test step took 21m10s and the full required check took 25m04s (25m08s for the workflow). The next broad push, `56bd9a4a`, selected 196 files across two 98-file shards; the required `verify` status passed and the workflow took 13m23s. The changed sets differ, so this is a measured workflow comparison rather than a controlled benchmark. The original two-shard split used one extra Windows test runner plus a short final aggregator; the next three-shard configuration uses two extra test runners.

The next fast-CI configuration uses three shards with the same one Vitest worker per shard and the same required `verify` aggregator. Local shard enumeration assigned 427 full test files as 143/142/142 and the preceding 190-file changed set as 64/63/63 without overlap. This is a configuration check, not a measured CI speedup; inspect the first real run before claiming a time saving.

The public guard reads staged Git blobs in bounded `git cat-file --batch` groups while retaining the reachable-history scan. On the same clean `56bd9a4a` index, its old per-file `git show` path took 325.75 seconds and the batched path took 30.78 seconds. Both produced the exact same success output for 1,195 tracked files and 13,053 reachable objects; six synthetic allowed/forbidden cases had identical exit codes and byte-for-byte output. The new path also checks for an index change during a successful scan and rejects an overlarge staged blob instead of silently omitting it. This measures the public guard only, not the whole CI workflow.

On `c84c9c66`, the public scan took 6.89 seconds in the GitHub scope job and the full fast workflow passed in 12m56s, selecting 190 of 427 test files. The preceding broad run took 13m23s with 196 files; these are different changes, so the 27-second difference is not a controlled performance result. The public scan timing is a direct remote observation.

For code changes outside `mobile/`, shared types and the root package manifests, the fast check also skips installing iPhone dependencies. The mobile install and its audit, lint, typecheck and bundle checks run together when any of those inputs change. On the first code run after the CI split, the unconditional mobile install took 28 seconds despite all mobile checks being skipped; this condition removes that work without changing the mobile gate.

In `Full CI`, the two Vitest shards and the Electron verification run on separate Windows runners. The portable package waits for both test shards and the verification job; the installer keeps its separate package checks. On `c84c9c66`, both complete shards (427 files, 1,895 passing tests), the installer and the team workspace smoke passed. The verification job failed later in the Whiteboard pointer smoke, so Portable was skipped and there is no green end-to-end Full CI timing yet.

To run the full workflow without publishing a release, open **Actions → Full CI → Run workflow** on `main`, or use:

```powershell
gh workflow run full-ci.yml --repo mschr703/branchloom --ref main
```

Before a public push, contributors still review the diff and run the relevant local tests, typecheck, build, audit, and public scan as described in `AGENTS.md`. A passing fast check does not replace that local review or the full release gate.
