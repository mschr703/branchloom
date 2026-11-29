# Team synchronization design

This is the implementation direction for the first real team release. It describes intended behavior, not a shipped service. The [current guest board](TEAM_BOARD.md) remains a short-lived view hosted by one running desktop app.

The VPS-hosted direction and the boundary between the current loopback preview and a future managed service are detailed in [TEAM_HOSTING.md](TEAM_HOSTING.md).

The [local two-client preview](TEAM_LOCAL_PREVIEW.md) has concrete startup steps and limits. Its S03e foundation, live presence, and revisioned card controls are in `main`.

The S03e foundation exercises a local, authenticated coordinator and a first shared card draft with Yjs updates. S03f added an authenticated server event stream for open-member presence and draft notifications; a five-second client poll remains as a fallback. This is local live editing, not a production remote service. The coordinator reuses its saved loopback port after restart. The accepted board card remains separate from the draft. Incremental **card-draft** updates are encrypted on the client before each send and replayed with their original mutation ID after a failed response or restart. This has a bounded queue; when full or when OS encryption is unavailable, saving fails visibly. The server remains authoritative about project rights. S03g adds a narrower, explicit owner/admin acceptance command for one Whiteboard task or step box; AI agreement alone never promotes a draft. Ordinary members still need the S03h request and admin approval flow.

### S03g shared Whiteboard source preview

The hosted owner and joined members view the same persisted boxes and connectors. Each has a stable ID and object revision. Authenticated `edit_draft` mutations create **draft** objects; updates and deletion require the current object revision. Separate objects may be changed independently, while simultaneous changes to the same object return a visible conflict. This Whiteboard layer does **not** merge text or geometry with Yjs. Existing local Whiteboard objects migrate as **accepted** and are read-only through the team draft API. Draft objects are excluded from automatic card-agent and workflow-planner Whiteboard context. Explicit selection discussion identifies their draft status.

An owner or project admin with `accept_plan` can preview an unlinked draft **card** or **step** box against a destination Board column. A second confirmation rechecks the source revision and exact preview token in one transaction, creates one card, and links and marks the box accepted. A repeated mutation ID returns the same card. A changed box, another promotion, or a removed target column invalidates the preview. A running queue blocks promotion; confirmation does not start an agent. Notes, free text, edges, and free lines cannot be promoted this way. Ordinary members, even with a separate capability grant, cannot directly use this initial admin command. Their request and admin approval workflow remains S03h.

SSE sends revision and transient selection signals from authenticated, currently authorized streams. Clients reload confirmed state after a revision or reconnect. Selection expires after 15 seconds and is not a durable edit. Confirmed mutations survive coordinator restart, but unconfirmed Whiteboard changes have **no durable offline outbox** and require a deliberate retry with the same mutation ID. The team snapshot is bounded to 500 boxes, 1,000 connectors, and 2 MiB; selection is bounded to 20 box IDs per client and 100 live records. The separate local free-line layer and full local drawing toolset are not synchronized. A real two-device network test and installed-package verification remain open. The source tests use two distinct HTTP credentials on one machine.

## The first useful team session

1. An owner creates a team workspace and a project, then invites a colleague. The workspace owns the project; the colleague has a team role and any narrower project rights.
2. Both open the same card. They see each other's presence and text edits as they happen. In the S03g source preview, both can also open the same Whiteboard area and edit different draft objects without replacing the entire board. A concurrent edit to the same Whiteboard object returns a revision conflict; the card draft's Yjs text has a different merge behavior.
3. The dashboard answers **What needs my decision now?** It links to the exact card, diagram area, question, or review. A shared AI conversation may draft an answer or plan, but only an authorized member can apply the proposal.
4. The second member can keep planning when the owner's laptop is off if the workspace coordinator runs on a self-hosted server or a future managed service. A laptop-hosted workspace is available only while that laptop is online.

This release focuses on collaborative planning and the dashboard. A permanent server agent worker is a later step. Agent workers can initially run on members' laptops; no personal CLI credential is copied to the coordinator.

## One project, several views

The card has one stable project identity. Kanban, Whiteboard, Decision Inbox, and chat references point to it; they do not each create a second card record. A Whiteboard sketch can also contain free notes and connectors that are not tasks. Promoting a draft element to a task is an explicit, reviewable action with a stable link back to the sketch.

The board column and card status are authoritative business state. A visual edit to a diagram or free text cannot silently move a card, start an agent, approve a plan, or merge code.

## Drafts, team roles, and approvals

Several members may edit the same draft. AI feedback can revise that draft and point out ambiguity; agreeing with the AI does not make the draft an accepted team plan. Promotion creates or changes authoritative cards, dependencies, or approved diagram elements only through a separate, revisioned command. The proposal shows exactly what will change, who requested it, and any conflicting edits made since it was prepared. Members who are viewing the same area see a pending proposal, not a silent board mutation.

Team role, project access, and project approval mode are separate. A developer may edit assigned work and participate in drafts without gaining the right to accept a plan, start a broadly privileged agent, or integrate code. A project can grant selected members more authority explicitly. A `full access` mode is an owner-controlled project policy with a visible scope and audit trail, not a property inferred from a chat reply or a model decision. The user chose that project admins may accept a discussed draft directly; normal members submit it for confirmation by a project admin. S03g implements only the narrow direct owner/admin Whiteboard-box promotion described above. The pending request, shared AI discussion and general plan approval remain S03h. Promotion rechecks the current revision so a stale preview cannot overwrite later team work; draft editing or AI agreement alone never means approval.

The first implementation should represent these as named capabilities rather than assuming every `editor` can do every project action: read, edit draft, propose plan, accept plan, manage task, start agent, share result, review, integrate, and manage members. Some capabilities can be granted per project, subject to the owner’s policy. A permission change is itself a revisioned owner action and must take effect for existing sessions and reconnecting clients.

The current local team preview uses these conservative role presets; this is not a remote team release or final permission policy:

| Role | Inherited project abilities | Additional rights |
| --- | --- | --- |
| Owner | All current capabilities | Controls workspace and explicit grants. |
| Admin | Read, manage task metadata, edit drafts, propose and accept plans, start an agent, share a member result | Integration and member management are not inherited. |
| Member (`editor` in the draft schema) | Read, edit drafts, propose a plan | Must submit a plan for admin acceptance. |
| Developer | Read and edit drafts | Owner can grant a project capability, such as agent start, explicitly. |
| Viewer | Read | Source sharing cannot be granted to a viewer; other project grants follow the owner-controlled policy. |

The card-priority and column-move commands require `manage_task`; a move into an auto-start column also requires `start_agent` and an available host worker. The move records one launch intent under its mutation ID, so a repeated request does not create a second session. A dispatch that became uncertain during a crash is not replayed automatically. The older local-only `edit` capability still exists for compatibility and must be audited before any generic write endpoint is exposed to teammates. The local Team setup exposes owner-controlled project access overrides and separate two-click grants for `manage_task`, `start_agent` and the independent `share_result` right. They are not substitutes for a reviewed approval request.

## Proposed service boundary

- A coordinator owns workspace membership, project ACLs, canonical task IDs, business revisions, the event feed, and persistent collaboration documents. Its protocol is the same whether it runs on a laptop, a user-provided VPS/homelab server, or a later managed service.
- The desktop app is a client and an optional agent worker. A worker advertises capabilities and receives only project-scoped jobs that the coordinator has authorized. A server worker, if enabled later, uses its own team model credentials.
- Live text and diagram drafts need concurrent editing. Yjs is a candidate for this document layer; Hocuspocus offers authentication and storage hooks. Persist the Yjs binary document, not a JSON reconstruction of it. Presence/cursors are transient and must not be mistaken for durable edits. The exact editor binding and server package are subject to a small integration spike and license review before adoption. [Yjs license](https://github.com/yjs/yjs/blob/main/LICENSE) · [Hocuspocus authentication](https://tiptap.dev/docs/hocuspocus/guides/authentication) · [persistence guidance](https://tiptap.dev/docs/hocuspocus/guides/persistence) · [awareness protocol](https://docs.yjs.dev/api/about-awareness).
- Business actions use a separate command API: `workspaceId`, `projectId`, actor identity, required capability, client mutation ID, and expected revision. The server checks rights and current revision in one transaction. It returns the accepted event or a conflict with the current source. Duplicate mutation IDs return the original result. Agent start, status move, rights change, integration, and push never travel as free-form document edits.

## Access, recovery, and migration

Connections require an authenticated member and document-specific read/write rights. The service must recheck authorization at the update boundary and disconnect revoked clients. A display name alone is not an identity. The current guest bearer links are unsuitable as team credentials and will not be silently upgraded.

After a disconnect, the client first recovers durable document updates and the event cursor, then resends still-unconfirmed business commands with their original mutation IDs. A stale expected revision returns a visible choice to rebase, discard, or ask the team; it never overwrites another member's work. Presence expires separately. Server restart must preserve documents and accepted command results.

Existing local projects stay local until the owner chooses a team migration preview. That preview lists exactly which board, diagram, chat, and source metadata would be uploaded and allows a cancel before transfer. Secrets, local browser profiles, agent logs, and personal CLI sessions are excluded. Git source code remains in its configured repository; the coordinator stores planning data and references, not an implicit second copy of a developer's home directory.

## Release slices and evidence

1. **Coordinator foundation:** persisted workspaces, projects, memberships, scoped invite acceptance, and revisioned card commands. Test two app clients against one coordinator; reject wrong-project and revoked credentials. Keep local-only mode working.
2. **Live card editing:** two clients edit the same card description, see presence, disconnect and reconnect, and retain both nonconflicting edits after coordinator restart. A status move with a stale revision must not silently win.
3. **Live Whiteboard:** shared objects and connectors use stable IDs, with selection/presence and explicit promotion of a draft object to a card. Two clients must not create duplicate cards from one promotion request.
4. **Decision dashboard and shared AI drafts:** show actual questions, reviews, conflicts, and teammate activity with source links. AI drafts remain proposed until a permitted member applies them.
5. **Worker coordination:** laptops bring their own agents, work in isolated Git worktrees, and report changed paths and revision evidence. The coordinator warns about overlap before integration. A later optional server worker uses team-owned credentials.

### First member-owned worker slice (source preview)

The joined Board now offers an explicit **Run on my device** action when the owner grants `start_agent`. A member chooses a local Git checkout and an installed CLI agent. An auto-start column still launches the owner's worker; moving a card is not a request to run on the member's computer.

1. The member explicitly maps the team project to a local Git checkout and chooses an installed, signed-in CLI agent on that computer. The coordinator receives neither the local checkout path nor CLI credentials.
2. The coordinator checks project access, `start_agent`, card revision and an unreserved card slot. It stores an immutable job request with a mutation ID, actor, target member/device, card brief and Git base commit. Repeating the mutation ID returns the same reservation.
3. The member worker verifies the mapped checkout and expected Git base before starting in an isolated worktree. It reports bounded, source-backed state and changed relative paths; raw logs and provider tokens stay local. If process launch becomes uncertain after a crash, it does not silently start a second process.
4. An active member reservation blocks a simultaneous owner auto-start on that card. File-path overlap across different worktrees is a warning before integration, not an automatic merge decision. Revocation stops new dispatch and status reads according to project rights.

The source implementation has a durable, single-card reservation with idempotent mutation IDs and a 10-minute unclaimed expiry. It checks `start_agent`, card revision, host Git HEAD and active host work before reservation. The member checkout must match that commit. After a successful claim it runs a local one-shot CLI in a separate worktree and reports state, exit code and up to 100 relative changed paths. Changed paths include committed work since the reserved base; paths with common secret-file names are excluded. Local CLI output appears only in that member's card drawer. The owner host cannot start the same card or move, archive, complete or edit its metadata while a reservation or member run is active. The selected checkout path, CLI credentials and raw output are never sent to the coordinator.

An authenticated, read-only assessment compares bounded member-reported paths from distinct cards only when their reserved Git bases match. The shared card shows exact overlaps with the other card and marks pending or truncated comparisons incomplete. It does not inspect file contents or compare host-agent worktrees and cannot certify that an integration is conflict-free. Read-only project members can see the run summary and this warning without obtaining the runner's local log or launch control.

This is a source preview, not completed team-worker acceptance. Targeted synthetic tests cover separate host/member Git checkouts, a real local test CLI over HTTP, wrong project and stale revision, idempotent reservation, changed Git base, blocked host start and local card mutation, and Windows child-process tree stopping. A completed worker saves its bounded terminal report in protected local storage before the HTTP call. After a lost response or network outage, a bounded app poll retries only that exact report for the same saved member and device; it never reserves, claims or launches the CLI again. The member card shows the pending confirmation. Owner-resolved runs and conflicting responses do not clear the local report. An HTTP test covers a lost final response followed by an exact report-only recovery. After the coordinator confirms a successful run, the executing member can inspect the run's local Git shape, explicitly prepare a screened bundle of committed work, review its full diff and deliberately upload that exact package if granted `share_result`. The coordinator quarantines the bytes; the owner may explicitly create an isolated review checkout without touching the canonical project HEAD. The current source preview adds an owner-only, manual queue source for that exact imported transfer. It binds a bounded diff confirmation and an explicitly run npm test to the transfer and requires a fresh fast-forward check before local integration. It never auto-integrates a member result or pushes it. [The handoff document](TEAM_MEMBER_HANDOFF.md) lists limits and remaining security gates. A real signed-in CLI on two physical devices, disconnect during a running process, failure injection for process-tree stopping, and physical two-device acceptance of the manual integration remain open. A claimed run with no safe terminal report remains uncertain. The owner can release its slot only from the canonical card after confirming the member process ended and writing a reason, which is recorded locally. This does not stop a process on the member device.

The first acceptance demo uses two distinct authenticated clients, not two anonymous labels in one app. A separate self-hosted run verifies that a colleague can still edit while the owner's laptop is off. Each slice needs backend authorization tests, a real two-client UI path, restart/offline tests, and a visible failure state before it is called complete.
