import { useEffect, useRef, useState } from 'react';
import { Check, Copy, Download, ExternalLink, FolderOpen, RefreshCw } from 'lucide-react';
import type { AgentDetection } from '../../shared/types';
import { agentPrograms, confirmationLabels, type AgentProgramRequest, type ProgramOutcome } from '../../shared/agent-program';
import { useUiLanguage } from '../ui-language';
import { agentLabels } from './agent-language';
import { availabilityText } from './agent-availability-language';
import { programLabels } from './agent-program-language';
import './agent-program.css';

export function AgentProgramPathButton({ onPath, disabled }: { onPath: (path: string) => void; disabled?: boolean }) {
  const t = programLabels(useUiLanguage());
  const [choosing, setChoosing] = useState(false);
  const [invalid, setInvalid] = useState(false);
  async function choose() {
    setChoosing(true); setInvalid(false);
    try {
      const file = await window.studio.chooseAgentProgram();
      if (file) onPath(file);
    } catch { setInvalid(true); }
    finally { setChoosing(false); }
  }
  return <>
    <button className="text-button program-path" type="button" disabled={choosing || disabled} onClick={() => void choose()}>
      <FolderOpen size={15} aria-hidden />{t('path')}
    </button>
    {invalid && <small className="inline-error" role="alert">{t('invalidPath')}</small>}
  </>;
}

/** The command names the program the way a terminal on this device finds it. */
function SignInCommand({ command }: { command: string }) {
  const t = programLabels(useUiLanguage());
  const [copy, setCopy] = useState<{ command: string; result: 'copied' | 'copyFailed' }>();
  const result = copy?.command === command ? copy.result : undefined;
  const Icon = result === 'copied' ? Check : Copy;
  return <>
    <p>{t(command.startsWith('& ') ? 'powershell' : 'terminal')}</p>
    <div className="program-command">
      <code>{command}</code>
      <button type="button" className="text-button" onClick={() => void navigator.clipboard.writeText(command)
        .then(() => 'copied' as const, () => 'copyFailed' as const).then(result => setCopy({ command, result }))}>
        <Icon size={14} aria-hidden />{t(result === 'copied' ? 'copied' : 'copy')}
      </button>
      <small role="status" className={result === 'copied' ? 'sr-only' : undefined}>{result && t(result)}</small>
    </div>
  </>;
}

type Props = {
  item: AgentDetection;
  detecting: boolean;
  onRecheck: () => Promise<void>;
  onPath?: (path: string) => void;
};

type Feedback = Exclude<ProgramOutcome, 'guideOpened' | 'cancelled'>;

export function AgentProgramHelp({ item, detecting, onRecheck, onPath }: Props) {
  const language = useUiLanguage();
  const t = programLabels(language);
  const labels = agentLabels(language);
  const [action, setAction] = useState<AgentProgramRequest['action']>();
  const [notice, setNotice] = useState<Feedback>();
  const [login, setLogin] = useState<{ item: AgentDetection; status: Feedback }>();
  const loginDetails = useRef<HTMLDetailsElement>(null);
  const busy = useRef(false);
  const disabled = detecting || !!action;
  const { kind } = item;
  const program = kind === 'custom' ? undefined : agentPrograms[kind];
  const missing = item.status === 'missing';
  const supportsCheck = item.status === 'ready' && (kind === 'codex' || kind === 'claude');
  const loginState = login?.item === item ? login.status : supportsCheck ? 'pending' : 'notChecked';
  useEffect(() => {
    if (loginDetails.current && (notice === 'installed' || notice === 'alreadyInstalled')) loginDetails.current.open = true;
  }, [notice, item.available]);

  async function request(input: AgentProgramRequest) {
    if (busy.current || detecting) return;
    busy.current = true;
    setAction(input.action); setNotice(undefined);
    try {
      const result = await window.studio.agentProgramAction(input);
      if (result === 'cancelled' || result === 'guideOpened') return;
      if (input.action === 'loginStatus') setLogin({ item, status: result });
      else {
        setNotice(result);
        if (result === 'installed' || result === 'alreadyInstalled') {
          await onRecheck();
        }
      }
    } catch { setNotice('failed'); }
    finally { busy.current = false; setAction(undefined); }
  }

  const guide = program && kind !== 'custom' && <button type="button" className="text-button"
    disabled={disabled} title={program.guide} onClick={() => void request({ action: 'guide', kind })}>
    {program.provider} · {t('guide')} <ExternalLink size={14} aria-hidden />
  </button>;
  return <div className="agent-program-help">
    <small role="status">{!item.available ? t('unavailable') :
      action === 'loginStatus' ? t('checking') : item.status === 'found' &&
      (kind === 'codex' || kind === 'claude') && /(?:^|[\\/])(codex|claude)(?:\.exe|\.cmd)?$/i.test(item.command)
        ? availabilityText(language)('version') : t(loginState)}</small>
    {!item.available && <>
      {missing && program && !program.winget && <small>{kind === 'gemini' && t('gemini') + ' '}{t('manual')}</small>}
      <div className="program-actions">
        {missing && program?.winget && kind !== 'custom' && <button type="button" className="secondary-button"
          disabled={disabled} aria-haspopup="dialog" title={program.provider + ' · Microsoft WinGet · ' + program.winget}
          onClick={() => void request({ action: 'install', kind, language })}>
          <Download size={15} aria-hidden />{action === 'install' ? t('installing') : confirmationLabels[language][0]}
        </button>}
        {onPath && <AgentProgramPathButton disabled={disabled} onPath={onPath} />}
        {guide}
      </div>
    </>}
    {item.available && program && kind !== 'custom' && <details ref={loginDetails}>
      <summary>{t('login')}</summary>
      <SignInCommand command={item.login ?? program.login} />
      <div className="program-actions">
        {supportsCheck && <button type="button" className="secondary-button" disabled={disabled}
          onClick={() => void request({ action: 'loginStatus', kind, profileId: item.profileId })}>
          <RefreshCw size={14} aria-hidden className={action === 'loginStatus' ? 'spin' : ''} />{t('checkLogin')}
        </button>}
        {guide}
      </div>
    </details>}
    {notice && <small role="status">{t(notice)}</small>}
    {(!item.available && notice) && <button type="button" className="text-button" disabled={disabled}
      onClick={() => { setNotice(undefined); void onRecheck(); }}>
      <RefreshCw size={14} aria-hidden className={detecting ? 'spin' : ''} />{labels('retry')}
    </button>}
  </div>;
}
