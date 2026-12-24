// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { TeamManagerReason } from '../../src/renderer/components/TeamManagerReason';
import { teamManagerReasonText } from '../../src/renderer/components/team-manager-reason-language';
import type { LanguagePreference } from '../../src/renderer/language';
import type { TeamManagerSettings } from '../../src/main/team-manager-settings';
import type { AgentPreset } from '../../src/shared/types';
import { clearShown, leftInGerman, press, show } from './shown-language';

const settings = (extra: Partial<TeamManagerSettings> = {}): TeamManagerSettings => ({ workspaceId: 'team', agentId: 'Nora', agentName: 'Nora',
  agentKind: 'codex', agentEnabled: true, repliesSupported: true, model: null, effort: null, initiative: 'attentive',
  memberQuestionsEnabled: true, revision: 3, updatedAt: null, ...extra });
const nora: AgentPreset = { id: 'Nora', name: 'Nora', kind: 'codex', command: 'codex', args: [], model: null, enabled: false };
const member = { owner: false, local: false, canPropose: true };
const text = async (props: Partial<typeof member>, extra: Partial<TeamManagerSettings>, language: LanguagePreference = 'de') =>
  (await show(language, {}, <TeamManagerReason {...member} {...props} settings={settings(extra)} />)).textContent;

afterEach(clearShown);

describe('why the team manager does not answer', () => {
  it('names a switched off agent and who can switch it on', async () => {
    expect(await text({}, { agentEnabled: false })).toBe(
      'Der Team-Manager Nora ist ausgeschaltet. Der Team-Owner kann ihn auf seinem Gerät einschalten oder einen anderen Agenten wählen.');
  });

  it('tells an owner on another device where to switch it on', async () => {
    expect(await text({ owner: true }, { agentEnabled: false })).toBe(
      'Der Team-Manager Nora ist ausgeschaltet. Schalte ihn auf dem Gerät mit dem Teamserver ein oder wähle dort einen anderen Agenten.');
  });

  it('says that another program cannot answer yet, also while it is switched off', async () => {
    const gemini = { agentName: 'Kim', agentKind: 'gemini' as const };
    const sentence = 'Kim (Gemini CLI) kann das hier noch nicht übernehmen. Bisher geht es nur mit Codex CLI und Claude Code.';
    expect(await text({}, { ...gemini, agentEnabled: false })).toBe(sentence + ' Der Team-Owner kann einen anderen Agenten wählen.');
    await clearShown();
    expect(await text({ owner: true }, gemini)).toBe(sentence + ' Wähle auf dem Gerät mit dem Teamserver einen anderen Agenten.');
  });

  it('does not call an agent switched off when an older host does not report it', async () => {
    expect(await text({}, { agentEnabled: undefined, agentKind: undefined })).toBe('');
  });

  it('asks for a new choice when the chosen agent no longer exists', async () => {
    expect(await text({}, { agentName: null, agentKind: undefined, agentEnabled: undefined })).toContain('Noch kein Team-Manager gewählt.');
  });

  it('gives an owner no advice to ask the owner, and no way to another device on the host', async () => {
    expect(await text({ owner: true }, { agentId: null, agentName: null })).toBe('Noch kein Team-Manager gewählt.');
    await clearShown();
    expect(await text({ owner: true, local: true }, { agentKind: 'gemini' })).toBe(
      'Nora (Gemini CLI) kann das hier noch nicht übernehmen. Bisher geht es nur mit Codex CLI und Claude Code.');
  });

  it('says who chooses a manager when there is none', async () => {
    expect(await text({}, { agentId: null, agentName: null, agentKind: undefined, agentEnabled: undefined })).toBe(
      'Noch kein Team-Manager gewählt. Der Team-Owner legt ihn auf seinem Gerät fest.');
  });

  it('separates questions that are not released from a missing right', async () => {
    expect(await text({}, { memberQuestionsEnabled: false })).toBe('Der Team-Owner hat Fragen von Mitgliedern nicht freigegeben.');
    await clearShown();
    expect(await text({ canPropose: false }, {})).toBe('Den Team-Manager fragen nur Mitglieder mit Planungsrecht.');
    await clearShown();
    // The owner's switch comes first, a right alone would not help.
    expect(await text({ canPropose: false }, { memberQuestionsEnabled: false })).toContain('nicht freigegeben');
  });

  it('says nothing while the manager can answer', async () => {
    expect(await text({}, {})).toBe('');
    await clearShown();
    expect(await text({}, { agentKind: 'claude' })).toBe('');
    await clearShown();
    expect(await text({ owner: true, canPropose: false }, { memberQuestionsEnabled: false })).toBe('');
  });

  it('lets the owner on the host switch the agent on right here, only when asked', async () => {
    let agents = [{ ...nora, model: 'synthetic' }];
    const studio = { agents: vi.fn(async () => agents), locateAgents: vi.fn(async () => []),
      saveAgent: vi.fn(async (input: AgentPreset) => { agents = [{ ...input, model: 'synthetic' }]; return input; }) };
    const changed = vi.fn();
    window.addEventListener('branchloom:team-manager-settings-changed', changed);
    try {
      const host = await show('de', studio, <TeamManagerReason settings={settings({ agentEnabled: false })} owner local canPropose />);
      expect(host.textContent).toContain('Nora ist unter „Agenten“ ausgeschaltet.');
      expect(studio.saveAgent).not.toHaveBeenCalled();
      await press(host, 'button');
      expect(studio.saveAgent).toHaveBeenCalledExactlyOnceWith({ ...nora, model: 'synthetic', enabled: true });
      expect((changed.mock.calls[0]![0] as CustomEvent).detail).toEqual({ workspaceId: 'team' });
      // The saved agent counts at once, before the team settings are read again.
      expect(host.querySelector('button')).toBeNull();
    } finally { window.removeEventListener('branchloom:team-manager-settings-changed', changed); }
  });

  it('waits with the switch while something else is running', async () => {
    const host = await show('de', { agents: vi.fn(async () => [nora]), locateAgents: vi.fn(async () => []), saveAgent: vi.fn() },
      <TeamManagerReason settings={settings({ agentEnabled: false })} owner local canPropose disabled />);
    expect(host.querySelector('button')!.disabled).toBe(true);
  });

  it('keeps a plain reason on the host while the agents of this device cannot be read', async () => {
    const host = await show('de', { agents: vi.fn().mockRejectedValue(new Error('offline')) },
      <TeamManagerReason settings={settings({ agentEnabled: false })} owner local canPropose />);
    expect(host.textContent).toBe('Der Team-Manager Nora ist ausgeschaltet.');
    expect(host.querySelector('button')).toBeNull();
  });

  it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('leaves no German in %s', async language => {
    for (const [props, extra] of [[{}, { agentEnabled: false }], [{ owner: true }, { agentEnabled: false }], [{}, { agentKind: 'gemini' }],
      [{ owner: true }, { agentKind: 'gemini' }], [{}, { agentId: null }], [{}, { memberQuestionsEnabled: false }], [{ canPropose: false }, {}]] as const) {
      const host = await show(language, {}, <TeamManagerReason {...member} {...props} settings={settings(extra)} />);
      expect(host.textContent).not.toBe('');
      expect(leftInGerman(host, language, teamManagerReasonText, ['Nora'])).toEqual([]);
      await clearShown();
    }
  });
});
