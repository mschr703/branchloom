// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi } from 'vitest';
import { CreationPage } from '../../src/renderer/components/CreationPage';
import { RobloxSetup } from '../../src/renderer/components/RobloxSetup';
import { navigationDestination, reportedView } from '../../src/renderer/project-views';
import type { CreationScope } from '../../src/shared/creations';

vi.mock('../../src/renderer/components/CreationStudio', () => ({
  CreationStudio: ({scope}: {scope: CreationScope}) => <output>{JSON.stringify(scope)}</output>
}));

async function mount() {
  const box = document.createElement('div'), root = createRoot(box);
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  return { box, render: async (element: React.ReactNode) => {
    await act(async () => { root.render(element); });
  }, finish: async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); } };
}

it('opens one creation workspace in both contexts, with no local fallback on a team identity mismatch', async () => {
  const ui = await mount();
  let member = 'me';
  vi.stubGlobal('studio', { teamWorkspace: async () => ({ member: { id: member }, projects: [{ id: 'proj' }] }) });
  const actions = { onOpenCard: vi.fn(), onOpenAgents: vi.fn(), language: 'de' as const };
  try {
    await ui.render(<CreationPage {...actions} source={{local:{projectId:'proj',cards:[]}}} />);
    expect(ui.box.querySelector('h2')?.textContent).toBe('Erstellen');
    expect(JSON.parse(ui.box.querySelector('output')!.textContent!)).toEqual({projectId:'proj'});
    const team = {projectId:'proj',workspaceId:'workspace',expectedMemberId:'me'};
    await ui.render(<CreationPage {...actions} source={{team}} />);
    expect(JSON.parse(ui.box.querySelector('output')!.textContent!)).toEqual({projectId:'proj',team:{workspaceId:'workspace',expectedMemberId:'me'}});
    member = 'different';
    await act(async () => { window.dispatchEvent(new Event('focus')); });
    expect(ui.box.querySelector('output')).toBeNull();
    expect(reportedView('create')).toBe('design');
    expect(navigationDestination('create')).toBe('create');
  } finally { await ui.finish(); }
});

it('inspects locally and requires an explicit action to install an MVP tool', async () => {
  const ui = await mount();
  const deviceTools = vi.fn(async () => ({studio:true,tools:[{id:'rojo',name:'Rojo',source:'github.com',version:'7.8.1',bytes:4889294,space:48,state:'available'}]}));
  vi.stubGlobal('studio', {deviceTools});
  try {
    await ui.render(<RobloxSetup language="de" packId="roblox-dev" />);
    expect(ui.box.textContent).not.toContain('Installieren');
    await ui.render(<RobloxSetup language="de" packId="roblox-game" />);
    expect(ui.box.textContent).toContain('github.com');
    expect(deviceTools.mock.calls).toEqual([[{action:'inspect'}]]);
    const button = [...ui.box.querySelectorAll('button')].find(b => b.textContent === 'Installieren');
    await act(async () => button!.click());
    expect(deviceTools).toHaveBeenLastCalledWith({action:'install', tool:'rojo'});
  } finally { await ui.finish(); }
});
