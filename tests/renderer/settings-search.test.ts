import { describe, expect, it } from 'vitest';
import { LANGUAGE_OPTIONS } from '../../src/renderer/language';
import { findSettings, type SettingsSource } from '../../src/renderer/settings-search';

const ids = (query: string, source: SettingsSource = 'local', language: Parameters<typeof findSettings>[2] = 'de') =>
  findSettings(query, source, language).map(hit => hit.id);
const sources: SettingsSource[] = ['none', 'local', 'linked', 'shared'];

describe('settings search', () => {
  it.each([
    ['de', 'Nachtmodus', 'theme'], ['de', 'dunkel', 'theme'], ['de', 'Oberflächensprache', 'language'],
    ['de', 'Denkstufe', 'effort'], ['de', 'Sandbox', 'codexRights'], ['de', 'Gastlink', 'guestLink'],
    ['de', 'Version', 'version'], ['de', 'localhost', 'browser'],
    ['en', 'dark mode', 'theme'], ['en', 'reasoning', 'effort'], ['en', 'guest', 'guestLink'],
    ['fr', 'mode sombre', 'theme'], ['fr', 'langue', 'language'], ['fr', 'invité', 'guestLink'],
    ['zh-CN', '深色', 'theme'], ['zh-CN', '语言', 'language'], ['zh-CN', '推理', 'effort'],
    ['de', 'Designprüfung', 'designCheck'], ['de', 'Testbefehl', 'cardTest'], ['de', 'npm', 'cardTest'], ['de', 'Testprüfung', 'cardTest'], ['de', 'Test-Agent', 'cardTest'], ['en', 'test agent', 'cardTest'], ['fr', 'agent de test', 'cardTest'], ['zh-CN', '测试智能体', 'cardTest'], ['ru', 'агент тестов', 'cardTest'], ['en', 'test command', 'cardTest'], ['ru', 'тест', 'cardTest'], ['de', '3D-Modell', 'designCheck'], ['de', 'wer prüft', 'designCheck'], ['en', 'design review', 'designCheck'], ['zh-CN', '设计检查', 'designCheck'],
    ['ru', 'тёмная', 'theme'], ['ru', 'язык', 'language'], ['ru', 'гость', 'guestLink'],
  ] as const)('finds %s "%s"', (language, query, id) => {
    expect(ids(query, 'local', language)[0]).toBe(id);
  });

  it.each([['de', 'gleichzeitig'], ['de', 'Obergrenze'], ['en', 'parallel'], ['fr', 'simultané'], ['zh-CN', '同时'], ['ru', 'одновременно']] as const)(
    'finds the limit of this device for %s "%s" even without a project', (language, query) => {
      expect(findSettings(query, 'none', language)[0]).toMatchObject({ id: 'deviceRuns', scope: 'device' });
    });

  it.each([['de', 'Nutzungslimit'], ['en', 'usage limit'], ['fr', 'limite d’utilisation'], ['zh-CN', '使用上限'], ['ru', 'лимит использования']] as const)(
    'finds continuing after the usage limit for %s "%s"', (language, query) => {
      expect(findSettings(query, 'none', language).map(item => item.id)).toContain('limitContinue');
    });

  it.each([['de', 'Frage'], ['en', 'waiting time'], ['fr', 'pause'], ['zh-CN', '暂停'], ['ru', 'пауза']] as const)('finds the pause on an open question for %s "%s"', (language, query) => {
    expect(findSettings(query, 'none', language).map(item => item.id)).toContain('answerPause');
  });

  it.each([['de', 'hochladen'], ['de', 'GitHub push'], ['en', 'upload'], ['fr', 'envoyer'], ['zh-CN', '上传'], ['ru', 'отправлять']] as const)('finds the upload of adopted work for %s "%s"', (language, query) => {
    expect(ids(query, 'local', language)).toContain('git');
  });

  it('ignores case, accents and hyphens', () => {
    expect(ids('NACHT-MODUS')[0]).toBe('theme');
    expect(ids('invite', 'local', 'fr')[0]).toBe('guestLink');
    expect(ids('темная', 'local', 'ru')[0]).toBe('theme');
  });

  it('leads back to the language choice from every interface language', () => {
    for (const { value } of LANGUAGE_OPTIONS) {
      for (const word of ['Sprache', 'language', 'langue', '语言', 'язык']) expect(ids(word, 'none', value)).toContain('language');
    }
  });

  it('understands English terms in every interface language', () => {
    for (const { value } of LANGUAGE_OPTIONS) expect(ids('dark mode', 'none', value)[0]).toBe('theme');
  });

  it('narrows the list with every further word and can filter by who is affected', () => {
    expect(ids('Codex')).toEqual(expect.arrayContaining(['codexRights', 'reviewRoute']));
    expect(ids('Codex Review')).toEqual(['reviewRoute']);
    const device = findSettings('Dieses Gerät', 'local', 'de');
    expect(device.map(hit => hit.id)).toEqual(expect.arrayContaining(['theme', 'language']));
    expect(device.every(hit => hit.scope === 'device' || hit.scope === 'project')).toBe(true);
  });

  it('finds the keyboard shortcuts in every kind of project and every language', () => {
    for (const source of sources) expect(findSettings('Tastenkürzel', source, 'de')[0]).toMatchObject({ id: 'shortcuts', scope: 'device', place: 'Tastenkürzel', go: { section: 'shortcuts' } });
    for (const [language, word] of [['de', 'Hotkey'], ['de', 'Tastenkombination'], ['en', 'key bindings'], ['fr', 'raccourci'], ['zh-CN', '快捷键'], ['ru', 'горячие клавиши']] as const)
      expect(ids(word, 'local', language), word).toContain('shortcuts');
  });

  it('puts a matching name before a matching synonym', () => {
    expect(ids('Design')[0]).toBe('theme');
    expect(ids('Agenten')[0]).toBe('agents');
  });

  it('offers only settings the open project really has', () => {
    expect(ids('Sandbox', 'shared')).toEqual([]);
    expect(ids('Sandbox', 'none')).toEqual([]);
    expect(ids('Gastlink', 'shared')).toEqual([]);
    expect(ids('Projektpause', 'shared')).toEqual(['teamWorkflows']);
    expect(ids('Projektpause', 'none')).toEqual([]);
    expect(ids('Dunkel', 'shared')).toEqual(['theme']);
  });

  it('names who a change affects and where the setting lives', () => {
    for (const source of sources) for (const { value } of LANGUAGE_OPTIONS) {
      for (const hit of findSettings('e', source, value)) {
        expect(hit.title).not.toBe('');
        expect(hit.place).not.toBe('');
      }
    }
    expect(findSettings('Nachtmodus', 'local', 'de')[0]).toMatchObject({ scope: 'device', place: 'Darstellung & Sprache' });
    expect(findSettings('Sandbox', 'local', 'de')[0]).toMatchObject({ scope: 'project', place: 'Rechte' });
    expect(findSettings('Mitglieder', 'shared', 'de')[0]).toMatchObject({ scope: 'team', place: 'Teilen & Team' });
  });

  it('finds the local workflow rules by the words used on the board', () => {
    for (const word of ['Warteschlange', 'Workflow-Regeln', 'Queue']) {
      expect(findSettings(word, 'local', 'de')[0]).toMatchObject({ id: 'workflows', scope: 'project', go: { section: 'workflows' } });
    }
    expect(ids('Autostart')).toEqual(expect.arrayContaining(['workflows', 'columns']));
  });

  it('marks columns as shared once a local project serves a team', () => {
    expect(findSettings('Spaltenfarbe', 'local', 'de')[0]).toMatchObject({ id: 'columns', scope: 'project' });
    expect(findSettings('Spaltenfarbe', 'linked', 'de')[0]).toMatchObject({ id: 'columns', scope: 'team' });
    expect(findSettings('Denkstufe', 'linked', 'de')[0]).toMatchObject({ id: 'effort', scope: 'project' });
  });

  it('finds sounds and single events in every kind of project', () => {
    for (const source of ['none', 'local', 'linked', 'shared'] as const) for (const word of ['Töne', 'Lautstärke', 'Rückfrage', 'Absturz'])
      expect(findSettings(word, source, 'de')[0]).toMatchObject({ id: 'sounds', scope: 'device', go: { section: 'notices' }, place: 'Mitteilungen' });
    expect(findSettings('volume', 'local', 'en')[0]).toMatchObject({ id: 'sounds' });
  });

  it('finds the board size by what people want to change', () => {
    for (const source of ['none', 'local', 'linked', 'shared'] as const)
      for (const word of ['Spaltenbreite', 'Boardgröße', 'leere Spalten', 'Statusleiste', 'Informationsdichte', 'kompakt'])
        expect(findSettings(word, source, 'de')[0], word).toMatchObject({ id: 'boardSize', scope: 'device', go: { section: 'board' } });
    expect(findSettings('column width', 'shared', 'en')[0]).toMatchObject({ id: 'boardSize' });
    expect(findSettings('列宽', 'local', 'zh-CN')[0]).toMatchObject({ id: 'boardSize' });
  });

  it.each([
    ['Schriftgröße', 'terminalLook', 'terminal'], ['PowerShell', 'terminalWork', 'terminal'], ['Zeilenumbruch', 'diff', 'changes'], ['nebeneinander', 'diff', 'changes'],
    ['Ruhezustand', 'keepAwake', 'runs'], ['Obergrenze', 'deviceRuns', 'runs'],
  ] as const)('finds "%s" in every kind of project', (word, id, section) => {
    for (const source of sources) expect(findSettings(word, source, 'de')[0]).toMatchObject({ id, scope: 'device', go: { section } });
  });

  it('offers the saved prompts wherever a project is open', () => {
    for (const { value } of LANGUAGE_OPTIONS) expect(ids('quick prompt', 'local', value)[0]).toBe('prompts');
    expect(ids('Quick Prompt', 'shared')).toEqual(['prompts']);
    expect(ids('Quick Prompt', 'none')).toEqual([]);
  });

  it('shows nothing for an empty, unknown or hostile query', () => {
    for (const query of ['', '   ', '-', 'xyzxyz', '.*', '([', 'a'.repeat(5000)]) expect(ids(query)).toEqual([]);
  });
});
