// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, onTestFinished, vi } from 'vitest';
import './native-dialog';
import type { ProjectCheckConfig, ProjectCheckRequest, ProjectCheckView } from '../../src/shared/project-check';
import type { LanguagePreference } from '../../src/renderer/language';
import { HostedProjectCheck, ProjectCheckButton } from '../../src/renderer/components/ProjectCheck';
import { projectCheckText, measuredDetail } from '../../src/renderer/components/project-check-language';

const scope = { projectId: 'demo' };
const target = { kind: 'project', name: 'Projektstand', id: 'project' } as const;
const studio = { kind: 'studio', name: 'BranchloomQA-Demo.rbxlx', id: 'copy' } as const;
const config: ProjectCheckConfig = {
  goal: 'Eine Fahrt buchen', agentId: 'independent', language: 'de', target, automatic: false, repair: false,
  maxRounds: 2, maxCalls: 3, steps: [{ action: 'text', target: '', expected: 'Bestätigung erscheint' }],
};
function view(fields: Partial<ProjectCheckView> = {}): ProjectCheckView {
  return { revision: 'r1', phase: 'idle', calls: 0, canRepair: true, history: [], message: '',
    profiles: [{ id: config.agentId, name: 'Prüfer · Modell' }], targets: [target], ...fields };
}
const failed = () => view({ config, phase: 'failed', calls: 2, history: [{ at: 1000, phase: 'failed',
  observations: [{ status: 'fail', detail: 'Buchung fehlgeschlagen' }],
  summary: 'Ohne Beleg', target, steps: config.steps }] });
const find = <T extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<T>(selector)!;
function button(label: string) {
  return [...document.querySelectorAll('button')].find(x => (x.getAttribute('aria-label') ?? x.textContent?.trim()) === label)!;
}
const click = (label: string) => act(async () => { button(label).click(); });
const set = (selector: string, value: string) => act(async () => {
  const field = find(selector);
  Object.getOwnPropertyDescriptor(Object.getPrototypeOf(field), 'value')!.set!.call(field, value);
  field.dispatchEvent(new Event(field instanceof HTMLSelectElement ? 'change' : 'input', { bubbles: true }));
});
const confirm = () => vi.spyOn(window, 'confirm').mockReturnValue(true);
const cancel = () => act(async () => { find('dialog').dispatchEvent(new Event('cancel', { cancelable: true })); });
const advance = (n: number) => act(async () => { await vi.advanceTimersByTimeAsync(n); });

async function mount(initial: ProjectCheckView = view(), language: LanguagePreference = 'de',
  remote?: { projectId: string; workspaceId: string; expectedMemberId: string }, teamWorkspace?: () => Promise<unknown>) {
  const projectCheck = vi.fn(async (_input: ProjectCheckRequest) => initial);
  const onOpenCard = vi.fn();
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { projectCheck, teamWorkspace });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  onTestFinished(() => {
    act(() => root.unmount());
    host.remove();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });
  await act(async () => {
    root.render(teamWorkspace ? <HostedProjectCheck {...scope} workspaceId={remote!.workspaceId} language={language} onOpenCard={onOpenCard} />
      : <ProjectCheckButton {...scope} remote={remote} language={language} onOpenCard={onOpenCard} />);
  });
  expect(projectCheck).not.toHaveBeenCalled();
  await act(async () => { find('.project-check-open').click(); });
  expect(projectCheck.mock.calls).toEqual([[{ scope: remote ?? scope, action: 'view' }]]);
  return { projectCheck, onOpenCard };
}

it.each(['Coordinator is unavailable.', 'Coordinator request failed (HTTP 502).'])(
  'keeps a check somebody is writing for a hosted project while the team server does not answer (%s) and closes it on a refusal', async silence => {
    const member = { id: 'owner', workspaceId: 'team', role: 'owner', revokedAt: null };
    const teamWorkspace = vi.fn().mockResolvedValue({ member, projects: [{ id: 'demo', name: 'Demo', canReadCode: true, canStartAgent: true }] });
    await mount(view(), 'de', { ...scope, workspaceId: 'team', expectedMemberId: 'owner' }, teamWorkspace);
    await set('textarea', config.goal);
    teamWorkspace.mockRejectedValue(new Error("Error invoking remote method 'studio:teamWorkspace': Error: " + silence));
    await advance(40_000);
    expect(teamWorkspace).toHaveBeenCalledTimes(4);
    expect(find<HTMLTextAreaElement>('dialog textarea')?.value).toBe(config.goal);
    teamWorkspace.mockRejectedValue(new Error('Team access was revoked or is unavailable.'));
    await advance(20_000);
    expect(find('dialog, .project-check-open')).toBeNull();
  });

it('plans once, waits for approval of the edited steps and only then enables explicitly selected options', async () => {
  const { projectCheck } = await mount();
  expect(button('Abläufe vorschlagen').disabled).toBe(true);
  await set('textarea', config.goal);
  expect(button('Abläufe vorschlagen').disabled).toBe(true);
  await set('select', config.agentId);
  const proposal = { ...config, steps: [] };
  projectCheck.mockResolvedValueOnce(view({ config: proposal, phase: 'planning', revision: 'r2' }))
    .mockResolvedValueOnce(view({ config, phase: 'ready', calls: 1, revision: 'r3' }));
  await click('Abläufe vorschlagen');
  expect(projectCheck).toHaveBeenLastCalledWith({ scope, action: 'plan', config: proposal, revision: 'r1' });
  expect(button('Prüfung stoppen')).toBeTruthy();
  await advance(12_000);
  expect(projectCheck.mock.calls.map(([r]) => r.action)).toEqual(['view', 'plan', 'view']);
  const switches = [...document.querySelectorAll<HTMLInputElement>('input[type=checkbox]')];
  expect(switches.map(box => box.checked)).toEqual([false, false]);
  await set('ol textarea', '');
  expect(button('Prüfung starten').disabled).toBe(true);
  await set('ol textarea', 'Buchungsnummer erscheint');
  await act(async () => { for (const box of switches) box.click(); });
  const approved = { ...config, automatic: true, repair: true, steps: [{ ...config.steps[0]!, expected: 'Buchungsnummer erscheint' }] };
  projectCheck.mockResolvedValueOnce(view({ config: approved, phase: 'checking', revision: 'r4', calls: 1 }));
  const start = button('Prüfung starten');
  await act(async () => { start.click(); start.click(); });
  expect(projectCheck).toHaveBeenCalledTimes(4);
  expect(projectCheck).toHaveBeenLastCalledWith({ scope, action: 'run', config: approved, revision: 'r3' });
  projectCheck.mockResolvedValueOnce(view({ config, phase: 'stopped', revision: 'r5' }));
  await click('Prüfung stoppen');
  await advance(60_000);
  expect(projectCheck).toHaveBeenCalledTimes(5);
  expect(projectCheck).toHaveBeenLastCalledWith({ scope, action: 'stop', revision: 'r4' });
});

it('discovers Studio only on request, never selects a copy implicitly and rejects incomplete click checks', async () => {
  const { projectCheck } = await mount();
  await set('textarea', config.goal);
  await set('select', config.agentId);
  projectCheck.mockResolvedValueOnce(view({ targets: [target, studio] }));
  await click('Website und Studio-Testkopien suchen');
  expect(projectCheck).toHaveBeenLastCalledWith({ action: 'targets', revision: 'r1', scope });
  const picker = find<HTMLSelectElement>('.project-check-field select');
  expect(picker.selectedIndex).toBe(0);
  expect(find<HTMLTextAreaElement>('textarea').value).toBe(config.goal);
  await set('.project-check-field select', picker.options[1]!.value);
  await click('Schritt hinzufügen');
  expect(document.activeElement).toBe(find('ol select'));
  await set('ol select', 'click');
  await set('ol input', 'Buchen');
  expect(button('Prüfung starten').disabled).toBe(true);
  await click('Schritt hinzufügen');
  await set('ol li:last-child select', 'camera');
  await set('ol li:last-child input', 'changed');
  expect(button('Prüfung starten').disabled).toBe(false);
  await click('Schritt 2 nach oben');
  expect(document.activeElement).toBe(find('ol select'));
  expect(button('Prüfung starten').disabled).toBe(true);
  await click('Schritt 2 entfernen');
  expect(button('Prüfung starten').disabled).toBe(true);
  await set('ol select', 'standing');
  expect(button('Prüfung starten').disabled).toBe(false);
  await click('Prüfung starten');
  expect(projectCheck).toHaveBeenLastCalledWith({ action: 'run', revision: 'r1', scope,
    config: { ...config, target: studio, steps: [{ action: 'standing', target: '', expected: '' }] } });
});

it.each(['de', 'en', 'fr', 'zh-CN', 'ru'] as const)('explains exact Studio text checks and keeps the relative field path intact (%s)', async language => {
  const { projectCheck } = await mount(view({ phase: 'ready', targets: [target, studio], config: { ...config, target: studio } }), language);
  const hint = find('ol textarea').getAttribute('aria-describedby');
  expect(find('ol input').getAttribute('aria-describedby')).toBe(hint);
  const text = document.getElementById(hint!)!.textContent!;
  expect(text).toContain('=10 Pkt.');
  expect(text).toContain('HUD.Status.Points');
  expect(text.includes('Ein Ausschnitt')).toBe(language === 'de');
  await set('ol input', 'HUD.Status.Points');
  await set('ol textarea', '=10 Pkt.');
  await click(projectCheckText.speak(language)('Prüfung starten'));
  expect(projectCheck.mock.calls.at(-1)?.[0].config?.steps).toEqual([
    { action: 'text', target: 'HUD.Status.Points', expected: '=10 Pkt.' },
  ]);
});

it('labels older measurements, blocks outdated repairs and confirms the saved Studio copy before retry', async () => {
  const prior = failed();
  const message = 'Neuer Projektstand. Die Messung gilt für den vorherigen Stand.';
  const { projectCheck } = await mount({ ...prior, message, targets: [target, studio], config: { ...config, target: studio },
    history: [{ ...prior.history[0]!, target: studio, superseded: true, summary: message }] });
  expect(find('.project-check-body > [role=status]').textContent).toBe(message);
  expect(find('.project-check-report summary').textContent).toContain('Früherer Projektstand');
  expect(find('.project-check-report').textContent).toContain('Buchung fehlgeschlagen');
  expect(button('Nacharbeit als Karte anlegen')).toBeUndefined();
  const approval = confirm().mockReturnValueOnce(false);
  await click('Ablauf erneut prüfen');
  expect(approval).toHaveBeenCalledWith(expect.stringContaining(studio.name));
  await advance(60_000);
  expect(projectCheck).toHaveBeenCalledTimes(1);
  await click('Ablauf erneut prüfen');
  expect(approval).toHaveBeenCalledTimes(2);
  expect(projectCheck).toHaveBeenLastCalledWith({ scope, action: 'retry', revision: 'r1' });
});

it('keeps the steps when changing Studio copies explicitly, without granting automatic checks or repair', async () => {
  const newer = { ...studio, name: 'BranchloomQA-Neu.rbxlx', id: 'newer' };
  const draft = view({ phase: 'ready', targets: [target, studio], config: { ...config, target: studio }, calls: 1 });
  const { projectCheck } = await mount(draft);
  expect(find('dialog').textContent).not.toContain('Nach Übernahmen automatisch');
  expect(find('dialog').textContent).toContain('Übernahmen ändern die Testkopie nicht');
  await act(async () => { find('input[type=checkbox]').click(); });
  projectCheck.mockResolvedValueOnce({ ...draft, targets: [target, newer] });
  await click('Website und Studio-Testkopien suchen');
  const picker = find<HTMLSelectElement>('.project-check-field select');
  const next = picker.options[picker.options.length - 1]!.value;
  const approval = confirm().mockReturnValueOnce(false);
  await set('.project-check-field select', next);
  expect(button('Prüfung starten').disabled).toBe(true);
  await set('.project-check-field select', next);
  expect(approval).toHaveBeenLastCalledWith('Die bisherigen Schritte für „BranchloomQA-Neu.rbxlx“ übernehmen?');
  expect(find<HTMLInputElement>('input[type=checkbox]').checked).toBe(false);
  expect(projectCheck).toHaveBeenCalledTimes(2);
  await click('Prüfung starten');
  expect(projectCheck).toHaveBeenLastCalledWith({ scope, action: 'run', revision: 'r1', config: { ...config, target: newer } });
});

it('shows a measured failure separately from the missing assessment and its cause', async () => {
  const prior = failed();
  const message = 'Codex-Reserve unterschritten. Prüfe Einstellungen → Agentenläufe.';
  const summary = 'Messung gespeichert. Auswertung noch offen.';
  await mount({ ...prior, config: { ...config, maxRounds: 1 }, phase: 'error', message,
    history: [{ ...prior.history[0]!, analysisMissing: true, summary }] });
  expect(find('.project-check-body > [role=alert]').textContent).toBe(message);
  expect(find('.project-check-report summary').textContent).toContain('Bewertung durch das Prüfprofil fehlt');
  expect(find('.project-check-report').textContent).toContain(summary);
  expect(find('.project-check-section').textContent).toContain('Für diesen Auftrag ist keine weitere Prüfrunde freigegeben.');
  expect(button('Ablauf erneut prüfen')).toBeUndefined();
  expect(find('.project-check-report').textContent).toContain('Buchung fehlgeschlagen');
  expect(button('Nacharbeit als Karte anlegen').disabled).toBe(false);
});

it('keeps an unconfirmed Studio stop in view above the editable steps and never restarts it', async () => {
  const active = { ...config, target: studio, automatic: true };
  const { projectCheck } = await mount(view({ phase: 'checking', targets: [target, studio], config: active }));
  const message = 'Stopp angefordert. Bitte prüfen, ob die Testkopie in Studio wieder im Bearbeitungsmodus ist.';
  projectCheck.mockResolvedValueOnce(view({ phase: 'stopped', targets: [target, studio], revision: 'r2', message,
    config: { ...active, automatic: false } }));
  await click('Prüfung stoppen');
  expect(find('.project-check-body > :first-child[role=alert]').textContent).toBe(message);
  expect(find<HTMLInputElement>('input[type=checkbox]').checked).toBe(false);
  await advance(60_000);
  expect(projectCheck.mock.calls.map(([r]) => r.action)).toEqual(['view', 'stop']);
});

it('shows actual findings and opens a confirmed repair card without starting a run', async () => {
  const report = failed();
  const { projectCheck, onOpenCard } = await mount(report);
  const history = find('.project-check-report');
  expect(history.textContent).toContain('Bestätigung erscheint');
  expect(history.textContent).toContain('Buchung fehlgeschlagen');
  projectCheck.mockResolvedValueOnce({ ...report, history: [{ ...report.history[0]!, repair: { id: 'work', title: 'Beleg prüfen' } }] });
  await click('Nacharbeit als Karte anlegen');
  expect(projectCheck).toHaveBeenLastCalledWith({ scope, action: 'repair', revision: 'r1' });
  await click('Nacharbeit · Beleg prüfen');
  expect(onOpenCard).toHaveBeenCalledWith('work');
  expect(find('dialog')).toBeNull();
  expect(projectCheck).toHaveBeenCalledTimes(2);
});

it('retries exactly the confirmed sequence and stops on a stale revision without resubmitting', async () => {
  const { projectCheck } = await mount(failed());
  projectCheck.mockRejectedValueOnce(new Error('private data'));
  await click('Ablauf erneut prüfen');
  expect(projectCheck).toHaveBeenLastCalledWith({ scope, action: 'retry', revision: 'r1' });
  expect(find('[role=alert]').textContent).not.toContain('private data');
  expect(find('.project-check-report')).toBeNull();
  await click('Aktualisieren');
  expect(projectCheck).toHaveBeenLastCalledWith({ scope, action: 'view' });
  expect(projectCheck).toHaveBeenCalledTimes(3);
});

const unanswered = (reason: string) => new Error(`Error invoking remote method 'studio:projectCheck': Error: ${reason}`);
const keepsAsking = 'Gerade kommt keine Antwort. Branchloom fragt weiter nach.';

it.each(['Coordinator is unavailable.', 'Coordinator request failed (HTTP 502).', 'Git hat zu lange gebraucht. Versuch es gleich noch einmal.'])(
  'shows a running check again by itself after a moment without an answer: %s', async reason => {
    const { projectCheck } = await mount(view({ config, phase: 'checking', calls: 1 }), 'de', { ...scope, workspaceId: 'w', expectedMemberId: 'reader' });
    projectCheck.mockRejectedValueOnce(unanswered(reason)).mockRejectedValueOnce(unanswered(reason)).mockResolvedValue({ ...failed(), revision: 'r2' });
    for (const calls of [2, 3]) {
      await advance(5_000);
      expect(projectCheck).toHaveBeenCalledTimes(calls);
      expect(find('[role=status]').textContent).toBe(keepsAsking);
      // Nobody has confirmed the reader again yet.
      expect(find('dialog').textContent).not.toContain(config.goal);
    }
    await advance(5_000);
    expect(find('.project-check-report').textContent).toContain('Buchung fehlgeschlagen');
    await advance(60_000);
    expect(projectCheck.mock.calls.map(([request]) => request.action)).toEqual(['view', 'view', 'view', 'view']);
  });

it('stops asking about a running check once it is refused', async () => {
  const { projectCheck } = await mount(view({ config, phase: 'checking', calls: 1 }), 'de', { ...scope, workspaceId: 'w', expectedMemberId: 'reader' });
  projectCheck.mockRejectedValueOnce(unanswered('Coordinator is unavailable.')).mockRejectedValue(unanswered('Team access was revoked or is unavailable.'));
  await advance(5_000);
  expect(find('[role=status]').textContent).toBe(keepsAsking);
  await advance(5_000);
  expect(find('[role=alert]').textContent).toContain('Prüfe deinen Projektzugriff');
  await advance(60_000);
  expect(projectCheck).toHaveBeenCalledTimes(3);
});

it.each([['the first one', view()], ['a new one after a finished check', failed()]])(
  'puts unsent text aside when an action fails and brings it back once the same check is confirmed: %s', async (_name, initial) => {
    const { projectCheck } = await mount(initial);
    const again = initial.history.length > 0;
    if (again) await click('Neue Prüfung einrichten');
    await set('textarea', 'Eine Fahrt stornieren');
    await set('select', config.agentId);
    const silence = unanswered('Coordinator is unavailable.');
    projectCheck.mockRejectedValueOnce(silence).mockRejectedValueOnce(silence);
    const leave = confirm(), send = again ? 'Prüfung starten' : 'Abläufe vorschlagen';
    await click(send);
    expect(find('textarea')).toBeNull();
    expect(find('[role=status]').textContent).toBe(keepsAsking + ' Dein Text ist noch da.');
    leave.mockReturnValueOnce(false);
    await cancel();
    expect(find('dialog')).toBeTruthy();
    await click('Aktualisieren');
    expect(find('textarea')).toBeNull();
    await advance(5_000);
    expect(find<HTMLTextAreaElement>('textarea').value).toBe('Eine Fahrt stornieren');
    expect(find<HTMLSelectElement>('select').value).toBe(config.agentId);
    expect(button(send).disabled).toBe(false);
    expect(projectCheck.mock.calls.map(([request]) => request.action)).toEqual(['view', again ? 'run' : 'plan', 'view', 'view']);
    leave.mockReturnValueOnce(false);
    await cancel();
    expect(find('dialog')).toBeTruthy();
  });

it('drops unsent text once the check itself has changed', async () => {
  const { projectCheck } = await mount();
  await set('textarea', 'Veraltet');
  await set('select', config.agentId);
  projectCheck.mockRejectedValueOnce(new Error('private data'))
    .mockResolvedValueOnce(view({ config, phase: 'ready', calls: 1, revision: 'r2' }));
  await click('Abläufe vorschlagen');
  await click('Aktualisieren');
  expect(find<HTMLTextAreaElement>('textarea').value).toBe(config.goal);
  await cancel();
  expect(find('dialog')).toBeNull();
});

it.each([
  { maxRounds: 1, calls: 0, reason: 'Für diesen Auftrag ist keine weitere Prüfrunde freigegeben.' },
  { maxRounds: 2, calls: 2, reason: 'Alle freigegebenen Modellaufrufe sind verbraucht.' },
  { maxRounds: 1, calls: 2, reason: 'Prüfrunden und Modellaufrufe sind ausgeschöpft.' },
  { maxRounds: 2, calls: 1, reason: '' },
])('explains the actual check limit after an incomplete round ($maxRounds rounds, $calls calls)', async ({ maxRounds, calls, reason }) => {
  // A proposal and a partial assessment use two calls. A wholly unmeasured round needs no assessment.
  const steps = [{ action: 'standing' as const, target: '', expected: '' }, ...config.steps];
  const { projectCheck } = await mount(view({ config: { ...config, steps, target: studio, maxRounds, maxCalls: 2 }, targets: [target, studio],
    calls, phase: 'untested', history: [{ at: 1000, phase: 'untested', target: studio, steps,
      summary: 'Suche unvollständig', observations: [
        calls ? { status: 'pass', detail: 'Die Figur stand auf dem Boden.' } : { status: 'untested', detail: 'Offen' },
        { status: 'untested', detail: 'Offen' },
      ] }] }));
  const status = find('.project-check-section').textContent!;
  expect(status).toContain(`Prüfrunden 1 / ${maxRounds}`);
  expect(status).toContain(`Modellaufrufe ${calls} / 2`);
  expect(status).not.toContain('Budget aufgebraucht');
  if (reason) {
    expect(status).toContain(reason);
    expect(button('Ablauf erneut prüfen')).toBeUndefined();
  } else {
    expect(status).not.toMatch(/keine weitere Prüfrunde|verbraucht|ausgeschöpft/);
    expect(button('Ablauf erneut prüfen').disabled).toBe(false);
  }
  expect(button('Neue Prüfung einrichten').disabled).toBe(false);
  expect(projectCheck).toHaveBeenCalledTimes(1);
});

it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('translates check limits separately from the result (%s)', async language => {
  await mount({ ...failed(), config: { ...config, maxRounds: 1 } }, language);
  const t = projectCheckText.speak(language);
  const section = find('.project-check-section').textContent!;
  expect(section).toContain(t('Prüfrunden') + ' 1 / 1');
  expect(section).toContain(t('Modellaufrufe') + ' 2 / 3');
  expect(section).toContain(t('Für diesen Auftrag ist keine weitere Prüfrunde freigegeben.'));
  expect(section).not.toMatch(/Prüfrunden|Modellaufrufe|freigegebene/);
});

it('offers no repair for a missing observation and requires confirmation before replacing a spent check', async () => {
  const { projectCheck } = await mount(view({ config, calls: 3, phase: 'untested', history: [{ at: 1000,
    phase: 'untested', summary: 'Kein Nachweis', observations: [{ status: 'untested', detail: 'Offen' }] }] }));
  expect(button('Nacharbeit als Karte anlegen')).toBeUndefined();
  expect(button('Ablauf erneut prüfen')).toBeUndefined();
  await click('Neue Prüfung einrichten');
  const approval = confirm().mockReturnValueOnce(false);
  await click('Prüfung starten');
  expect(projectCheck).toHaveBeenCalledTimes(1);
  expect(approval).toHaveBeenCalledTimes(1);
  await click('Prüfung starten');
  expect(projectCheck).toHaveBeenLastCalledWith({ scope, action: 'run', revision: 'r1', config });
});

it('protects edited input on Escape and restores focus without granting any permissions', async () => {
  const { projectCheck } = await mount();
  expect(document.activeElement).toBe(find('h2'));
  await set('textarea', 'Noch in Arbeit');
  confirm().mockReturnValueOnce(false);
  await cancel();
  expect(find<HTMLTextAreaElement>('textarea').value).toBe('Noch in Arbeit');
  await cancel();
  expect(find('dialog')).toBeNull();
  expect(document.activeElement).toBe(find('.project-check-open'));
  expect(projectCheck).toHaveBeenCalledTimes(1);
});

it.each(['de', 'en', 'fr', 'zh-CN', 'ru'] as const)('uses the selected language for setup and planning (%s)', async language => {
  const { projectCheck } = await mount(view(), language);
  const t = projectCheckText.speak(language);
  expect(find('h2').textContent).toBe(t('Projekt prüfen'));
  await set('textarea', config.goal);
  await set('select', config.agentId);
  await click(t('Abläufe vorschlagen'));
  expect(projectCheck.mock.calls.at(-1)?.[0].config?.language).toBe(language);
});

it('binds a static site to its selected snapshot and validates desktop and mobile routes before submission', async () => {
  const site = { kind: 'site', name: 'Statische Website · aaaaaaaaaaaa', id: 'snapshot' } as const;
  const { projectCheck } = await mount(view({ targets: [target, site] }));
  await set('textarea', config.goal);
  await set('select', config.agentId);
  const picker = find<HTMLSelectElement>('.project-check-field select');
  await set('.project-check-field select', picker.options[1]!.value);
  expect(find('h3').textContent).toBe('Seitenweg (Desktop und Mobil)');
  expect(find('dialog').textContent).toContain('kein JavaScript');
  await click('Schritt hinzufügen');
  expect(find<HTMLInputElement>('ol input').value).toBe('index.html');
  expect(find('dialog').textContent).not.toContain('Nach Übernahmen automatisch');
  await click('Schritt hinzufügen');
  for (const invalid of ['index.html', '/lokal.html', 'links/../index.html', 'seite.html#ziel', 'https://example.invalid/']) {
    await set('li:last-child input', invalid);
    expect(button('Prüfung starten').disabled).toBe(true);
  }
  await set('li:last-child input', 'buchung/index.html');
  expect(button('Prüfung starten').disabled).toBe(false);
  await click('Schritt hinzufügen');
  await click('Schritt hinzufügen');
  expect(button('Schritt hinzufügen').disabled).toBe(true);
  await click('Schritt 4 entfernen');
  await click('Schritt 3 entfernen');
  await click('Prüfung starten');
  expect(projectCheck).toHaveBeenLastCalledWith({ scope, action: 'run', revision: 'r1', config: {
    ...config, target: site, steps: ['index.html', 'buchung/index.html'].map(path => ({ action: 'page', target: path, expected: '' })),
  } });
});

it('requires explicit consent for user observations, cancels automatic actions and never reuses observations', async () => {
  const { projectCheck } = await mount(view({ phase: 'ready', config, calls: 1 }));
  await act(async () => { document.querySelectorAll<HTMLInputElement>('input[type=checkbox]').forEach(x => x.click()); });
  await set('ol select', 'fail');
  expect(button('Prüfung starten').disabled).toBe(true);
  expect(find('input[type=checkbox]')).toBeNull();
  const manual = { status: 'fail', detail: 'Ein leeres Feld bleibt stehen.' } as const;
  await set('li > label textarea', manual.detail);
  const approval = confirm().mockReturnValueOnce(false);
  await click('Prüfung starten');
  expect(approval.mock.calls[0]?.[0]).toContain('Prüfer · Modell');
  expect(projectCheck).toHaveBeenCalledTimes(1);
  const sent = { ...config, maxRounds: 1, steps: [{ ...config.steps[0]!, manual }] };
  const last = failed();
  projectCheck.mockResolvedValueOnce({ ...last, config: sent, history: [{ ...last.history[0]!,
    steps: sent.steps, observations: [manual] }] });
  await click('Prüfung starten');
  expect(projectCheck).toHaveBeenLastCalledWith({ scope, action: 'run', revision: 'r1', config: sent });
  expect(find('.project-check-report').textContent).toContain(manual.detail);
  expect(find('.project-check-section').textContent).toContain('bestätige deine Beobachtungen erneut');
  expect(find('.project-check-section').textContent).not.toContain('keine weitere Prüfrunde');
  expect(button('Ablauf erneut prüfen')).toBeUndefined();
  await click('Neue Prüfung einrichten');
  expect(find<HTMLSelectElement>('ol select').value).toBe('');
  expect(find('li > label textarea')).toBeNull();
  expect([...document.querySelectorAll<HTMLInputElement>('input[type=checkbox]')].every(x => !x.checked)).toBe(true);
});

it('discards an old observation when the expected outcome changes but protects text on cancel', async () => {
  await mount(view({ phase: 'ready', config, calls: 1 }));
  await set('ol select', 'pass');
  await set('li > label textarea', 'Erfolgreich');
  confirm().mockReturnValueOnce(false);
  await set('ol textarea', 'Geändert');
  expect(find<HTMLTextAreaElement>('ol textarea').value).toBe(config.steps[0]!.expected);
  expect(find<HTMLTextAreaElement>('li > label textarea').value).toBe('Erfolgreich');
  await set('ol textarea', 'Geändert');
  expect(find<HTMLSelectElement>('ol select').value).toBe('');
  expect(find('li > label textarea')).toBeNull();
});

it('can stop while waiting and ignores an earlier slow status reply', async () => {
  const waiting = { ...failed(), phase: 'waiting' as const, config: { ...config, automatic: true } };
  const { projectCheck } = await mount(waiting);
  let resolve!: (v: ProjectCheckView) => void;
  projectCheck.mockImplementationOnce(() => new Promise<ProjectCheckView>(done => { resolve = done; }));
  await advance(5_000);
  projectCheck.mockResolvedValueOnce({ ...failed(), phase: 'stopped', revision: 'r2' });
  await click('Prüfung stoppen');
  await act(async () => { resolve(waiting); });
  await advance(60_000);
  expect(find('dialog').textContent).toContain('Gestoppt');
  expect(button('Prüfung stoppen')).toBeUndefined();
  expect(projectCheck.mock.calls.map(([r]) => r.action)).toEqual(['view', 'view', 'stop']);
});

it.each([['checking', 5_000], ['waiting', 15_000]] as const)('limits team reads while %s but does not delay stop', async (phase, delay) => {
  const remote = { ...scope, workspaceId: 'w', expectedMemberId: 'reader' };
  const state = { ...failed(), phase, config: { ...config, automatic: true } };
  const { projectCheck } = await mount(state, 'de', remote);
  await advance(delay - 1);
  expect(projectCheck).toHaveBeenCalledTimes(1);
  await advance(1);
  expect(projectCheck).toHaveBeenCalledTimes(2);
  await advance(delay - 1);
  expect(projectCheck).toHaveBeenCalledTimes(2);
  projectCheck.mockResolvedValueOnce({ ...failed(), phase: 'stopped', revision: 'r2' });
  await click('Prüfung stoppen');
  expect(projectCheck).toHaveBeenLastCalledWith({ scope: remote, action: 'stop', revision: 'r1' });
  await advance(60_000);
  expect(projectCheck).toHaveBeenCalledTimes(3);
});

it('keeps only the route after approving a different website version and drops a previous repair grant', async () => {
  const site = { kind: 'site', name: 'Statische Website · aaaaaaaaaaaa', id: 'snapshot' } as const;
  const newer = { kind: 'site', name: 'Statische Website · bbbbbbbbbbbb', id: 'newer' } as const;
  const previous = { ...config, target: site, steps: [{ action: 'page' as const, target: 'index.html', expected: '' }] };
  const draft = view({ phase: 'ready', config: previous, targets: [target, site], calls: 1 });
  const { projectCheck } = await mount(draft);
  await act(async () => { find('input[type=checkbox]').click(); });
  projectCheck.mockResolvedValueOnce({ ...draft, targets: [target, newer] });
  await click('Website und Studio-Testkopien suchen');
  expect(button('Prüfung starten').disabled).toBe(true);
  const picker = find<HTMLSelectElement>('.project-check-field select');
  const next = picker.options[picker.options.length - 1]!.value;
  const prompt = confirm().mockReturnValueOnce(false);
  await set('.project-check-field select', next);
  expect(button('Prüfung starten').disabled).toBe(true);
  await set('.project-check-field select', next);
  expect(prompt).toHaveBeenLastCalledWith('Den bisherigen Seitenweg für die ausgewählte Fassung übernehmen?');
  expect(find<HTMLInputElement>('ol input').value).toBe('index.html');
  expect(find<HTMLInputElement>('input[type=checkbox]').checked).toBe(false);
  expect(projectCheck).toHaveBeenCalledTimes(2);
  await click('Prüfung starten');
  expect(projectCheck).toHaveBeenLastCalledWith({ scope, action: 'run', revision: 'r1', config: { ...previous, target: newer } });
});

it('guides a team reader to a real observation before running a project check without automated evidence', async () => {
  const remote = { ...scope, workspaceId: 'w', expectedMemberId: 'reader' };
  const { projectCheck } = await mount(view({ phase: 'ready', config, calls: 1 }), 'de', remote);
  expect(button('Prüfung starten').disabled).toBe(true);
  expect(find('footer').textContent).toContain('Eigener Test');
  expect(find('input[type=checkbox]')).toBeNull();
  await set('ol select', 'pass');
  expect(button('Prüfung starten').disabled).toBe(true);
  await set('li > label textarea', 'Buchung bestätigt');
  confirm();
  await click('Prüfung starten');
  expect(projectCheck).toHaveBeenLastCalledWith({ action: 'run', scope: remote, revision: 'r1', config: {
    ...config, maxRounds: 1, steps: [{ ...config.steps[0]!, manual: { status: 'pass', detail: 'Buchung bestätigt' } }],
  } });
});

it('explains what automatic Studio follow-up shares before approval and confirms a manual team repair separately', async () => {
  const remote = { ...scope, workspaceId: 'w', expectedMemberId: 'reader' };
  const active = { ...config, target: studio };
  const { projectCheck } = await mount(view({ phase: 'ready', targets: [target, studio], config: active }), 'de', remote);
  expect(find('dialog').textContent).toContain('Prüfbericht und die Schritte zum Nachstellen');
  expect(find<HTMLInputElement>('input[type=checkbox]').checked).toBe(false);
  const report = failed();
  projectCheck.mockResolvedValueOnce({ ...report, config: active, targets: [target, studio],
    history: [{ ...report.history[0]!, target: studio }] });
  await click('Prüfung starten');
  expect(projectCheck).toHaveBeenLastCalledWith({ scope: remote, action: 'run', config: active, revision: 'r1' });
  expect(find('dialog').textContent).toContain('für das Team sichtbar');
  expect(find('.project-check-report').textContent).toContain('Prüfbericht und die Schritte zum Nachstellen');
  const approval = confirm().mockReturnValueOnce(false);
  await click('Nacharbeit als Karte anlegen');
  expect(approval).toHaveBeenCalledWith('Prüfbericht und Schritte zum Nachstellen als Karte mit dem Team teilen?');
  expect(projectCheck).toHaveBeenCalledTimes(2);
  await click('Nacharbeit als Karte anlegen');
  expect(projectCheck).toHaveBeenLastCalledWith({ scope: remote, action: 'repair', revision: 'r1' });
});

it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('translates measured messages, including unresolved play mode and both viewports (%s)', language => {
  const t = projectCheckText.speak(language);
  const site = measuredDetail(t, 'Desktop zeigt den statischen Link zur nächsten Seite. Mobil zeigt keinen statischen Link zur nächsten Seite.');
  expect(site).not.toContain('zeigt');
  expect(site).toContain(t('Mobil'));
  const stop = measuredDetail(t, 'Erwartet waren 10 Pkt. Sichtbar waren 20 Pkt. Der Stopp ist unbestätigt. Prüfe die Testkopie in Studio.');
  expect(stop).toContain('20');
  expect(stop).toContain(t('Der Stopp ist unbestätigt. Prüfe die Testkopie in Studio.'));
  expect(stop).not.toContain('Erwartet');
  const coins = measuredDetail(t, 'Erwartet waren 10 Coins Sichtbar waren 20 Coins');
  expect(coins).toContain('10 Coins');
  expect(coins).toContain('20 Coins');
  expect(coins).not.toContain('Erwartet');
  expect(measuredDetail(t, 'Der vollständige sichtbare Text stimmte am angegebenen Ziel exakt überein.')).not.toContain('überein');
  expect(t('Früherer Projektstand')).not.toContain('Projektstand');
  expect(t('Bewertung durch das Prüfprofil fehlt')).not.toContain('Prüfprofil');
  expect(measuredDetail(t, 'Vor Übernahme von 0123abcdef45 bestand npm run check (Exit 0).')).toContain('npm run check');
});
