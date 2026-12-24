// @vitest-environment jsdom
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { IdeasView } from '../../src/renderer/components/IdeasView';
import { ProjectViewTabs } from '../../src/renderer/components/ProjectViewTabs';
import { WorkflowView } from '../../src/renderer/components/WorkflowView';
import type { ProjectSnapshot } from '../../src/shared/types';

const snapshot: ProjectSnapshot = {
  project: { id: 'project', name: 'Synthetic project', path: 'C:\\synthetic', createdAt: '2026-01-01T00:00:00Z' },
  columns: [{ id: 'todo', projectId: 'project', name: 'To Do', position: 0, autoStart: false, agentId: null, model: null, effort: null }],
  cards: [], agents: [], sessions: [], workflows: [], notes: [],
  queue: { projectId: 'project', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
};

afterEach(() => { vi.unstubAllGlobals(); document.body.replaceChildren(); });

describe('planning view navigation', () => {
  it('marks only the current view and keeps the others as native buttons', () => {
    const html = renderToStaticMarkup(createElement(ProjectViewTabs, { active: 'workflows', onNavigate: () => undefined }));
    expect(html).toContain('aria-label="Projektansichten"');
    expect(html).toContain('data-planning-view="workflows"');
    expect(html).toContain('<span class="is-active" aria-current="page">Workflows</span>');
    expect(html).toContain('>Board</button>');
    expect(html).toContain('>Ideenraum</button>');
    const english = renderToStaticMarkup(createElement(ProjectViewTabs, { active: 'workflows', language: 'en', onNavigate: () => undefined }));
    expect(english).toContain('aria-label="Project views"');
    expect(english).toContain('>Ideas</button>');
  });

  it('keeps the project switcher visible above the workflow controls', () => {
    const html = renderToStaticMarkup(<WorkflowView snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onNavigate={() => undefined} />);
    expect(html).toContain('<span class="is-active" aria-current="page">Workflows</span>');
    expect(html.indexOf('aria-label="Projektansichten"')).toBeLessThan(html.indexOf('Neuer Workflow'));
    expect(html).toContain('>Board</button>');
  });

  it('names the ideas page and leaves switching views to the sidebar', async () => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    const ideas = vi.fn().mockResolvedValue([]);
    vi.stubGlobal('studio', { ideas });
    const show = () => act(async () => root.render(<IdeasView key={ideas.mock.calls.length} snapshot={snapshot} mutate={async <T,>(action: () => Promise<T>) => action()} onOpenCard={() => undefined} onNavigate={() => undefined} />));
    try {
      await show();
      expect(host.querySelector('.ideas-heading h2')?.textContent).toBe('Ideenraum');
      expect(host.querySelector('[aria-label="Projektansichten"]')).toBeNull();
      // The sentence explains an empty page. Once there are ideas, they speak for themselves.
      expect(host.querySelector('.ideas-heading p')?.textContent).toContain('Schreib den Gedanken auf');
      ideas.mockResolvedValue([{ id: 'idea', projectId: 'project', title: 'Sort the archive', body: '', category: 'idea', status: 'inbox', updatedAt: '2026-01-02T00:00:00Z', createdAt: '2026-01-02T00:00:00Z' }]);
      await show();
      expect(host.textContent).toContain('Sort the archive');
      expect(host.querySelector('.ideas-heading p')).toBeNull();
    } finally { await act(async () => { root.unmount(); }); }
  });
});
