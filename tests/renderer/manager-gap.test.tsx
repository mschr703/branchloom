// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { ManagerGap } from '../../src/renderer/components/ManagerGap';
import { managerGapText } from '../../src/renderer/components/manager-gap-language';
import { managerGap } from '../../src/renderer/manager-gap';
import type { LanguagePreference } from '../../src/renderer/language';
import type { AgentDetection, AgentPreset } from '../../src/shared/types';
import { clearShown, leftInGerman, press, show } from './shown-language';

const agent = (id: string, extra: Partial<AgentPreset> = {}): AgentPreset =>
  ({ id, name: id, kind: 'codex', command: 'codex', args: [], model: null, enabled: true, ...extra });
const nora = agent('Nora');
const lou = agent('Lou');
const claude = agent('Kim', { kind: 'claude', command: 'claude' });
const gemini = agent('Gem', { kind: 'gemini', command: 'gemini' });
const found = (profileId: string, status: AgentDetection['status'] = 'found'): AgentDetection =>
  ({ profileId, kind: 'codex', command: 'codex', status, available: status === 'found', version: null });

afterEach(clearShown);

function device(agents: AgentPreset[], checks: AgentDetection[] = []) {
  return {
    agents: vi.fn(async () => agents),
    locateAgents: vi.fn(async () => checks),
    saveAgent: vi.fn(async (input: AgentPreset) => {
      agents = agents.map(item => item.id === input.id ? input : item);
      return input;
    }),
  };
}
const buttons = (host: HTMLElement) => [...host.querySelectorAll('button')].map(button => button.textContent);

describe('why a chosen agent cannot answer', () => {
  it.each([
    ['nothing for an agent that may answer', nora, ['Nora'], undefined],
    ['nothing without a choice', null, ['Nora'], undefined],
    ['off', { ...nora, enabled: false }, ['Lou'], 'off'],
    ['another program, also while it is off', { ...gemini, enabled: false }, ['Lou'], 'program'],
    ['Claude Code that may answer', claude, ['Kim'], undefined],
    ['Claude Code that is off', { ...claude, enabled: false }, ['Lou'], 'off'],
    ['own start options', { ...nora, args: ['--profile', 'mine'] }, ['Lou'], 'setup'],
  ] as const)('finds %s', (_, chosen, usable, cause) => {
    const agents = chosen ? [chosen as AgentPreset, lou] : [lou];
    expect(managerGap(chosen?.id ?? null, agents, usable)?.cause).toBe(cause);
  });

  it('says that the agent is gone instead of guessing a name', () => {
    expect(managerGap('gone', [lou], ['Lou'])).toEqual({ cause: 'removed' });
  });

  it('names a level that this place does not have, but first what keeps the agent from working at all', () => {
    expect(managerGap('Nora', [nora], ['Nora'], 'max')).toEqual({ cause: 'level', agent: nora });
    expect(managerGap('Nora', [{ ...nora, enabled: false }], [], 'max')?.cause).toBe('off');
  });
});

describe('the hint at the choice', () => {
  it('names a switched off agent and switches it on only when asked', async () => {
    const off = { ...nora, enabled: false, model: 'synthetic', role: 'management' as const };
    const studio = device([off, lou], [found('Nora')]);
    const changed = vi.fn();
    const host = await show('de', studio, <ManagerGap agentId="Nora" usable={['Lou']} onChanged={changed} />);
    expect(host.textContent).toContain('Nora ist unter „Agenten“ ausgeschaltet.');
    expect(host.textContent).toContain('Schalte ihn ein oder wähle einen anderen. Von selbst springt keiner ein.');
    expect(host.textContent).toContain('Gilt für alle Projekte auf diesem Gerät.');
    expect(studio.saveAgent).not.toHaveBeenCalled();
    expect(changed).not.toHaveBeenCalled();
    expect(buttons(host)).toEqual(['Nora einschalten']);
    await press(host, 'button');
    expect(studio.saveAgent).toHaveBeenCalledExactlyOnceWith({ ...off, enabled: true });
    expect(changed).toHaveBeenCalledOnce();
  });

  it('says honestly that another program cannot answer yet and offers no switch for it', async () => {
    const host = await show('de', device([{ ...gemini, enabled: false }]), <ManagerGap agentId="Gem" usable={[]} onChanged={vi.fn()} />);
    expect(host.textContent).toContain('Gem (Gemini CLI) kann das hier noch nicht übernehmen. Bisher geht es nur mit Codex CLI und Claude Code.');
    expect(host.textContent).not.toContain('Von selbst springt keiner ein.');
    expect(buttons(host)).toEqual([]);
  });

  it('does not repeat the program when the agent is called like it', async () => {
    const host = await show('de', device([{ ...gemini, name: 'Gemini CLI' }]), <ManagerGap agentId="Gem" usable={[]} onChanged={vi.fn()} />);
    expect(host.textContent).toContain('Gemini CLI kann das hier noch nicht übernehmen.');
    expect(host.textContent).not.toContain('(Gemini CLI)');
  });

  it('without a choice only names what is there: agents for cards and switched off profiles that can answer', async () => {
    const studio = device([gemini, agent('Own', { kind: 'custom' }), agent('Old', { kind: 'antigravity', enabled: false }), { ...nora, enabled: false }, { ...claude, enabled: false }]);
    const host = await show('de', studio, <ManagerGap agentId={null} usable={[]} onChanged={vi.fn()} />);
    expect(host.textContent).toContain('Gemini CLI und Eigener CLI-Agent können Karten bearbeiten, das hier aber noch nicht übernehmen.');
    expect(host.textContent).not.toContain('Antigravity');
    expect(buttons(host)).toEqual(['Nora einschalten', 'Kim einschalten']);
  });

  it('stays silent when an agent is usable, chosen or not', async () => {
    for (const chosen of ['Nora', null]) {
      const host = await show('de', device([nora, { ...lou, enabled: false }], [found('Nora')]),
        <ManagerGap agentId={chosen} usable={['Nora']} onChanged={vi.fn()} />);
      expect(host.textContent).toBe('');
      await clearShown();
    }
  });

  it('finds out that Codex CLI is missing on this device and checks again on request', async () => {
    const studio = device([nora], [found('Nora', 'missing')]);
    const host = await show('de', studio, <ManagerGap agentId="Nora" usable={['Nora']} onChanged={vi.fn()} />);
    expect(studio.locateAgents).toHaveBeenLastCalledWith({ profileIds: ['Nora'], refresh: false });
    expect(host.textContent).toContain('findet die Codex CLI auf diesem Gerät nicht');
    expect(buttons(host)).toEqual(['Erneut prüfen']);
    studio.locateAgents.mockResolvedValue([found('Nora')]);
    await press(host, 'button');
    expect(studio.locateAgents).toHaveBeenLastCalledWith({ profileIds: ['Nora'], refresh: true });
    expect(host.textContent).toBe('');
  });

  it('names Claude Code when that is the missing program', async () => {
    const host = await show('de', device([claude], [{ ...found('Kim', 'missing'), kind: 'claude', command: 'claude' }]),
      <ManagerGap agentId="Kim" usable={['Kim']} onChanged={vi.fn()} />);
    expect(host.textContent).toContain('findet Claude Code auf diesem Gerät nicht');
    expect(host.textContent).not.toContain('Codex');
  });

  it.each(['timeout', 'error'] as const)('does not call the program missing after a check that ended with %s', async status => {
    const host = await show('de', device([nora], [found('Nora', status)]), <ManagerGap agentId="Nora" usable={['Nora']} onChanged={vi.fn()} />);
    expect(host.textContent).toBe('');
  });

  it('names a level that is not available here', async () => {
    const host = await show('de', device([nora]), <ManagerGap agentId="Nora" usable={['Nora']} level="max" replaced onChanged={vi.fn()} />);
    expect(host.textContent).toContain('Nora ist auf die Denkstufe Max eingestellt. Die steht hier nicht zur Wahl.');
    expect(host.textContent).not.toContain('Von selbst springt keiner ein.');
  });

  it('says why switching on failed and leaves the choice alone', async () => {
    const studio = device([{ ...nora, enabled: false }]);
    const changed = vi.fn();
    const host = await show('de', studio, <ManagerGap agentId="Nora" usable={[]} onChanged={changed} />);
    studio.saveAgent.mockRejectedValueOnce(new Error('Pause the project queue before changing an agent used by its route.'));
    await press(host, 'button');
    expect(host.querySelector('[role=alert]')?.textContent).toBe('Eine laufende Warteschlange nutzt Nora. Pausiere sie zuerst.');
    studio.saveAgent.mockRejectedValueOnce(new Error('database is locked'));
    await press(host, 'button');
    expect(host.querySelector('[role=alert]')?.textContent).toBe('Nora ließ sich nicht einschalten. Prüfe das Profil unter „Agenten“.');
    expect(changed).not.toHaveBeenCalled();
    expect(buttons(host)).toEqual(['Nora einschalten']);
  });

  it('goes on with the next reason when switching on was not enough', async () => {
    const studio = device([{ ...nora, args: ['--profile', 'mine'], enabled: false }]);
    const host = await show('de', studio, <ManagerGap agentId="Nora" usable={[]} onChanged={vi.fn()} />);
    await press(host, 'button');
    expect(host.textContent).toBe('Nora hat eigene Startoptionen oder ein eigenes Programm. Hier geht nur ein Standardprofil mit Codex oder Claude Code.');
  });

  it('does not undo a change that was made to the profile in the meantime', async () => {
    const studio = device([{ ...nora, enabled: false }]);
    const host = await show('de', studio, <ManagerGap agentId="Nora" usable={[]} onChanged={vi.fn()} />);
    studio.agents.mockResolvedValueOnce([{ ...nora, model: 'newer', enabled: false }]);
    await press(host, 'button');
    expect(studio.saveAgent).toHaveBeenCalledExactlyOnceWith({ ...nora, model: 'newer', enabled: true });
    await clearShown();
    // A place with its own list may be a few seconds behind as well.
    const behind = await show('de', studio, <ManagerGap agentId="Nora" agents={[{ ...nora, enabled: false }]} usable={[]} onChanged={vi.fn()} />);
    studio.agents.mockResolvedValueOnce([]);
    await press(behind, 'button');
    expect(studio.saveAgent).toHaveBeenCalledOnce();
    expect(behind.querySelector('[role=alert]')).toBeTruthy();
  });

  it('does not accept a profile that came back switched off or changed', async () => {
    const studio = device([{ ...nora, enabled: false }]);
    studio.saveAgent.mockResolvedValueOnce({ ...nora, enabled: false });
    const changed = vi.fn();
    const host = await show('de', studio, <ManagerGap agentId="Nora" usable={[]} onChanged={changed} />);
    await press(host, 'button');
    expect(host.querySelector('[role=alert]')).toBeTruthy();
    expect(changed).not.toHaveBeenCalled();
  });

  it('keeps the wording of the place when the device cannot tell more', async () => {
    const studio = { ...device([]), agents: vi.fn(async () => { throw new Error('offline'); }) };
    for (const own of [studio, {}]) {
      const host = await show('de', own, <ManagerGap agentId="Nora" usable={[]} onChanged={vi.fn()}><p>Profil nicht verfügbar</p></ManagerGap>);
      expect(host.textContent).toBe('Profil nicht verfügbar');
      await clearShown();
    }
  });

  it('uses the agents of the place without asking the device again', async () => {
    const studio = device([]);
    const host = await show('de', studio, <ManagerGap agentId="Nora" agents={[{ ...nora, enabled: false }]} usable={[]} onChanged={vi.fn()} />);
    expect(host.textContent).toContain('Nora ist unter „Agenten“ ausgeschaltet.');
    expect(studio.agents).not.toHaveBeenCalled();
    expect(studio.locateAgents).not.toHaveBeenCalled();
  });

  it('ignores an answer for an agent that is no longer chosen', async () => {
    const waiting: Array<(agents: AgentPreset[]) => void> = [];
    const studio = { ...device([]), agents: vi.fn(() => new Promise<AgentPreset[]>(resolve => { waiting.push(resolve); })) };
    let choose = (_: string, _usable?: string[]) => {};
    const { useState } = await import('react');
    function Place() {
      const [[id, usable], setChoice] = useState<[string, string[]]>(['Nora', []]);
      choose = (next, able = []) => setChoice([next, able]);
      return <ManagerGap agentId={id} usable={usable} onChanged={vi.fn()} />;
    }
    const host = await show('de', studio, <Place />);
    await act(async () => choose('Lou'));
    await act(async () => { waiting[1]!([{ ...lou, enabled: false }]); });
    await act(async () => { waiting[0]!([{ ...nora, enabled: false }]); });
    expect(host.textContent).toContain('Lou ist unter');
    expect(host.textContent).not.toContain('Nora');
    // The main process accepts Lou again. The older list must not contradict that until the next one arrives.
    await act(async () => choose('Lou', ['Lou']));
    expect(host.textContent).toBe('');
  });

  it.each(['en', 'fr', 'zh-CN', 'ru'] as LanguagePreference[])('speaks %s in every state', async language => {
    const states = [
      [[{ ...nora, enabled: false }, lou], 'Nora', ['Lou'], undefined],
      [[lou], 'gone', ['Lou'], undefined],
      [[gemini], 'Gem', [], undefined],
      [[claude], 'Kim', ['Kim'], undefined],
      [[{ ...nora, args: ['--x'] }, gemini, agent('Own', { kind: 'custom' })], 'Nora', [], undefined],
      [[nora, lou], 'Nora', ['Nora', 'Lou'], 'ultra'],
      [[nora], 'Nora', ['Nora'], undefined],
    ] as const;
    for (const [agents, chosen, usable, level] of states) {
      const host = await show(language, device([...agents], [found('Nora', 'missing'), found('Kim', 'missing')]),
        <ManagerGap agentId={chosen} usable={usable} level={level} onChanged={vi.fn()} />);
      expect(host.textContent!.length).toBeGreaterThan(8);
      expect(leftInGerman(host, language, managerGapText, [])).toEqual([]);
      await clearShown();
    }
  });
});
