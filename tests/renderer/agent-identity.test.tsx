// @vitest-environment jsdom
import { act, type ReactElement } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { AgentIdentity, AgentIdentityProvider, agentOptionLabel } from '../../src/renderer/components/AgentIdentity';
import { AgentView } from '../../src/renderer/components/AgentView';
import { AGENT_ROLES, type AgentPreset, type ProjectSnapshot } from '../../src/shared/types';

const profile: AgentPreset = {
  id: 'a', name: 'Atlas', kind: 'claude', role: 'design', command: 'claude',
  args: ['--model', 'test-model'], model: 'test-model', enabled: false,
};

function render(element: ReactElement) {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(element);
  return host;
}

describe('agent identity', () => {
  it('identifies profiles and sessions by ID while keeping recorded display names', () => {
    const other = { ...profile, id: 'b', kind: 'codex' as const };
    const host = render(<AgentIdentityProvider agents={[profile, other]} sessions={[{ id: 's1', agentId: 'b' }]}>
      <AgentIdentity agentId="a" />
      <AgentIdentity sessionId="s1" name="Earlier name" role="review" />
      <AgentIdentity agentId="gone" name="Atlas" />
    </AgentIdentityProvider>);
    const identities = [...host.querySelectorAll<HTMLElement>('.agent-identity')];
    expect(identities.map((node) => node.title)).toEqual([
      'Atlas · Claude Code · Design', 'Earlier name · Codex · Review', 'Atlas · Anbieter unbekannt',
    ]);
    expect(identities.map((node) => node.textContent)).toEqual(['Atlas', 'Earlier name', 'Atlas']);
    for (const identity of identities) {
      expect(identity.getAttribute('aria-label')).toBe(identity.title);
      expect(identity.tabIndex).toBe(-1);
    }
    // A profile without a role shows no sign for it.
    expect(identities.map((node) => node.querySelectorAll('svg[aria-hidden="true"]').length)).toEqual([2, 2, 1]);
  });

  it('uses explicit overrides including null and never infers a role or provider from a name', () => {
    const host = render(<>
      <AgentIdentity agent={profile} role={null} kind="gemini" />
      <AgentIdentity agent={profile} role={'future' as never} />
      <AgentIdentity name="Codex · Review" />
    </>);
    expect([...host.querySelectorAll<HTMLElement>('.agent-identity')].map((node) => node.title)).toEqual([
      'Atlas · Gemini CLI', 'Atlas · Claude Code', 'Codex · Review · Anbieter unbekannt',
    ]);
  });

  it('gives each provider and purpose a distinct shape and keeps native option labels searchable', () => {
    const kinds = ['codex', 'claude', 'gemini', 'antigravity', 'custom'] as const;
    const providers = kinds.map((kind) => render(<AgentIdentity kind={kind} />).querySelector('.agent-identity__provider')!.innerHTML);
    const roles = AGENT_ROLES.map((role) => render(<AgentIdentity role={role} />).querySelector('.agent-identity__role')!.innerHTML);
    expect(new Set(providers).size).toBe(kinds.length);
    expect(new Set(roles).size).toBe(AGENT_ROLES.length);
    expect(agentOptionLabel(profile)).toBe('Atlas · Claude Code · Design');
    expect(agentOptionLabel(profile, 'testing')).toBe('Atlas · Claude Code · Tests');
    expect(agentOptionLabel({ ...profile, name: 'Claude Code' }, null)).toBe('Claude Code');
    expect(agentOptionLabel({ ...profile, name: 'Codex CLI', kind: 'codex' }, null)).toBe('Codex CLI');
  });
});

afterEach(() => { vi.unstubAllGlobals(); });

it('keeps the existing profile editor and saves or clears a role without changing CLI settings', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const saveAgent = vi.fn(async (agent: AgentPreset) => agent);
  const teamManagerSettings = vi.fn().mockResolvedValue({ workspaceId: 'ws', agentId: null, agentName: null,
    model: null, effort: null, initiative: 'attentive', memberQuestionsEnabled: false, revision: 0, updatedAt: null });
  vi.stubGlobal('studio', {
    teamManagerSettings,
    saveAgent, agentCardMetadataEnabled: async () => false, agentCardMetadataAvailable: async () => true,
    agentCardMetadataAudit: async () => [], agentCapabilityEvidence: async () => [],
    locateAgents: vi.fn().mockResolvedValue([]), detectAgents: vi.fn().mockResolvedValue([]),
    apiContractOverview: async () => ({ versions: [] }),
  });
  const snapshot: ProjectSnapshot = {
    project: { id: 'p', name: 'Fixture', path: '/synthetic', createdAt: '' },
    agents: [profile], cards: [], columns: [], sessions: [], workflows: [], notes: [],
    queue: { projectId: 'p', state: 'off', templateWorkflowId: null, activeWorkflowId: null, pauseReason: null, completedCount: 0, updatedAt: null },
    runPause: { projectId: 'p', state: 'active', requestedAt: null, running: [] },
  };
  const mount = document.createElement('div');
  document.body.append(mount);
  const root = createRoot(mount);
  try {
    await act(async () => { root.render(<AgentView snapshot={snapshot} mutate={(action) => action()} />); });
    expect(window.studio.locateAgents).toHaveBeenCalledExactlyOnceWith({ refresh: false });
    expect(window.studio.detectAgents).not.toHaveBeenCalled();
    expect(mount.querySelector('.team-manager-settings')).toBeNull();
    expect(teamManagerSettings).not.toHaveBeenCalled();
    await act(async () => { root.render(<AgentView snapshot={{ ...snapshot, team: { workspaceId: 'ws', revisions: {} } }}
      mutate={(action) => action()} />); });
    expect(teamManagerSettings).toHaveBeenCalledWith('ws');
    expect(mount.querySelector('.team-manager-settings summary')?.textContent).toContain('Team-Manager');
    expect(mount.querySelector('.agent-capability-select')?.textContent).toContain('Bisherige Aktionen von');
    expect(mount.querySelector('.agent-capability-select option')?.textContent).toBe(agentOptionLabel(profile));
    for (const value of ['research', '']) {
      await act(async () => { mount.querySelector<HTMLElement>('.preset-item .agent-identity__name')!.click(); });
      const field = mount.querySelector<HTMLSelectElement>('.dialog select[name="role"]')!;
      expect(field.value).toBe('design');
      expect(field.labels?.[0]?.textContent).toContain('Rolle');
      expect([...field.options].map((option) => option.value)).toEqual(['', ...AGENT_ROLES]);
      await act(async () => {
        field.value = value;
        field.dispatchEvent(new Event('change', { bubbles: true }));
      });
      await act(async () => { mount.querySelector<HTMLButtonElement>('.dialog button[type="submit"]')!.click(); });
      expect(saveAgent).toHaveBeenLastCalledWith({ ...profile, role: value || null });
      expect(mount.querySelector('.modal-backdrop')).toBeNull();
    }
    await act(async () => { mount.querySelector<HTMLButtonElement>('.view-header .primary-button')!.click(); });
    expect(mount.querySelector<HTMLSelectElement>('.dialog select[name="role"]')?.value).toBe('');
  } finally {
    await act(async () => { root.unmount(); });
    mount.remove();
  }
});
