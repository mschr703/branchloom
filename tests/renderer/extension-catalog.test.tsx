// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { it, expect, vi, onTestFinished } from 'vitest';
import { ExtensionCatalog } from '../../src/renderer/components/ExtensionCatalog';
import { descriptors } from '../../src/shared/extensions';
import { SharedProjectNavigation, WorkspaceNavigation } from '../../src/renderer/components/WorkspaceNavigation';
import { renderToStaticMarkup } from 'react-dom/server';

it('requires a separate access decision before installing on a device', async () => {
  const list = descriptors.map(entry => ({ ...entry, installed:false, enabled:false, review:false }));
  const change = vi.fn(async () => list.map(e => e.id === 'studio-models' ? {...e,installed:true,enabled:true} : e));
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT',true);
  vi.stubGlobal('studio',{extensionCatalog: async () => list,changeExtension:change});
  const proto = HTMLDialogElement.prototype;
  const restore = (['showModal','close'] as const).map(method => {
    const saved = Object.getOwnPropertyDescriptor(proto,method);
    Object.defineProperty(proto,method,{configurable:true,value() {}});
    return () => saved ? Object.defineProperty(proto,method,saved) : Reflect.deleteProperty(proto,method);
  });
  const el=document.createElement('div');
  const root=createRoot(el);
  onTestFinished(()=>{ act(()=>root.unmount()); restore.forEach(clean=>clean());vi.unstubAllGlobals(); });
  const manage = vi.fn();
  await act(async()=>root.render(<ExtensionCatalog language="en" onClose={vi.fn()} onManage={manage} />));
  const click=async (name:string)=>act(async()=>Array.from(el.querySelectorAll('button')).find(b=>b.textContent===name)!.click());
  const filter = el.querySelector<HTMLSelectElement>('select[aria-label="Topic"]')!;
  const topic = async (value: string) => act(async () => {
    filter.value = value;
    filter.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await topic('design');
  expect(el.textContent).toContain('Studio Models');
  expect(el.textContent).not.toContain('Repository Report');
  await click('Studio Models');
  expect(el.textContent).toContain('Required access');
  expect(el.textContent).not.toContain('Allow and install');
  await topic('reviewing');
  expect(el.textContent).toContain('Repository Report');
  expect(el.textContent).not.toContain('Studio Models');
  await topic('');
  await click('Skills');
  expect(el.textContent).not.toContain('Studio Models');
  await click('Create');
  expect(manage).toHaveBeenLastCalledWith({ panel: 'skills', skill: 'design', start: 'own' });
  await click('Roles');await click('Create');
  expect(manage).toHaveBeenLastCalledWith({ panel: 'roles', start: 'own' });
  await click('Plugins');
  expect(el.querySelector('[data-library-panel]')).toBeNull();
  await click('Install');
  expect(change).not.toHaveBeenCalled();
  expect(el.textContent).toContain('fixed read-only Luau');
  await topic('planning');
  expect(el.textContent).not.toContain('Allow and install');
  await topic('');
  expect(el.textContent).not.toContain('Allow and install');
  await click('Install');
  await click('Cancel');
  expect(change).not.toHaveBeenCalled();
  await click('Install');await click('Allow and install');
  expect(change).toHaveBeenCalledWith({id:'studio-models',action:'install',version:'1.0.0'});
  await click('Installed');
  expect(el.textContent).toContain('Disable');
  expect(el.textContent).not.toContain('Repository Report');
});

it('places results after the board for both kinds of project with one selected destination',()=>{
  const props={language:'en',activeView:'board',resultsActive:true,onResults:vi.fn(),onView:vi.fn()} as const;
  for (const component of [<SharedProjectNavigation {...props}/>,<WorkspaceNavigation {...props} decisionCount={0}/>]) {
    const html=renderToStaticMarkup(component);
    expect(html).toContain('>Results</span>');
    expect(html).not.toContain('>Extensions</span>');
    expect(html.indexOf('>Results</span>')).toBeGreaterThan(html.indexOf('>Board</span>'));
    expect(html.match(/aria-current="page"/g)).toHaveLength(1);
  }
});
