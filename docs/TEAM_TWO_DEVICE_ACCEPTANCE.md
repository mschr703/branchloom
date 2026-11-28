# Two-device team preview · field check

Use the same published Branchloom version on two Windows computers. This check is for the local team preview, with one owner laptop hosting the project. It does not test a hosted VPS or member-owned agent worker. The [Tailscale path](TEAM_TAILNET_PREVIEW.md) is the simplest current route between devices; the [LAN HTTPS-proxy path](TEAM_LAN_HTTPS.md) requires extra setup. Keep invitation secrets out of screenshots and issue reports.

## Ten-minute walkthrough

1. On the owner computer, open a disposable Git project in Branchloom, make a card, and create a workspace in **Team**. Enable Tailscale access and confirm that the displayed address belongs to that computer. Keep Branchloom open.
2. Create an **Editor** invitation for **Other device over Tailscale**. Privately send its coordinator address and one-time code to the colleague. On the second computer, accept the invitation with a different display name.
3. From **Team**, the colleague opens **Gemeinsames Board öffnen**. Both people open the same card draft and type different short phrases. Each screen should show the other person present and eventually show both phrases. While the owner remains in Team, the colleague's Board navigation should show that owner at Team. The accepted card description should stay unchanged.
4. The owner grants **Task controls** to the colleague with the separate confirmation. The colleague changes the card priority. Both views should show the same priority after refresh or the live event. If the card has not been changed by another command, a permitted column move should also appear on both screens. An auto-start column additionally requires **Agent start** and runs the owner's CLI, not the colleague's.
5. Briefly disconnect the colleague's network while the draft is open, edit the draft, then reconnect. A pending update should become saved once the owner is reachable. Do not repeat a card move while its result is uncertain; reload the board first.
6. Restart the owner app. The colleague should see a temporary connection problem. The owner explicitly enables Tailscale access again; then the colleague should regain access. The shared draft and accepted card state should persist.
7. The owner revokes the colleague. The colleague's next read or write should fail and the shared Board should clear. An already open live stream should lose access after the next permission check.

## Record the result

For each step, mark **passed**, **failed** or **not tried**. For a failure, record the step, approximate time, app version on each computer, connection mode, visible error text, and whether one or both devices were affected. A screenshot is useful after removing invitation codes and personal project data. Do not share member credentials or local profile files.

This checklist verifies interaction across real devices and a real network. The existing automated tests use synthetic projects and identities, including a same-computer TLS proxy, but cannot establish a second device's firewall or long-outage behavior. Shared Whiteboard editing, teammate-owned CLI workers, and a VPS-hosted workspace remain separate work.
