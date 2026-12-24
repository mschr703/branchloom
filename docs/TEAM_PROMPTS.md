# Project prompt templates

Open **Settings → Prompts**. It lists your own prompts and, in a shared project, the published ones of the team. **Manage prompts** opens the library. The person hosting a local team uses the original project, members who joined it use the shared project entry. A project without a team only has your own prompts.

## Use a prompt from the board

**Prompts** sits with the board's own actions. In every other view the same button is in the top bar, next to the terminal. Search the list or use the arrow keys, then press Enter. Team templates come first, followed by your own prompts with favorites on top and the ready ones. **Manage prompts** opens your library.

A prompt only fills a draft. Nothing is sent and no agent starts until you send the message. By default the draft opens in your private chat with the manager. In a team on its own server the chat has no private manager, so the list says that the draft opens in the team conversation. If agents are working, you can choose one of them instead. The draft then opens in the conversation of that agent's card, and the ready prompts change to questions for a running agent. If a prompt contains `{card}` or `{selection}`, fill in the details first. A running agent's card is already known.

If the selected run ends or the chat changes between private and team access while the prompt is open, choose the recipient again. Your entries stay in the form. Losing project access closes the form and clears the entries.

Before opening a draft, Branchloom checks the saved version of a personal prompt or confirms that the team still publishes the same template. The team check sends no filled values. If the template changed, reload the list and review it again.

## Draft a private question

In the private project chat, choose an agent and open **Prompts**. Search by title or description, use the arrow keys to select a result and press Enter to put the question in the composer. Escape closes the list. An existing draft stays in place. The team conversation has no prompt picker.

- **Check board** asks for up to three stalled cards with evidence and a next step. It needs visible open cards. Check coverage in the preview or in the reply.
- **Review model choices** asks for a recommendation by column. The local project chat already includes column settings. You can also choose which settings to quote in a team project.
- **Review ideas** lets you select open idea titles and edit the suggested goal. Planning and applying changes are separate actions with their own permission checks.
- **Suggest prompts** asks for reusable wording from examples you provide. Leave sensitive details out. This command does not search other chats.

Choose columns or titles **before editing** the suggested question. Review the selection and insert it into the draft. If the selection has changed or access is lost, the app leaves the question alone. Once inserted, the excerpt is ordinary text. Edit or remove it before sending. Check the recipient, selected card and the chat’s usual context, which may include previous exchanges. Only sending the message starts the request.

When you switch back to an unchanged question in the same team chat, wait for the access check to finish. Reopen the source list to see current titles and select them again. If a selected card is no longer available after you choose an agent, pick another card or explicitly choose to continue without one before sending.

## Suggest a template

1. Save a personal prompt and open it. Use `{project}`, `{card}` or `{selection}` for details that should be supplied later.
2. Choose **Suggest as a team template**. Review the exact copy, including the name, icon and message. Remove personal details before sharing. Text typed directly into the saved message will be shared.
3. Choose **Send copy for review**. Your device sends the saved text with its placeholders. Values typed into the preview, favorites, other prompts and local library identifiers stay on the device. Changing or deleting your original later leaves the submitted copy unchanged.

Any active member with project access can suggest a copy. Until publication, only the author and project reviewers can see it. The author can withdraw it. After an interrupted request, reload **Team templates** to check the current state before trying again.

## Review and reuse

In **Team templates**, expand a pending entry and read its text. Project owners and admins with task management and plan approval permissions can publish or decline the suggestion. Publishing needs a separate confirmation, including for your own suggestions. The original author must still have access at publication.

Everyone in the project can now see the template. **Open private copy** opens a new personal draft. Review it and save it if you want to keep it. Publication and copying never send a chat message or start an agent. Removing a published template stops further use from the team list. People keep their own saved copies.

### When another window changes the library

If a save reports a change, choose **Reload**. Review your draft and press **Save** again. If another window edited or removed the original, saving creates a separate private copy. Changes to other prompts leave your original selected for editing. Opening a team template as a private copy also checks the latest local library. A project or account change clears the editor.

There is room for 50 published templates and 50 pending suggestions per project, with up to 8 pending per author. The coordinator stores shared copies in its project database and keeps a request receipt without the message after removal. Your personal library continues to use protected storage on this device. Both the desktop client and the team host must support team templates. An older host may still support personal prompts while the team list is unavailable.
