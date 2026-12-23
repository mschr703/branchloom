import { describe, expect, it } from 'vitest';
import { failureMessage } from '../../src/renderer/failure-message';

const failed = (action: string, reason: string) => new Error(`Error invoking remote method 'studio:${action}': Error: ${reason}`);

describe('what a person reads after something did not work', () => {
  it.each([
    ['Choose an agent for this card or column', 'Wähle zuerst einen Agenten für die Karte oder ihre Spalte.'],
    ['Prüfer is disabled', 'Das Agentenprofil „Prüfer“ ist ausgeschaltet. Schalte es unter „Agenten“ wieder ein oder wähle ein anderes.'],
    ['An agent is already running for this card', 'An dieser Karte läuft schon ein Agent. Warte, bis er fertig ist, oder stoppe ihn zuerst.'],
    ['Agent executable or supported Node shim not found: codex', 'Das Programm „codex“ wurde auf diesem Gerät nicht gefunden. Installiere es oder trage unter „Agenten“ den richtigen Pfad ein.'],
    ['spawn codex ENOENT', 'Das Programm oder der Projektordner fehlt. Prüfe den Pfad unter „Agenten“ und ob der Projektordner noch da ist.'],
    ['Cannot create process, error code: 2', 'Das Programm oder der Projektordner fehlt. Prüfe den Pfad unter „Agenten“ und ob der Projektordner noch da ist.'],
    ['File not found: ', 'Das Programm oder der Projektordner fehlt. Prüfe den Pfad unter „Agenten“ und ob der Projektordner noch da ist.'],
    ['spawn EACCES', 'Dieses Gerät lässt das Programm des Agenten nicht starten. Prüfe die Rechte an der Datei und den Virenschutz.'],
    ['spawn ENAMETOOLONG', 'Der Auftrag ist für den Start auf diesem Gerät zu lang. Kürze Beschreibung, eigenen Text oder Kriterien.'],
    ['spawn E2BIG', 'Der Auftrag ist für den Start auf diesem Gerät zu lang. Kürze Beschreibung, eigenen Text oder Kriterien.'],
    ['Cannot create process, error code: 206', 'Der Auftrag ist für den Start auf diesem Gerät zu lang. Kürze Beschreibung, eigenen Text oder Kriterien.'],
    ['Cannot create process, error code: 740', 'Dieses Gerät lässt das Programm des Agenten nicht starten. Prüfe die Rechte an der Datei und den Virenschutz.'],
  ])('explains why an agent did not start: %s', (reason, expected) => {
    expect(failureMessage(failed('startSession', reason), 'de')).toBe(`Der Agent ist nicht gestartet. ${expected}`);
  });

  it('keeps a reason that is already written for people, also over several lines', () => {
    expect(failureMessage(failed('startSession', 'Der Befehl „npm ci“ ist fehlgeschlagen (Code 1).\nnpm error missing'), 'de'))
      .toBe('Der Agent ist nicht gestartet. Der Befehl „npm ci“ ist fehlgeschlagen (Code 1).\nnpm error missing');
    expect(failureMessage(failed('resumeCodexSession', 'Der frühere Lauf ist noch aktiv.'), 'de')).toBe('Der Lauf geht nicht weiter. Der frühere Lauf ist noch aktiv.');
  });

  it('leaves out only the wrapper for anything else, and never reads an agent start into it', () => {
    expect(failureMessage(failed('updateCard', 'Der Titel fehlt.'), 'de')).toBe('Der Titel fehlt.');
    expect(failureMessage(failed('saveNote', 'Sync is disabled'), 'de')).toBe('Sync is disabled');
    expect(failureMessage(new Error('Ohne Hülle'), 'de')).toBe('Ohne Hülle');
    expect(failureMessage('nur Text', 'de')).toBe('nur Text');
  });

  it('translates what the main process reports in English only, with and without an agent start', () => {
    expect(failureMessage(failed('prepareIntegration', 'The card is archived.'), 'de')).toBe('Die Karte ist archiviert.');
    expect(failureMessage(failed('prepareIntegration', 'The card is archived.'), 'en')).toBe('The card is archived.');
    expect(failureMessage(failed('startSession', 'The card is archived.'), 'ru')).toBe('Агент не запустился. Карточка в архиве.');
  });

  it('calls a column what the board calls it in Russian', () => {
    expect(failureMessage(failed('startSession', 'Choose an agent for this card or column'), 'ru')).toBe('Агент не запустился. Сначала выберите агента для карточки или её столбца.');
  });

  it('says by how much a task is too long, in the language of the reader', () => {
    const reason = failed('startSession', 'Der Startauftrag ist um 1250 Zeichen zu lang. Kürze Beschreibung, eigenen Auftrag, Kriterien oder ausgewähltes Wissen.');
    expect(failureMessage(reason, 'de')).toContain('um 1250 Zeichen zu lang');
    for (const language of ['en', 'fr', 'zh-CN', 'ru'] as const) {
      expect(failureMessage(reason, language)).toContain('1250');
      expect(failureMessage(reason, language)).not.toMatch(/Startauftrag|Kürze/);
    }
  });

  it.each(['en', 'fr', 'zh-CN', 'ru'] as const)('says it in %s', language => {
    for (const reason of ['Choose an agent for this card or column', 'X is disabled', 'An agent is already running for this card', 'Agent executable or supported Node shim not found: x', 'spawn ENAMETOOLONG', 'spawn x ENOENT', 'spawn EPERM']) {
      const text = failureMessage(failed('startSession', reason), language);
      expect(text).not.toMatch(/\b(?:Der|Das|Agenten|wurde|nicht|ist)\b|\{\d\}|undefined|studio:/);
      expect(text).not.toContain(reason);
    }
  });
});
