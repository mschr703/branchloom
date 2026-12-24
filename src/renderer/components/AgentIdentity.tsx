import { useUiLanguage } from '../ui-language';
import { agentLabels } from './agent-language';
import type { LanguagePreference } from '../language';
import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { Bot, CircleDashed, CodeXml, Eye, FlaskConical, ListTodo, Network, PenTool, Search, SquareTerminal, type LucideIcon } from 'lucide-react';
import type { AgentPreset, AgentRole, Session } from '../../shared/types';
import './agent-identity.css';

type AgentKind = AgentPreset['kind'];

export const AGENT_KIND_NAMES: Record<AgentKind, string> = {
  codex: 'Codex', claude: 'Claude Code', gemini: 'Gemini CLI', antigravity: 'Antigravity CLI', custom: agentLabels('de')('custom'),
};

export function agentKindName(kind: AgentKind, language: LanguagePreference): string {
  return kind === 'custom' ? agentLabels(language)('custom') : AGENT_KIND_NAMES[kind];
}

const roles: Record<AgentRole | 'unknown', LucideIcon> = {
  coding: CodeXml,
  planning: ListTodo,
  design: PenTool,
  review: Eye,
  management: Network,
  testing: FlaskConical,
  research: Search,
  unknown: CircleDashed,
};

function roleKey(role?: AgentRole | null) {
  return role && Object.hasOwn(roles, role) ? role : 'unknown';
}

export function agentRoleName(role?: AgentRole | null, language: LanguagePreference = 'de') {
  return agentLabels(language)(roleKey(role));
}

/** The program beside a profile name, unless the name already says it. */
export function withProgram(name: string, kind: AgentKind, language: LanguagePreference): string {
  const program = agentKindName(kind, language);
  return name.toLowerCase().includes(program.toLowerCase()) ? name : name + ' · ' + program;
}

function identityLabel(name: string, kind?: AgentKind | null, role?: AgentRole | null, language: LanguagePreference = 'de') {
  const who = kind && Object.hasOwn(AGENT_KIND_NAMES, kind) ? withProgram(name, kind, language) : name + ' · ' + agentLabels(language)('unknownProvider');
  // Most profiles have no role. Saying so everywhere would only push the names away.
  return roleKey(role) === 'unknown' ? who : who + ' · ' + agentRoleName(role, language);
}

/** Native select options support text only. Keep the profile name first for keyboard search. */
export function agentOptionLabel(agent: AgentPreset, role: AgentRole | null | undefined = agent.role, language: LanguagePreference = 'de') {
  return identityLabel(agent.name, agent.kind, role, language);
}

// Small, self-contained silhouettes so identities also work offline and in isolated previews.
export function AgentProviderMark({ kind }: { kind?: AgentKind | null }) {
  const props = { className: 'agent-identity__provider', 'aria-hidden': true, 'data-kind': kind ?? 'unknown', width: 16, height: 16 };
  switch (kind) {
    case 'codex':
      return <svg {...props} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round">
        <path d="M7 20a5.6 5.6 0 0 1-2-10.8A7.4 7.4 0 0 1 19.3 10 5.2 5.2 0 0 1 17 20Z" />
        <path d="m8 10 2.5 2.5L8 15m5 0h3" />
      </svg>;
    case 'claude':
      return <svg {...props} viewBox="0 0 24 24" fill="currentColor">
        <path d="m9.5 9.5-2-7.9 2.2-.5 2.2 7.3L14 .7l2.2.6-2 7.5 5.6-5.3 1.6 1.8-6 5 7.6-1.6.4 2.4-7.9 1.4 7 3.4-1.1 2.2-6.8-3.7 3.7 7-2.2 1-3.7-7.2-.8 8.3-2.4-.3 1.1-7.9-5.6 5.8-1.7-1.8 5.7-5.5-7.9 1.4-.3-2.5 8.1-1L1.7 8l1.2-2.1Z" />
      </svg>;
    case 'gemini':
      return <svg {...props} viewBox="0 0 24 24" fill="currentColor">
        <path d="M12 .5C13.2 7 17 10.8 23.5 12 17 13.2 13.2 17 12 23.5 10.8 17 7 13.2.5 12 7 10.8 10.8 7 12 .5Z" />
      </svg>;
    case 'antigravity':
      return <svg {...props} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="3.6" strokeLinecap="round">
        <path d="M2.5 18.5C8 18.5 8 5.5 12 5.5s4 13 9.5 13" />
      </svg>;
    case 'custom': return <SquareTerminal {...props} />;
    default: return <Bot {...props} />;
  }
}

export function AgentRoleMark({ role }: { role?: AgentRole | null }) {
  const Icon = roles[roleKey(role)];
  return <Icon className="agent-identity__role" size={14} aria-hidden="true" />;
}

interface Directory {
  agents: Map<string, AgentPreset>;
  sessionAgents: Map<string, string>;
}
const AgentDirectory = createContext<Directory | null>(null);

export function AgentIdentityProvider({ agents, sessions, children }: {
  agents: readonly AgentPreset[];
  sessions?: readonly Pick<Session, 'id' | 'agentId'>[];
  children: ReactNode;
}) {
  const directory = useMemo(() => ({
    agents: new Map(agents.map((agent) => [agent.id, agent])),
    sessionAgents: new Map(sessions?.map((session) => [session.id, session.agentId])),
  }), [agents, sessions]);
  return <AgentDirectory.Provider value={directory}>{children}</AgentDirectory.Provider>;
}

interface AgentIdentityProps {
  agent?: AgentPreset | null;
  agentId?: string | null;
  sessionId?: string | null;
  name?: string | null;
  role?: AgentRole | null;
  kind?: AgentKind | null;
  className?: string;
}

export function AgentIdentity({ agent, agentId, sessionId, name, kind, role, className }: AgentIdentityProps) {
  const language = useUiLanguage();
  const directory = useContext(AgentDirectory);
  const id = agentId ?? (sessionId ? directory?.sessionAgents.get(sessionId) : null);
  const profile = agent ?? (id ? directory?.agents.get(id) : null);
  // Recorded display names can differ from current profiles. Never guess a provider or role from a name.
  const displayName = name?.trim() || profile?.name || agentLabels(language)('agent');
  const provider = kind === undefined ? profile?.kind : kind;
  const purpose = role === undefined ? profile?.role : role;
  const label = identityLabel(displayName, provider, purpose, language);
  return <bdi dir="ltr" className={className ? `agent-identity ${className}` : 'agent-identity'}
    data-kind={provider ?? 'unknown'} data-role={roleKey(purpose)} role="img" aria-label={label} title={label}>
    <AgentProviderMark kind={provider} />
    <bdi className="agent-identity__name">{displayName}</bdi>
    {roleKey(purpose) !== 'unknown' && <AgentRoleMark role={purpose} />}
  </bdi>;
}
