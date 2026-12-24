// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, onTestFinished, vi } from 'vitest';
import { AgentModelFields, AgentSetupLine, agentSetup, levelChoices, levelNeedsProof, useCodexModels } from '../../src/renderer/components/AgentSetup';
import { UiLanguageContext } from '../../src/renderer/ui-language';

const nora = { name: 'Nora', kind: 'codex' as const, model: 'model-a', effort: 'high' as const };

it('names agent, provider, model and level in one fixed order', () => {
  expect(agentSetup(nora, 'de')).toBe('Nora · Codex · model-a · High');
  expect(agentSetup({ ...nora, effort: 'xhigh' }, 'de')).toBe('Nora · Codex · model-a · Extra High');
  expect(agentSetup({ ...nora, effort: 'xhigh' }, 'fr')).toBe('Nora · Codex · model-a · Très élevé');
  expect(agentSetup({ ...nora, kind: 'antigravity', effort: 'max' }, 'en')).toBe('Nora · Antigravity CLI · model-a · Max');
});

it('says where an inherited model comes from and never presents a CLI default as a chosen value', () => {
  expect(agentSetup({ ...nora, modelFrom: 'profile' }, 'de')).toBe('Nora · Codex · model-a (Profil) · High');
  expect(agentSetup({ ...nora, effort: null }, 'de')).toBe('Nora · Codex · model-a · Denkstufe: CLI-Standard');
  expect(agentSetup({ ...nora, model: null }, 'de')).toBe('Nora · Codex · Modell: CLI-Standard · High');
  expect(agentSetup({ ...nora, model: null, effort: null }, 'de')).toBe('Nora · Codex · CLI-Standard');
});

it('leaves out what an older host does not report and does not repeat the provider', () => {
  expect(agentSetup({ ...nora, model: undefined }, 'de')).toBe('Nora · Codex · High');
  expect(agentSetup({ name: 'Nora', kind: undefined, model: undefined, effort: undefined }, 'de')).toBe('Nora');
  expect(agentSetup({ ...nora, name: 'Codex CLI' }, 'de')).toBe('Codex CLI · model-a · High');
  // A level from a newer version stays readable instead of disappearing.
  expect(agentSetup({ ...nora, effort: 'persistent' }, 'de')).toBe('Nora · Codex · model-a · persistent');
});

it('shows the same text next to the agent symbol', () => {
  const html = renderToStaticMarkup(<UiLanguageContext.Provider value="de"><AgentSetupLine {...nora} /></UiLanguageContext.Provider>);
  const host = document.createElement('div');
  host.innerHTML = html;
  expect(host.querySelector('.agent-identity__name')?.textContent).toBe('Nora');
  expect(host.querySelector('.agent-setup-details')?.textContent).toBe('Codex · model-a · High');
});

it('offers only levels that this device has verified for the chosen model', () => {
  const models = [{ id: 'model-a', efforts: ['low' as const, 'high' as const, 'xhigh' as const] }];
  const choice = { kind: 'codex' as const, model: 'model-a', effort: null, models };
  expect(levelChoices(choice)).toEqual({ levels: ['low', 'high', 'xhigh'], problem: null });
  expect(levelChoices({ ...choice, effort: 'medium' })).toEqual({ levels: ['low', 'high', 'xhigh'], problem: 'unverified' });
  expect(levelChoices({ ...choice, model: null })).toEqual({ levels: [], problem: 'model' });
  expect(levelChoices({ ...choice, model: 'model-b' })).toEqual({ levels: [], problem: 'catalog' });
  expect(levelChoices({ ...choice, model: null, effort: 'high' })).toEqual({ levels: [], problem: 'unverified' });
  // Still reading. No claim in either direction.
  expect(levelChoices({ ...choice, effort: 'high', models: undefined })).toEqual({ levels: [], problem: null });
  expect(levelChoices({ ...choice, kind: 'antigravity' })).toEqual({ levels: [], problem: 'provider' });
});

it('offers with Claude Code the levels of the place, because it does not say what a model has', () => {
  const choice = { kind: 'claude' as const, model: null, effort: null, models: [] };
  expect(levelChoices(choice)).toEqual({ levels: ['low', 'medium', 'high', 'xhigh', 'max'], problem: null });
  expect(levelChoices({ ...choice, place: ['low', 'high'] })).toEqual({ levels: ['low', 'high'], problem: null });
  expect(levelChoices({ ...choice, place: ['low', 'high'], effort: 'high' })).toEqual({ levels: ['low', 'high'], problem: 'unreported' });
  // A level from before can be one that this place never starts.
  expect(levelChoices({ ...choice, place: ['low', 'high'], effort: 'max' })).toEqual({ levels: ['low', 'high'], problem: 'unverified' });
});

it('checks the Codex catalog again on request and ignores an older answer that arrives late', async () => {
  const answers: Array<(value: unknown) => void> = [];
  const codexModels = vi.fn(() => new Promise((resolve, reject) => {
    answers.push(value => value instanceof Error ? reject(value) : resolve(value));
  }));
  vi.stubGlobal('studio', { codexModels });
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  onTestFinished(async () => { await act(async () => root.unmount()); vi.unstubAllGlobals(); });
  function Fields() {
    return <AgentModelFields profile={{ kind: 'codex', model: 'model-a' }} model="" effort="" codex={useCodexModels(true)}
      onModel={() => undefined} onEffort={() => undefined} />;
  }
  await act(async () => root.render(<UiLanguageContext.Provider value="de"><Fields /></UiLanguageContext.Provider>));
  const levels = () => [...host.querySelectorAll('.agent-setup-level option')].slice(1).map(option => option.textContent);
  const recheck = () => [...host.querySelectorAll('button')].find(button => button.textContent === 'Erneut prüfen');
  // An unreadable catalog verifies nothing. It offers no level and a way to check again.
  await act(async () => answers[0]!(new Error('unreadable')));
  expect(levels()).toEqual([]);
  expect(recheck()).toBeTruthy();
  await act(async () => recheck()!.click());
  await act(async () => recheck()!.click());
  await act(async () => answers[2]!([{ id: 'model-a', efforts: ['high'] }]));
  await act(async () => answers[1]!([{ id: 'model-a', efforts: ['low', 'medium'] }]));
  expect(levels()).toEqual(['High']);
  expect(recheck()).toBeUndefined();
});

it('asks for proof as soon as agent, model or level differ from what is saved', () => {
  const profile = { ...nora, id: 'nora', command: 'codex', args: [], enabled: true };
  const saved = { agentId: 'nora', model: 'model-old', effort: 'medium' as const };
  const same = { model: 'model-old', effort: 'medium' as const };
  const proof = (agent: typeof profile, values: Parameters<typeof levelNeedsProof>[1]) => levelNeedsProof(agent, values, saved, []);
  expect(proof(profile, same)).toBe(false);
  expect(proof({ ...profile, id: 'ida' }, same)).toBe(true);
  expect(proof(profile, { ...same, model: 'model-new' })).toBe(true);
  expect(proof(profile, { ...same, effort: 'high' })).toBe(true);
  // Without a level the CLI decides, and that needs no proof.
  expect(proof(profile, { model: 'model-new', effort: '' })).toBe(false);
});
