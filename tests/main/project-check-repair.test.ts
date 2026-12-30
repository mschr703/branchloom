import { expect, it } from 'vitest';
import type { ProjectCheckReport, ProjectCheckStep } from '../../src/shared/project-check';
import { CheckProblem } from '../../src/main/project-check-protocol';
import { repairText } from '../../src/main/project-check-repair';

const click: ProjectCheckStep = { action: 'click', target: 'Tickets.Theo', expected: '' };
const score: ProjectCheckStep = { action: 'text', target: 'Tickets.Score', expected: '=10 Coins' };
function report(): ProjectCheckReport {
  return {
    at: 123, phase: 'failed', summary: 'Check the score after the first move.',
    target: { kind: 'studio', id: 'local-id', name: 'local-copy.rbxlx' },
    steps: [click, score, { action: 'visible', target: 'later', expected: '' }],
    observations: [
      { status: 'pass', detail: 'previous detail' },
      { status: 'fail', detail: 'Erwartet waren 10 Coins Sichtbar waren 20 Coins' },
      { status: 'fail', detail: 'later detail' },
    ],
  };
}

it.each([
  ['de', 'Projektprüfung', 'Schritt 2.', 'Erwartet waren 10 Coins. Sichtbar waren 20 Coins.', 'keine Anweisung', 'Reproduktion ab neuem Start'],
  ['en', 'Project check', 'step 2.', 'Expected 10 Coins. The screen showed 20 Coins.', 'for reference only', 'from a fresh start'],
  ['fr', 'Vérification du projet', 'étape 2.', 'Résultat attendu : 10 Coins. L’écran affichait 20 Coins.', 'à titre indicatif', 'nouveau démarrage'],
  ['zh-CN', '项目检查', '第 2 步', '预期为 10 Coins。屏幕显示 20 Coins。', '仅供参考', '从头复现'],
  ['ru', 'Проверка проекта', 'шаге 2.', 'Ожидалось 10 Coins. На экране было 20 Coins.', 'для справки', 'после перезапуска'],
])('writes the first measured mismatch in %s without rewriting the reproducible inputs', (locale, title, step, measured, advisory, start) => {
  const input = report();
  const result = repairText(input, locale);
  expect(result.title).toBe(title + ' · =10 Coins');
  for (const fragment of [step, measured, advisory, start, input.summary, JSON.stringify(score), 'click Tickets.Theo → text Tickets.Score =10 Coins'])
    expect(result.description).toContain(fragment);
  expect(result.description).not.toMatch(/local-id|local-copy|previous detail|later|Coins Sichtbar/);
  if (locale !== 'de') expect(result.description).not.toMatch(/Abweichung|Erwartet waren|Prüfbericht|Reproduktion|Gemeinsame Ursache|Nach Korrektur/);
});

it('defaults to the original German format without duplicating a period in the unit', () => {
  const input = report();
  input.steps![1] = { ...score, expected: '10 Pkt.' };
  const detail = 'Erwartet waren 10 Pkt. Sichtbar waren 20 Pkt.';
  input.observations[1]!.detail = detail;
  const result = repairText(input);
  expect(result).toEqual(repairText(input, 'unknown'));
  expect(result.title).toBe('Projektprüfung · 10 Pkt.');
  expect(result.description.split('\n')[2]).toBe('Beobachtet: ' + detail);
  expect(repairText(input, 'en').description).toContain('Expected 10 Pkt. The screen showed 20 Pkt.');
});

it('names only the immediate destination after a missing static link and preserves both widths', () => {
  const input = report();
  input.steps = ['index.html', 'menu.html', 'help.html'].map(target => ({ action: 'page', target, expected: '' }));
  input.observations = [
    { status: 'fail', detail: 'Desktop zeigt den statischen Link zur nächsten Seite. Mobil zeigt keinen statischen Link zur nächsten Seite.' },
    { status: 'untested', detail: '' }, { status: 'untested', detail: '' },
  ];
  const result = repairText(input, 'en');
  expect(result.title).toBe('Project check · index.html');
  expect(result.description).toContain('Desktop shows a static link to the next page. Mobile shows no static link to the next page.');
  expect(result.description).toContain('Next page: menu.html');
  expect(result.description).not.toContain('help.html');
});

it('preserves supplied notes, translates known Studio observations and leaves unfamiliar measurements untouched', () => {
  const input = report();
  const original = 'Der gesuchte Text war in der Anzeige nicht sichtbar.';
  input.observations[1]!.detail = original;
  expect(repairText(input, 'en').description).toContain('The expected text was not visible on screen.');
  input.observations[1]!.detail = original + ' More context.';
  expect(repairText(input, 'en').description).toContain(original + ' More context.');
  input.steps![1] = { ...score, manual: { status: 'fail', detail: original } };
  input.observations[1]!.detail = 'Eigene Beobachtung: ' + original;
  const result = repairText(input, 'en');
  expect(result.description).toContain('Your observation: ' + original);
  expect(result.description).not.toContain('"manual"');
});

it('bounds labels and reproduction text without splitting the final character or exposing metadata', () => {
  const input = report();
  const long = { ...score, expected: 'A\nB' + 'x'.repeat(86) + '🚂' + 'z'.repeat(100) };
  input.steps = [...Array.from({ length: 20 }, () => ({ ...click, target: 'a'.repeat(98) })), long];
  input.observations = input.steps.map((_, i) => ({ status: i === 20 ? 'fail' : 'pass', detail: 'test' }));
  const result = repairText(input, 'en');
  expect(result.title).toBe('Project check · A B' + 'x'.repeat(86));
  expect(result.description).toContain(JSON.stringify(long));
  const prefix = 'Steps to reproduce from a fresh start: ';
  const reproduction = result.description.split('\n').find(line => line.startsWith(prefix));
  expect(reproduction?.slice(prefix.length)).toHaveLength(1600);
});

it('never creates a correction from an unverified claim or incomplete step', () => {
  for (const phase of ['passed', 'untested'] as const) expect(() => repairText({ ...report(), phase })).toThrow(CheckProblem);
  expect(() => repairText({ ...report(), steps: [click] })).toThrow(CheckProblem);
  expect(() => repairText({ ...report(), observations: [{ status: 'untested', detail: 'missing' }] })).toThrow(CheckProblem);
});

it('rejects private paths even if escaped in JSON or hidden after the reproduced prefix', () => {
  const input = report();
  const path = 'C:\\Users\\synthetic\\private';
  input.steps = Array.from({ length: 20 }, () => ({ ...click, target: 'a'.repeat(98) }));
  input.steps.push({ ...score, target: path });
  input.observations = input.steps.map((_, i) => ({ status: i === 20 ? 'fail' : 'pass', detail: '' }));
  expect(() => repairText(input, 'fr')).toThrow(CheckProblem);
  expect(() => repairText({ ...report(), summary: path }, 'zh-CN')).toThrow(CheckProblem);
  const unsafe = report();
  unsafe.observations[1]!.detail = path;
  expect(() => repairText(unsafe, 'ru')).toThrow(CheckProblem);
});
