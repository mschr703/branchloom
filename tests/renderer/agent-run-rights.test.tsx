// @vitest-environment jsdom
import { act, useState } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import { AgentProfileFields, emptyAgentDraft, type AgentProfileDraft } from '../../src/renderer/components/AgentProfileFields';
import { AgentView } from '../../src/renderer/components/AgentView';
import { runRightsText } from '../../src/renderer/components/agent-run-rights-language';
import { shownFailure } from '../../src/renderer/phrase-book';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { claudeRunArgs } from '../../src/shared/agent-run-rights';
import type { AgentPreset, ProjectSnapshot } from '../../src/shared/types';

afterEach(() => vi.unstubAllGlobals());

const markup = (node: React.ReactNode, language: 'de' | 'en' | 'fr' | 'zh-CN' | 'ru' = 'de') => {
  const host = document.createElement('div');
  host.innerHTML = renderToStaticMarkup(<UiLanguageContext.Provider value={language}>{node}</UiLanguageContext.Provider>);
  return host;
};
const profile = (kind: AgentPreset['kind'], args: string[] = [], name: string = kind): AgentPreset => ({ id: name, name, kind, command: kind, args, model: null, enabled: true });
const fields = (draft: Partial<AgentProfileDraft>, member = false) => markup(<AgentProfileFields draft={{ ...emptyAgentDraft, ...draft }} member={member} onChange={() => undefined} />)
  .querySelector('.agent-run-rights')?.textContent;

it('says in the profile what an automatic run may do with it', () => {
  expect(fields({ kind: 'codex' })).toContain('startet dort Befehle, zum Beispiel Tests');
  expect(fields({ kind: 'claude', command: 'claude' })).toContain('Ändert Dateien im Projektordner. Ob es dort auch Befehle ausführt, zum Beispiel Tests, legst du je Projekt fest.');
  expect(fields({ kind: 'claude', command: 'claude' }, true)).toContain('legst du je Projekt fest');
  expect(fields({ kind: 'claude', argumentsText: '--permission-mode\nacceptEdits' })).toContain('Ändert nur Dateien im Projektordner. Andere Befehle, zum Beispiel Tests, laufen nur, wenn du sie in Claude Code freigegeben hast.');
  expect(fields({ kind: 'claude', argumentsText: '--permission-mode\nplan' })).toContain('Nutzt den Modus „plan“ aus diesem Profil.');
  expect(fields({ kind: 'claude', argumentsText: '--add-dir\n/shared/notes' })).toContain('Startet nicht, weil --add-dir mehr als den Projektordner freigibt. Entferne das Argument.');
  expect(fields({ kind: 'gemini' })).toContain('Branchloom setzt hier keine Rechte.');
  expect(fields({ kind: 'gemini' })).toContain('Gilt in Workflows, in der Warteschlange und bei Teamkarten.');
});

it('follows the program while the profile is being written', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const host = document.createElement('div');
  const root = createRoot(host);
  function Form() {
    const [draft, setDraft] = useState<AgentProfileDraft>(emptyAgentDraft);
    return <AgentProfileFields draft={draft} onChange={setDraft} />;
  }
  try {
    await act(async () => root.render(<Form />));
    expect(host.querySelector('.agent-run-rights')?.textContent).toContain('prüft Codex selbst');
    const kind = host.querySelector<HTMLSelectElement>('select[name="kind"]')!;
    await act(async () => { kind.value = 'claude'; kind.dispatchEvent(new Event('change', { bubbles: true })); });
    expect(host.querySelector('.agent-run-rights')?.textContent).toContain('legst du je Projekt fest');
  } finally { await act(async () => root.unmount()); }
});

it('names it in one short line for each saved profile', () => {
  const agents = [profile('codex'), profile('claude'), profile('claude', ['--permission-mode', 'acceptEdits'], 'files'), profile('claude', ['--permission-mode=auto'], 'own'), profile('claude', ['--dangerously-skip-permissions'], 'open'), profile('custom', ['{prompt}'])];
  const snapshot = { project: { id: 'p', name: 'Beispielprojekt', path: 'example', createdAt: '2026-03-01T10:00:00Z' },
    columns: [], cards: [], agents, sessions: [], workflows: [], notes: [] } as unknown as ProjectSnapshot;
  const lines = (language: 'de' | 'en' | 'fr' | 'zh-CN' | 'ru') => [...markup(<AgentView snapshot={snapshot} mutate={vi.fn()} />, language).querySelectorAll('.agent-profile-rights')].map(item => item.textContent);
  expect(lines('de')).toEqual(['Automatisch: Dateien und Befehle im Projekt', 'Automatisch: Dateien, Befehle je nach Projekt', 'Automatisch: nur Dateien im Projekt', 'Automatisch: Modus „auto“', 'Startet nicht automatisch', 'Automatisch: Rechte legt das Programm fest']);
  expect(lines('en')).toEqual(['Automatic runs: files and commands in the project', 'Automatic runs: files, commands depending on the project', 'Automatic runs: only files in the project', 'Automatic runs: mode “auto”', 'Does not start automatically', 'Automatic runs: the program decides']);
  for (const language of ['fr', 'zh-CN', 'ru'] as const) {
    expect(new Set(lines(language)).size).toBe(6);
    expect(lines(language).join()).not.toMatch(/Automatisch|Projekt|Automatic/);
  }
});

it('reports a refused profile in the language of the reader', () => {
  let reason: unknown;
  try { claudeRunArgs(['--add-dir', '/data']); } catch (error) { reason = error; }
  expect(shownFailure('de', reason)).toBe('Automatische Läufe mit Claude Code starten nicht mit dem Profilargument --add-dir, weil es mehr als den Projektordner freigibt. Entferne es unter „Agenten“.');
  expect(shownFailure('en', reason)).toBe('Automatic runs with Claude Code do not start with the profile argument --add-dir, because it opens more than the project folder. Remove it under “Agents”.');
  for (const language of ['fr', 'zh-CN', 'ru'] as const) {
    expect(shownFailure(language, reason)).toContain('--add-dir');
    expect(shownFailure(language, reason)).not.toContain('Profilargument');
  }
});

it('tells the queue apart from a project that only allows files', () => {
  const texts = (['de', 'en', 'fr', 'zh-CN', 'ru'] as const).map(language => runRightsText(language, { type: 'commands' }));
  expect(texts[0]).toBe('Ändert Dateien im Projektordner und führt dort Befehle aus, zum Beispiel Tests. Claude Code prüft Befehle vorher selbst. Push und Veröffentlichen sind gesperrt.');
  expect(new Set(texts).size).toBe(5);
  expect(runRightsText('de', { type: 'files' })).not.toBe(texts[0]);
});
