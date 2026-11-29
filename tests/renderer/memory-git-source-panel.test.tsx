// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MemoryGitSourcePanel } from '../../src/renderer/components/MemoryGitSourcePanel';
import type { MemoryGitSource } from '../../src/shared/memory-git-source';
import type { StudioAPI } from '../../src/shared/types';

afterEach(() => vi.unstubAllGlobals());

describe('Memory Git source review hint', () => {
  it('shows a changed committed source, then a missing source without validating the note', async () => {
    const source: MemoryGitSource = {
      noteId: 'note', hash: 'a'.repeat(40), subject: 'Synthetic decision',
      committedAt: '2026-01-01T00:00:00Z', attachedAt: '2026-01-01T00:00:00Z',
      state: 'in-history', fileReview: 'changed',
    };
    const read = vi.fn().mockResolvedValueOnce(source).mockResolvedValueOnce({ ...source, fileReview: 'missing-files' });
    vi.stubGlobal('studio', { memoryGitSource: read } as unknown as StudioAPI);
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const previousAct = Object.getOwnPropertyDescriptor(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
    (globalThis as typeof globalThis & { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
    try {
      await act(async () => { root.render(<MemoryGitSourcePanel projectId="project" noteId="note" />); });
      expect(host.textContent).toContain('Notizaussage bitte prüfen');
      expect(host.textContent).not.toContain('bestätigt');
      const refresh = Array.from(host.querySelectorAll('button')).find((button) => button.textContent?.includes('Erneut prüfen'));
      await act(async () => { refresh!.click(); });
      expect(host.textContent).toContain('Mindestens eine Datei dieser Quelle fehlt');
      expect(read).toHaveBeenCalledTimes(2);
    } finally {
      await act(async () => { root.unmount(); });
      if (previousAct) Object.defineProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT', previousAct);
      else Reflect.deleteProperty(globalThis, 'IS_REACT_ACT_ENVIRONMENT');
      host.remove();
    }
  });
});
