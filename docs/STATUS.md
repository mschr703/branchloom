# Public project status

Branchloom is under active development. Published changes are listed in the [release guide](RELEASE.md), and known capability gaps are tracked in [PARITY.md](PARITY.md). Individual feature guides describe their current behavior and limitations.

The [project plan](STARTER_PACK.md#mit-den-übernommenen-karten-weiterarbeiten) can reuse approved cards for a workflow. Local drafts and team templates have separate confirmation steps. Closing an unsaved editor preserves the card handoff but discards the step selection. Separate working copies require a Git commit. A local workflow can prepare an empty initial commit on the existing branch of a newly initialized repository after preview and confirmation. Existing files, an index or other refs require manual setup. A successful agent run does not establish that its changes have reached the project. Kanban, the task table and the card overview use the same pending decisions as the inbox. They only mark a result as adopted when the current local workflow step confirms the exact run. Other completed work may show a neutral status.

In the [ideas room](IDEAS.md), sent questions can finish while you work in another view. Private replies and unsaved suggestions are tied to the current window. Save proposals you want to keep. A project change, a different team member or an edited note can change which conversation is shown.

The local [workflow editor](WORKFLOW_STEPS.md) can prepare parallel work on approved cards with a profile you choose. A new draft shows outstanding prerequisites outside the selection. Adding eligible earlier cards preserves their links. Work that has already started or needs approval still requires a separate check. It saves a draft separately from starting it. A missing agent program pauses a workflow before the affected card changes columns. Finding a program does not verify its login, model access or capacity.

In an active local workflow with several cards, the board distinguishes a successful run from a separate working copy that still needs review. The board and its notifications use the recorded workflow step. Resuming the workflow checks the actual project files again. If Git cannot confirm an earlier card's changes in a local start preview, you can retry the check without starting an agent. When a later, separate run repairs the same working copy, the workflow keeps the original run in its history. A matching adoption counts the revised card once.

Opening a local Codex run from a workflow shows recent activity and an available agent message first. Progress messages are temporary. Only a successful supported run with a usable final reply has a saved report. An outstanding item in the saved handoff appears with the report for that same run. The overview does not verify the agent’s claims.

A paused workflow keeps its previous run linked until the attached process exits. Restarting a step is a separate action. A stop request saved before an app interruption can lack a confirmed exit. Check the [step history](WORKFLOW_STEPS.md) and the affected files before repeating work.

Team assignment recovery uses the original device and membership. It requires the complete board, unbound cards and support for confirmed workflow steps. A missing save reply requires a manual check against the team library. A revised or removed template cannot be applied from an old receipt.

Experimental features may change between releases. Check the release notes and the relevant feature guide before relying on a particular workflow.
