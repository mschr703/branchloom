/** Supplemental guard for common terminal labels; position remains the primary safety proxy. */
const terminalNames = new Set(['done', 'complete', 'completed', 'finished', 'fertig', 'erledigt', 'abgeschlossen']);

export function obviousTerminalColumnName(name: string): boolean {
  return terminalNames.has(name.trim().toLocaleLowerCase('de-DE'));
}

/** Names of columns for finished work in every language of the app. */
export const finishedStage = /^(done|complete|completed|finished|erledigt|abgeschlossen|fertig|closed|terminé|完成|已完成|готово)$/iu;

export function finishedColumnName(name: string): boolean {
  return finishedStage.test(name.trim());
}
