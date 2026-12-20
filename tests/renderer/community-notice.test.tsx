// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CommunityNotice, hasCompletedWork } from '../../src/renderer/components/CommunityNotice';
import { LANGUAGE_OPTIONS } from '../../src/renderer/language';

afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
  document.body.replaceChildren();
});

function mount() {
  let onRatio: (ratio: number) => void = () => {};
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('IntersectionObserver', class {
    constructor(cb: (entries: { intersectionRatio: number }[]) => void) {
      onRatio = ratio => cb([{ intersectionRatio: ratio }]);
    }
    observe() {}
    disconnect() {}
  });
  const openCommunityPage = vi.fn().mockResolvedValue(undefined);
  vi.stubGlobal('studio', { openCommunityPage });
  const host = document.createElement('div');
  document.body.append(host);
  const root = createRoot(host);
  const dismiss = vi.fn();
  const show = (language: typeof LANGUAGE_OPTIONS[number]['value'] = 'de', storage: Storage | null = localStorage) =>
    act(() => root.render(<CommunityNotice language={language} storage={storage} onDismiss={dismiss} />));
  const close = () => act(() => root.render(null));
  return { host, openCommunityPage, dismiss, show, close,
    ratio: (value: number) => act(() => onRatio(value)),
    unmount: () => act(() => root.unmount()) };
}

describe('one-time GitHub suggestion', () => {
  it('requires a completed card or a recorded successful exit', () => {
    const endedAt = '2026-04-04T06:00:00Z';
    expect(hasCompletedWork(null)).toBe(false);
    expect(hasCompletedWork({ cards: [{}], sessions: [
      { state: 'running', endedAt: null, exitCode: null },
      { state: 'stopped', endedAt, exitCode: 0 },
      { state: 'exited', endedAt, exitCode: 1 },
      { state: 'exited', endedAt: null, exitCode: 0 },
      { state: 'failed', endedAt, exitCode: null },
    ] })).toBe(false);
    expect(hasCompletedWork({ cards: [{ completedAt: endedAt }], sessions: [] })).toBe(true);
    expect(hasCompletedWork({ cards: [], sessions: [{ state: 'exited', endedAt, exitCode: 0 }] })).toBe(true);
  });

  it('waits for the footer to come into view and never requests a page on its own', () => {
    const m = mount();
    for (const { value } of LANGUAGE_OPTIONS) {
      m.show(value);
      expect(m.host.textContent).toContain('GitHub');
      m.ratio(0.1);
      m.close();
    }
    m.show();
    m.ratio(1);
    expect(m.host.textContent).toContain('Stern');
    expect(m.openCommunityPage).not.toHaveBeenCalled();
    m.close();
    m.show('en');
    expect(m.host.textContent).toBe('');
    m.unmount();
  });

  it('only opens fixed targets on click and supports retry and permanent dismissal', async () => {
    const m = mount();
    m.show();
    const [close, star, issues] = m.host.querySelectorAll('button');
    m.openCommunityPage.mockRejectedValueOnce(new Error('private error'));
    await act(async () => star.click());
    expect(m.host.querySelector('[role=alert]')?.textContent).toContain('GitHub');
    expect(m.host.textContent).not.toContain('private error');
    await act(async () => issues.click());
    expect(m.openCommunityPage.mock.calls).toEqual([['repository'], ['issues']]);
    expect(m.host.querySelector('[role=alert]')).toBeNull();
    act(() => close.click());
    expect(m.dismiss).toHaveBeenCalledOnce();
    m.close();
    m.show();
    expect(m.host.textContent).toBe('');
    m.unmount();
  });

  it('skips the suggestion when storage is unavailable', () => {
    const m = mount();
    m.show('de', null);
    expect(m.host.textContent).toBe('');
    m.unmount();
  });
});
