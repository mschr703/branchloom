import { useCallback, useEffect, useRef, useState } from 'react';
import { Bot } from 'lucide-react';
import { deviceManagerErrors as codes, type DeviceManagerScope, type DeviceManagerSettings } from '../../shared/device-manager';
import { DEFAULT_WATCH_HOURS } from '../../shared/manager-watch';
import type { TeamChatManagerRequest, TeamChatManagerView } from '../../shared/team-chat-manager';
import { coreFailure } from '../phrase-book';
import { withProgram } from './AgentIdentity';
import { privateChatFailure } from './cloud-private-chat-language';
import { chatManagerText } from './team-chat-manager-language';
import { chatWatchText } from './team-chat-watch-language';
import './team-chat-manager.css';

type Command = TeamChatManagerRequest extends infer Request ? Request extends unknown ? Omit<Request, keyof DeviceManagerScope> : never : never;
/** Whether the manager of this device takes part in the team chat. Only this device knows and shows it. */
export interface ChatManager { view?: TeamChatManagerView; /** Switched on, whatever it is doing right now. */ on: boolean; send: (command: Command) => Promise<TeamChatManagerView> }

export function useTeamChatManager({ workspaceId, projectId, memberId }: DeviceManagerScope, enabled: boolean): ChatManager {
  const [view, setView] = useState<TeamChatManagerView>();
  const turn = useRef(0);
  const available = enabled && typeof window.studio?.teamChatManager === 'function';
  const send = useCallback(async (command: Command) => {
    const now = ++turn.current;
    const next = await window.studio.teamChatManager({ workspaceId, projectId, memberId, ...command } as TeamChatManagerRequest);
    // A slow answer must not bring back the state before a click.
    if (now === turn.current) setView(next);
    return next;
  }, [workspaceId, projectId, memberId]);
  useEffect(() => {
    setView(undefined);
    if (!available) return;
    const read = () => { if (!document.hidden) void send({ action: 'status', ...(document.hasFocus() && { seen: true }) }).catch(() => undefined); };
    read();
    const timer = setInterval(read, 1_500);
    return () => { clearInterval(timer); turn.current++; };
  }, [available, send]);
  return { view: available ? view : undefined, on: available && !!view && view.state !== 'off', send };
}

/** The owner sees who will read along and what for, and decides once. */
export function TeamChatManagerSetup({ scope, manager, onReady, onManage, onClose }: {
  scope: DeviceManagerScope; manager: ChatManager; /** The manager takes part from now on. */ onReady: () => void; onManage?: () => void; onClose: () => void;
}) {
  const t = chatManagerText.useText(), look = chatWatchText.useText();
  const [watch, setWatch] = useState(false);
  const [profiles, setProfiles] = useState<DeviceManagerSettings['profiles']>();
  const [chosen, setChosen] = useState('');
  const [busy, setBusy] = useState(false);
  const [failure, setFailure] = useState('');
  const box = useRef<HTMLElement>(null);
  const failed = (reason: unknown) => setFailure(privateChatFailure(t.language, reason, t('Der Manager konnte nicht antworten.')));
  useEffect(() => {
    let live = true;
    void window.studio.deviceManagerSettings(scope).then(settings => {
      if (!live) return;
      setProfiles(settings.profiles);
      setChosen(settings.profiles.find(item => item.id === settings.agentId)?.id ?? settings.profiles[0]?.id ?? '');
    }, reason => { if (live) { setProfiles([]); failed(reason); } });
    box.current?.focus({ preventScroll: true });
    return () => { live = false; };
  }, [scope.workspaceId, scope.projectId, scope.memberId]);
  const profile = profiles?.find(item => item.id === chosen);
  async function confirm() {
    if (!profile || busy) return;
    setBusy(true); setFailure('');
    try {
      await manager.send({ action: 'on', agentId: profile.id, language: t.language, ...(watch && { everyHours: DEFAULT_WATCH_HOURS }),
        greeting: t('Ich lese hier ab jetzt mit. Schreibt einfach, was ihr braucht. Ich antworte euch und lege die Karten an.') });
      onReady();
    } catch (reason) { failed(reason); setBusy(false); }
  }
  return <section className="team-chat-manager-setup" ref={box} tabIndex={-1} aria-label={t('Soll der Manager hier mitlesen?')} aria-busy={!profiles || busy}>
    <h4><Bot size={18} aria-hidden="true" />{t('Soll der Manager hier mitlesen?')}</h4>
    <p>{t('Er antwortet dann von selbst und legt aus euren Wünschen Karten an. Ein Agent startet erst, wenn jemand auf „Starten“ klickt.')}</p>
    <p>{t('Er sieht nur, was hier alle sehen: Nachrichten, Kartentitel, Spalten und Stände. Er läuft über dein Konto, solange Branchloom auf diesem Gerät offen ist.')}</p>
    {!!profiles?.length && <div className="team-chat-manager-agents">{profiles.map(item => <label key={item.id}>
      <input type="radio" name="team-chat-manager" checked={item.id === chosen} disabled={busy} onChange={() => setChosen(item.id)} />
      <span>{withProgram(item.name, item.kind, t.language)}{item.model && <small>{item.model}</small>}</span></label>)}</div>}
    {!!profiles?.length && <label className="team-chat-manager-watch"><input type="checkbox" checked={watch} disabled={busy} onChange={event => setWatch(event.currentTarget.checked)} />
      <span>{look('Alle 3 Stunden nachschauen und hier melden, was fertig oder gescheitert ist und was auf euch wartet.')}</span></label>}
    {profiles && !profiles.length && !failure && <p>{t('Auf diesem Gerät gibt es noch keinen Agenten, der antworten kann.')}</p>}
    {failure && <p role="alert">{failure}</p>}
    <div className="team-chat-manager-actions">
      {profiles && !profiles.length && !failure && onManage ? <button type="button" className="primary-button" onClick={onManage}>{t('Agent einrichten')}</button>
        : <button type="button" className="primary-button" disabled={!profile || busy} onClick={() => void confirm()}>{t('Mitlesen lassen')}</button>}
      <button type="button" className="secondary-button" disabled={busy} onClick={onClose}>{t('Abbrechen')}</button>
    </div>
  </section>;
}

/** Only what keeps the manager from answering. While it reads or writes there is nothing to report. */
export function TeamChatManagerProblem({ manager }: { manager: ChatManager }) {
  const t = chatManagerText.useText();
  const [busy, setBusy] = useState(false);
  const { view } = manager;
  if (!view || !['paused', 'limit', 'waiting', 'failed'].includes(view.state)) return null;
  const retry = view.state === 'failed';
  return <p className="team-chat-manager-problem" role="status">
    <span>{view.state === 'paused' ? t('Das Projekt ist pausiert. Der Manager antwortet, sobald es weitergeht.')
      : view.state === 'limit' ? t('Der Manager hat heute sehr oft geantwortet und macht eine Pause. Es geht von selbst weiter.')
      : view.state === 'waiting' ? t('Der Teamserver antwortet gerade nicht. Der Manager versucht es von selbst weiter.')
      : coreFailure(t.language, view.failure ?? '') ?? privateChatFailure(t.language, view.failure === codes.changed ? '' : view.failure ?? '', t('Der Manager konnte nicht antworten.'))}</span>
    {retry && <button type="button" className="text-button" disabled={busy} onClick={() => {
      setBusy(true); void manager.send({ action: 'retry' }).catch(() => undefined).finally(() => setBusy(false)); }}>{t('Noch einmal versuchen')}</button>}
  </p>;
}
