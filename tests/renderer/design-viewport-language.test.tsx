// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { afterEach, expect, it, vi } from 'vitest';
import { DesignViewportCanvas } from '../../src/renderer/components/DesignViewportCanvas';
import { UiLanguageContext } from '../../src/renderer/ui-language';

afterEach(() => {
  vi.unstubAllGlobals();
});

async function setup() {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  let resolve!: (value: unknown) => void;
  const capture = vi.fn(() => new Promise(done => { resolve = done; }));
  const cancel = vi.fn(async () => {});
  vi.stubGlobal('studio', { designViewportCapture: capture, designViewportCancel: cancel });
  const host = document.createElement('div');
  const root = createRoot(host);
  const show = async (projectId: string, ready = true) => {
    await act(async () => root.render(<UiLanguageContext.Provider value="fr">
      <DesignViewportCanvas projectId={projectId} ready={ready} themePreviewActive={false} revision={1} />
    </UiLanguageContext.Provider>));
  };
  const click = async (index: number) => {
    await act(async () => { host.querySelectorAll('button')[index]!.click(); });
  };
  const close = async () => { await act(async () => root.unmount()); };
  const finish = async () => {
    await act(async () => resolve({ sourceUrl: 'http://localhost/', captures: [] }));
  };
  return { host, capture, cancel, show, click, finish, close };
}

it('does not request a cancellation when leaving an idle or finished preview', async () => {
  const ui = await setup();
  await ui.show('a', false);
  expect(ui.host.textContent).toContain('Ouvrez d’abord');
  await ui.show('b');
  await ui.click(0);
  expect(ui.capture).toHaveBeenCalledWith('b');
  await ui.finish();
  expect(ui.host.textContent).toContain('Fermer les captures');
  await ui.close();
  expect(ui.cancel).not.toHaveBeenCalled();
});

it('cancels the previous project once and ignores its late images', async () => {
  const ui = await setup();
  await ui.show('a');
  await ui.click(0);
  await ui.show('b');
  expect(ui.cancel).toHaveBeenCalledWith('a');
  await ui.finish();
  expect(ui.host.textContent).not.toContain('Fermer les captures');
  await ui.close();
  expect(ui.cancel).toHaveBeenCalledTimes(1);
});

it('does not cancel twice when the user stops a capture and then leaves', async () => {
  const ui = await setup();
  await ui.show('a');
  await ui.click(0);
  await ui.click(1);
  await ui.close();
  await ui.finish();
  expect(ui.cancel).toHaveBeenCalledTimes(1);
  expect(ui.cancel).toHaveBeenCalledWith('a');
});
