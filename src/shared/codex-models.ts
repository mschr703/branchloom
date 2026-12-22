import type { ColumnEffort } from './types';

/** One entry of the Codex catalog on this device. An empty list means that no level is advertised. */
export interface CodexModel { id: string; efforts: ColumnEffort[]; hidden?: true }
