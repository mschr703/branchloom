import { writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { setAgentBrowserPolicy } from './agent-browser-policy';
import { join } from 'node:path';
import type { BrowserWindow } from 'electron';
import { approvedDesignContext } from './design-guide';
import { validProofPixels } from '../shared/team-design-proofs';
import { proofRgb } from './bounded-png';
import { syntheticPlanner } from './smoke-planner';
import type { StudioStore } from './store';

/** Hidden synthetic profile. Exercise real approval IPC without invoking a user's CLI. */
export async function smokeDesignGuide(window: BrowserWindow, store: StudioStore, projectId: string, directory: string) {
  const question = 'Wie mache ich einen Markt aus der Ferne erkennbar?';
  const agent = syntheticPlanner(store, projectId, question, {
    reply: 'Ein hohes, gestreiftes Dach gibt dem Platz eine klare Silhouette. Soll der Markt auch nachts als Treffpunkt dienen?',
    rules: 'Marktstände mit breiten Streifen und warmem Licht gestalten.\nWege aus Spielerhöhe gut erkennbar halten.',
  });
  await window.webContents.executeJavaScript(`(async () => {
    const wait = async (fn) => {
      for (let i=0; i<120; i++) { const item = fn(); if (item) return item; await new Promise(resolve => setTimeout(resolve, 50)); }
      throw new Error('Design guide control missing: ' + document.querySelector('.design-guide')?.textContent);
    };
    const select = await wait(() => document.querySelector('#project-select'));
    Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set.call(select, ${JSON.stringify(projectId)});
    select.dispatchEvent(new Event('change', { bubbles: true }));
    (await wait(() => [...document.querySelectorAll('nav[aria-label="Hauptnavigation"] button')].find(button => button.querySelector('.nav-label')?.textContent?.trim() === 'Design'))).click();
    (await wait(() => document.querySelector('[data-design-view="chat"]'))).click();
    const button = text => [...document.querySelectorAll('.design-guide button')].find(node => node.textContent.trim() === text && !node.disabled && node.offsetWidth);
    await wait(() => document.querySelector('.design-guide select'));
    const settings = document.querySelector('.design-guide .conversation-agent details');
    if (settings) settings.open = true;
    const choice = await wait(() => [...document.querySelectorAll('.design-guide select option')].find(item => item.value === ${JSON.stringify(agent.id)}));
    choice.parentElement.value = choice.value;
    choice.parentElement.dispatchEvent(new Event('change', { bubbles: true }));
    (await wait(() => button('Für Designgespräche wählen'))).click();
    const field = await wait(() => document.querySelector('.design-guide form textarea:enabled'));
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(field, ${JSON.stringify(question)});
    field.dispatchEvent(new Event('input', { bubbles: true }));
    (await wait(() => button('Senden'))).click();
    (await wait(() => button('Änderungen prüfen'))).click();
    const preview = await window.studio.designGuide(${JSON.stringify(projectId)});
    if (preview.approved || preview.draft.text || preview.history.length !== 1) throw new Error('Design proposal leaked into saved rules');
    (await wait(() => button('Übernehmen'))).click();
    await wait(() => document.querySelector('#design-rule-text')?.value.includes('Marktstände'));
    (await wait(() => document.querySelector('.design-proof-choice input:enabled'))).click();
    (await wait(() => button('Entwurf speichern'))).click();
    await wait(() => button('Für Agenten freigeben'));
    const before = await window.studio.designGuide(${JSON.stringify(projectId)});
    if (before.approved || !before.draft.requestScreenshot) throw new Error('Unexpected design approval');
    button('Für Agenten freigeben').click();
    await wait(() => button('Freigabe aufheben'));
    document.querySelector('[data-design-view="chat"]').click();
    return true;
  })()`);
  if (!approvedDesignContext(store, projectId).includes('Marktstände')) throw new Error('Missing design brief after approval.');
  if (store.workflowAgentSettings().agentId === agent.id) throw new Error('A project choice changed the workflow default.');
  for (const [width, height] of [[1440, 900], [430, 760]] as const) {
    window.setContentSize(width, height);
    for (const theme of ['light', 'dark']) {
      const actual = await window.webContents.executeJavaScript(`(async () => {
        document.documentElement.dataset.theme = ${JSON.stringify(theme)};
        document.querySelector('[data-design-view="chat"]').click();
        document.querySelector('.view-area')?.scrollTo(0,0);
        window.scrollTo(0,0);
        document.querySelector('.design-workspace-modes').scrollIntoView({ block: 'nearest' });
        await document.fonts.ready;
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        await new Promise(resolve => setTimeout(resolve, 350));
        const panel = document.querySelector('.design-guide');
        const send = panel.querySelector('button[type="submit"]');
        if (panel.scrollWidth > panel.clientWidth + 1 || panel.getBoundingClientRect().right > innerWidth + 1 ||
          !send?.offsetWidth || send.getBoundingClientRect().bottom > innerHeight + 1)
          throw new Error('Design chat exceeds viewport');
        return [innerWidth, innerHeight];
      })()`);
      if (actual[0] !== width || actual[1] !== height) throw new Error('Unexpected design viewport ' + actual);
      await window.capturePage();
      writeFileSync(join(directory, 'guide-' + width + '-' + theme + '.png'), (await window.capturePage()).toPNG());
      await window.webContents.executeJavaScript(`(async () => {
        document.querySelector('[data-design-view="rules"]').click();
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const panel = document.querySelector('.design-rules');
        if (!panel.offsetWidth || panel.scrollWidth > panel.clientWidth + 1 || panel.getBoundingClientRect().right > innerWidth + 1)
          throw new Error('Design rules exceed viewport');
      })()`);
      writeFileSync(join(directory, 'rules-' + width + '-' + theme + '.png'), (await window.capturePage()).toPNG());
    }
  }
  await smokeDesignProof(window, store, projectId, directory);
}

async function smokeDesignProof(window: BrowserWindow, store: StudioStore, projectId: string, directory: string) {
  const server = createServer((_request, response) => {
    response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8' });
    response.end(`<!doctype html><title>Markt</title><style>
      body{margin:0;background:#f6efe0;color:#292e25;display:grid;place-items:center;min-height:100vh;font:32px sans-serif}
      main{border:6px solid #293929;background:#fff9eb;padding:40px;width:360px}
      h1{font:56px Georgia;margin:0 0 32px}p{border-top:2px solid;padding:16px 0;margin:0}span{float:right}
    </style><main><h1>Marktstand</h1><p>Apfelsaft <span>2,50 €</span></p><p>Traubensaft <span>3,00 €</span></p></main>`);
  });
  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', resolve);
  });
  try {
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Missing local server');
    setAgentBrowserPolicy(store, { projectId, enabled: true, origin: 'http://127.0.0.1:' + address.port });
    const card = store.createCard({ projectId, columnId: store.snapshot(projectId).columns[0]!.id, title: 'Marktstand' });
    const script = join(store.project(projectId).path, 'proof-agent.cjs');
    writeFileSync(script, `
      const { BRANCHLOOM_AGENT_BROWSER_URL: url, BRANCHLOOM_AGENT_BROWSER_TOKEN: token } = process.env;
      if (!process.argv[2].includes('&proof=1')) process.exit(2);
      fetch(url + '?path=%2F&proof=1', { headers: { Authorization: 'Bearer ' + token } })
        .then(async response => {
          if (!response.ok || !(await response.json()).text.includes('Apfelsaft')) process.exit(3);
        }).catch(() => process.exit(4));
    `);
    const agent = store.saveAgent({ name: 'Synthetic browser CLI', kind: 'custom', command: 'node',
      args: [script, '{prompt}'], model: null, enabled: true });
    window.setContentSize(1440, 900);
    await window.webContents.executeJavaScript(`(async () => {
      document.documentElement.dataset.theme = 'light';
      window.scrollTo(0,0);
      document.querySelector('[data-design-view="overview"]').click();
      const session = await window.studio.startSession({ cardId: ${JSON.stringify(card.id)}, agentId: ${JSON.stringify(agent.id)}, mode:'one-shot' });
      for (let i=0;i<220;i++) {
        await new Promise(resolve => setTimeout(resolve, 100));
        const image = document.querySelector('.design-proofs img');
        if (!image?.naturalWidth) continue;
        const entries = await window.studio.designProofs(${JSON.stringify(projectId)});
        if (entries.length !== 1 || entries[0].source !== 'browser' || entries[0].sessionId !== session.id ||
          entries[0].cardId !== session.cardId || !image.alt.includes('Marktstand')) throw new Error('Unexpected design proof');
        image.scrollIntoView({ block: 'nearest' });
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        return true;
      }
      throw new Error('Card screenshot did not appear in Design.');
    })()`);
    const proof = store.db.prepare('SELECT png FROM design_card_proofs WHERE card_id = ?').get(card.id) as { png: Buffer };
    if (!validProofPixels(proofRgb(proof.png))) throw new Error('Review preview is not the expected RGB size.');
    writeFileSync(join(directory, 'card-proof.png'), (await window.capturePage()).toPNG());
  } finally { server.close(); }
}
