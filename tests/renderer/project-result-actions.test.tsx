// @vitest-environment jsdom
import { readFileSync } from 'node:fs';
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { expect, it, vi, onTestFinished } from 'vitest';
import { canLeaveFeedback } from '../../src/renderer/trial-feedback-leave';
import { BatchResults } from '../../src/renderer/components/BatchResults';
import { LiveProject } from '../../src/renderer/components/LiveProject';
import { HeaderTools } from '../../src/renderer/components/HeaderTools';
import type { ChangedRequirement } from '../../src/shared/integration-evidence';
import type { LiveRequest, PreviewStatus } from '../../src/shared/live-presentation';
import type { ResultBatchCard, ResultBatchPreview, ResultTrial, ResultTrialPage, ResultTrialView } from '../../src/shared/result-batch';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import * as voice from '../../src/renderer/voice-recorder';
import type { TrialFeedbackInput, TrialFeedbackReceipt } from '../../src/shared/result-batch';

const target = { workspaceId: 'w', projectId: 'p', expectedMemberId: 'owner' };
const source = { kind: 'window', id: 'preview', commit: 'e'.repeat(40) } as const;
const frame = { streamId: 's', frameId: 'f', remainingMs: 15000, commit: source.commit,
  picture: 'data:image/png;base64,QQ==', presenterId: 'owner', presenterName: 'Alex' };
const info: PreviewStatus = { ...target, owner: true, canShare: true, presenting: false, stream: null };
const cards = ['a', 'b'].map(id => ({ cardId: id, title: 'Card ' + id, sourceHead: id.repeat(40) }));
const trial: ResultTrial = { projectId: 'p', cards, id: 'checked', targetHead: 'd'.repeat(40),
  targetBranch: 'main', resultHead: source.commit, testedAt: new Date().toISOString(), scriptName: 'check',
  pages: ['index.html', 'help.html'], changes: [{ path: 'help.html', kind: 'added' }] };

const recordedAt = new Date(Date.parse(trial.testedAt) + 1000).toISOString();
function savedFeedback(input: TrialFeedbackInput, sourceHead = input.cardId.repeat(40)): TrialFeedbackReceipt {
  const receipt = { projectId: input.projectId, id: input.id, cardId: input.cardId, resultHead: trial.resultHead,
    testedAt: trial.testedAt, sourceHead, revision: 1 };
  return input.source === 'report'
    ? { ...receipt, source: 'report', withPicture: false, recordedAt }
    : { ...receipt, page: input.page, viewport: input.viewport, withPicture: input.withPicture, viewedAt: trial.testedAt };
}

function setup() {
  vi.useFakeTimers();
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const api = {
    onDeviceLocked: vi.fn(() => () => {}),
    cancelTranscription: vi.fn(async () => {}),
    saveTrialFeedback: vi.fn(async (input: TrialFeedbackInput) => savedFeedback(input)),
    livePresentation: vi.fn(async (request: LiveRequest): Promise<PreviewStatus> =>
      request.action === 'start' || request.action === 'tick' ? { ...info, presenting: true, stream: { ...frame } } : info),
    resultBatchCandidates: vi.fn(async (): Promise<ResultBatchCard[]> => cards),
    resultBatchHistory: vi.fn(async () => []),
    testResultBatch: vi.fn(async () => trial),
    lastResultTrial: vi.fn(async (): Promise<ResultTrial | null> => null),
    trialAppAvailable: vi.fn(async (): Promise<boolean> => false),
    openTrialApp: vi.fn(async (): Promise<void> => {}),
    resultTrialPage: vi.fn(async (request: ResultTrialPage): Promise<ResultTrialView> => ({
      ...request, feedbackId: 'shown', frame: { kind: 'image', image: frame.picture, width: 1280, height: 800, incomplete: false, clipped: false,
        links: [{ page: 'help.html', x: 10, y: 25, width: 30, height: 15 }] },
    })),
    previewResultBatch: vi.fn(async (): Promise<ResultBatchPreview> => ({ projectId: 'p', cards, cardIds: ['a','b'], targetHead: 'd'.repeat(40),
      targetBranch: 'main', resultHead: source.commit, previewToken: 'issued', diff: '+both',
      script: { name: 'check', pre: 'setup', body: 'verify.js', post: 'done' }, openFiles: true })),
    integrateResultBatch: vi.fn(async () => ({ projectId: 'p', integratedHead: source.commit,
      scriptName: 'check', integratedAt: new Date().toISOString(), targetBranch: 'main' })),
  };
  vi.stubGlobal('studio', api);
  const el = document.createElement('div');
  document.body.append(el);
  const root = createRoot(el);
  const show = (next = target) => act(async () => {
    root.render(<LiveProject projectId={next.projectId} language="en" remote={next} source={source} />);
  });
  const click = async (selector: string) => {
    const button = el.querySelector<HTMLElement>(selector);
    expect(button).toBeTruthy();
    await act(async () => { button!.click(); });
  };
  const time = async (ms: number) => act(async () => { await vi.advanceTimersByTimeAsync(ms); });
  onTestFinished(async () => {
    await act(async () => { root.unmount(); });
    el.remove(); vi.useRealTimers(); vi.unstubAllGlobals();
  });
  return { api, el, root, show, click, time };
}

it('keeps quick actions available by keyboard and closes on escape or outside clicks', async () => {
  const { root, el, click } = setup();
  await act(async () => { root.render(<HeaderTools active language="en"><button>Refresh</button></HeaderTools>); });
  await click('summary');
  const menu = el.querySelector('details')!;
  expect(menu.open).toBe(true);
  await act(async () => { menu.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'Escape' })); });
  expect(document.activeElement).toBe(el.querySelector('summary'));
  expect(menu.open).toBe(false);
  await click('summary');
  document.body.dispatchEvent(new Event('pointerdown', { bubbles: true }));
  expect(menu.open).toBe(false);
});

it('inspects exactly the chosen commits and shows all three scripts before a single explicit batch acceptance', async () => {
  const { api, root, el, click } = setup();
  const onIntegrated = vi.fn();
  await act(async () => { root.render(<BatchResults projectId="p" version={0} language="en" onIntegrated={onIntegrated} />); });
  expect(api.resultBatchCandidates).not.toHaveBeenCalled();
  await click('.result-action-title');
  await click('.batch-selection .secondary-button');
  expect(api.previewResultBatch).toHaveBeenCalledWith({ projectId: 'p', cardIds: ['a', 'b'] });
  expect(el.textContent).toContain('+both');
  expect(el.textContent).toContain('setup\nverify.js\ndone');
  expect(el.textContent).toContain('The test runs without your own changes in the project folder. They stay as they are.');
  expect(api.integrateResultBatch).not.toHaveBeenCalled();
  await click('.batch-selection .project-result-actions .secondary-button');
  expect(api.integrateResultBatch).toHaveBeenCalledWith({ projectId: 'p', cardIds: ['a','b'], previewToken: 'issued', confirm: true });
  expect(onIntegrated).toHaveBeenCalledOnce();
  expect(el.textContent).toContain('Tested and merged');
});

it('keeps a card apart whose requirements changed, says what changed and lets the others go on', async () => {
  const { api, root, el, click } = setup();
  const show = (version: number) => act(async () => { root.render(<BatchResults projectId="p" version={version} language="de" onIntegrated={vi.fn()} changesFor={id => () => opened(id)} />); });
  const opened = vi.fn(), third = { cardId: 'c', title: 'Card c', sourceHead: 'c'.repeat(40) };
  const changed: ChangedRequirement[] = [{ kind: 'rule', change: 'new', text: 'Antworte auf Deutsch.' }];
  api.resultBatchCandidates.mockResolvedValueOnce([...cards, { ...third, requirements: { changed, nearby: [] } }]);
  await show(0); await click('.result-action-title');
  // Only the two that can go on count, so both are chosen at once.
  expect([...el.querySelectorAll('.batch-selection label')].map(row => [row.querySelector('bdi')!.textContent, row.querySelector('input')!.checked])).toEqual([['Card a', true], ['Card b', true]]);
  const apart = el.querySelector('.batch-individual')!;
  expect(apart.querySelector('[role=status]')!.textContent).toBe('Nicht auswählbar, weil seit dem letzten Lauf andere Vorgaben gelten:');
  expect(apart.textContent).toContain('Neue Regel: „Antworte auf Deutsch.“');
  await click('.batch-individual button');
  expect(opened).toHaveBeenCalledExactlyOnceWith('c');
  // The rule was switched off elsewhere. A refresh reads the choice again.
  api.resultBatchCandidates.mockResolvedValueOnce([...cards, third]);
  await show(1);
  expect(el.querySelectorAll('.batch-selection label')).toHaveLength(3);
  expect(el.querySelector('.batch-individual')).toBeNull();
});

it('says why no two cards are left when their requirements changed', async () => {
  const { api, root, el, click } = setup();
  api.resultBatchCandidates.mockResolvedValueOnce(cards.map(row => ({ ...row, requirements: { changed: [{ kind: 'design', change: 'changed' }], nearby: [] } })));
  await act(async () => { root.render(<BatchResults projectId="p" version={0} language="en" onIntegrated={vi.fn()} />); });
  await click('.result-action-title');
  expect(el.querySelectorAll('.batch-selection input')).toHaveLength(0);
  expect(el.querySelector('.batch-selection')!.textContent).toContain('Cannot be selected because different requirements apply since the last run:');
  expect([...el.querySelectorAll('.batch-individual li')].map(row => row.textContent)).toEqual(['The design rules have changed.', 'The design rules have changed.']);
  expect(api.previewResultBatch).not.toHaveBeenCalled();
});

/** The colour the real style sheet gives a hint next to a card. */
const hintColour = (hint: Element) => {
  const style = document.createElement('style');
  style.textContent = readFileSync('src/renderer/components/changed-requirements.css', 'utf8');
  document.head.append(style);
  const rules = [...style.sheet!.cssRules].filter((rule): rule is CSSStyleRule => 'selectorText' in rule);
  style.remove();
  return rules.filter(rule => hint.querySelector('p')!.matches(rule.selectorText)).map(rule => rule.style.color).filter(Boolean).at(-1);
};

it('names a rule that is only about the talk at a card without a warning', async () => {
  const { api, root, el, click } = setup();
  const compared = await api.previewResultBatch();
  api.previewResultBatch.mockResolvedValueOnce({ ...compared, cards: [cards[0]!, { ...cards[1]!, requirements: { changed: [], nearby: [{ kind: 'rule', change: 'new', text: 'Antworte auf Deutsch.', talkOnly: true }] } }] });
  await act(async () => { root.render(<BatchResults projectId="p" version={0} language="de" onIntegrated={vi.fn()} />); });
  await click('.result-action-title'); await click('.batch-selection .secondary-button');
  const hint = el.querySelector('.batch-concerns')!;
  expect(hint.querySelector('[data-warning]')).toBeNull();
  expect(hintColour(hint)).toBe('var(--muted)');
  expect(hint.textContent).toBe('Seit dem letzten Lauf hat sich geändert, wie der Agent mit dir schreiben soll.Neue Regel: „Antworte auf Deutsch.“Nur fürs Gespräch, nicht fürs Ergebnis.');
});

it('shows a decision that may concern a card next to it before all of them go on', async () => {
  const { api, root, el, click } = setup();
  const nearby: ChangedRequirement[] = [{ kind: 'decision', change: 'new', text: 'Die Lampen am Fenster sind gelb.', via: 'possible', words: ['Fenster'] }];
  const compared = await api.previewResultBatch();
  api.previewResultBatch.mockClear();
  api.previewResultBatch.mockResolvedValueOnce({ ...compared, cards: [cards[0]!, { ...cards[1]!, requirements: { changed: [], nearby } }] });
  await act(async () => { root.render(<BatchResults projectId="p" version={0} language="de" onIntegrated={vi.fn()} />); });
  await click('.result-action-title'); await click('.batch-selection .secondary-button');
  const hint = el.querySelector('.batch-concerns')!;
  expect(hint.previousElementSibling!.textContent).toContain('Card b');
  expect(hint.querySelector('[data-warning]')!.textContent).toBe('Seit dem letzten Lauf hat sich etwas geändert, das auch diese Karte betreffen könnte.');
  expect(hintColour(hint)).toBe('var(--warning)');
  expect(hint.querySelector('li')!.textContent).toBe('Neue Entscheidung: „Die Lampen am Fenster sind gelb.“Gemeinsames Wort: Fenster');
  expect(el.querySelectorAll('.batch-concerns')).toHaveLength(1);
  // It comes before the button that takes everything over.
  expect(hint.compareDocumentPosition(el.querySelector('.project-result-actions')!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  await click('.batch-selection .project-result-actions .secondary-button');
  expect(api.integrateResultBatch).toHaveBeenCalledOnce();
});

it('refreshes an empty chooser after a follow-up run and keeps the second test separate during a refresh', async () => {
  const { api, root, el, click } = setup();
  const onIntegrated = vi.fn();
  const show = (version: number) => act(async () => root.render(
    <BatchResults projectId="p" version={version} language="en" onIntegrated={onIntegrated} />));
  const first = { ...trial, id: 'previous', resultHead: 'f'.repeat(40),
    cards: cards.map(row => row.cardId === 'b' ? { ...row, sourceHead: 'c'.repeat(40) } : row) };
  api.lastResultTrial.mockResolvedValue(first);
  api.resultBatchCandidates.mockResolvedValueOnce([]);
  let finish!: (value: ResultTrial) => void;
  api.testResultBatch.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await show(0);
  await click('.result-action-title');
  expect(el.querySelector('.batch-selection input')).toBeNull();
  expect(el.querySelector<HTMLElement>('.batch-trial strong code')?.title).toBe(first.resultHead);
  await show(1);
  expect(el.querySelectorAll('.batch-selection input:checked')).toHaveLength(2);
  expect(api.previewResultBatch).not.toHaveBeenCalled();
  await click('.batch-selection .secondary-button');
  expect(api.previewResultBatch).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', cardIds: ['a', 'b'] });
  await show(2);
  expect(api.testResultBatch).not.toHaveBeenCalled();
  await click('.batch-selection .primary-button');
  await show(3);
  expect(api.resultBatchCandidates).toHaveBeenCalledTimes(2);
  expect(api.testResultBatch).toHaveBeenCalledExactlyOnceWith({
    projectId: 'p', cardIds: ['a', 'b'], previewToken: 'issued', testOnly: true,
  });
  await act(async () => finish(trial));
  expect(el.querySelector<HTMLElement>('.batch-trial strong code')?.title).toBe(trial.resultHead);
  expect(api.integrateResultBatch).not.toHaveBeenCalled();
  expect(onIntegrated).not.toHaveBeenCalled();
});

it('keeps unsent feedback when a previous refresh finishes and the dialog refreshes again', async () => {
  const { api, root, el, click } = setup();
  const show = (version: number) => act(async () => root.render(
    <BatchResults projectId="p" version={version} language="en" onIntegrated={vi.fn()} />));
  api.lastResultTrial.mockResolvedValue(trial);
  api.resultBatchCandidates.mockResolvedValue([]);
  await show(0);
  await click('.result-action-title');
  await click('.batch-trial > button');
  let finish!: (value: null) => void;
  api.lastResultTrial.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  await show(1);
  await click('.trial-feedback-start');
  const field = el.querySelector<HTMLSelectElement>('.trial-feedback select')!;
  await act(async () => { field.value = 'b'; field.dispatchEvent(new Event('change', { bubbles: true })); });
  await click('.trial-feedback input');
  await act(async () => finish(null));
  api.lastResultTrial.mockResolvedValue(null);
  await show(2);
  expect(api.resultBatchCandidates).toHaveBeenCalledTimes(2);
  expect(el.querySelector<HTMLSelectElement>('.trial-feedback select')?.value).toBe('b');
  expect(el.querySelector<HTMLInputElement>('.trial-feedback input')?.checked).toBe(true);
  expect(api.saveTrialFeedback).not.toHaveBeenCalled();
});

it('keeps a local picture comment across a focus switch and waits for an explicit save to finish', async () => {
  const { api, root, el, click } = setup();
  const ask = vi.fn(() => false);
  vi.stubGlobal('confirm', ask);
  const hidden = vi.spyOn(document, 'hidden', 'get').mockReturnValue(false);
  onTestFinished(() => { hidden.mockRestore(); });
  let finish!: () => void;
  api.saveTrialFeedback.mockImplementationOnce(input => new Promise(resolve => { finish = () => resolve(savedFeedback(input)); }));
  api.lastResultTrial.mockResolvedValue(trial);
  await act(async () => root.render(<BatchResults projectId="p" version={0} language="en" onIntegrated={vi.fn()} />));
  await click('.batch-trial > button');
  await click('.trial-feedback-start');
  expect(canLeaveFeedback()).toBe(true);
  const target = el.querySelector<HTMLSelectElement>('.trial-feedback select')!;
  await act(async () => { target.value = 'b'; target.dispatchEvent(new Event('change', { bubbles: true })); });
  await click('.trial-feedback input');
  for (const value of [true, false]) await act(async () => {
    hidden.mockReturnValue(value);
    document.dispatchEvent(new Event('visibilitychange'));
  });
  expect(ask).not.toHaveBeenCalled();
  expect(target.isConnected && target.value).toBe('b');
  expect(el.querySelector<HTMLInputElement>('.trial-feedback input')?.checked).toBe(true);
  expect(canLeaveFeedback()).toBe(false);
  expect(api.saveTrialFeedback).not.toHaveBeenCalled();
  ask.mockReturnValueOnce(true);
  await click('.trial-feedback .primary-button');
  expect(canLeaveFeedback()).toBe(false);
  expect(ask).toHaveBeenCalledTimes(2);
  await act(async () => finish());
  expect(canLeaveFeedback()).toBe(true);
  expect(api.saveTrialFeedback).toHaveBeenCalledOnce();
});

it('asks for a separate test, shows the saved copy only on demand and keeps it after a failed retry', async () => {
  const { api, root, el, click } = setup();
  const onIntegrated = vi.fn();
  await act(async () => { root.render(<UiLanguageContext.Provider value="en">
    <BatchResults projectId="p" version={0} language="en" onIntegrated={onIntegrated} />
  </UiLanguageContext.Provider>); });
  await click('.result-action-title');
  await click('.batch-selection .secondary-button');
  expect(api.testResultBatch).not.toHaveBeenCalled();
  await click('.batch-selection .primary-button');
  expect(api.testResultBatch).toHaveBeenCalledWith({ projectId: 'p', cardIds: ['a','b'], previewToken: 'issued', testOnly: true });
  expect(el.textContent).toContain('Last passing test');
  expect(el.textContent).toContain('help.html');
  expect(api.resultTrialPage).not.toHaveBeenCalled();
  await click('.batch-trial > button');
  expect(api.resultTrialPage).toHaveBeenLastCalledWith({ projectId: 'p', id: 'checked', page: 'index.html', viewport: 'desktop' });
  expect(el.querySelector('img')?.src).toEqual(frame.picture);
  await click('.joint-web-link');
  await click('.joint-web-navigation button:last-child');
  expect(api.resultTrialPage).toHaveBeenLastCalledWith({ projectId: 'p', id: 'checked', page: 'help.html', viewport: 'mobile' });
  await click('.joint-web-bar > button');
  expect(el.querySelector('img')).toBeNull();
  expect(document.activeElement).toBe(el.querySelector('.batch-trial > button'));
  api.testResultBatch.mockRejectedValueOnce(Error('failed'));
  api.lastResultTrial.mockResolvedValue(trial);
  await click('.batch-selection .primary-button');
  expect(el.querySelector('[role=alert]')).toBeTruthy();
  expect(el.textContent).toContain('Last passing test');
  expect(api.integrateResultBatch).not.toHaveBeenCalled();
  expect(onIntegrated).not.toHaveBeenCalled();
  expect(api.livePresentation).not.toHaveBeenCalled();
});

async function writeTrialText(el: HTMLElement, value: string) {
  const field = el.querySelector<HTMLTextAreaElement>('.trial-feedback textarea')!;
  await act(async () => {
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value')!.set!.call(field, value);
    field.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

it('updates only card B after explicit confirmation from a report with no page or picture', async () => {
  const { api, root, el, click } = setup();
  const onIntegrated = vi.fn(), onOpenCard = vi.fn();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  onTestFinished(() => { confirm.mockRestore(); });
  api.lastResultTrial.mockResolvedValue({ ...trial, reportFeedbackId: 'report-id', pages: [], changes: [] });
  api.trialAppAvailable.mockResolvedValue(true);
  await act(async () => root.render(<BatchResults projectId="p" version={0} language="en"
    onIntegrated={onIntegrated} onOpenCard={onOpenCard} />));
  expect(el.querySelector('.trial-feedback-start')?.textContent).toBe('Give feedback on this test');
  await click('.trial-feedback-start');
  expect(el.querySelector<HTMLButtonElement>('.trial-app')?.disabled).toBe(true);
  const target = el.querySelector<HTMLSelectElement>('.trial-feedback select')!;
  expect(document.activeElement).toBe(target);
  expect(target.value).toBe('');
  await act(async () => { target.value = 'b'; target.dispatchEvent(new Event('change', { bubbles: true })); });
  expect(el.querySelector('.trial-feedback input[type=checkbox], .batch-trial img')).toBeNull();
  const submit = '.trial-feedback .primary-button';
  expect(el.querySelector<HTMLButtonElement>(submit)?.disabled).toBe(true);
  await writeTrialText(el, '  Check the second label.  ');
  expect(target.disabled).toBe(true);
  await click(submit);
  expect(confirm).toHaveBeenCalledExactlyOnceWith(expect.stringContaining(
    'Update card · #b · Card b\n\n' + trial.resultHead.slice(0, 12) + ' · Test report\n\nCheck the second label.'));
  expect(api.saveTrialFeedback).not.toHaveBeenCalled();
  expect(el.querySelector<HTMLTextAreaElement>('.trial-feedback textarea')?.value.trim()).toBe('Check the second label.');
  await click(submit);
  expect(confirm).toHaveBeenCalledTimes(2);
  expect(api.saveTrialFeedback).toHaveBeenCalledExactlyOnceWith({
    projectId: 'p', id: trial.id, source: 'report', cardId: 'b', feedbackId: 'report-id',
    language: 'en', text: 'Check the second label.', withPicture: false, confirm: true,
  });
  const receipt = el.querySelector('.trial-record')!;
  expect(receipt.textContent).toContain('Added from the test report');
  expect(receipt.textContent).toContain(cards[1]!.sourceHead);
  expect(receipt.textContent).not.toMatch(/Viewed|Saved with image|Desktop|Mobile/);
  expect([...receipt.querySelectorAll('time')].map(t => t.dateTime)).toEqual([trial.testedAt, recordedAt]);
  expect(el.querySelector('.trial-feedback [role=status]')?.textContent).toContain('#b · Card b');
  await click('.trial-feedback > .text-button');
  expect(onOpenCard).toHaveBeenCalledExactlyOnceWith('b');
  api.lastResultTrial.mockResolvedValue({ ...trial, reportFeedbackId: 'second-offer', pages: [], changes: [] });
  await act(async () => root.render(<BatchResults projectId="p" version={1} language="en" onIntegrated={onIntegrated} />));
  expect(el.querySelector('.trial-record')?.textContent).toContain(cards[1]!.sourceHead);
  await click('.trial-feedback-start');
  expect(el.querySelector<HTMLSelectElement>('.trial-feedback select')!.value).toBe('');
  expect(el.querySelector('.trial-feedback textarea')).toBeNull();
  expect(api.saveTrialFeedback).toHaveBeenCalledOnce();
  api.lastResultTrial.mockResolvedValue(null);
  await act(async () => root.render(<BatchResults projectId="p" version={2} referenceKey="changed" language="en" onIntegrated={onIntegrated} />));
  expect(el.querySelector('.trial-feedback, .trial-record')).toBeNull();
  for (const action of [api.resultTrialPage, api.openTrialApp, api.livePresentation, api.testResultBatch,
    api.integrateResultBatch, onIntegrated]) expect(action).not.toHaveBeenCalled();
});

it('keeps the consumed report receipt separate from feedback on a subsequently opened page', async () => {
  const { api, root, el, click } = setup();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  onTestFinished(() => { confirm.mockRestore(); });
  api.lastResultTrial.mockResolvedValue({ ...trial, reportFeedbackId: 'report-id' });
  await act(async () => root.render(<BatchResults projectId="p" version={0} language="en" onIntegrated={vi.fn()} />));
  await click('.trial-feedback-start');
  const target = el.querySelector<HTMLSelectElement>('.trial-feedback select')!;
  await act(async () => { target.value = 'b'; target.dispatchEvent(new Event('change', { bubbles: true })); });
  const open = '.batch-trial > button:not(.trial-feedback-start)';
  expect(el.querySelector<HTMLButtonElement>(open)?.disabled).toBe(true);
  await writeTrialText(el, 'Change the label.');
  await click('.trial-feedback .primary-button');
  await click(open);
  expect(el.querySelector('.trial-record')).toBeNull();
  expect(el.querySelector('.trial-feedback-start')?.textContent).toBe('Give feedback on this view');
  await click('.joint-web-bar > button');
  expect(el.querySelector('.trial-feedback-start')).toBeNull();
  expect(el.querySelector('.trial-record')?.textContent).toContain('Added from the test report');
  expect(api.saveTrialFeedback).toHaveBeenCalledOnce();
});

it('keeps duplicate card titles distinguishable through the selection, confirmation and receipt', async () => {
  const { api, root, el, click } = setup();
  const pair = cards.map((row, i) => ({ ...row, title: 'Menu', cardId: '12345678-a' + i + '-more' }));
  const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
  onTestFinished(() => { confirm.mockRestore(); });
  api.lastResultTrial.mockResolvedValue({ ...trial, cards: pair });
  api.saveTrialFeedback.mockImplementationOnce(async input => savedFeedback(input, pair[1]!.sourceHead));
  await act(async () => root.render(<BatchResults projectId="p" version={0} language="en" onIntegrated={vi.fn()} />));
  await click('.batch-trial > button');
  await click('.trial-feedback-start');
  const target = el.querySelector<HTMLSelectElement>('.trial-feedback select')!;
  const label = '#12345678-a1 · Menu';
  const labels = ['#12345678-a0 · Menu', label];
  expect([...el.querySelectorAll('.batch-changes .batch-target bdi')].slice(1).map(n => n.textContent)).toEqual(labels);
  expect([...target.options].slice(1).map(o => o.textContent)).toEqual(labels);
  await act(async () => { target.value = pair[1]!.cardId; target.dispatchEvent(new Event('change', { bubbles: true })); });
  await click('.trial-feedback input');
  await click('.trial-feedback .primary-button');
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining(label));
  expect(api.saveTrialFeedback).toHaveBeenCalledExactlyOnceWith(expect.objectContaining({ cardId: pair[1]!.cardId }));
  expect(el.querySelector('.trial-feedback [role=status]')?.textContent).toContain(label);
});

it('lets the person review dictation and an optional image for exactly one shown card before confirming', async () => {
  const { api, root, el, click } = setup();
  const onIntegrated = vi.fn(), onOpenCard = vi.fn();
  const confirm = vi.spyOn(window, 'confirm').mockReturnValueOnce(false).mockReturnValueOnce(true);
  const opened = vi.spyOn(voice, 'openMicrophone').mockResolvedValue({
    microphone: 'Synthetic', startedAt: 0, live: false, finish: async () => Uint8Array.of(1), soFar: async () => null, discard: vi.fn(),
  });
  vi.spyOn(voice, 'recognize').mockResolvedValue('Larger labels');
  onTestFinished(() => { vi.restoreAllMocks(); });
  api.lastResultTrial.mockResolvedValue(trial);
  await act(async () => root.render(<BatchResults projectId="p" version={0} language="en" onIntegrated={onIntegrated} onOpenCard={onOpenCard} />));
  await click('.batch-trial > button');
  await click('.joint-web-link');
  await click('.trial-feedback-start');
  expect(opened).not.toHaveBeenCalled();
  const target = el.querySelector<HTMLSelectElement>('.trial-feedback select')!;
  expect(target.value).toBe('');
  expect(el.querySelector('.trial-feedback textarea')).toBeNull();
  await act(async () => { target.value = 'b'; target.dispatchEvent(new Event('change', { bubbles: true })); });
  const record = '.trial-feedback-buttons button.text-button';
  await click(record);
  expect(target.disabled).toBe(true);
  expect(el.querySelector<HTMLSelectElement>('.joint-web-navigation select')?.disabled).toBe(true);
  await click(record);
  expect(el.querySelector<HTMLTextAreaElement>('.trial-feedback textarea')?.value).toBe('Larger labels');
  expect(el.querySelector<HTMLInputElement>('.trial-feedback input')?.checked).toBe(false);
  await click('.trial-feedback input');
  await click('.trial-feedback .primary-button');
  expect(confirm).toHaveBeenCalledWith(expect.stringContaining('Card b'));
  expect(api.saveTrialFeedback).not.toHaveBeenCalled();
  await click('.trial-feedback .primary-button');
  expect(api.saveTrialFeedback).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', cardId: 'b', id: 'checked', page: 'help.html',
    viewport: 'desktop', feedbackId: 'shown', language: 'en', text: 'Larger labels', withPicture: true, confirm: true });
  expect(el.querySelector('.trial-record')?.textContent).toContain(trial.resultHead);
  await click('.trial-feedback > .text-button');
  expect(onOpenCard).toHaveBeenCalledWith('b');
  expect(onIntegrated).not.toHaveBeenCalled();
  expect(api.integrateResultBatch).not.toHaveBeenCalled();
  expect(api.livePresentation).not.toHaveBeenCalled();
});

it('cancels a late voice transcript on project change and never offers to update an unbound older page', async () => {
  const { api, root, el, click } = setup();
  const show = (projectId: string) => act(async () => root.render(<BatchResults projectId={projectId}
    version={0} language="en" onIntegrated={vi.fn()} />));
  let arrived!: (words: string) => void;
  vi.spyOn(voice, 'openMicrophone').mockResolvedValue({
    microphone: 'Synthetic', startedAt: 0, live: false, finish: async () => Uint8Array.of(1), soFar: async () => null, discard: vi.fn(),
  });
  vi.spyOn(voice, 'recognize').mockImplementation(() => new Promise(resolve => { arrived = resolve; }));
  onTestFinished(() => { vi.restoreAllMocks(); });
  api.lastResultTrial.mockResolvedValueOnce(trial);
  await show('p');
  await click('.batch-trial > button');
  await click('.trial-feedback-start');
  const target = el.querySelector<HTMLSelectElement>('.trial-feedback select')!;
  await act(async () => { target.value = 'a'; target.dispatchEvent(new Event('change', { bubbles: true })); });
  await click('.trial-feedback-buttons button.text-button');
  await click('.trial-feedback-buttons button.text-button');
  await show('other');
  expect(api.cancelTranscription).toHaveBeenCalledOnce();
  await act(async () => arrived('Private words'));
  expect(el.textContent).not.toContain('Private words');
  api.lastResultTrial.mockResolvedValueOnce(trial);
  api.resultTrialPage.mockImplementationOnce(async input => ({ ...input,
    frame: { kind: 'image', image: frame.picture, width: 1, height: 1, links: [], incomplete: false, clipped: false } }));
  await show('p');
  await click('.batch-trial > button');
  expect(el.querySelector('.trial-feedback-start')).toBeNull();
  expect(el.textContent).toContain('Retest');
  expect(api.saveTrialFeedback).not.toHaveBeenCalled();
});

it.each([
  ['de', 'App ausprobieren …'], ['en', 'Try the app…'], ['fr', 'Essayer l’application…'],
  ['zh-CN', '试用应用…'], ['ru', 'Попробовать приложение…'],
] as const)('uses the %s label and sends the chosen language to the native confirmation', async (language, label) => {
  const { api, root, el, click } = setup();
  api.lastResultTrial.mockResolvedValue(trial);
  api.trialAppAvailable.mockResolvedValue(true);
  api.openTrialApp.mockRejectedValueOnce(Object.assign(Error(), { name: 'AbortError' }));
  await act(async () => root.render(<BatchResults projectId="p" version={0} language={language} onIntegrated={vi.fn()} />));
  expect(el.querySelector('.trial-app')?.textContent).toBe(label);
  await click('.trial-app');
  expect(api.openTrialApp).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', id: 'checked', language });
  expect(el.querySelector('[role=alert]')).toBeNull();
});

it('opens only the selected app once on demand and keeps static feedback available after a launch error', async () => {
  const { api, root, el, click } = setup();
  api.lastResultTrial.mockResolvedValue(trial);
  api.trialAppAvailable.mockResolvedValue(true);
  let cancel!: () => void;
  api.openTrialApp.mockImplementationOnce(() => new Promise<void>(resolve => { cancel = resolve; }));
  await act(async () => root.render(<BatchResults projectId="p" version={0} language="en" onIntegrated={vi.fn()} />));
  expect(api.trialAppAvailable).toHaveBeenCalledWith({ projectId: 'p', id: 'checked' });
  expect(api.openTrialApp).not.toHaveBeenCalled();
  const button = el.querySelector<HTMLButtonElement>('.trial-app')!;
  expect(button.textContent).toBe('Try the app…');
  await act(async () => { button.click(); button.click(); });
  expect(api.openTrialApp).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', id: 'checked', language: 'en' });
  expect(button.disabled).toBe(true);
  expect(api.resultTrialPage).not.toHaveBeenCalled();
  await act(async () => cancel());
  expect(button.disabled).toBe(false);
  expect(el.querySelector('[role=alert]')).toBeNull();
  api.openTrialApp.mockRejectedValueOnce(Error('private path'));
  await click('.trial-app');
  expect(el.querySelector('[role=alert]')?.textContent).toContain('The app could not start');
  expect(el.textContent).not.toContain('private path');
  await click('.batch-trial button:not(.trial-app)');
  expect(el.querySelector('.trial-feedback-start')).toBeTruthy();
  expect(api.livePresentation).not.toHaveBeenCalled();
  expect(api.integrateResultBatch).not.toHaveBeenCalled();
});

it('ignores a late profile check after a new trial and a late launch error after a project switch', async () => {
  const { api, root, el, click } = setup();
  const show = (projectId: string, version: number) => act(async () =>
    root.render(<BatchResults projectId={projectId} version={version} language="en" onIntegrated={vi.fn()} />));
  let ready!: (value: boolean) => void, fail!: () => void;
  api.lastResultTrial.mockResolvedValueOnce(trial).mockResolvedValueOnce({ ...trial, id: 'new' })
    .mockResolvedValueOnce({ ...trial, id: 'third', pages: [] }).mockResolvedValueOnce({ ...trial, projectId: 'other' });
  api.trialAppAvailable.mockImplementationOnce(() => new Promise<boolean>(resolve => { ready = resolve; }))
    .mockRejectedValueOnce(Error('unavailable')).mockResolvedValueOnce(true);
  await show('p', 0);
  await show('p', 1);
  await act(async () => ready(true));
  expect(el.querySelector('.trial-app')).toBeNull();
  expect(el.querySelector('[role=alert]')).toBeNull();
  expect(el.querySelector('.batch-trial > button')?.textContent).toBe('Open tested pages');
  api.openTrialApp.mockImplementationOnce(() => new Promise<void>((_, reject) => { fail = () => reject(Error()); }));
  await show('p', 2);
  await click('.trial-app');
  expect(api.openTrialApp).toHaveBeenCalledExactlyOnceWith({ projectId: 'p', id: 'third', language: 'en' });
  await show('other', 0);
  await act(async () => fail());
  expect(el.querySelector('.trial-app')).toBeNull();
  expect(el.querySelector('[role=alert]')).toBeNull();
});

it('recalls a passing trial without candidates and discards late captures on a project switch', async () => {
  const { api, root, el, click } = setup();
  api.lastResultTrial.mockResolvedValueOnce(trial);
  const show = (projectId: string) => act(async () => {
    root.render(<BatchResults projectId={projectId} version={0} language="en" onIntegrated={vi.fn()} />);
  });
  await show('p');
  let done!: (reply: ResultTrialView) => void;
  api.resultTrialPage.mockImplementationOnce(() => new Promise(resolve => { done = resolve; }));
  await click('.batch-trial > button');
  expect(api.resultBatchCandidates).not.toHaveBeenCalled();
  await show('other');
  await act(async () => { done({ projectId: 'p', id: 'checked', page: 'index.html', viewport: 'desktop',
    frame: { kind: 'image', image: frame.picture, width: 1, height: 1, links: [], incomplete: false, clipped: false } }); });
  expect(el.querySelector('img')).toBeNull();
  expect(el.textContent).not.toContain('Card a');
  expect(api.testResultBatch).not.toHaveBeenCalled();
});

it('identifies unsaved cards before asking to save their particular branches', async () => {
  const { api, root, el, click } = setup();
  api.resultBatchCandidates.mockResolvedValueOnce([{ ...cards[0]!, openToken: 'revision-a' }, cards[1]!]);
  await act(async () => { root.render(<BatchResults projectId="p" version={0} language="en" onIntegrated={vi.fn()} />); });
  await click('.result-action-title');
  expect(el.textContent).toContain('Save cards and compare');
  expect(api.previewResultBatch).not.toHaveBeenCalled();
  await click('.batch-selection .secondary-button');
  expect(api.previewResultBatch).toHaveBeenCalledWith({ projectId: 'p', cardIds: ['a','b'], saveOpenCards: ['revision-a'] });
  expect(api.testResultBatch).not.toHaveBeenCalled();
  expect(api.integrateResultBatch).not.toHaveBeenCalled();
});

it('starts only after confirming and stops a presentation when its view closes', async () => {
  const { api, click, show, time, root } = setup();
  await show();
  await click('.live-project .secondary-button');
  expect(api.livePresentation.mock.calls.map(([r]) => r.action)).toEqual(['read']);
  await click('.live-project .primary-button');
  expect(api.livePresentation).toHaveBeenLastCalledWith({ action: 'start', target, source, confirmed: true });
  await time(3000);
  expect(api.livePresentation).toHaveBeenLastCalledWith({ action: 'tick', target, source, streamId: 's' });
  await act(async () => { root.render(null); });
  expect(api.livePresentation).toHaveBeenLastCalledWith({ action: 'stop', target, streamId: 's' });
});

it('keeps only the matched frame and hides it on loss of rights', async () => {
  const { api, el, show, time } = setup();
  const viewer = { ...info, owner: false, canShare: false };
  api.livePresentation.mockResolvedValueOnce({ ...viewer, stream: { ...frame } })
    .mockResolvedValueOnce({ ...viewer, stream: { ...frame, picture: undefined } })
    .mockRejectedValueOnce(Error('denied'));
  await show();
  expect(el.querySelector('img')?.src).toBe(frame.picture);
  expect(el.querySelector('.live-stop')).toBeNull();
  await time(3000);
  expect(api.livePresentation).toHaveBeenLastCalledWith({ action: 'read', knownFrameId: 'f', target });
  expect(el.querySelector('img')?.src).toBe(frame.picture);
  await time(3000);
  expect(el.querySelector('img')).toBeNull();
  expect(el.textContent).not.toContain('Alex');
});

it('drops a delayed old account reply after switching and clears stalled frames when the lease expires', async () => {
  const { api, el, show, time } = setup();
  let resolve!: (state: PreviewStatus) => void;
  api.livePresentation.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  await show();
  const next = { ...target, expectedMemberId: 'someone' };
  api.livePresentation.mockResolvedValueOnce({ ...info, ...next, stream: { ...frame } });
  await show(next);
  await act(async () => { resolve({ ...info, stream: { ...frame, presenterName: 'other' } }); });
  expect(el.textContent).toContain('Alex');
  expect(el.textContent).not.toContain('other');
  api.livePresentation.mockImplementation(() => new Promise(() => {}));
  await time(15500);
  expect(el.querySelector('img')).toBeNull();
});
