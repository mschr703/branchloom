// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { CardConversationActions, CardPanel } from '../../src/renderer/components/CardPanel';
import type { Card, ProjectSnapshot } from '../../src/shared/types';

const stamp = '2026-01-01T00:00:00.000Z';
const card: Card = { id: 'synthetic-card', projectId: 'project', columnId: 'todo', title: 'Accessible card', description: '', priority: 'none', labels: [], position: 0, createdAt: stamp, updatedAt: stamp, archivedAt: null };
const snapshot: ProjectSnapshot = {
  project: { id: 'project', name: 'Synthetic', path: 'C:\\synthetic', createdAt: stamp },
  columns: [{ id: 'todo', projectId: 'project', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [card], agents: [], sessions: [], workflows: [], notes: [],
  queue: { projectId: 'project', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
};

describe('card dialog accessibility', () => {
  it('labels the modal with the actual card heading and keeps an explicit close control', () => {
    const html = renderToStaticMarkup(createElement(CardPanel, { card, snapshot, mutate: async <T,>(action: () => Promise<T>) => action(), onClose: () => undefined, onOpenCard: () => undefined }));
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('aria-labelledby="card-dialog-title-synthetic-card"');
    expect(html).toContain('<h2 id="card-dialog-title-synthetic-card">Accessible card</h2>');
    expect(html).toContain('aria-label="Kartenüberblick"');
    expect(html).toContain('Noch kein Ziel beschrieben.');
    // The heading and the column field name the column. A line for it comes back with a run or in the archive.
    expect(html).not.toContain('<dt>Stand</dt>');
    expect(html).toContain('<dt>Zuständigkeit</dt><dd><div class="hosted-card-assignee"><span>Keine Person zugewiesen</span>');
    expect(html).toContain('Noch kein Ziel beschrieben.');
    expect(html.indexOf('aria-label="Kartenüberblick"')).toBeLessThan(html.indexOf('<label>Titel<input'));
    expect(html).toContain('aria-label="Karte schließen"');
    // Last, so that opening the card still puts the focus on its content.
    expect(html).toMatch(/aria-label="Breite der geöffneten Karte"[^>]*><\/div><\/aside>/);
    expect(html).toContain('In den Papierkorb');
    expect(html).not.toContain('Karte löschen');
    expect(html).toContain('<summary>Anhänge und Kontext</summary>');
    expect(html).toContain('<summary>Fertig, wenn …</summary>');
    expect(html).toContain('<summary>Wireframe</summary>');
    expect(html).toContain('Für diese Spalte ist kein Agent eingestellt');
    expect(html).toContain('aria-label="Gespeicherte Fehlerabläufe" tabindex="-1"');
    // Git is only read for someone who looks at the changes.
    expect(html).not.toContain('aria-label="Integrationswarteschlange"');
    const changes = renderToStaticMarkup(createElement(CardPanel, { card, snapshot, mutate: async <T,>(action: () => Promise<T>) => action(), onClose: () => undefined, onOpenCard: () => undefined,
      focusWorktree: { target: 'integration', token: 1 } }));
    expect(changes).toContain('aria-label="Integrationswarteschlange"');
    expect(changes).toContain('Integrationsliste wird geladen');
    expect(changes).not.toContain('Geprüft, jetzt übernehmen');
  });

  it('offers the trash of a shared card only with the confirmed owner and a known revision', () => {
    const html = (ownerMemberId?: string, revisions: Record<string, number> = { 'synthetic-card': 4 }) =>
      renderToStaticMarkup(createElement(CardPanel, { card, ownerMemberId, snapshot: { ...snapshot, team: { workspaceId: 'team', revisions } },
        mutate: async <T,>(action: () => Promise<T>) => action(), onClose: () => undefined, onOpenCard: () => undefined }));
    expect(html('owner')).toContain('In den Papierkorb');
    expect(html()).not.toContain('In den Papierkorb');
    expect(html('owner', {})).not.toContain('In den Papierkorb');
  });

  it('says on the opened card that a reference cannot be started and offers the way back', () => {
    const html = (references?: string[]) => renderToStaticMarkup(createElement(CardPanel, { card, snapshot: { ...snapshot, references },
      mutate: async <T,>(action: () => Promise<T>) => action(), onClose: () => undefined, onOpenCard: () => undefined }));
    expect(html(['synthetic-card'])).toContain('Kein Agent kann diese Karte starten.');
    expect(html(['synthetic-card'])).toContain('Wieder zur Aufgabe machen');
    expect(html(['another-card'])).not.toContain('Kein Agent kann diese Karte starten.');
    expect(html()).not.toContain('Kein Agent kann diese Karte starten.');
  });

  it('opens the chosen conversation for the displayed card without sharing a private request', async () => {
    const onOpenPrivateChat = vi.fn(), onOpenTeamChat = vi.fn();
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const host = document.createElement('div'); document.body.append(host);
    const root = createRoot(host);
    try {
      await act(async () => { root.render(<CardConversationActions card={card}
        onOpenPrivateChat={onOpenPrivateChat} onOpenTeamChat={onOpenTeamChat} />); });
      const open = async (label: string) => {
        const button = [...host.querySelectorAll<HTMLButtonElement>('button')]
          .find(item => item.textContent?.trim() === label);
        expect(button).toBeDefined();
        await act(async () => { button!.click(); });
      };
      await open('Privat besprechen');
      expect(onOpenPrivateChat).toHaveBeenCalledExactlyOnceWith(card.id);
      expect(onOpenTeamChat).not.toHaveBeenCalled();
      await open('Im Team besprechen');
      expect(onOpenTeamChat).toHaveBeenCalledExactlyOnceWith(card.id);
      expect(onOpenPrivateChat).toHaveBeenCalledOnce();
    } finally { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
  });

  it.each([
    [false, true, false, ['Privat besprechen']],
    [false, false, true, ['Im Team besprechen']],
    [false, true, true, ['Privat besprechen', 'Im Team besprechen']],
    [true, true, true, []],
  ] as const)('shows only permitted chat actions (archived %s, private %s, team %s)', (archived, personal, team, expected) => {
    const area = document.createElement('div');
    area.innerHTML = renderToStaticMarkup(<CardPanel card={{ ...card, archivedAt: archived ? stamp : null }}
      snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onClose={vi.fn()} onOpenCard={vi.fn()}
      onOpenPrivateChat={personal ? vi.fn() : undefined} onOpenTeamChat={team ? vi.fn() : undefined} />);
    expect([...area.querySelectorAll('.card-header-tools button')].map(button => button.textContent?.trim())
      .filter(label => label?.includes('besprechen'))).toEqual(expected);
  });

  it.each([
    { chats: [] },
    { chats: ['Privat besprechen'] },
    { chats: ['Im Team besprechen'] },
    { chats: ['Privat besprechen', 'Im Team besprechen'] },
  ])('keeps chat, preview and close in keyboard order with $chats', ({ chats }) => {
    const review = vi.fn();
    vi.stubGlobal('studio', { cardProofReview: review });
    try {
      const area = document.createElement('div');
      area.innerHTML = renderToStaticMarkup(createElement(CardPanel, {
        card, snapshot, mutate: async <T,>(action: () => Promise<T>) => action(), onClose: () => undefined, onOpenCard: () => undefined,
        onOpenPrivateChat: chats.includes('Privat besprechen') ? vi.fn() : undefined,
        onOpenTeamChat: chats.includes('Im Team besprechen') ? vi.fn() : undefined,
      }));
      const controls = [...area.querySelectorAll<HTMLButtonElement>('.drawer-header button')];
      expect(controls).toHaveLength(chats.length + 2);
      for (const button of controls) {
        expect(button.disabled).toBe(false);
        expect(button.type).toBe('button');
        expect(button.tabIndex).toBe(0);
      }
      expect(controls.slice(0, chats.length).map(button => button.textContent?.trim())).toEqual(chats);
      expect(controls[chats.length]?.matches('.card-preview-toggle[aria-pressed="false"]')).toBe(true);
      expect(controls[chats.length + 1]?.getAttribute('aria-label')).toBe('Karte schließen');
      expect(review).not.toHaveBeenCalled();
    } finally { vi.unstubAllGlobals(); }
  });

  it.each([
    { name: 'an open card', archivedAt: null, checks: true, buttons: ['Zweitmeinung', 'Bildprüfung'] },
    { name: 'an archived card', archivedAt: '2026-09-01T10:00:00.000Z', checks: true, buttons: null },
    { name: 'a program without checks', archivedAt: null, checks: false, buttons: null },
  ])('keeps every check of $name in the row of the reviewers', ({ archivedAt, checks, buttons }) => {
    vi.stubGlobal('studio', checks ? { cardProofReview: vi.fn() } : {});
    try {
      const area = document.createElement('div');
      area.innerHTML = renderToStaticMarkup(createElement(CardPanel, {
        card: { ...card, archivedAt }, snapshot, mutate: async <T,>(action: () => Promise<T>) => action(), onClose: () => undefined, onOpenCard: () => undefined,
      }));
      const row = area.querySelector('.card-overview-facts > .card-overview-reviewers');
      expect(row && [...row.querySelectorAll('button')].map(button => button.textContent)).toEqual(buttons);
      if (buttons) expect(row!.querySelector('dt')?.textContent).toBe('Prüfer');
      expect(area.querySelectorAll('.card-check-trigger')).toHaveLength(buttons?.length ?? 0);
    } finally { vi.unstubAllGlobals(); }
  });

  it('explains when a card run inherits its column agent and keeps changing it optional', () => {
    const withAgent: ProjectSnapshot = {
      ...snapshot,
      columns: [{ ...snapshot.columns[0]!, agentId: 'agent' }],
      agents: [{ id: 'agent', name: 'Synthetic CLI', kind: 'custom', command: 'synthetic', args: [], model: null, enabled: true }],
    };
    const html = renderToStaticMarkup(createElement(CardPanel, { card, snapshot: withAgent, mutate: async <T,>(action: () => Promise<T>) => action(), onClose: () => undefined, onOpenCard: () => undefined }));
    const drawer = new DOMParser().parseFromString(html, 'text/html');
    expect(drawer.body.textContent).toContain('Folgt To Do · Synthetic CLI');
    const assignment = drawer.querySelector('.card-overview .hosted-card-assignee');
    expect(assignment?.textContent).toContain('Keine Person zugewiesen');
    const agent = assignment?.closest('div:has(> dt)')?.nextElementSibling;
    expect(agent?.textContent).toBe('AgentSynthetic CLI von der Spalte');
    expect(agent?.querySelector('.agent-identity')?.getAttribute('data-kind')).toBe('custom');
    expect(drawer.querySelector('.card-agent-choice summary')?.textContent).toBe('Synthetic CLIEigener CLI-AgentÄndern');
    expect(drawer.querySelector('.card-agent-choice option')?.textContent).toContain('Synthetic CLI · Eigener CLI-Agent');
    expect(html).toContain('Agent für diesen Start');
    // A program of its own takes its model from the profile.
    expect(drawer.querySelector('.card-agent-choice .agent-setup-level')).toBeNull();
  });

  it('distinguishes a running agent from board stage and points to the live run', () => {
    const withRun: ProjectSnapshot = { ...snapshot, sessions: [{
      id: 'run', projectId: card.projectId, cardId: card.id, agentId: 'unknown', state: 'running',
      startedAt: stamp, endedAt: null, exitCode: null, output: '',
    }] };
    const html = renderToStaticMarkup(createElement(CardPanel, { card: { ...card, description: 'Review the navigation flow.' }, snapshot: withRun, mutate: async <T,>(action: () => Promise<T>) => action(), onClose: () => undefined, onOpenCard: () => undefined }));
    expect(html).toContain('Review the navigation flow.');
    expect(html).toContain('<dt>Stand</dt><dd>To Do · Agent läuft</dd>');
    expect(html).toContain('>Agent ansehen<');
    expect(html).toContain('Keine Person zugewiesen');
    expect(html.indexOf('<summary>Auftrag ändern')).toBeGreaterThan(html.indexOf('<h3>Terminal</h3>'));
    expect(html.indexOf('<summary>Auftrag ändern')).toBeLessThan(html.indexOf('Terminal wird geladen'));
    expect(html).toContain('Bestätigen pausiert weitere Workflow- und Queue-Schritte');
  });

  it('does not present a finished agent process as a finished card', () => {
    const withRun: ProjectSnapshot = { ...snapshot, finishedRuns: { [card.id]: { sessionId: 'run', at: stamp } }, sessions: [{
      id: 'run', projectId: card.projectId, cardId: card.id, agentId: 'unknown', state: 'exited',
      startedAt: stamp, endedAt: stamp, exitCode: 0, output: '',
    }] };
    const html = renderToStaticMarkup(createElement(CardPanel, { card, snapshot: withRun, mutate: async <T,>(action: () => Promise<T>) => action(), onClose: () => undefined, onOpenCard: () => undefined }));
    expect(html).toContain('<dt>Stand</dt><dd>To Do · Fertig, wartet auf dich</dd>');
    expect(html).toContain('>Ergebnis ansehen<');
  });

  it('shows a reached workflow haltpoint beside the affected card session history', () => {
    const withHaltpoint: ProjectSnapshot = { ...snapshot, workflows: [{
      id: 'flow', projectId: card.projectId, name: 'Synthetic route', cardIds: [card.id],
      steps: [{ id: 'one', columnId: 'todo', agentId: null, requireApproval: false }, { id: 'two', columnId: 'todo', agentId: null, requireApproval: false }],
      state: 'paused', currentStep: 1, pauseReason: 'haltpoint',
      haltpoint: { id: 'halt', afterStepIndex: 0, stepId: 'one', state: 'reached', requestedAt: stamp, reachedAt: stamp },
      createdAt: stamp, updatedAt: stamp,
    }] };
    const html = renderToStaticMarkup(createElement(CardPanel, { card, snapshot: withHaltpoint, mutate: async <T,>(action: () => Promise<T>) => action(), onClose: () => undefined, onOpenCard: () => undefined }));
    expect(html).toContain('Synthetic route:</strong> Haltepunkt nach Schritt 1 erreicht');
    expect(html).toContain('Der nächste Agentenlauf wartet auf Fortsetzung');
  });
});
