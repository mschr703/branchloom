// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStartPreview } from '../../src/renderer/components/CardStartPreview';
import { startPreviewText } from '../../src/renderer/components/card-start-language';
import { startPartIds, type CardStartRequest, type StartPackagePreview } from '../../src/shared/start-package';

const full: StartPackagePreview = {
  text: 'Work on this card.\n\nTask: Erntetag anzeigen', characters: 1_900, surplus: 0, attachments: 2, missingCode: [], left: [{ id: 'rules', reason: 'size', count: 4 }],
  parts: [{ id: 'title', characters: 40 }, { id: 'description', characters: 700 }, { id: 'criteria', characters: 300, count: 3 },
    { id: 'references', characters: 60, count: 2 }, { id: 'rules', characters: 500, count: 1 }, { id: 'tools', characters: 300 }],
};
const request: CardStartRequest = { cardId: 'beet', agentId: 'worker', useWorktree: true };
let host: HTMLElement, root: Root, answer: StartPackagePreview | Error, current: ReturnType<typeof useStartPreview>;
const read = vi.fn(async (_input: CardStartRequest) => { if (answer instanceof Error) throw answer; return answer; });

function Harness({ input, revision = '1' }: { input: CardStartRequest | null; revision?: string }) {
  current = useStartPreview(input, revision, false);
  return <main>{current.view}</main>;
}
const show = async (input: CardStartRequest | null, revision?: string) => {
  await act(async () => root.render(<Harness input={input} revision={revision} />));
  await act(async () => { await vi.advanceTimersByTimeAsync(600); });
};
const boxes = () => [...host.querySelectorAll<HTMLInputElement>('li input[type=checkbox]')];

beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { previewCardStart: read });
  read.mockClear();
  answer = full;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.useRealTimers(); vi.unstubAllGlobals(); });

describe('preview of a card start', () => {
  it('says in one line what the agent receives and shows the exact text on demand', async () => {
    await show(request);
    expect(read).toHaveBeenCalledExactlyOnceWith(request);
    expect(host.querySelector('summary')!.textContent).toBe('Der Agent bekommt: Auftrag, 3 Kriterien, 2 Dateien oder Links, 1 Projektregel und 1 weiterer Teil · 1.900 Zeichen');
    expect(host.querySelector('pre')!.textContent).toBe(full.text);
    expect(host.textContent).toContain('2 Anhänge gehen nicht mit');
    expect(host.textContent).toContain('4 weitere passen nicht hinein');
    expect(host.textContent).not.toContain('keine Abnahmekriterien');
    expect(current.blocked).toBe(false);
  });

  it('lets only optional parts stay behind, for this start alone', async () => {
    await show(request);
    expect(boxes().map((box) => box.closest('label')!.textContent)).toEqual(['Dateien, Ordner und Links (2)', 'Projektregeln (1)']);
    answer = { ...full, parts: full.parts.filter((part) => part.id !== 'references'), left: [{ id: 'references', reason: 'chosen' }] };
    await act(async () => boxes()[0]!.click());
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(current.request).toEqual({ ...request, leaveOut: ['references'] });
    expect(read).toHaveBeenLastCalledWith({ ...request, leaveOut: ['references'] });
    expect(boxes().map((box) => box.checked)).toEqual([false, true]);
    await act(async () => current.reset());
    expect(current.request).toEqual(request);
    await act(async () => boxes()[1]!.click());
    await show({ ...request, cardId: 'other' });
    expect(current.request).toEqual({ ...request, cardId: 'other' });
  });

  it('refuses a start that is too long and says by how much', async () => {
    answer = { ...full, characters: 31_250, surplus: 1_250 };
    await show(request);
    expect(current.blocked).toBe(true);
    expect(host.querySelector('[role=alert]')!.textContent).toContain('1.250 Zeichen zu lang');
    answer = full;
    await show({ ...request, prompt: 'Kurz' });
    expect(current.blocked).toBe(false);
  });

  it('hints at missing criteria without stopping anyone', async () => {
    answer = { ...full, attachments: 0, parts: full.parts.filter((part) => part.id !== 'criteria') };
    await show(request);
    expect(host.textContent).toContain('keine Abnahmekriterien');
    expect(host.textContent).not.toContain('Anh');
    expect(current.blocked).toBe(false);
  });

  it('reads again after a change on the card, once typing pauses, and never shows an answer that is out of date', async () => {
    await show(request);
    await act(async () => root.render(<Harness input={{ ...request, prompt: 'B' }} />));
    await act(async () => { await vi.advanceTimersByTimeAsync(100); });
    await show({ ...request, prompt: 'Beet 2' });
    expect(read).toHaveBeenCalledTimes(2);
    await show({ ...request, prompt: 'Beet 2' }, '2');
    expect(read).toHaveBeenCalledTimes(3);
    let late!: (value: StartPackagePreview) => void;
    read.mockImplementationOnce(() => new Promise((resolve) => { late = resolve; }));
    await show({ ...request, prompt: 'Beet 3' });
    answer = { ...full, characters: 2_000 };
    await show({ ...request, prompt: 'Beet 4' });
    await act(async () => late({ ...full, characters: 9_999 }));
    expect(host.querySelector('summary')!.textContent).toContain('2.000 Zeichen');
  });

  it('passes on why nothing can start and stays away without an agent or a new enough app', async () => {
    answer = new Error("Error invoking remote method 'studio:previewCardStart': Error: Modellübergabe gesperrt: Kartentitel, Zeile 1 (API-Schlüssel). Entferne sensible Werte und versuche es erneut.");
    await show(request);
    expect(host.querySelector('[role=alert]')!.textContent).toContain('API-Schlüssel');
    expect(host.querySelector('pre')).toBeNull();
    await show(null);
    expect(host.textContent).toBe('');
    vi.stubGlobal('studio', {});
    await show(request, '3');
    expect(host.textContent).toBe('');
  });

  it('names every part in five languages', () => {
    for (const language of ['de', 'en', 'fr', 'zh-CN', 'ru'] as const) {
      const names = startPartIds.map((id) => startPreviewText.part(language, id));
      expect(new Set(names).size).toBe(startPartIds.length);
      if (language !== 'de') expect(names.join()).not.toMatch(/Beschreibung|Abnahme|Dateien/);
    }
  });
});
