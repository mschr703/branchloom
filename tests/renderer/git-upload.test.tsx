// @vitest-environment jsdom
import { act, type ReactNode } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { GitUpload, GitUploadNotice, GitUploadSwitch } from '../../src/renderer/components/GitUpload';
import { gitUploadText } from '../../src/renderer/components/git-upload-language';
import type { LanguagePreference } from '../../src/renderer/language';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import type { GitUploadProblem, GitUploadView } from '../../src/shared/git-upload';

const target = { place: 'here', address: 'github.com/mara/shop', branch: 'main' };
const view = (change: Partial<GitUploadView> = {}): GitUploadView => ({ repositoryId: 'r1', on: false, target, open: false, busy: false, problem: null, own: 0, waiting: true, lastSuccessAt: null, nextAt: null, ...change });
const scope = { projectId: 'p1' };

let host: HTMLElement, root: Root, now: GitUploadView | null, tell: (repositoryId: string) => void;
const studio = { gitUpload: vi.fn(), setGitUpload: vi.fn(), uploadGitNow: vi.fn(), onGitUpload: vi.fn() };
beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  localStorage.clear();
  now = view();
  studio.gitUpload.mockReset().mockImplementation(async () => now);
  studio.setGitUpload.mockReset().mockImplementation(async ({ on }: { on: boolean }) => now = { ...now!, on, waiting: false, lastSuccessAt: on ? '2026-12-25T10:00:00.000Z' : null });
  studio.uploadGitNow.mockReset().mockImplementation(async () => now = { ...now!, problem: null, waiting: false, lastSuccessAt: '2026-12-25T10:00:00.000Z' });
  studio.onGitUpload.mockReset().mockImplementation((callback: typeof tell) => { tell = callback; return () => undefined; });
  Object.defineProperty(window, 'studio', { configurable: true, value: studio });
  host = document.body.appendChild(document.createElement('div')); root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); });

const show = (node: ReactNode, language: LanguagePreference = 'de') => act(async () => root.render(<UiLanguageContext value={language}>{node}</UiLanguageContext>));
const buttons = () => [...host.querySelectorAll('button')].map(item => item.textContent || item.getAttribute('aria-label'));
const press = (text: string) => act(async () => [...host.querySelectorAll('button')].find(item => (item.textContent || item.getAttribute('aria-label')) === text)!.click());
const changed = (next: Partial<GitUploadView>) => act(async () => { now = { ...now!, ...next }; tell('r1'); });
const box = () => host.querySelector<HTMLInputElement>('input[type=checkbox]')!;

describe('after an adoption', () => {
  it('offers to switch it on and says where everything goes', async () => {
    await show(<GitUpload scope={scope} fresh />);
    expect(studio.gitUpload).toHaveBeenCalledWith({ ...scope, look: true });
    expect(host.textContent).toContain('Nach jedem Übernehmen von selbst zu github.com/mara/shop hochladen?');
    expect(host.textContent).toContain('Branch main');
    expect(host.textContent).not.toContain('öffentlich');
    await press('Einschalten');
    expect(studio.setGitUpload).toHaveBeenCalledExactlyOnceWith({ ...scope, on: true, place: 'here' });
    expect(host.textContent).toBe('Hochgeladen zu github.com/mara/shop.');
  });

  it('warns about a public repository, and says when nobody could tell', async () => {
    now = view({ open: true });
    await show(<GitUpload scope={scope} fresh />);
    expect(host.textContent).toContain('Dieses Repository ist öffentlich. Jeder kann lesen, was hochgeladen wird.');
    expect(buttons()).toEqual(['Trotzdem einschalten', 'Nicht mehr fragen']);
    now = view({ open: null });
    await show(<GitUpload key="again" scope={scope} fresh />);
    expect(host.textContent).toContain('Ob es öffentlich ist, konnte Branchloom nicht prüfen.');
  });

  it('stays away once somebody said no, and without a place to upload to', async () => {
    await show(<GitUpload scope={scope} fresh />);
    await press('Nicht mehr fragen');
    expect(host.textContent).toBe('');
    await show(<GitUpload key="again" scope={scope} fresh />);
    expect(host.textContent).toBe('');
    localStorage.clear(); now = view({ target: null });
    await show(<GitUpload key="without" scope={scope} fresh />);
    expect(host.textContent).toBe('');
    studio.gitUpload.mockRejectedValue(new Error('No repository.'));
    await show(<GitUpload key="broken" scope={scope} fresh />);
    expect(host.textContent).toBe('');
  });

  it('offers nothing and praises nothing for an adoption from another day, but still says what went wrong', async () => {
    await show(<GitUpload scope={scope} fresh={false} />);
    expect(host.textContent).toBe('');
    // Nobody is asked about the repository for that.
    expect(studio.gitUpload).toHaveBeenCalledExactlyOnceWith(scope);
    now = view({ on: true, waiting: false, lastSuccessAt: '2026-12-25T10:00:00.000Z' });
    await show(<GitUpload key="done" scope={scope} fresh={false} />);
    expect(host.textContent).toBe('');
    await changed({ problem: 'denied' });
    expect(host.textContent).toContain('Dein Konto darf zu github.com/mara/shop nichts hochladen.');
  });

  it('follows the upload until it is there', async () => {
    now = view({ on: true, busy: true });
    await show(<GitUpload scope={scope} fresh />);
    expect(host.textContent).toBe('Wird zu github.com/mara/shop hochgeladen …');
    await changed({ busy: false, waiting: false, lastSuccessAt: '2026-12-25T10:00:00.000Z' });
    expect(host.textContent).toBe('Hochgeladen zu github.com/mara/shop.');
    await act(async () => tell('another'));
    expect(studio.gitUpload).toHaveBeenCalledTimes(2);
  });

  it.each<[GitUploadProblem, Partial<GitUploadView>, string, string]>([
    ['offline', {}, 'github.com/mara/shop ist gerade nicht erreichbar. Branchloom lädt das Übernommene bald von selbst hoch.', 'Nochmal versuchen'],
    ['failed', {}, 'Das Hochladen hat nicht geklappt. Branchloom versucht es bald wieder.', 'Nochmal versuchen'],
    ['behind', {}, 'Auf github.com/mara/shop liegt schon etwas Neueres. Hole es zuerst in deinen Projektordner, zum Beispiel mit „Pull origin“ in GitHub Desktop.', 'Nochmal versuchen'],
    ['own-commits', { own: 2 }, '2 eigene Commits sind noch nicht hochgeladen. Sie würden mitgehen.', 'Alles hochladen'],
    ['own-commits', { own: 1 }, '1 eigener Commit ist noch nicht hochgeladen. Er würde mitgehen.', 'Alles hochladen'],
    ['moved', {}, 'Dein Projektordner gehört jetzt zu github.com/mara/shop, Branch main. Soll Branchloom künftig dorthin hochladen?', 'Dorthin hochladen'],
    ['moved', { target: null }, 'Dein Projektordner hat gerade kein eindeutiges Ziel. Wechsle dort zurück auf den Branch, der hochgeladen werden soll.', 'Nochmal versuchen'],
    ['check', {}, 'Dieses Projekt prüft selbst, bevor etwas hochgeladen wird. Diese Prüfung startet nur mit deinem Klick.', 'Prüfen und hochladen'],
    ['check-failed', {}, 'Die eigene Prüfung des Projekts hat das Hochladen gestoppt.', 'Nochmal versuchen'],
    ['sign-in', {}, 'Git ist auf diesem Gerät nicht angemeldet. Lade einmal selbst hoch, zum Beispiel mit „Push origin“ in GitHub Desktop.', 'Nochmal versuchen'],
    ['program', {}, 'Git ist auf diesem Gerät nicht angemeldet. Lade einmal selbst hoch, zum Beispiel mit „Push origin“ in GitHub Desktop.', 'Nochmal versuchen'],
    ['denied', {}, 'Dein Konto darf zu github.com/mara/shop nichts hochladen.', 'Nochmal versuchen'],
    ['refused', {}, 'github.com/mara/shop hat das Hochladen abgelehnt, zum Beispiel wegen einer Regel für den Branch main oder wegen eines Zugangsschlüssels in einer Datei.', 'Nochmal versuchen'],
    ['large', {}, 'Eine Datei ist zu groß für github.com/mara/shop. GitHub nimmt höchstens 100 MB je Datei.', 'Nochmal versuchen'],
    ['missing', {}, 'github.com/mara/shop gibt es nicht, oder dein Konto hat keinen Zugriff darauf.', 'Nochmal versuchen'],
  ])('says what to do: %s', async (problem, change, text, button) => {
    now = view({ on: true, problem, ...change });
    await show(<GitUpload scope={scope} fresh />);
    expect(host.querySelector('p')!.textContent).toBe(text);
    expect(buttons()).toEqual([button]);
    await press(button);
    if (button === 'Dorthin hochladen') expect(studio.setGitUpload).toHaveBeenCalledExactlyOnceWith({ ...scope, on: true, place: 'here' });
    else expect(studio.uploadGitNow).toHaveBeenCalledExactlyOnceWith({ ...scope, ...problem === 'own-commits' && { own: true } });
  });

  it('warns again before it goes to another place that is public', async () => {
    now = view({ on: true, problem: 'moved', open: true });
    await show(<GitUpload scope={scope} fresh />);
    expect(host.textContent).toContain('Dieses Repository ist öffentlich.');
  });
});

describe('the switch in the settings', () => {
  it('names the place, asks once more for a public one and can be switched off at any time', async () => {
    now = view({ open: true });
    await show(<GitUploadSwitch scope={scope} />);
    expect(host.textContent).toContain('Übernommenes automatisch hochladen');
    expect(host.textContent).toContain('github.com/mara/shop, Branch main');
    await act(async () => box().click());
    expect(studio.setGitUpload).not.toHaveBeenCalled();
    expect(host.textContent).toContain('Jeder kann lesen, was hochgeladen wird.');
    // It does not look switched on before it is.
    expect(box().checked).toBe(false);
    await press('Trotzdem einschalten');
    expect(studio.setGitUpload).toHaveBeenLastCalledWith({ ...scope, on: true, place: 'here' });
    expect(box().checked).toBe(true);
    await act(async () => box().click());
    expect(studio.setGitUpload).toHaveBeenLastCalledWith({ ...scope, on: false });
    expect(box().checked).toBe(false);
  });

  it('switches a private one on with one click', async () => {
    await show(<GitUploadSwitch scope={scope} />);
    await act(async () => box().click());
    expect(studio.setGitUpload).toHaveBeenCalledExactlyOnceWith({ ...scope, on: true, place: 'here' });
    expect(host.textContent).toContain('Zuletzt hochgeladen');
  });

  it('says what is missing without a place, and that the place changed meanwhile', async () => {
    now = view({ target: null });
    await show(<GitUploadSwitch scope={scope} />);
    expect(box().disabled).toBe(true);
    expect(host.textContent).toContain('Dein Projektordner ist mit keinem eindeutigen Ziel verbunden, zum Beispiel einem Repository auf GitHub.');
    now = view();
    await show(<GitUploadSwitch key="again" scope={scope} />);
    studio.setGitUpload.mockRejectedValueOnce(new Error("Error invoking remote method 'setGitUpload': Error: The upload target changed since it was shown."));
    await act(async () => box().click());
    expect(host.querySelector('[role=alert]')!.textContent).toBe('Das Ziel hat sich gerade geändert. Sieh es dir noch einmal an.');
    expect(studio.gitUpload).toHaveBeenCalledTimes(3);
  });
});

describe('the line above every page', () => {
  it('only speaks up when something needs a person or did not work', async () => {
    now = null;
    await show(<GitUploadNotice scope={scope} />);
    expect(studio.gitUpload).toHaveBeenCalledExactlyOnceWith({ ...scope, notice: true });
    expect(host.textContent).toBe('');
    now = view({ on: true, problem: null }); await act(async () => tell('r1'));
    expect(host.textContent).toBe('');
    await changed({ problem: 'offline' });
    expect(host.textContent).toContain('ist gerade nicht erreichbar');
    await press('Nochmal versuchen');
    expect(studio.uploadGitNow).toHaveBeenCalledExactlyOnceWith(scope);
    expect(host.textContent).toBe('');
  });

  it('can be put away until something else is wrong', async () => {
    now = view({ on: true, problem: 'offline' });
    await show(<GitUploadNotice scope={scope} />);
    await press('Hinweis ausblenden');
    expect(host.textContent).toBe('');
    await changed({ problem: 'offline', nextAt: '2026-12-25T11:00:00.000Z' });
    expect(host.textContent).toBe('');
    await changed({ problem: 'behind' });
    expect(host.textContent).toContain('etwas Neueres');
  });

  it('says for a new place whether everybody can read it there before anybody agrees to it', async () => {
    now = view({ on: true, problem: null, open: undefined });
    await show(<GitUploadNotice scope={scope} />);
    const moved = { target: { ...target, place: 'there', address: 'github.com/mara/fork' }, problem: 'moved' as const };
    studio.gitUpload.mockImplementation(async ({ look }: { look?: true }) => ({ ...now!, ...look && { open: true } }));
    await changed(moved);
    expect(studio.gitUpload).toHaveBeenLastCalledWith({ ...scope, look: true });
    expect(host.textContent).toContain('Dein Projektordner gehört jetzt zu github.com/mara/fork, Branch main.');
    expect(host.textContent).toContain('Dieses Repository ist öffentlich.');
    const asked = studio.gitUpload.mock.calls.length;
    await changed({}); await changed({});
    expect(studio.gitUpload.mock.calls.slice(asked).some(([input]) => 'look' in input)).toBe(false);
    expect(host.textContent).toContain('Dieses Repository ist öffentlich.');
  });

  it('is silent while the same is said where the person just adopted something', async () => {
    now = view({ on: true, problem: 'offline' });
    await show(<><GitUploadNotice scope={scope} /><GitUpload scope={scope} fresh /></>);
    expect(host.textContent!.match(/nicht erreichbar/g)).toHaveLength(1);
    await show(<><GitUploadNotice scope={scope} /></>);
    expect(host.textContent).toContain('nicht erreichbar');
  });

  it('asks for nothing without a project and works with an older app part', async () => {
    await show(<GitUploadNotice scope={null} />);
    expect(studio.gitUpload).not.toHaveBeenCalled();
    Object.defineProperty(window, 'studio', { configurable: true, value: {} });
    await show(<><GitUploadNotice key="old" scope={scope} /><GitUpload scope={scope} fresh /><GitUploadSwitch scope={scope} /></>);
    expect(host.textContent).toBe('');
  });
});

it('has every text in every language', () => {
  for (const language of ['en', 'fr', 'zh-CN', 'ru'] as const) for (const key of Object.keys(gitUploadText.book)) {
    const text = gitUploadText.speak(language)(key as never, 1, 'x');
    expect(text, `${language}: ${key}`).toBeTruthy();
    expect(text).not.toBe(gitUploadText.speak('de')(key as never, 1, 'x'));
  }
});
