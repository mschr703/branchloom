// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useStartPreview } from '../../src/renderer/components/CardStartPreview';
import { TeamCardStart } from '../../src/renderer/components/TeamCardStart';
import { startPreviewText } from '../../src/renderer/components/card-start-language';
import { startPartIds, type CardStartRequest, type MemberStartRequest, type StartPackagePreview, type StartPartChoice } from '../../src/shared/start-package';

const full: StartPackagePreview = {
  text: 'Work on this card.\n\nTask: Erntetag anzeigen', characters: 1_900, surplus: 0, attachments: 2, missingCode: [], left: [{ id: 'references', reason: 'size', count: 4 }],
  parts: [{ id: 'title', characters: 40 }, { id: 'description', characters: 700 }, { id: 'criteria', characters: 300, count: 3 },
    { id: 'references', characters: 60, count: 2 }, { id: 'rules', characters: 500, count: 1 }, { id: 'tools', characters: 300 }],
};
const request: CardStartRequest = { cardId: 'beet', agentId: 'worker', useWorktree: true };
let host: HTMLElement, root: Root, answer: StartPackagePreview | Error, current: ReturnType<typeof useStartPreview>;
const read = vi.fn(async (_input: CardStartRequest) => { if (answer instanceof Error) throw answer; return answer; });

function Harness({ input, revision = '1' }: { input: CardStartRequest | null; revision?: string }) {
  current = useStartPreview(input, { revision }, false);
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

  it('explains a mixed picture folder before expansion, without offering access or blocking the start', async () => {
    answer = { ...full, attachments: 0, left: [{ id: 'pictures', reason: 'folder' }] };
    await show(request);
    expect(host.querySelector('details')!.open).toBe(false);
    expect(host.querySelector('.card-start-preview > p[role=status]')?.textContent)
      .toBe('Bilder ausgelassen. In diesem Ordner liegen auch andere Dateien.');
    expect(host.querySelector('summary')!.textContent).not.toContain('Bild');
    expect(boxes().map(box => box.closest('label')!.textContent)).toEqual(['Dateien, Ordner und Links (2)']);
    expect(current.blocked).toBe(false);
    expect(current.request).toEqual(request);

    answer = { ...full, left: [{ id: 'pictures', reason: 'absent' }] };
    await show(request, '2');
    expect(host.textContent).not.toContain('andere Dateien');
    expect(host.textContent).toContain('noch nicht auf diesem Gerät geladen');
  });

  it('keeps the folder reason distinct in saved start receipts in all five languages', () => {
    const folder = { id: 'pictures', reason: 'folder', count: 2 } as const;
    for (const [language, message] of [
      ['de', 'Ordner enthält auch andere Dateien'], ['en', 'the folder also contains other files'],
      ['fr', 'le dossier contient aussi d’autres fichiers'], ['zh-CN', '该文件夹中还有其他文件'], ['ru', 'в папке есть и другие файлы'],
    ] as const) {
      expect(startPreviewText.receipt(language, { ...full, left: [folder] })).toContain(message);
    }
  });

  it('lets only optional parts stay behind, for this start alone', async () => {
    await show(request);
    expect(boxes().map((box) => box.closest('label')!.textContent)).toEqual(['Dateien, Ordner und Links (2)']);
    answer = { ...full, parts: full.parts.filter((part) => part.id !== 'references'), left: [{ id: 'references', reason: 'chosen' }] };
    await act(async () => boxes()[0]!.click());
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(current.request).toEqual({ ...request, leaveOut: ['references'] });
    expect(read).toHaveBeenLastCalledWith({ ...request, leaveOut: ['references'] });
    expect(boxes().map((box) => box.checked)).toEqual([false]);
    await act(async () => current.reset());
    expect(current.request).toEqual(request);
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    await act(async () => boxes()[0]!.click());
    await show({ ...request, cardId: 'other' });
    expect(current.request).toEqual({ ...request, cardId: 'other' });
  });

  it('binds the start to the preview and blocks an incomplete set of project rules', async () => {
    const version = 'a'.repeat(64);
    answer = { ...full, parts: [{ id: 'rules', characters: 100, version }], left: [] };
    await show(request);
    expect(current.request).toMatchObject({ expectedRules: JSON.stringify([['rules', version]]) });
    expect(host.textContent).toContain('Fassung aaaaaaaaaa');
    expect(boxes()).toEqual([]);
    answer = { ...full, left: [{ id: 'rules', reason: 'size', count: 2 }] };
    await show(request, '2');
    expect(current.blocked).toBe(true);
    expect(host.querySelector('[role=alert]')!.textContent).toContain('unvollständig');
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

  it('waits for the revised card even when the prompt is unchanged', async () => {
    await show(request);
    expect(current.blocked).toBe(false);
    let finish!: (value: StartPackagePreview) => void;
    read.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await show(request, '2');
    expect(current.blocked).toBe(true);
    expect(host.querySelector('summary')).toBeNull();
    expect(host.querySelector('[role=status]')?.textContent).toContain('Vorschau wird gelesen');
    await act(async () => finish({ ...full, characters: 2_345 }));
    expect(current.blocked).toBe(false);
    expect(host.querySelector('summary')?.textContent).toContain('2.345 Zeichen');
  });

  it.each<[string, Partial<StartPackagePreview> | Error, boolean]>([
    ['goes on with the rules the person saw', {}, true],
    ['stops where a rule had no room', { left: [{ id: 'rules', reason: 'size' }] }, false],
    ['stops where the text was too long', { surplus: 12 }, false],
    ['stops where nobody could read the card', new Error('Kein Zugriff'), false],
  ])('locks a revised card until it is read, and a start pressed before %s', async (_name, seen, goesOn) => {
    answer = seen instanceof Error ? seen : { ...full, parts: [{ id: 'rules', characters: 500, version: 'seen' }], ...seen };
    await show(request);
    read.mockImplementationOnce(() => new Promise(() => undefined));
    await show(request, '2');
    expect(current.blocked).toBe(true);
    expect(current.reading === true).toBe(goesOn);
    if (goesOn) expect(current.request).toEqual({ ...request, expectedRules: JSON.stringify([['rules', 'seen']]) });
  });

  it('holds back an earlier start once the person has changed what starts', async () => {
    await show(request);
    read.mockImplementationOnce(() => new Promise(() => undefined));
    await show({ ...request, prompt: 'Zuerst die Tests' }, '2');
    expect([current.blocked, current.reading === true]).toEqual([true, false]);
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

  it('waits longer for the end of a sentence where reading holds up the app, but not once the hand leaves the keyboard', async () => {
    const write = async (prompt: string, ms: number) => {
      await act(async () => root.render(<Harness input={{ ...request, prompt }} />));
      await act(async () => { await vi.advanceTimersByTimeAsync(ms); });
    };
    // Git answers for every earlier card.
    read.mockImplementation((_input) => new Promise((resolve) => setTimeout(() => resolve(full), 350)));
    try {
      await show(request);
      await act(async () => { await vi.advanceTimersByTimeAsync(400); });
      expect(read).toHaveBeenCalledTimes(1);
      await write('Beet', 900);
      expect(read).toHaveBeenCalledTimes(1);
      await write('Beet 2', 900);
      expect(read).toHaveBeenCalledTimes(1);
      await act(async () => { await vi.advanceTimersByTimeAsync(700); });
      expect(read).toHaveBeenCalledTimes(2);
      expect(current.blocked).toBe(false);

      // On the way to the button: read as early as before, and only once.
      for (const [index, event] of ['pointermove', 'focusin'].entries()) {
        await write(`Beet ${index + 3}`, 200);
        await act(async () => { window.dispatchEvent(new Event(event)); await vi.advanceTimersByTimeAsync(150); });
        expect(read).toHaveBeenCalledTimes(2 + index);
        await act(async () => { await vi.advanceTimersByTimeAsync(50); });
        expect(read).toHaveBeenCalledTimes(3 + index);
        await act(async () => { window.dispatchEvent(new Event(event)); await vi.advanceTimersByTimeAsync(3_000); });
        expect(read).toHaveBeenCalledTimes(3 + index);
        expect(current.blocked).toBe(false);
      }

      // Nobody is writing here, so nothing waits longer.
      await act(async () => root.render(<Harness input={{ ...request, prompt: 'Beet 4' }} revision="2" />));
      await act(async () => { await vi.advanceTimersByTimeAsync(400); });
      expect(read).toHaveBeenCalledTimes(5);
    } finally { read.mockImplementation(async () => { if (answer instanceof Error) throw answer; return answer; }); }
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

describe('preview of a start for a team card', () => {
  const member: MemberStartRequest = { workspaceId: 'w', projectId: 'p', cardId: 'beet', expectedMemberId: 'm', expectedRevision: 2, agentId: 'worker' };
  const preview = vi.fn(async (_input: MemberStartRequest): Promise<StartPackagePreview | null> => null);
  const started = vi.fn((_leaveOut: StartPartChoice[] | undefined) => undefined);
  const open = async (more: { request?: MemberStartRequest | null; agreement?: boolean; revision?: string } = {}) => {
    await act(async () => root.render(<TeamCardStart request={member} revision="1" language="de" disabled={false} agreement={false} fallback="Der Agent bekommt die Beschreibung." note="Der Entwurf zählt nicht." code={{ owner: null, fixed: false, here: true, onOpen: () => undefined }}
      asked={{ card: { id: 'beet', projectId: 'p', title: 'Beet', team: { workspaceId: 'w', expectedMemberId: 'm', expectedRevision: 2 } }, active: true, locked: false, start: started }} {...more}>
      {({ blocked, press }) => <button disabled={blocked} onClick={press}>Start</button>}</TeamCardStart>));
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
  };
  const button = () => host.querySelector<HTMLButtonElement>('button')!;
  const parts = full.parts.filter((part) => part.id !== 'references').concat({ id: 'split', characters: 90 });
  beforeEach(() => { vi.stubGlobal('studio', { previewTeamMemberStart: preview }); preview.mockReset(); started.mockClear(); });

  it('shows the exact text and starts with the choice made there, once', async () => {
    preview.mockResolvedValue({ ...full, attachments: 0, parts });
    await open();
    expect(preview).toHaveBeenCalledExactlyOnceWith(member);
    expect(host.querySelector('summary')!.textContent).toContain('Der Agent bekommt: Auftrag, 3 Kriterien');
    expect(host.querySelector('pre')!.textContent).toBe(full.text);
    expect(host.textContent).not.toContain('Der Agent bekommt die Beschreibung.');
    expect(host.textContent).toContain('Der Entwurf zählt nicht.');
    await act(async () => boxes()[0]!.click());
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(preview).toHaveBeenLastCalledWith({ ...member, leaveOut: ['split'] });
    await act(async () => button().click());
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    await act(async () => button().click());
    expect(started.mock.calls).toEqual([[['split'], undefined], [undefined, undefined]]);
  });

  it('prevents a team start with a task preview from an earlier revision', async () => {
    preview.mockResolvedValue({ ...full, attachments: 0, parts, memberTask: 'old-task' });
    await open();
    expect(button().disabled).toBe(false);
    let finish!: (value: StartPackagePreview) => void;
    preview.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    await open({ revision: '2' });
    expect(button().disabled).toBe(true);
    await act(async () => button().click());
    expect(started).not.toHaveBeenCalled();
    await act(async () => finish({ ...full, attachments: 0, parts, memberTask: 'current-task' }));
    await act(async () => button().click());
    expect(started.mock.calls).toEqual([[undefined, undefined, 'current-task']]);
  });

  it('warns about unverifiable rules on older servers or apps only when starting an agent', async () => {
    preview.mockResolvedValue(null);
    await open();
    const notice = 'Ohne vollständige Vorschau lässt sich nicht prüfen, welche Regeln der Agent erhält.';
    expect(host.textContent).toContain(notice);
    expect(button().disabled).toBe(false);
    await open({ request: null });
    expect(host.textContent).toBe('Der Agent bekommt die Beschreibung. Der Entwurf zählt nicht.Start');
    vi.stubGlobal('studio', {});
    await open();
    expect(host.textContent).toContain(notice);
    expect(button().disabled).toBe(false);
  });

  it('says who can read the handoff as long as the agent is asked for one', async () => {
    preview.mockResolvedValue({ ...full, attachments: 0, parts: [...parts, { id: 'report', characters: 600 }] });
    await open();
    expect(host.textContent).toContain('Lesen können sie Mitglieder, die hier Agenten starten dürfen.');
    const box = boxes().at(-1)!;
    expect(box.closest('label')!.textContent).toBe('Bitte um eine Übergabe');
    preview.mockResolvedValue({ ...full, attachments: 0, parts, left: [{ id: 'report', reason: 'chosen' }] });
    await act(async () => box.click());
    await act(async () => { await vi.advanceTimersByTimeAsync(600); });
    expect(preview).toHaveBeenLastCalledWith({ ...member, leaveOut: ['report'] });
    expect(host.textContent).not.toContain('Lesen können sie');
  });

  it('says why there is no preview and that an agreement is added later', async () => {
    preview.mockRejectedValue(new Error('No preview: the card may name credentials or private paths.'));
    await open();
    expect(host.querySelector('[role=alert]')!.textContent).toBe('Keine Vorschau: Die Karte nennt vielleicht Zugangsdaten oder private Pfade.');
    expect(button().disabled).toBe(true);
    preview.mockResolvedValue({ ...full, parts, attachments: 0, surplus: 900 });
    await open({ request: { ...member, expectedRevision: 3 }, agreement: true });
    expect(host.textContent).toContain('Die Team-Absprache kommt beim Start dazu.');
    expect(button().disabled).toBe(true);
  });

  it('does not ask for criteria where nobody can enter them', async () => {
    preview.mockResolvedValue({ ...full, attachments: 0, parts: [{ id: 'title', characters: 40 }] });
    await open();
    expect(host.textContent).toContain('Der Agent bekommt: Auftrag');
    expect(host.textContent).not.toContain('keine Abnahmekriterien');
  });
});
