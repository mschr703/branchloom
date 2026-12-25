/** A run on this device that ended by itself and whose work still waits for a person. */
export interface FinishedRun { sessionId: string; cardId: string; projectId: string; at: string }
