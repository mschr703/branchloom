# Hosted team workspaces · implementation boundary

The product direction is a local-first team workspace with an optional paid hosted service. People should be able to collaborate using their own computers on a local network without buying Branchloom hosting. A managed Branchloom VPS would keep the shared workspace reachable from anywhere even when members' laptops are off. Members may bring their own authorized agents; a separately provisioned server worker is optional. This document is a build plan, not an offer or a claim that billing or a remote team service is live. The current desktop preview is described in [TEAM_SYNC.md](TEAM_SYNC.md) and [TEAM_TAILNET_PREVIEW.md](TEAM_TAILNET_PREVIEW.md).

## Deployment modes

| Mode | Coordinator | Current state |
| --- | --- | --- |
| One computer | This desktop app, bound to `127.0.0.1` | Implemented for local testing. It stops when the host app stops. |
| Own local network | One member's computer is the coordinator; other authorized devices connect through an approved private route | The peer preview supports an explicit Tailscale listener and an advanced, separately configured [LAN HTTPS proxy](TEAM_LAN_HTTPS.md). Plain LAN HTTP is refused; one-click pairing and a two-device acceptance test remain open. The host must remain online. |
| Managed team | Separate Branchloom service on the operator's VPS behind HTTPS | A synthetic single-workspace pilot is running. Paid access, full recovery, physical two-device acceptance and server workers are not implemented. Agent execution still needs an online authorized worker. |
| Customer-hosted team | Customer's own VPS/server behind HTTPS | Requested earlier; licensing and support terms remain a product decision. |

The hosted source launcher now runs a separate loopback-only coordinator with private SQLite data, distinct member accounts, invitation and revocation, and a bootstrap Owner credential. A synthetic VPS workspace is reachable through a trusted HTTPS proxy; source-client HTTPS authentication, invitation, write and revocation were exercised. An offline bundle can recover its one bootstrap project, SQLite database and Owner credential after a service stop. This is a limited test deployment, not an accepted team service: physical two-device collaboration, broader data recovery, entitlements, billing, credential recovery and a server worker remain open. The local coordinator entry point below is separate and must not be exposed directly. `teamCoordinatorTransport` classifies saved connections from their URLs so a remote HTTPS connection cannot start or mutate a local coordinator.

Hosted startup checks that `owner-bootstrap.secret` is a private regular file and still authenticates an active hosted Owner before opening the listener. If the file is lost, altered or unsafe, startup fails; restore a verified offline bundle before restarting. A desktop copy of the credential does not repair the missing server file. Credential rotation and a safe recovery path without a full bundle remain open.

## Possible revenue, in build order

1. **Managed workspace subscription:** charge for the always-on coordinator, synchronized project data, invitations, storage, backups and operational support. Keep local personal collaboration usable without this service. Decide actual seat and viewer rules after measuring hosting costs and team behavior.
2. **Optional managed agent worker:** charge separately for server compute and storage consumed by jobs. Model/provider charges remain explicit and separate; existing personal CLI sessions must not be copied to a server or assumed valid there. Teams can continue using agents on their own devices.
3. **Organization controls:** later offer SSO, audit export, retention policies, managed backups and administrative controls for teams that need them. These controls belong on an authenticated service with a verifiable audit trail.
4. **Customer-hosted support:** offer managed updates, setup and support for a customer's own VPS. The product and commercial license terms require a separate decision before this is advertised.
5. **Visual QA capacity:** if browser replay, screenshot storage or review automation become costly at scale, price hosted capacity separately while preserving local review and basic planning. Usage and limits must be measurable and visible.

The first offer should stay simple: local use, an optional hosted team workspace, and separately metered hosted workers. No price, seat count, billing provider, trial or feature gate has been chosen. This list proposes business options; none is implemented. The current PolyForm Noncommercial terms and any future business-use offer need an explicit product decision before promising free commercial self-hosting.

## Local service bootstrap (source preview)

The source checkout can start the existing coordinator in a separate Node process with a fresh SQLite file:

```text
npm run team:coordinator:local -- --data-dir <absolute-private-directory>
```

It prints an ephemeral `127.0.0.1` address. On Linux, startup restricts the data directory to `0700`, existing SQLite files to `0600`, and holds a `077` process umask until shutdown so new WAL/SHM files stay private. Windows file access depends on its ACLs and is not covered by that POSIX mode check. `GET /v1/health` checks that the SQLite team schema was installed; it does not certify database integrity or external availability. The process closes the listener and database on SIGINT/SIGTERM. It has no desktop agent launcher; Manager CLI requests fail rather than running a model on the server. This **local** entry point is a migration and restart test bed. It loads the desktop `StudioStore` and its full schema, and does not provide the hosted account/bootstrap path. Do not expose this listener or place it behind a public proxy.

### SQLite recovery preview

For this source preview, the maintenance command backs up the coordinator's `team.sqlite` with SQLite's online backup API. It includes committed WAL data without copying a live `-wal` file. Run it as the same operating-system user that owns the coordinator data, with **absolute paths outside any Git checkout**. The data and backup directories must be private (`0700` on Linux), and the database and backup file must be private (`0600` on Linux):

```text
npm run team:coordinator:maintenance -- backup --data-dir <private-data-directory> --out-dir <private-backup-directory>
npm run team:coordinator:maintenance -- verify --file <created-backup.sqlite>
```

The command prints only the backup path, byte count and SHA-256 digest; no database rows or credentials. Copy the file to separately protected storage and compare the digest after transfer. `verify` checks SQLite integrity, foreign keys and required team tables; it is not a tamper-proof signature.

For recovery, **stop the coordinator first**, create a separate private parent directory for the restored instance, and restore into a child directory that does not exist yet:

```text
npm run team:coordinator:maintenance -- restore --file <verified-backup.sqlite> --target-dir <private-parent/new-instance>
```

The restore checks the source, copies and checks the new file, and refuses an existing target. Change the service's data-directory setting to the new instance only after a separate health and workspace check. Keep the old directory untouched until that check succeeds; never point the running service at a partially restored directory. This is a **database-only** recovery path. The bootstrap project path stored in SQLite still points to the original data directory after restore. The project directory, owner bootstrap credential, member-result quarantine bundles, files referenced by card attachments, and any future external file storage are not included. Health and database integrity can therefore pass while the restored workspace is incomplete. Do not switch a production service to this restore without a separate project/file recovery and path migration. Windows ACLs, offsite encryption and scheduled retention need separate acceptance.

### Offline hosted bundle preview

For the current **single bootstrap project** there is a separate, restricted offline bundle command. First stop the hosted coordinator with the service manager and confirm it is inactive. The hosted startup script and this command use the same Linux `flock` file; the backup refuses to run while the new hosted launcher holds the lock. The lock is released by the kernel on exit or crash. Older deployments that do not use this launcher must be stopped manually before the command. Do not remove the lock file as a way to bypass a live service.

```text
npm run team:coordinator:maintenance -- full-backup --data-dir <private-data-directory> --out-dir <private-backup-parent>
npm run team:coordinator:maintenance -- full-verify --bundle-dir <created-bundle-directory>
npm run team:coordinator:maintenance -- full-restore --bundle-dir <created-bundle-directory> --target-dir <private-parent/new-instance>
```

The bundle includes the SQLite snapshot, the private owner bootstrap credential and the `project` tree. It rejects symlinks, special files, unknown top-level data, multiple projects, known external attachment/worktree/session records, overlapping source/target paths, more than 10,000 project entries or more than 1 GiB of project files. Restore refuses an existing destination, verifies every file, and changes the single stored project path to the restored directory. The source remains untouched. The bundle contains live credentials and project contents: keep it private and encrypt it before copying it off the host. The `hashScope` field distinguishes the source manifest hash from the restored database hash after path relocation. SHA-256 values detect accidental changes; they are not signatures. Test an actual restored service before switching its systemd data directory. When running the lock-aware launcher through systemd, use `KillMode=mixed` so the wrapper forwards one graceful termination signal to its child; verify stop and restart on the host.

This is not yet a general production backup. It does not cover future external storage, quarantine bundles, unknown path-bearing records, key rotation, offsite encryption, scheduled retention or a live multi-project workspace. A Linux service stop, `flock` contention, crash recovery and the restored app must be checked on the actual VPS before this preview can be used there.

## Service split

1. Extract the coordinator from Electron into a separately runnable service with its own durable database, migrations, health checks, backup and restore, and structured operational logs. Keep its HTTP listener on loopback or a private interface; a configured reverse proxy terminates HTTPS. The current `TeamCoordinatorHttp` must **not** be exposed directly to the public internet.
2. Move canonical team workspaces, memberships, project boards, accepted plans, revisioned commands, event cursors, and collaborative documents to that service. The desktop app remains a client and optional agent worker. A locally opened project is not automatically uploaded; migration needs a preview of data and an explicit choice.
3. Authenticate each person as a distinct account. Invitations are scoped, expiring, single-use and revocable. Member identity is separate from team and project roles. Every read and write rechecks the workspace, project, member and capability on the server. A display name or AI response never grants access.
4. Keep personal CLI credentials on each member's worker. A future server worker uses team-owned model credentials stored on the server with separate access controls. The coordinator dispatches authorized jobs; it does not infer permission from chat text.

## Paid entitlement boundary

The managed service, not the desktop UI, will be authoritative for team entitlements. The intended contract is a server-side workspace entitlement with plan identifier, enabled capabilities, seat limit, billing state and effective period. A verified billing event updates that record idempotently; requests that create members, start paid workers or use paid collaboration check the current entitlement in the same service that enforces member permissions. Clients receive a typed capability/status response for display and a recovery action. A UI flag alone cannot grant a paid capability.

No payment provider, price, trial length, grace period, or seat policy is selected yet. There is no checkout, subscription enforcement or paywall in the current app. Local collaboration is not intended to depend on a managed-hosting entitlement; any future commercial-use license is a separate policy decision. Source code and saved credentials must never be bundled into a billing event.

## First hosted acceptance path

1. Start the standalone coordinator on a VPS behind HTTPS with a fresh database, then create one workspace and invite two distinct accounts. Verify one shared canonical project on two computers.
2. Edit the same card draft concurrently, disconnect one client, reconnect, and confirm both accepted edits survive a service restart. Presence expires when a client disappears.
3. Move a card through a revisioned command. A stale revision returns a visible conflict; a repeated mutation ID does not duplicate an agent run.
4. Turn the owner's laptop off. The second member can still view, plan and edit. A worker job runs only when a permitted worker is online or an explicitly configured server worker is available.
5. Revoke a member and verify current streams, saved credentials, reconnects and write attempts lose access. Exercise expired and insufficient entitlements separately from project permission failures.
6. Test backups, restore, database migration, TLS failure, outage and reconnect without losing accepted commands or replaying one twice.

Related plan: [TEAM_SYNC.md](TEAM_SYNC.md). The collaborative idea-to-plan workflow needs the joint product discussion requested by the user before its detailed interaction is fixed.
