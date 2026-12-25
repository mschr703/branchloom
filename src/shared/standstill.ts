/**
 * What shows that an agent does not get on. Every kind rests on something that this device recorded, so nothing here says why:
 * 'question': it asked the person something. 'command': one command does not end. 'silent': nothing comes from it any more.
 * 'repeat': the same error came back several times in a row. 'crash': the run failed. 'limit': the person decides after the usage limit.
 */
export const STANDSTILLS = ['question', 'crash', 'limit', 'repeat', 'command', 'silent'] as const;
export type StandstillKind = typeof STANDSTILLS[number];
/** The run goes on as long as nobody stops it. */
export const RUNNING_STANDSTILLS = ['repeat', 'command', 'silent'] as const satisfies readonly StandstillKind[];

export interface Standstill {
  kind: StandstillKind;
  /** Since when it has been like that. */
  since: string;
  /** The question, the command or the error, word for word. For 'limit' the program that reached it. */
  text: string;
  /** How often in a row the same error came back. */
  times?: number;
}
/** What became of it: it goes on by itself, somebody answered, it was started once more, the run is over, or a person closed the card. */
export type StandstillOver = 'moves' | 'answered' | 'again' | 'ended' | 'done';

/** So long nothing may come from an agent that works on its own. A build or a test can take longer without a word. */
export const SILENT_AFTER = 15, COMMAND_AFTER = 30;
/** The same error in a row. An agent that corrects something meets another one, or none. */
export const REPEATED = 4;
