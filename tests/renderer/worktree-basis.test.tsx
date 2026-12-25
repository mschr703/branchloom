// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, expect, it, vi } from 'vitest';
import type { CardBasisPreview } from '../../src/shared/worktree-basis';
import { WorktreeBasis, BasisDetails } from '../../src/renderer/components/WorktreeBasis';
import { ProjectConflictBanner } from '../../src/renderer/components/ProjectConflictBanner';
import { UiLanguageContext } from '../../src/renderer/ui-language';
import { LANGUAGE_OPTIONS } from '../../src/renderer/language';
import { basisCopy } from '../../src/renderer/worktree-basis-language';

const preview: CardBasisPreview = {
  cardId: 'c', cardTitle: 'Active card', relation: 'behind', sourceHead: 'a'.repeat(40), launchHead: null,
  commonHead: 'a'.repeat(40), comparedFrom: 'a'.repeat(40), projectHead: 'b'.repeat(40),
  changedCount: 2, relevantCount: 1, changes: [
    { path: 'src/part.ts', source: 'folder', reference: 'src' }, { path: 'other.txt', source: null, reference: null },
  ], blockedBy: null, confirmation: 'single-use',
};
afterEach(() => vi.unstubAllGlobals());

it('drops an outstanding offer when the drawer changes cards', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let deliver!: (value: CardBasisPreview) => void;
  const review = vi.fn(() => new Promise<CardBasisPreview>(resolve => { deliver = resolve; }));
  vi.stubGlobal('studio', { reviewCardBasis: review });
  const el = document.createElement('div'), root = createRoot(el);
  const draw = (id: string) => act(async () => root.render(<WorktreeBasis key={id} projectId="p" cardId={id} onAdvanced={vi.fn()} />));
  try {
    await draw('c');
    await act(async () => el.querySelector('button')!.click());
    await draw('other');
    await act(async () => deliver(preview));
    expect(el.textContent).toBe(basisCopy.de.check);
  } finally { await act(async () => root.unmount()); }
});

it.each(LANGUAGE_OPTIONS)('shows observed paths and an explicit, localised update only for an eligible checkout ($value)', ({ value }) => {
  const t = basisCopy[value];
  const render = (overrides: Partial<CardBasisPreview>) => renderToStaticMarkup(
    <UiLanguageContext.Provider value={value}>
      <BasisDetails preview={{ ...preview, ...overrides }} busy={false} onConfirm={vi.fn()} />
    </UiLanguageContext.Provider>);
  const text = render({});
  expect(text).toContain(t.missing);
  expect(text).toContain(t.folder);
  expect(text).toContain('src/part.ts');
  expect(text).toContain(t.advance);
  expect(text).not.toContain('single-use');
  expect(render({ relation: 'diverged' })).toContain(t.diverged);
  expect(render({ relation: 'diverged' })).not.toContain('<button');
  expect(render({ blockedBy: 'busy' })).not.toContain('<button');
  expect(render({ confirmation: null })).not.toContain('<button');
});

it('opens the single running card from a neutral notice without implying a conflict', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const el = document.createElement('div'), root = createRoot(el), open = vi.fn();
  try {
    await act(async () => root.render(<ProjectConflictBanner result={{
      state: 'idle', projectId: 'p', checkedAt: '2026-01-01', issues: [], pairs: [], pairCount: 0,
      runningCount: 1, reason: null, basisChanges: [preview],
    }} onOpenCard={open} onRefresh={vi.fn()} busy={false} />));
    expect(el.textContent).toContain('„Active card“ arbeitet mit einem älteren Stand des Projekts.');
    expect(el.textContent).toContain('src/part.ts');
    expect(el.textContent).not.toContain('Konflikt');
    expect(el.textContent).not.toContain(basisCopy.de.advance);
    el.querySelector<HTMLButtonElement>('.conflict-line-details li button')!.click();
    expect(open).toHaveBeenCalledWith('c');
  } finally { await act(async () => root.unmount()); }
});

it('requires a separate confirmation and discards stale offers without retrying', async () => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  const review = vi.fn().mockResolvedValue(preview);
  const advance = vi.fn().mockResolvedValueOnce('changed').mockResolvedValueOnce('linked').mockResolvedValueOnce('advanced');
  vi.stubGlobal('studio', { reviewCardBasis: review, advanceCardBasis: advance });
  const el = document.createElement('div'), root = createRoot(el), onAdvanced = vi.fn();
  const click = async (label: string) => {
    const button = [...el.querySelectorAll('button')].find(item => item.textContent?.startsWith(label));
    expect(button).toBeTruthy();
    await act(async () => button!.click());
  };
  try {
    await act(async () => root.render(<WorktreeBasis projectId="p" cardId="c" onAdvanced={onAdvanced} />));
    expect(review).not.toHaveBeenCalled();
    await click(basisCopy.de.check);
    expect(advance).not.toHaveBeenCalled();
    await click(basisCopy.de.advance);
    expect(advance).toHaveBeenCalledWith({ projectId: 'p', cardId: 'c', confirmation: 'single-use', confirmed: true });
    expect(el.textContent).toContain(basisCopy.de.changed);
    expect(el.textContent).not.toContain(basisCopy.de.advance);
    expect(onAdvanced).not.toHaveBeenCalled();
    await click(basisCopy.de.check);
    await click(basisCopy.de.advance);
    expect(el.textContent).toContain('Es wurde nichts geändert. Prüfe sie von Hand.');
    expect(onAdvanced).not.toHaveBeenCalled();
    await click(basisCopy.de.check);
    await click(basisCopy.de.advance);
    expect(onAdvanced).toHaveBeenCalledOnce();
    expect(el.textContent).toContain(basisCopy.de.advanced);
    expect(advance).toHaveBeenCalledTimes(3);
  } finally { await act(async () => root.unmount()); }
});
