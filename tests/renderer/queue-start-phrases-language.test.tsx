// @vitest-environment jsdom
import { act } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { QueueStartReview } from '../../src/shared/queue-start-review';
import type { LanguagePreference } from '../../src/renderer/language';
import type { Mutate } from '../../src/renderer/components/shared';
import { QueueStartPreview } from '../../src/renderer/components/QueueStartPreview';
import { queueStartText } from '../../src/renderer/components/queue-start-phrases-language';
import { settingsSectionText } from '../../src/renderer/components/settings-section-language';
import { clearShown, leftInGerman, press, show } from './shown-language';

afterEach(clearShown);

const others = ['en', 'fr', 'zh-CN', 'ru'] as const satisfies readonly LanguagePreference[];
const members = ['Tomaten', 'Gewächshaus', '/garden'];
const review: QueueStartReview = {
  project: { id: 'project', name: 'Gewächshaus', path: '/garden' }, route: { id: 'route', name: 'Tomaten ziehen',
    otherRights: [{ type: 'files' }, { type: 'mode', mode: 'auto' }, { type: 'refused', argument: '--add-dir' }, { type: 'program' }].map(rights => ({ name: 'Tomaten', rights })), steps: ['Freigabe · manuell', 'Tomaten · Codex · gpt · high · Freigabe · unabhängiger Review', 'Entfernte Spalte · Entfernter Agent'], usesCodex: true, agentStepsWithoutApproval: 0, agentStepsWithApproval: 0 },
  durationHours: 1, endAt: null, codexMode: 'workspace', integrationMode: 'manual', candidates: [], continueBlocked: false, autoResumeIdle: false,
  queueState: 'off', pauseReason: null, token: 'token', width: { cards: 1, set: 1, reason: null }, deviceLimit: null, waiting: { cards: [], more: false }, begun: [],
} as unknown as QueueStartReview;
const everything = { ...review, codexMode: 'full', autoIntegrateUnreviewed: true, integrationMode: 'automatic', autoTest: true, autoQa: true, continueBlocked: true, autoResumeIdle: true, autoResumeAfterRestart: true,
  route: { ...review.route, agentStepsWithoutApproval: 1, agentStepsWithApproval: 2 },
  candidates: Array.from({ length: 6 }, (_, index) => ({ id: `card${index}`, title: `Tomaten ${index}`, ...(index === 0 && { fixedAgent: 'Entfernter Agent' }) })),
  queueState: 'paused', pauseReason: 'Gerät meldete offline. Lauf und mögliche Änderungen prüfen; nach Rückkehr nur bewusst fortsetzen.' } as unknown as QueueStartReview;
const route = (more: Partial<QueueStartReview['route']>, rest: object = {}) => ({ ...review, ...rest, route: { ...review.route, ...more } }) as QueueStartReview;
const reviews: [string, QueueStartReview][] = [['a careful start', review], ['a start with everything', everything],
  ['a route without Codex', route({ usesCodex: false, steps: [], agentStepsWithApproval: 1 }, { integrationMode: 'automatic' })],
  ['a start with several cards', { ...everything, width: { cards: 3, set: 3, reason: null }, deviceLimit: 2, begun: [{ id: 'a', title: 'Tomaten', setAside: true }, { id: 'b', title: 'Tomaten', setAside: false }],
    waiting: { more: true, cards: [{ id: 'c', title: 'Tomaten', waitsFor: [{ title: 'Tomaten', state: 'result' }] }] } }],
  ['steps without a click', route({ agentStepsWithoutApproval: 3 })], ['steps approved in advance', route({}, { autoApproveRouteSteps: true })]];

const open = (language: LanguagePreference, answers: () => Promise<QueueStartReview>, mutate: Mutate = action => action(), start = vi.fn(async () => ({}))) =>
  show(language, { queueStartPreview: vi.fn(answers), setProjectQueue: start },
    <QueueStartPreview projectId="project" templateId="route" hours={1} language={language} mutate={mutate} onClose={() => {}} />);

describe.each(others)('the start of the queue in %s', language => {
  const left = (host: HTMLElement) => leftInGerman(host, language, queueStartText, members);

  it.each(reviews)('explains %s', async (_name, shown) => {
    const host = await open(language, async () => shown);
    expect(host.querySelectorAll('.queue-start-facts dt').length).toBe(9);
    expect(host.textContent).toContain('Gewächshaus');
    // A column can bear the same word as an approval. Its name stays.
    if (shown.route.steps.length) expect(host.textContent).toContain(`Freigabe · ${queueStartText.text(language, 'manuell')} → Tomaten · Codex · gpt · high · ${queueStartText.text(language, 'Freigabe')} · `);
    expect(left(host).filter(piece => !piece.startsWith('Freigabe · '))).toEqual([]);
  });

  it('says why it did not start', async () => {
    let asked = 0;
    const changed = await open(language, async () => ({ ...review, token: `token ${asked++}` }));
    await press(changed, '.primary-button');
    expect(changed.querySelector('[role=alert]')!.textContent).toBe(queueStartText.text(language, 'Projekt, Route oder Einstellungen haben sich geändert. Prüfe die aktualisierte Vorschau und klicke erneut.'));
    await clearShown();
    const running = await open(language, async () => ({ ...review, queueState: 'running' }));
    await press(running, '.primary-button');
    expect(running.querySelector('[role=alert]')!.textContent).toBe(queueStartText.text(language, 'Die Queue läuft bereits. Lade den aktuellen Projektstand.'));
    await clearShown();
    const refused = await open(language, async () => review, (async () => null) as Mutate);
    await press(refused, '.primary-button');
    expect(refused.querySelector('[role=alert]')!.textContent).toBe(queueStartText.text(language, 'Der Start wurde nicht bestätigt. Prüfe die Fehlermeldung und versuche es erneut.'));
    expect(left(refused).filter(piece => !piece.startsWith('Freigabe · '))).toEqual([]);
  });

  it('offers to load again', async () => {
    const host = await open(language, async () => { throw new Error('spawn EIO 17'); });
    expect(host.querySelector('[role=alert]')!.textContent).toBe('spawn EIO 17');
    expect(left(host)).toEqual([]);
  });

  it.each([false, true])('offers to keep the computer awake, now set to %s', async keepAwake => {
    const german = settingsSectionText('de'), t = settingsSectionText(language), keys = ['sleep', 'keepAwake', keepAwake ? 'keepAwakeHint' : 'sleepStops'] as const;
    const host = await show(language, { queueStartPreview: async () => review, deviceRuns: async () => ({ keepAwake }) },
      <QueueStartPreview projectId="project" templateId="route" hours={1} language={language} mutate={action => action()} onClose={() => {}} />);
    const row = host.querySelector('.queue-keep-awake')!.closest('dl > div')!;
    expect(row.textContent).toBe(keys.map(key => t(key)).join(''));
    for (const key of keys) expect(t(key)).not.toBe(german(key));
    expect(left(host).filter(piece => !piece.startsWith('Freigabe · '))).toEqual([]);
  });

  it('says that it is loading', async () => {
    let answer = (_review: QueueStartReview) => {};
    const host = await open(language, () => new Promise(resolve => { answer = resolve; }));
    expect(host.querySelector('[role=status]')!.textContent).toBe(queueStartText.text(language, 'Aktuellen Projektstand laden …'));
    expect(left(host)).toEqual([]);
    await act(async () => { answer(review); });
  });
});
