import type { TeamAgentScope } from './team-agent-setup';
import type { CommandShell } from './types';

export type TeamTerminalScope = Required<TeamAgentScope>;
/** A single-use capability for this view, never a project, card or stored session ID. */
export interface TeamTerminalTarget extends TeamTerminalScope {
  terminalId: string;
}

export interface TeamTerminalPreview extends TeamTerminalTarget {
  checkoutPath: string;
  localCommit: string;
  baseCommit: string | null;
}

export interface TeamTerminalStart extends TeamTerminalTarget {
  shell: CommandShell;
  confirmed: true;
}

export type TeamTerminalEvent = TeamTerminalTarget & (
  | { type: 'output'; data: string }
  | { type: 'ended'; reason: 'stopped' | 'revoked' | 'expired' | 'failed' | 'exited'; exitCode: number | null }
);

export const teamTerminalOutputLimit = 100_000;
export const teamTerminalMessages = {
  access: 'Der Teamzugriff und die Berechtigung zum Agentenstart müssen bestätigt sein.',
  checkout: 'Wähle unter Agenten eine lokale Git-Arbeitskopie für dieses Teamprojekt.',
  changed: 'Die Vorschau ist nicht mehr aktuell. Prüfe den Arbeitsordner erneut.',
  start: 'Die lokale Shell konnte nicht gestartet werden. Das Terminal benötigt Windows.',
  active: 'Es läuft bereits ein Teamterminal.',
  input: 'Eine Terminaleingabe darf 1 bis 4096 Zeichen enthalten.',
  resize: 'Ungültige Terminalgröße.',
  closed: 'Die Terminalsitzung ist beendet.',
  failed: 'Die lokale Terminalsitzung konnte nicht bestätigt werden.',
} as const;
