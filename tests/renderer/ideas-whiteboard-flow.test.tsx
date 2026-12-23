// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { IdeasView } from '../../src/renderer/components/IdeasView';
import type { Idea, IdeaPlacementBoardRow } from '../../src/shared/ideas';
import type { Card, IdeaCardConversionPreview, ProjectSnapshot } from '../../src/shared/types';

const snapshot = {
  project: { id: 'synthetic-project', name: 'Synthetic project', path: 'C:\\synthetic', createdAt: '' },
  columns: [{ id: 'todo', projectId: 'synthetic-project', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [], agents: [], sessions: [], workflows: [], notes: [],
  queue: { projectId: 'synthetic-project', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
} satisfies ProjectSnapshot;
const idea: Idea = {
  id: 'saved-idea', projectId: snapshot.project.id, title: 'Onboarding', body: 'Sketch the path',
  category: 'idea', turns: [], cardId: null, acceptedPlanNodeId: null, mergedIntoIdeaId: null,
  createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z',
};
const card: Card = { id: 'existing-card', projectId: snapshot.project.id, columnId: 'review', title: 'Board title',
  description: 'Canonical task text', priority: 'medium', labels: [], wireframeRequired: false, position: 0,
  createdAt: idea.createdAt, updatedAt: idea.updatedAt, archivedAt: null, assigneeMemberId: null };

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

async function renderFlow(hosted: boolean, projectSnapshot: ProjectSnapshot = snapshot,
  openPlacement?: { columnId: string; afterCardId: string; reviewedOrder?: string[];
    reviewedAnchorUpdatedAt?: string; reviewedBoard?: IdeaPlacementBoardRow[] },
  savedIdea: Idea = idea) {
  const createWhiteboardNode = vi.fn(async () => ({ id: 'placed-node' }));
  const whiteboard = vi.fn(async () => ({ nodes: [], edges: [] }));
  const teamProjectLink = vi.fn(async () => hosted ? { workspaceId: 'team-one' } : null);
  const previousApi = Object.getOwnPropertyDescriptor(window, 'studio');
  Object.defineProperty(window, 'studio', { configurable: true, value: {
    ideas: vi.fn(async () => [savedIdea]), createWhiteboardNode, whiteboard, teamProjectLink,
    conversationAgent: vi.fn(async () => ({ settings: { agentId: null }, workflowId: null, overrideId: null })),
  } });
  (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  const host = document.createElement('div'); document.body.append(host);
  const root = createRoot(host);
  const onOpenWhiteboard = vi.fn();
  await act(async () => {
    root.render(<IdeasView snapshot={projectSnapshot} mutate={async <T,>(action: () => Promise<T>) => action()}
      openIdeaId={openPlacement ? idea.id : null} openPlacement={openPlacement}
      onOpenCard={() => undefined} onOpenWhiteboard={onOpenWhiteboard} />);
  });
  return { host, root, onOpenWhiteboard, createWhiteboardNode, whiteboard, previousApi };
}

it('opens a source-bound whiteboard draft from a saved idea after the user clicks', async () => {
  const flow = await renderFlow(false);
  try {
    const action = [...flow.host.querySelectorAll<HTMLButtonElement>('.ideas-note-foot button')]
      .find((button) => button.textContent?.includes('Auf Whiteboard'));
    expect(action).toBeTruthy();
    await act(async () => { action!.click(); });
    expect(flow.createWhiteboardNode).toHaveBeenCalledOnce();
    expect(flow.onOpenWhiteboard).toHaveBeenCalledWith('placed-node');
  } finally {
    await act(async () => { flow.root.unmount(); });
    if (flow.previousApi) Object.defineProperty(window, 'studio', flow.previousApi);
    else Reflect.deleteProperty(window, 'studio');
  }
});

it('offers only manual-start columns when turning an idea into a card', async () => {
  const projectSnapshot: ProjectSnapshot = { ...snapshot, columns: [
    { ...snapshot.columns[0]!, autoStart: true },
    { ...snapshot.columns[0]!, id: 'manual', name: 'Planning', position: 1 },
  ] };
  const flow = await renderFlow(false, projectSnapshot);
  try {
    await act(async () => { flow.host.querySelector<HTMLButtonElement>('.ideas-note-open')!.click(); });
    const column = flow.host.querySelector<HTMLSelectElement>('.ideas-convert-controls select');
    expect(column).toBeTruthy();
    expect([...column!.options].map((option) => option.textContent)).toEqual(['Planning']);
    expect(column!.value).toBe('manual');
  } finally {
    await act(async () => { flow.root.unmount(); });
    if (flow.previousApi) Object.defineProperty(window, 'studio', flow.previousApi);
    else Reflect.deleteProperty(window, 'studio');
  }
});

it('shows a processed note as its preserved source while leaving new-note capture available', async () => {
  const flow = await renderFlow(false, snapshot, undefined, { ...idea, cardId: card.id });
  try {
    await act(async () => { [...flow.host.querySelectorAll<HTMLButtonElement>('.ideas-stage-filter button')]
      .find((button) => button.textContent?.includes('Verarbeitet'))!.click(); });
    await act(async () => { flow.host.querySelector<HTMLButtonElement>('.ideas-note-open')!.click(); });
    expect(flow.host.querySelector('.ideas-editor-head h3')?.textContent).toBe('Übernommene Notiz');
    expect(flow.host.querySelector<HTMLTextAreaElement>('.ideas-note-field textarea')?.disabled).toBe(true);
    expect(flow.host.querySelector<HTMLButtonElement>('.ideas-editor-foot button[type="submit"]')?.disabled).toBe(true);
    expect(flow.host.querySelector('.ideas-dirty')?.textContent).toContain('Quelle bleibt unverändert');
    expect(flow.host.querySelector('.ideas-note-foot')?.textContent).not.toContain('Weiterdenken');
    await act(async () => { [...flow.host.querySelectorAll<HTMLButtonElement>('.ideas-editor-head button')]
      .find((button) => button.textContent?.includes('Neue Notiz'))!.click(); });
    expect(flow.host.querySelector<HTMLTextAreaElement>('.ideas-note-field textarea')?.disabled).toBe(false);
  } finally {
    await act(async () => { flow.root.unmount(); });
    if (flow.previousApi) Object.defineProperty(window, 'studio', flow.previousApi);
    else Reflect.deleteProperty(window, 'studio');
  }
});

it('previews the actual existing card identity and column before a separate confirmation', async () => {
  const flow = await renderFlow(false);
  try {
    let currentIdea = idea;
    window.studio.ideas = vi.fn(async () => [currentIdea]);
    const preview: IdeaCardConversionPreview = { projectId: snapshot.project.id, ideaId: idea.id,
      ideaUpdatedAt: idea.updatedAt, requestedColumnId: 'todo', mode: 'link', title: card.title,
      description: card.description, cardId: card.id, columnId: card.columnId, columnName: 'Review',
      archived: false, previewToken: 'reviewed-link' };
    const previewIdeaCardConversion = vi.fn(async () => preview);
    const convertIdeaToCard = vi.fn(async () => { currentIdea = { ...idea, cardId: card.id }; return card; });
    window.studio.previewIdeaCardConversion = previewIdeaCardConversion;
    window.studio.convertIdeaToCard = convertIdeaToCard;

    await act(async () => { flow.host.querySelector<HTMLButtonElement>('.ideas-note-open')!.click(); });
    await act(async () => { [...flow.host.querySelectorAll<HTMLButtonElement>('.ideas-convert button')]
      .find((button) => button.textContent?.includes('Übernahme prüfen'))!.click(); });
    expect(previewIdeaCardConversion).toHaveBeenCalledWith({ projectId: snapshot.project.id, ideaId: idea.id, columnId: 'todo' });
    expect(convertIdeaToCard).not.toHaveBeenCalled();
    const review = flow.host.querySelector<HTMLElement>('.ideas-conversion-preview')!;
    expect(document.activeElement).toBe(review);
    expect(review.textContent).toContain('Bereits als Karte übernommen');
    expect(review.textContent).toContain(card.id);
    expect(review.textContent).toContain('Spalte: Review');
    expect(review.textContent).toContain(card.title);
    expect(review.textContent).toContain(card.description);

    await act(async () => { [...review.querySelectorAll<HTMLButtonElement>('button')]
      .find((button) => button.textContent?.includes('Bestehende Karte bestätigen'))!.click(); });
    expect(convertIdeaToCard).toHaveBeenCalledWith({ projectId: snapshot.project.id, ideaId: idea.id,
      columnId: 'todo', previewToken: 'reviewed-link' });
    expect(flow.host.querySelector('[role="status"]')?.textContent).toContain(card.id);
  } finally {
    await act(async () => { flow.root.unmount(); });
    if (flow.previousApi) Object.defineProperty(window, 'studio', flow.previousApi);
    else Reflect.deleteProperty(window, 'studio');
  }
});

it('shows reviewed synthesis origins and their current status before creating a card', async () => {
  const synthesis = { ...idea, synthesisSources: [
    { id: 'first', title: 'First thought', reviewedUpdatedAt: idea.updatedAt },
    { id: 'second', title: 'Second thought', reviewedUpdatedAt: idea.updatedAt },
  ] };
  const flow = await renderFlow(false, snapshot, undefined, synthesis);
  try {
    window.studio.previewIdeaCardConversion = vi.fn(async () => ({ projectId: snapshot.project.id, ideaId: idea.id,
      ideaUpdatedAt: idea.updatedAt, requestedColumnId: 'todo', mode: 'create' as const, title: idea.title,
      description: idea.body, cardId: null, columnId: 'todo', columnName: 'To Do', archived: false,
      synthesisSources: [
        { ...synthesis.synthesisSources[0]!, currentUpdatedAt: idea.updatedAt, currentDisposition: 'open' as const },
        { ...synthesis.synthesisSources[1]!, currentUpdatedAt: '2026-01-02T00:00:00.000Z', currentDisposition: 'open' as const },
      ], previewToken: 'reviewed-synthesis' }));
    const convertIdeaToCard = vi.fn();
    window.studio.convertIdeaToCard = convertIdeaToCard;
    await act(async () => { flow.host.querySelector<HTMLButtonElement>('.ideas-note-open')!.click(); });
    await act(async () => { [...flow.host.querySelectorAll<HTMLButtonElement>('.ideas-convert button')]
      .find((button) => button.textContent?.includes('Übernahme prüfen'))!.click(); });
    const preview = flow.host.querySelector<HTMLElement>('.ideas-conversion-preview')!;
    expect(preview.textContent).toContain('First thought · wird mit dieser Karte verarbeitet');
    expect(preview.textContent).toContain('Second thought · seit dem Entwurf geändert · bleibt offen');
    expect(preview.textContent).toContain('Nur unveränderte offene Quellen wechseln');
    expect(convertIdeaToCard).not.toHaveBeenCalled();
  } finally {
    await act(async () => { flow.root.unmount(); });
    if (flow.previousApi) Object.defineProperty(window, 'studio', flow.previousApi);
    else Reflect.deleteProperty(window, 'studio');
  }
});

it('lets the user review and explicitly accept a position after a canonical board card', async () => {
  const predecessor = { ...card, id: 'prior-card', columnId: 'todo', title: 'Prior task' };
  const flow = await renderFlow(false, { ...snapshot, cards: [predecessor] });
  try {
    let currentIdea = idea;
    window.studio.ideas = vi.fn(async () => [currentIdea]);
    const previewIdeaCardConversion = vi.fn(async () => ({ projectId: snapshot.project.id, ideaId: idea.id,
      ideaUpdatedAt: idea.updatedAt, requestedColumnId: 'todo', afterCardId: predecessor.id,
      placementLabel: 'Nach „Prior task“', mode: 'create' as const, title: idea.title,
      description: idea.body, cardId: null, columnId: 'todo', columnName: 'To Do', archived: false,
      previewToken: 'placed-review' }));
    const convertIdeaToCard = vi.fn(async () => { currentIdea = { ...idea, cardId: 'new-card' }; return { ...predecessor, id: 'new-card' }; });
    window.studio.previewIdeaCardConversion = previewIdeaCardConversion;
    window.studio.convertIdeaToCard = convertIdeaToCard;
    await act(async () => { flow.host.querySelector<HTMLButtonElement>('.ideas-note-open')!.click(); });
    const select = flow.host.querySelector<HTMLSelectElement>('select[aria-label="Position der neuen Karte"]')!;
    expect([...select.options].map((item) => item.textContent)).toContain('Nach Prior task · prior-ca');
    await act(async () => { select.value = `after:${predecessor.id}`; select.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(convertIdeaToCard).not.toHaveBeenCalled();
    await act(async () => { [...flow.host.querySelectorAll<HTMLButtonElement>('.ideas-convert button')]
      .find((button) => button.textContent?.includes('Übernahme prüfen'))!.click(); });
    expect(previewIdeaCardConversion).toHaveBeenCalledWith({ projectId: snapshot.project.id, ideaId: idea.id,
      columnId: 'todo', afterCardId: predecessor.id });
    expect(flow.host.querySelector('.ideas-conversion-preview')?.textContent).toContain('Position: Nach „Prior task“');
    expect(convertIdeaToCard).not.toHaveBeenCalled();
    await act(async () => { flow.host.querySelector<HTMLButtonElement>('.ideas-conversion-actions .primary-button')!.click(); });
    expect(convertIdeaToCard).toHaveBeenCalledWith({ projectId: snapshot.project.id, ideaId: idea.id,
      columnId: 'todo', afterCardId: predecessor.id, previewToken: 'placed-review' });
  } finally {
    await act(async () => { flow.root.unmount(); });
    if (flow.previousApi) Object.defineProperty(window, 'studio', flow.previousApi);
    else Reflect.deleteProperty(window, 'studio');
  }
});

it('preselects a still-current agent position as an editable draft without creating or reviewing a card', async () => {
  const predecessor = { ...card, id: 'source-card', columnId: 'todo', title: 'Source task' };
  const projectSnapshot = { ...snapshot, cards: [predecessor] };
  const flow = await renderFlow(false, projectSnapshot, { columnId: 'todo', afterCardId: predecessor.id,
    reviewedOrder: [predecessor.id], reviewedAnchorUpdatedAt: predecessor.updatedAt,
    reviewedBoard: [{ id: predecessor.id, title: predecessor.title, updatedAt: predecessor.updatedAt,
      columnId: 'todo', columnName: 'To Do', position: predecessor.position }] });
  try {
    const position = flow.host.querySelector<HTMLSelectElement>('select[aria-label="Position der neuen Karte"]')!;
    expect(position.value).toBe(`after:${predecessor.id}`);
    expect(flow.host.textContent).toContain('Agentenvorschlag als Position vorausgewählt');
    expect(flow.host.querySelector('.ideas-conversion-preview')).toBeNull();
    expect(window.studio.convertIdeaToCard).toBeUndefined();
  } finally {
    await act(async () => { flow.root.unmount(); });
    if (flow.previousApi) Object.defineProperty(window, 'studio', flow.previousApi);
    else Reflect.deleteProperty(window, 'studio');
  }
});

it('drops an agent position whose reviewed order changed before opening the idea', async () => {
  const predecessor = { ...card, id: 'source-card', columnId: 'todo', title: 'Source task' };
  const flow = await renderFlow(false, { ...snapshot, cards: [predecessor] },
    { columnId: 'todo', afterCardId: predecessor.id, reviewedOrder: ['old-order-card', predecessor.id],
      reviewedAnchorUpdatedAt: predecessor.updatedAt,
      reviewedBoard: [{ id: predecessor.id, title: predecessor.title, updatedAt: predecessor.updatedAt,
        columnId: 'todo', columnName: 'To Do', position: predecessor.position }] });
  try {
    expect(flow.host.querySelector<HTMLSelectElement>('select[aria-label="Position der neuen Karte"]')?.value).toBe('end');
    expect(flow.host.textContent).toContain('Platzierungsentwurf passt nicht mehr zum aktuellen Board');
    expect(flow.host.querySelector('.ideas-conversion-preview')).toBeNull();
  } finally {
    await act(async () => { flow.root.unmount(); });
    if (flow.previousApi) Object.defineProperty(window, 'studio', flow.previousApi);
    else Reflect.deleteProperty(window, 'studio');
  }
});

it('shows a saved placement after reopening and waits for an explicit choice and fresh preview', async () => {
  const predecessor = { ...card, id: 'source-card', columnId: 'todo', title: 'Source task' };
  const placementDraft = { columnId: 'todo', afterCardId: predecessor.id,
    reviewedOrder: [predecessor.id], reviewedAnchorUpdatedAt: predecessor.updatedAt,
    reviewedBoard: [{ id: predecessor.id, title: predecessor.title, updatedAt: predecessor.updatedAt,
      columnId: 'todo', columnName: 'To Do', position: predecessor.position }] };
  const flow = await renderFlow(false, { ...snapshot, cards: [predecessor] }, undefined,
    { ...idea, placementDraft });
  try {
    window.studio.previewIdeaCardConversion = vi.fn(async () => ({ projectId: snapshot.project.id,
      ideaId: idea.id, ideaUpdatedAt: idea.updatedAt, requestedColumnId: 'todo',
      mode: 'create', title: idea.title, description: idea.body, cardId: null,
      columnId: 'todo', columnName: 'To Do', archived: false,
      afterCardId: predecessor.id, placementLabel: 'Nach „Source task“', previewToken: 'fresh-preview' }));
    await act(async () => { flow.host.querySelector<HTMLButtonElement>('.ideas-note-open')!.click(); });
    const position = flow.host.querySelector<HTMLSelectElement>('select[aria-label="Position der neuen Karte"]')!;
    expect(position.value).toBe('end');
    expect(flow.host.querySelector<HTMLButtonElement>('.ideas-editor-foot button[type="submit"]')?.disabled).toBe(true);
    expect(flow.host.querySelector('.ideas-placement-draft')?.textContent).toContain('Gespeicherter Platzierungsentwurf');
    expect(window.studio.previewIdeaCardConversion).not.toHaveBeenCalled();
    await act(async () => { flow.host.querySelector<HTMLButtonElement>('.ideas-placement-draft button')!.click(); });
    expect(position.value).toBe(`after:${predecessor.id}`);
    expect(window.studio.previewIdeaCardConversion).not.toHaveBeenCalled();
    expect(flow.host.querySelector('.ideas-conversion-preview')).toBeNull();
    await act(async () => { [...flow.host.querySelectorAll<HTMLButtonElement>('.ideas-convert button')]
      .find((button) => button.textContent?.includes('Übernahme prüfen'))!.click(); });
    expect(window.studio.previewIdeaCardConversion).toHaveBeenCalledWith({ projectId: snapshot.project.id,
      ideaId: idea.id, columnId: 'todo', afterCardId: predecessor.id });
    expect(flow.host.querySelector('.ideas-conversion-preview')).toBeTruthy();
    expect(window.studio.convertIdeaToCard).toBeUndefined();
  } finally {
    await act(async () => { flow.root.unmount(); });
    if (flow.previousApi) Object.defineProperty(window, 'studio', flow.previousApi);
    else Reflect.deleteProperty(window, 'studio');
  }
});

it('marks a saved placement stale when the anchor revision changes even if the order is unchanged', async () => {
  const predecessor = { ...card, id: 'source-card', columnId: 'todo', title: 'Renamed task',
    updatedAt: '2027-01-01T00:00:00.000Z' };
  const flow = await renderFlow(false, { ...snapshot, cards: [predecessor] }, undefined,
    { ...idea, placementDraft: { columnId: 'todo', afterCardId: predecessor.id,
      reviewedOrder: [predecessor.id], reviewedAnchorUpdatedAt: idea.updatedAt,
      reviewedBoard: [{ id: predecessor.id, title: 'Source task', updatedAt: idea.updatedAt,
        columnId: 'todo', columnName: 'To Do', position: predecessor.position }] } });
  try {
    await act(async () => { flow.host.querySelector<HTMLButtonElement>('.ideas-note-open')!.click(); });
    expect(flow.host.querySelector('.ideas-placement-draft')?.textContent).toContain('passt nicht mehr');
    expect(flow.host.querySelector('.ideas-placement-draft button')).toBeNull();
    expect(flow.host.querySelector<HTMLSelectElement>('select[aria-label="Position der neuen Karte"]')?.value).toBe('end');
  } finally {
    await act(async () => { flow.root.unmount(); });
    if (flow.previousApi) Object.defineProperty(window, 'studio', flow.previousApi);
    else Reflect.deleteProperty(window, 'studio');
  }
});

it('keeps a stale conversion review from being reused after rejection', async () => {
  const flow = await renderFlow(false);
  try {
    window.studio.previewIdeaCardConversion = vi.fn(async () => ({ projectId: snapshot.project.id, ideaId: idea.id,
      ideaUpdatedAt: idea.updatedAt, requestedColumnId: 'todo', mode: 'create', title: idea.title,
      description: idea.body, cardId: null, columnId: 'todo', columnName: 'To Do', archived: false,
      previewToken: 'reviewed-create' }));
    const convertIdeaToCard = vi.fn(async () => { throw new Error('Idea or card changed since preview. Reload and review it again.'); });
    window.studio.convertIdeaToCard = convertIdeaToCard;
    await act(async () => { flow.host.querySelector<HTMLButtonElement>('.ideas-note-open')!.click(); });
    await act(async () => { [...flow.host.querySelectorAll<HTMLButtonElement>('.ideas-convert button')]
      .find((button) => button.textContent?.includes('Übernahme prüfen'))!.click(); });
    expect(flow.host.querySelector('.ideas-conversion-preview')?.textContent).toContain('Neue Karte im Board');
    expect(convertIdeaToCard).not.toHaveBeenCalled();
    await act(async () => { flow.host.querySelector<HTMLButtonElement>('.ideas-conversion-actions .primary-button')!.click(); });
    expect(flow.host.querySelector('.ideas-conversion-preview')).toBeNull();
    expect(flow.host.querySelector('[role="alert"]')?.textContent).toBe('Die Idee oder Karte hat sich seit der Vorschau geändert. Lade neu und prüfe noch einmal.');
    expect(convertIdeaToCard).toHaveBeenCalledOnce();
  } finally {
    await act(async () => { flow.root.unmount(); });
    if (flow.previousApi) Object.defineProperty(window, 'studio', flow.previousApi);
    else Reflect.deleteProperty(window, 'studio');
  }
});

it('can review an existing card when no manual destination remains', async () => {
  const projectSnapshot: ProjectSnapshot = { ...snapshot, columns: [{ ...snapshot.columns[0]!, autoStart: true }] };
  const flow = await renderFlow(false, projectSnapshot);
  try {
    const previewIdeaCardConversion = vi.fn(async () => ({ projectId: snapshot.project.id, ideaId: idea.id,
      ideaUpdatedAt: idea.updatedAt, requestedColumnId: '', mode: 'link' as const, title: card.title,
      description: card.description, cardId: card.id, columnId: card.columnId, columnName: 'Review',
      archived: false, previewToken: 'reviewed-link' }));
    window.studio.previewIdeaCardConversion = previewIdeaCardConversion;
    await act(async () => { flow.host.querySelector<HTMLButtonElement>('.ideas-note-open')!.click(); });
    const reviewButton = [...flow.host.querySelectorAll<HTMLButtonElement>('.ideas-convert button')]
      .find((button) => button.textContent?.includes('Übernahme prüfen'))!;
    expect(reviewButton.disabled).toBe(false);
    await act(async () => { reviewButton.click(); });
    expect(previewIdeaCardConversion).toHaveBeenCalledWith({ projectId: snapshot.project.id, ideaId: idea.id, columnId: '' });
    expect(flow.host.querySelector('.ideas-conversion-preview')?.textContent).toContain(card.id);
  } finally {
    await act(async () => { flow.root.unmount(); });
    if (flow.previousApi) Object.defineProperty(window, 'studio', flow.previousApi);
    else Reflect.deleteProperty(window, 'studio');
  }
});

it('explains why a hosted project cannot use the local whiteboard placement', async () => {
  const flow = await renderFlow(true);
  try {
    const action = [...flow.host.querySelectorAll<HTMLButtonElement>('.ideas-note-foot button')]
      .find((button) => button.textContent?.includes('Auf Whiteboard'))!;
    await act(async () => { action.click(); });
    expect(flow.host.querySelector('[role="alert"]')?.textContent).toContain('Teamprojekte');
    expect(flow.whiteboard).not.toHaveBeenCalled();
    expect(flow.createWhiteboardNode).not.toHaveBeenCalled();
    expect(flow.onOpenWhiteboard).not.toHaveBeenCalled();
  } finally {
    await act(async () => { flow.root.unmount(); });
    if (flow.previousApi) Object.defineProperty(window, 'studio', flow.previousApi);
    else Reflect.deleteProperty(window, 'studio');
  }
});
