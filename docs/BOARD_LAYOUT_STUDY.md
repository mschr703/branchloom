# Board layout study

This document records the earlier isolated design study. The current Board has a working Kanban/Table switch backed by saved cards; see [PARITY](PARITY.md) and the related Board guides for documented behavior and open capabilities. The preview below still uses disposable example data.

This is a separate design preview for the project header and planning table. It is deliberately not a new production board view. The eight tasks, three people, agent activity, progress values, dates, and repository label shown in it are synthetic examples.

## Open the preview

From a Windows source checkout with dependencies installed:

```powershell
npm ci
npm run preview:board
```

This builds Branchloom and opens a visible Electron window with a temporary isolated profile. It does not load your existing projects or write to their database. Close the preview window to stop it. `npm run smoke:board-preview` runs the same renderer in a hidden isolated Electron window, checks the table, grouping, detail drawer, focus and global overflow, and prints the screenshot directory.

## What to review

- One narrow app bar holds search and notifications; the project header below contains identity, team and example activity.
- Switch between Kanban and Table. The table starts with task, responsibility, next step, due date and priority. Technical context appears only in the task drawer.
- Switch the table between planning-area and workflow-stage groups. Both use the same eight tasks.
- Toggle light and dark modes and resize the window. At narrow widths each table row stacks its five planning fields without page-level horizontal overflow. The Kanban itself remains a horizontally scrollable board.

The switches and search in this preview operate only on its sample data. The production Board now has a separate working Kanban/Table switch using the same saved card IDs, and remembers layout and grouping in this browser profile. This historical preview still cannot add real tasks, control agents, or deliver notifications. See [PARITY](PARITY.md) for open capabilities.
