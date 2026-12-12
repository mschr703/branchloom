/** Supplemental guard for common terminal labels; position remains the primary safety proxy. */
const terminalNames = new Set(['done', 'complete', 'completed', 'finished', 'fertig', 'erledigt', 'abgeschlossen']);

export function obviousTerminalColumnName(name: string): boolean {
  return terminalNames.has(name.trim().toLocaleLowerCase('de-DE'));
}
