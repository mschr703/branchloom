# Public project status

Branchloom is under active development. Published changes are listed in the [release guide](RELEASE.md), and known capability gaps are tracked in [PARITY.md](PARITY.md). Individual feature guides describe their current behavior and limitations.

The [project plan](STARTER_PACK.md#mit-den-übernommenen-karten-weiterarbeiten) can reuse approved cards for a workflow. Local drafts and team templates have separate confirmation steps. Closing an unsaved editor preserves the card handoff but discards the step selection. Separate working copies require a Git commit. A local workflow can prepare an empty initial commit on the existing branch of a newly initialized repository after preview and confirmation. Existing files, an index or other refs require manual setup. A successful agent run does not establish that its changes have reached the project. Kanban, the task table and the card overview use the same pending decisions as the inbox. They only mark a result as adopted when the current local workflow step confirms the exact run. Other completed work may show a neutral status.

The local [workflow editor](WORKFLOW_STEPS.md) can prepare parallel work on approved cards with a profile you choose. It saves a draft separately from starting it. A missing agent program pauses a workflow before the affected card changes columns. Finding a program does not verify its login, model access or capacity.

A paused workflow keeps its previous run linked until the attached process exits. Restarting a step is a separate action. A stop request saved before an app interruption can lack a confirmed exit. Check the [step history](WORKFLOW_STEPS.md) and the affected files before repeating work.

Team assignment recovery uses the original device and membership. It requires the complete board, unbound cards and support for confirmed workflow steps. A missing save reply requires a manual check against the team library. A revised or removed template cannot be applied from an old receipt.

Experimental features may change between releases. Check the release notes and the relevant feature guide before relying on a particular workflow.
