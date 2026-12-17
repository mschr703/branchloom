// @vitest-environment jsdom
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import type { ProjectSnapshot } from '../../src/shared/types';
import { ActivityView } from '../../src/renderer/components/ActivityView';
import { UsageTelemetry } from '../../src/renderer/components/UsagePanel';
import { projectUsage } from '../../src/renderer/usage-data';
import { UiLanguageContext } from '../../src/renderer/ui-language';

const choices = [
  ['de', 'Aktivität', 'Nutzung', 'Fehlgeschlagen', 'Noch keine Aktivität', 'Keine Treffer', '7 Tage', 'Keine gespeicherten Läufe'],
  ['en', 'Activity', 'Usage', 'Failed', 'No activity yet', 'No results', '7 days', 'No saved runs'],
  ['fr', 'Activité', 'Utilisation', 'Échec', 'Aucune activité pour le moment', 'Aucun résultat', '7 jours', 'Aucune exécution enregistrée'],
  ['zh-CN', '活动', '用量', '失败', '暂无活动', '没有匹配项', '7 天', '此时段没有已保存的运行'],
  ['ru', 'Активность', 'Использование', 'Ошибка', 'Активности пока нет', 'Ничего не найдено', '7 дней', 'За этот период нет сохранённых запусков'],
] as const;

const now = Date.parse('2026-03-20T14:00:00Z');
const startedAt = '2026-03-20T13:00:00Z';
const endedAt = '2026-03-20T13:01:00Z';
const sample = { id: 's', agentId: 'a', cardId: 'c', state: 'failed' as const, exitCode: 1, startedAt, endedAt };
const title = 'Gestoppt · Team $&';
const output = 'Fehlgeschlagen · Пример / 测试';
const snapshot = {
  project: { id: 'p' }, agents: [{ id: 'a', name: 'Karte', kind: 'codex' }],
  cards: [{ id: 'c', title, updatedAt: startedAt }], workflows: [],
  sessions: [{ ...sample, projectId: 'p', output }],
} as ProjectSnapshot;

it.each(choices)('filters localized activity in %s without rewriting project names, evidence or log output',
  async (language, activity, usage, failed, empty, none, week, noRuns) => {
    const host = document.createElement('div');
    document.body.append(host);
    const root = createRoot(host);
    const onOpenCard = vi.fn();
    const usageSessions = vi.fn(async () => ({ sessions: [], truncated: false }));
    vi.stubGlobal('IS_REACT_ACT_ENVIRONMENT', true);
    vi.stubGlobal('studio', { usageSessions });
    const view = (data: ProjectSnapshot) => <UiLanguageContext.Provider value={language}>
      <ActivityView snapshot={data} onOpenCard={onOpenCard} onOpenWorkflow={() => undefined} />
    </UiLanguageContext.Provider>;
    const click = (selector: string) => act(async () => { host.querySelector<HTMLButtonElement>(selector)!.click(); });
    const search = (value: string) => act(async () => {
      const field = host.querySelector('input')!;
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(field, value);
      field.dispatchEvent(new Event('input', { bubbles: true }));
    });
    try {
      expect(renderToStaticMarkup(view({ ...snapshot, cards: [], sessions: [] }))).toContain(empty);
      await act(async () => { root.render(view(snapshot)); });
      const sections = host.querySelectorAll('.activity-section-switch button');
      expect([...sections].map(button => button.textContent)).toEqual([activity, usage]);
      await search('missing-title');
      expect(host.querySelector('.activity-empty h3')?.textContent).toBe(none);
      await search(failed);
      expect(host.querySelector('.activity-state strong')?.textContent).toBe(failed);
      expect(host.querySelector('.activity-task h3')?.textContent).toBe(title);
      await click('.activity-row-actions button');
      expect(host.querySelector('[role=log]')?.textContent).toBe(output);
      await click('.activity-transcript-dialog .icon-button');
      await click('.activity-section-switch button:last-child');
      expect(host.querySelector('.usage-period button')?.textContent).toBe(week);
      expect(host.querySelector('.usage-recent')?.textContent).toContain(noRuns);
      expect(usageSessions).toHaveBeenCalledTimes(1);
      expect(host.querySelector('.usage-primary strong')?.textContent).toBe('0');
      expect(snapshot.sessions[0]?.output).toBe(output);
    } finally {
      await act(async () => { root.unmount(); });
      host.remove();
      vi.unstubAllGlobals();
    }
  });

it('keeps reported token and cache figures intact across languages without inferring missing measurements', () => {
  const base = { ...sample, cardTitle: title, workflowId: null, workflowName: null, origin: 'direct' as const };
  const usage = projectUsage({ truncated: false, sessions: [
    { ...base, tokens: { inputTokens: 71, outputTokens: 12, cachedInputTokens: 29 } },
    { ...base, id: 'unmeasured' },
  ] }, [], now, 7);
  const before = JSON.stringify(usage);
  for (const [language] of choices) {
    const html = renderToStaticMarkup(<UiLanguageContext.Provider value={language}><UsageTelemetry usage={usage} /></UiLanguageContext.Provider>);
    for (const value of ['83', '71', '12', '29', '42']) expect(html).toContain(value);
    expect(JSON.stringify(usage)).toBe(before);
  }
});
