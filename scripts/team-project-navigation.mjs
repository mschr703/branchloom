/** Exercise the same project controls in both isolated, two-profile Electron smokes. */
export function teamProjectNavigation(waitFor) {
  async function selectProject(page, projectId, workspaceId = null) {
    await waitFor(() => page.evaluate(`(() => {
      const trigger = [...document.querySelectorAll('.project-switcher-trigger')].find((item) => item.checkVisibility());
      if (!trigger) return false;
      if (trigger.getAttribute('aria-expanded') !== 'true') trigger.click();
      return true;
    })()`), 'visible project switcher', 20_000);
    await waitFor(() => page.evaluate(`(() => {
      const item = [...document.querySelectorAll('.project-switcher-panel .project-switcher-project')]
        .find((row) => row.dataset.projectId === ${JSON.stringify(projectId)} &&
          (row.dataset.workspaceId ?? null) === ${JSON.stringify(workspaceId)});
      const button = item?.querySelector('button:not(:disabled)');
      if (!button?.checkVisibility()) return false;
      button.click();
      return true;
    })()`), 'project in the correct workspace', 20_000);
    const scope = workspaceId ? 'Gemeinsames Projekt' : 'Hauptnavigation';
    await waitFor(() => page.evaluate(`!document.querySelector('.project-switcher-panel') &&
      document.querySelector('nav[aria-label=${JSON.stringify(scope)}]')?.checkVisibility()`), 'selected project navigation');
  }

  async function openProjectView(page, label) {
    await page.evaluate(`document.querySelector('dialog.project-chat-layer[open] .project-chat-close')?.click()`);
    await waitFor(() => page.evaluate(`!document.querySelector('dialog.project-chat-layer[open]')`), 'closed project chat');
    const closeCard = '.card-drawer button[aria-label="Karte schließen"], .remote-team-card-detail button[aria-label="Karte schließen"]';
    await page.evaluate(`document.querySelector(${JSON.stringify(closeCard)})?.click()`);
    const button = `[...document.querySelectorAll('nav.side-nav button')].find((item) =>
      item.checkVisibility() && item.querySelector('.nav-label')?.textContent === ${JSON.stringify(label)})`;
    await waitFor(() => page.evaluate(`(() => {
      if (document.querySelector(${JSON.stringify(closeCard)})) return false;
      const target = ${button};
      if (!target || target.disabled) return false;
      if (target.getAttribute('aria-current') !== 'page') target.click();
      return true;
    })()`), `${label} in project navigation`, 20_000);
    await waitFor(() => page.evaluate(`(${button})?.getAttribute('aria-current') === 'page'`), `selected ${label}`);
  }

  async function navigateTeam(page) {
    await openProjectView(page, 'Team');
    await waitFor(() => page.evaluate(`document.querySelector('.team-work-area-switch')?.checkVisibility()`),
      'authenticated Team page', 20_000);
  }

  async function selectTeamArea(page, area) {
    await navigateTeam(page);
    const selector = JSON.stringify(`.team-work-area-switch button[data-area="${area}"]`);
    await waitFor(() => page.evaluate(`document.querySelector(${selector})?.checkVisibility()`), `visible ${area} tab`);
    await page.evaluate(`document.querySelector(${selector}).click()`);
    if (area === 'discussion') {
      await waitFor(() => page.evaluate(`document.querySelector('dialog.project-chat-layer[open] .team-project-discussion')?.checkVisibility()
        && document.querySelectorAll('.team-project-discussion').length === 1`), 'one team conversation in the project chat window');
      return;
    }
    await waitFor(() => page.evaluate(`document.querySelector(${selector})?.getAttribute('aria-current') === 'page'`),
      `selected ${area} tab`);
  }

  async function openOwnerDraft(page, card) {
    await openProjectView(page, 'Board');
    const selector = JSON.stringify(`#board-card-${card.id}`);
    await waitFor(() => page.evaluate(`document.querySelector(${selector})?.checkVisibility() &&
      document.querySelector(${selector}).textContent.includes(${JSON.stringify(card.title)})`), 'owner canonical card', 20_000);
    await page.evaluate(`document.querySelector(${selector}).click()`);
    await waitFor(() => page.evaluate(`(() => {
      if (!document.querySelector(${JSON.stringify(`.card-drawer #card-dialog-title-${card.id}`)})) return false;
      const section = document.querySelector('.card-drawer .card-team-draft');
      const summary = section?.querySelector('summary');
      if (!summary?.checkVisibility() || !summary.textContent.includes('Gemeinsamer Entwurf')) return false;
      if (!section.open) summary.click();
      return true;
    })()`), 'shared section of the selected card', 20_000);
    await waitFor(() => page.evaluate(`document.querySelector('.card-drawer .team-card-draft textarea:not(:disabled)')?.checkVisibility() &&
      document.querySelector('.card-drawer .team-planning-requests')?.checkVisibility()`), 'editable owner draft and planning panel', 20_000);
  }

  async function openDecision(page, card, requestId) {
    await openProjectView(page, 'Entscheidungen');
    await waitFor(() => page.evaluate(`(() => {
      const row = [...document.querySelectorAll('.team-manager-decisions li')].find((item) =>
        item.querySelector('strong')?.textContent === ${JSON.stringify(card.title)} && item.textContent.includes('Kartenplanung'));
      const button = [...(row?.querySelectorAll('button') ?? [])].find((item) => item.textContent === 'Antrag prüfen');
      if (!button?.checkVisibility() || button.disabled) return false;
      button.click();
      return true;
    })()`), 'owner planning decision for the selected project', 20_000).catch(async error => {
      const flags = await page.evaluate(`(() => {
        const panel = document.querySelector('.team-manager-decisions');
        const rows = [...(panel?.querySelectorAll('li') ?? [])];
        const match = rows.find(row => row.querySelector('strong')?.textContent === ${JSON.stringify(card.title)});
        return { visible: !document.hidden, reviewed: !!document.querySelector('.team-project-reviews'),
          panel: !!panel, error: !!panel?.querySelector('[role=alert]'), count: rows.length, title: !!match,
          kind: !!match?.textContent.includes('Kartenplanung'), button: !!match?.querySelector('button')?.checkVisibility(),
          locale: document.documentElement.lang };
      })()`);
      throw Error(error.message + ' ' + JSON.stringify(flags));
    });
    await waitFor(() => page.evaluate(`document.querySelector(${JSON.stringify(`.card-drawer #card-dialog-title-${card.id}`)})?.checkVisibility() &&
      document.querySelector(${JSON.stringify(`.card-drawer .card-team-draft[open] #team-planning-request-${requestId}`)})?.checkVisibility()`),
      'exact planning request in the owner Board drawer', 20_000);
  }

  async function joinWithCode(page, invite, workspaceId) {
    await waitFor(() => page.evaluate(`(() => {
      const button = [...document.querySelectorAll('.first-run-actions button.welcome-row:not(:disabled)')].find((item) =>
        item.checkVisibility() && item.querySelector('strong')?.textContent.trim() === 'Team beitreten');
      if (!button) return false;
      button.click();
      return true;
    })()`), 'first-run team entry');
    await waitFor(() => page.evaluate(`document.querySelector('.team-workspace-code-join input')?.checkVisibility()`),
      'one-code join form');
    const code = `BL1.${Buffer.from(invite.coordinatorUrl, 'ascii').toString('base64url')}.${invite.inviteSecret}`;
    // A configured build initially asks only for the code. Wait for the
    // self-hosted name field after the form has identified that code.
    for (const [selector, value] of [['input[autocomplete="off"]', code], ['input[autocomplete="name"]', 'Member']]) {
      await waitFor(() => page.evaluate(`(() => {
        const field = document.querySelector('.team-workspace-code-join ' + ${JSON.stringify(selector)});
        if (!field?.checkVisibility() || field.disabled) return false;
        Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, ${JSON.stringify(value)});
        field.dispatchEvent(new Event('input', { bubbles: true }));
        return true;
      })()`), 'available invitation field');
    }
    await waitFor(() => page.evaluate(`(() => {
      const form = document.querySelector('.team-workspace-code-join');
      const submit = form?.querySelector('button[type="submit"]:not(:disabled)');
      const origin = form?.querySelector('.team-workspace-code-destination strong');
      if (!origin?.checkVisibility() || origin.textContent !== ${JSON.stringify(invite.coordinatorUrl)} ||
        !submit?.checkVisibility()) return false;
      submit.click();
      return true;
    })()`), 'confirmed invitation destination');
    await waitFor(() => page.evaluate(`document.querySelector('nav[aria-label="Gemeinsames Projekt"]')?.checkVisibility() &&
      document.querySelector('.team-work-area-switch [data-area="members"][aria-current="page"]')?.checkVisibility() &&
      !document.querySelector('.team-workspace-code-join')`), 'joined team and selected project', 20_000);
    return page.evaluate(`window.studio.teamConnections().then((items) =>
      items.find((item) => item.workspaceId === ${JSON.stringify(workspaceId)}))`);
  }

  return { selectProject, openProjectView, navigateTeam, selectTeamArea, openOwnerDraft, openDecision, joinWithCode };
}
