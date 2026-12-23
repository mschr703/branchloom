// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { DesignVoiceTask } from '../../src/renderer/components/DesignVoiceTask';
import { designRequestPhrases } from '../../src/renderer/components/design-request-phrases-language';
import type { DesignSelection } from '../../src/shared/design-inspection';
import type { Column } from '../../src/shared/types';
import { clearShown, failuresInEnglish, leftInGerman, press, show } from './shown-language';

const voice = vi.hoisted(() => ({ state: 'idle', error: '', toggle: () => undefined, cancel: () => undefined }));
vi.mock('../../src/renderer/use-voice-clip', () => ({ useVoiceClip: () => voice }));

const others = ['en', 'fr', 'zh-CN', 'ru'] as const;
const selection: DesignSelection = { id: 'selection', projectId: 'garden', sourceUrl: 'http://127.0.0.1:5173/beds', selector: 'button#water', tag: 'button', text: 'Water', styles: {}, tokens: [], capturedAt: '2026-12-12T18:05:00.000Z' };
const columns: Column[] = [{ id: 'beds', projectId: 'garden', name: 'Beds', position: 0, autoStart: false, agentId: null, model: null, effort: null }];
const changed = 'Design-Beleg wurde geändert. Quelle erneut vorbereiten.';

const open = (language: 'de' | typeof others[number], more: object = {}, props: Partial<Parameters<typeof DesignVoiceTask>[0]> = {}) => show(language, {
  designTaskCandidate: async () => ({ fingerprint: 'seen' }), createCardFromDesignRequest: async () => ({ id: 'card' }), ...more,
}, <DesignVoiceTask projectId="garden" selection={selection} prefillDescription="Make it larger" columns={columns} queueState="off" onOpenCard={() => undefined} onCreated={() => undefined} onCancel={() => undefined} {...props} />);
const save = (host: HTMLElement) => act(async () => { host.querySelector('form')!.requestSubmit(); });

beforeEach(() => { voice.state = 'idle'; });
afterEach(clearShown);

it.each(others)('asks for a design change in %s', async language => {
  for (const [state, props] of [['idle', {}], ['recording', {}], ['working', {}], ['idle', { queueState: 'running' }], ['idle', { prefillDescription: 'x'.repeat(5001) }]] as const) {
    voice.state = state;
    const host = await open(language, {}, props);
    expect(leftInGerman(host, language, designRequestPhrases, ['Deutsch'])).toEqual([]);
    expect(host.textContent).not.toMatch(/undefined|\{\d/);
    await clearShown();
  }
});

it.each(others)('confirms the saved card in %s and says when the board stays behind', async language => {
  const host = await open(language, {}, { onCreated: async () => { throw new Error("Error invoking remote method 'studio:snapshot': Error: Project not found"); } });
  await save(host);
  expect(host.querySelector('[role="status"] button')).not.toBeNull();
  expect(leftInGerman(host, language, designRequestPhrases, [])).toEqual([]);
  expect(host.querySelector('[role="alert"]')!.textContent).not.toMatch(/invoking|Karte/);
  if (language !== 'en') expect(host.querySelector('[role="alert"]')!.textContent).not.toContain('Project not found');
});

it.each(others)('says in %s why the card was not saved or opened', async language => {
  let host = await open(language, { createCardFromDesignRequest: async () => { throw new Error(changed); } });
  await save(host);
  expect(host.querySelector('[role="alert"]')!.textContent).not.toBe(changed);
  expect(leftInGerman(host, language, designRequestPhrases, [])).toEqual([]);
  await clearShown();
  host = await open(language, {}, { onOpenCard: async () => { throw new Error('Project not found'); } });
  await save(host);
  await press(host, '[role="status"] button');
  if (language !== 'en') expect(failuresInEnglish(host)).toEqual([]);
});

it('keeps the German wording', async () => {
  const host = await open('de');
  for (const wording of ['Änderungswunsch für dieses Element', 'Gespeicherter Beleg: button · button#water', 'Quelle: http://127.0.0.1:5173/beds', 'Wunsch aufnehmen', 'Diktatsprache: Deutsch. Text vor dem Speichern prüfen und bearbeiten.', 'Karte mit Beleg speichern'])
    expect(host.textContent).toContain(wording);
});
