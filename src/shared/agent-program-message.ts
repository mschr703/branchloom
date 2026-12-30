/** These diagnostics are also stored on workflows. Keep their wording stable for older projects. */
export function agentProgramMessage(name: string, enabled: boolean): string {
  return enabled
    ? `Das Programm für „${name}“ fehlt. Prüfe unter „Agenten“ den Programmpfad und versuche es erneut.`
    : `Das Profil „${name}“ ist deaktiviert. Prüfe die Auswahl unter „Agenten“.`;
}

export const disabledAgentMessage = (name: string) => `„${name}“ ist abgeschaltet. Schalte das Profil ein oder wähle ein anderes.`;

export const disabledCardAgentMessage = (name: string) =>
  `Der fest gewählte Agent „${name}“ ist abgeschaltet. Schalte ihn ein oder wähle an der Karte einen anderen oder „Nach Spalte“.`;

export const legacyProgramFailure = (reason?: string) =>
  !!reason?.startsWith('Agent executable or supported Node shim not found:');
