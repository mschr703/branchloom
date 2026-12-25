import { describe, expect, it } from 'vitest';
import { errorCard, readErrors, sameError } from '../../src/main/studio-errors';

/** As Roblox Studio answered on 24 December 2026. */
const recorded = "Ernte beginnt\nServerScriptService.Ernte:3: Absichtlicher Fehler zum Testen\nStack Begin\nScript 'ServerScriptService.Ernte', Line 3\nStack End";
const stack = (...lines: string[]) => ['Stack Begin', ...lines, 'Stack End'].join('\n');

describe('the errors in what the test game wrote', () => {
  it('finds the message with its place in a recorded answer', () => {
    expect(readErrors(recorded)).toEqual([{ text: 'ServerScriptService.Ernte:3: Absichtlicher Fehler zum Testen', message: 'Absichtlicher Fehler zum Testen', script: 'ServerScriptService.Ernte',
      calls: ["Script 'ServerScriptService.Ernte', Line 3"], count: 1, key: expect.any(String) }]);
    expect(readErrors(recorded.replaceAll('\n', '\r\n'))).toEqual(readErrors(recorded));
  });

  it('counts an error that comes again, also with another number or player in it', () => {
    const again = (id: number, player: string) => `Players.${player}.PlayerGui.Korb.Anzeige:9: Beet ${id} fehlt\n${stack(`Script 'Players.${player}.PlayerGui.Korb.Anzeige', Line 9 - function zeigen`)}`;
    const errors = readErrors([again(4, 'Ada'), recorded, again(17, 'Ben'), 'Ernte beginnt'].join('\n'));
    expect(errors.map(({ message, count }) => [message, count])).toEqual([['Beet 4 fehlt', 2], ['Absichtlicher Fehler zum Testen', 1]]);
    expect(readErrors(`${recorded}\n${recorded.replaceAll('3', '30')}`)).toHaveLength(2);
  });

  it('keeps a message of several lines together and takes nothing else with it', () => {
    const [error] = readErrors(`Zeile davor\nReplicatedStorage.Beete:5: Drei Dinge fehlen:\n- Wasser\n- Licht\n${stack("Script 'ReplicatedStorage.Beete', Line 5 - function pflanzen", "Script 'ServerScriptService.Start', Line 2")}`);
    expect(error).toMatchObject({ text: 'ReplicatedStorage.Beete:5: Drei Dinge fehlen:\n- Wasser\n- Licht', message: 'Drei Dinge fehlen:\n- Wasser\n- Licht', script: 'ReplicatedStorage.Beete' });
    expect(error!.calls).toHaveLength(2);
  });

  it('knows the place of a message without one from its calls, and a broken script that never ran', () => {
    expect(readErrors(`Infinite yield possible on 'Players.Ada.PlayerGui:WaitForChild("Korb")'\n${stack("Script 'StarterGui.Anzeige', Line 1")}`))
      .toMatchObject([{ message: `Infinite yield possible on 'Players.Ada.PlayerGui:WaitForChild("Korb")'`, script: 'StarterGui.Anzeige' }]);
    expect(readErrors("ServerScriptService.Mein Garten.Start:7: Expected 'end', got <eof>")).toMatchObject([{ script: 'ServerScriptService.Mein Garten.Start', message: "Expected 'end', got <eof>", calls: [] }]);
  });

  it('leaves out what is no error and what comes from a plugin of Studio', () => {
    expect(readErrors('Ernte um 12:30: fertig\nhttps://example.com:80: ok\nStack Begin\n')).toEqual([]);
    expect(readErrors(`cloud_123.Werkzeug.Laden:10: kaputt\n${stack("Script 'cloud_123.Werkzeug.Laden', Line 10")}\nbuiltin_Hilfe.rbxm.Main:2: kaputt\n${stack("Script 'builtin_Hilfe.rbxm.Main', Line 2")}`)).toEqual([]);
    expect(readErrors('')).toEqual([]);
  });
});

describe('a card for an error', () => {
  const [error] = readErrors(`ReplicatedStorage.Beete:5: attempt to index nil with 'Wasser'\n${stack("Script 'ReplicatedStorage.Beete', Line 5 - function giessen", "Script 'ServerScriptService.Start', Line 2")}`);

  it('names the script, the whole message and the way there', () => {
    expect(errorCard({ ...error!, count: 3 }, 'Garden', 'de')).toEqual({ title: "Fehler in Beete: attempt to index nil with 'Wasser'", description: [
      'Im Testspiel „Garden“ kam 3-mal dieser Fehler:', "ReplicatedStorage.Beete:5: attempt to index nil with 'Wasser'",
      "Der Weg dorthin:\nScript 'ReplicatedStorage.Beete', Line 5 - function giessen\nScript 'ServerScriptService.Start', Line 2", 'Fertig ist die Karte, wenn der Fehler im Testspiel nicht mehr kommt.'].join('\n\n') });
  });

  it('says the way there only when it tells more than the message', () => {
    expect(errorCard(readErrors(recorded)[0]!, 'Garden', 'en')).toEqual({ title: 'Error in Ernte: Absichtlicher Fehler zum Testen', description: [
      'This error came up in the play test of “Garden”:', 'ServerScriptService.Ernte:3: Absichtlicher Fehler zum Testen', 'The card is done when the error no longer comes up in the play test.'].join('\n\n') });
  });

  it('names the script of a message that does not say it', () => {
    const [waits] = readErrors(`Infinite yield possible on 'Players.Ada.PlayerGui:WaitForChild("Korb")'\n${stack("Script 'StarterGui.Anzeige', Line 1")}`);
    expect(errorCard(waits!, 'Garden', 'de').description).toContain("Der Weg dorthin:\nScript 'StarterGui.Anzeige', Line 1");
  });

  it('fits a card, however long the message is', () => {
    const { title, description } = errorCard({ text: `Workspace.Beet:1: ${'lang '.repeat(3_000)}`, message: `${'lang '.repeat(3_000)}\nund\tmehr`, script: 'Workspace.Beet', count: 1, key: '',
      calls: Array.from({ length: 200 }, (_, index) => `Script 'Workspace.Beet', Line ${index}`) }, 'Garden', 'ru');
    expect(title.length).toBeLessThanOrEqual(120); expect(title).not.toMatch(/[\x00-\x1f]/); expect(description.length).toBeLessThanOrEqual(4_000);
    expect(description).toContain('Line 0'); expect(description).not.toContain('Line 199');
  });

  it('recognizes a card that already asks for it, in its text or by its title', () => {
    const { title, description } = errorCard(error!, 'Garden', 'de');
    expect(sameError(error!, { title: 'Beete reparieren', description })).toBe(true);
    expect(sameError(error!, { title: 'Beete reparieren', description: `Bitte ansehen: ${description.replace(':5:', ':58:')}` })).toBe(true);
    expect(sameError(error!, { title })).toBe(true);
    expect(sameError(error!, { title: 'Beete reparieren', description: "Irgendwo: attempt to index nil with 'Wasser'" })).toBe(false);
    expect(sameError(readErrors(recorded)[0]!, { title, description })).toBe(false);
  });
});
