// @vitest-environment jsdom
import { act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { ReviewRulesPanel } from '../../src/renderer/components/ReviewRulesPanel';

let host: HTMLElement, root: Root;
const show = (team: boolean) => act(async () => root.render(<ReviewRulesPanel projectId="garden" team={team} />));

beforeEach(() => {
  vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
  vi.stubGlobal('studio', { reviewRules: vi.fn(async () => []) });
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

it('says where active rules go, and in a team project who else reads them', async () => {
  await show(false);
  expect(host.textContent).toContain('an jeden neuen Kartenstart');
  expect(host.textContent).not.toContain('Team');
  await show(true);
  expect(host.textContent).toContain('Mitglieder, die im Projekt Agenten starten dürfen, können aktivierte Regeln lesen, und ihre Agenten bekommen sie.');
  expect(host.textContent).toContain('Eine Regel mit erkannten Zugangsdaten oder privaten Pfaden bleibt auf diesem Gerät.');
});
