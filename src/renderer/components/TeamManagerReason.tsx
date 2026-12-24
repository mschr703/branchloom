import { useEffect, useState } from 'react';
import type { TeamManagerSettings } from '../../main/team-manager-settings';
import { canAdvise, isAdviceProgram } from '../../shared/advice';
import type { AgentPreset } from '../../shared/types';
import { useUiLanguage } from '../ui-language';
import { ManagerGap, programLabel, useSwitchedOn } from './ManagerGap';
import { managerGapText } from './manager-gap-language';
import { teamManagerReasonText } from './team-manager-reason-language';
import './team-manager-reason.css';

/** What keeps the chosen agent of a team from answering, by what the host reports. */
export const teamManagerStop = ({ agentId, agentName, agentKind, agentEnabled }: TeamManagerSettings) =>
  !agentId || !agentName ? 'unset' : agentKind && !isAdviceProgram(agentKind) ? 'program' : agentEnabled === false ? 'off' : null;

/** The reason in one sentence, empty while nothing keeps the manager from answering this person. */
export function useTeamManagerReason() {
  const language = useUiLanguage();
  const t = teamManagerReasonText.useText();
  const gap = managerGapText.useText();
  return (settings: TeamManagerSettings, { owner, canPropose }: { owner: boolean; canPropose: boolean }) => {
    const stop = teamManagerStop(settings), name = settings.agentName ?? '';
    return stop === 'unset' ? t('Noch kein Team-Manager gewählt.')
      : stop === 'program' ? gap('{0} kann das hier noch nicht übernehmen. Bisher geht es nur mit Codex CLI und Claude Code.', programLabel(name, settings.agentKind!, language))
        : stop === 'off' ? t('Der Team-Manager {0} ist ausgeschaltet.', name)
          : owner ? '' : !settings.memberQuestionsEnabled ? t('Der Team-Owner hat Fragen von Mitgliedern nicht freigegeben.')
            : !canPropose ? t('Den Team-Manager fragen nur Mitglieder mit Planungsrecht.') : '';
  };
}

/** Says why the team manager does not answer this person and who can change that. It never switches anything on by itself. */
export function TeamManagerReason({ settings, owner, local, canPropose, disabled }: {
  settings: TeamManagerSettings; owner: boolean;
  /** This is the owner on the device that runs the team. */ local: boolean;
  canPropose: boolean; disabled?: boolean;
}) {
  const t = teamManagerReasonText.useText();
  const reason = useTeamManagerReason();
  const [agents, setAgents] = useState<AgentPreset[]>([]);
  const [known, switchedOn] = useSwitchedOn(agents);
  const stop = teamManagerStop(settings);

  useEffect(() => {
    if (!local || !stop || typeof window.studio?.agents !== 'function') { setAgents([]); return; }
    let live = true;
    void window.studio.agents().then(items => { if (live) setAgents(items); }).catch(() => { if (live) setAgents([]); });
    return () => { live = false; };
  }, [local, stop, settings.agentId]);

  if (stop && settings.agentId && known.length) return <div className="team-manager-reason">
    <ManagerGap agentId={settings.agentId} agents={known} disabled={disabled}
      usable={known.filter(canAdvise).map(agent => agent.id)}
      onChanged={agent => {
        switchedOn(agent);
        window.dispatchEvent(new CustomEvent('branchloom:team-manager-settings-changed', { detail: { workspaceId: settings.workspaceId } }));
      }} /></div>;

  const step = stop === 'unset' ? !owner && t('Der Team-Owner legt ihn auf seinem Gerät fest.')
    : local ? false : stop === 'program' ? t(owner ? 'Wähle auf dem Gerät mit dem Teamserver einen anderen Agenten.' : 'Der Team-Owner kann einen anderen Agenten wählen.')
      : stop === 'off' && t(owner ? 'Schalte ihn auf dem Gerät mit dem Teamserver ein oder wähle dort einen anderen Agenten.'
        : 'Der Team-Owner kann ihn auf seinem Gerät einschalten oder einen anderen Agenten wählen.');
  const shown = [reason(settings, { owner, canPropose }), step].filter(Boolean);
  return shown.length ? <p className="team-manager-reason">{shown.join(' ')}</p> : null;
}
