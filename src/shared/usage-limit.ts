/** Codex can still refuse for a moment after the stated reset. */
export const CONTINUE_GRACE = 60_000;

/** Why a person decides about the continuation. 'off': automatic continuation is switched off on this computer. */
export type LimitAsk = 'weekly' | 'rounds' | 'time' | 'account' | 'changed' | 'blocked' | 'off';

/** A run that ended at the usage limit of its provider and has not been continued or given up yet. */
export interface LimitWait {
  reachedAt: string;
  /** Stated by the provider. Null when it gave no usable time. */
  resetsAt: string | null;
  /** The conversation continues by itself at this time. Null while a person has to decide. */
  resumeAt: string | null;
  ask: LimitAsk | null;
  /** The recorded reason for 'blocked'. */
  detail: string | null;
  /** The time has come, but every slot is taken. */
  waitsForSlot: boolean;
}

/** Begins the reason of every queue that stopped because its card reached the limit. */
export const QUEUE_AT_LIMIT = 'Codex hat sein Nutzungslimit erreicht. ';
/** Only a queue that stopped for this reason goes on together with its card. */
export const QUEUE_LIMIT_PAUSE = `${QUEUE_AT_LIMIT}Die Warteschlange geht zusammen mit ihrer Karte weiter.`;
