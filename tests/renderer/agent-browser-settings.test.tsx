import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { AgentBrowserSettings } from '../../src/renderer/components/AgentBrowserSettings';
import { ProjectSettingsView } from '../../src/renderer/components/ProjectSettingsView';

describe('agent browser settings', () => {
  it('starts disabled and explains the separate manual preview and what stays closed', () => {
    const html = renderToStaticMarkup(createElement(AgentBrowserSettings, { projectId: 'synthetic' }));
    expect(html).toContain('aria-label="Browser-Automation für Agenten"');
    expect(html).toContain('Gesperrt');
    expect(html).toContain('http://127.0.0.1:5173');
    expect(html).toContain('Webvorschau mit deinen Tabs und Anmeldungen');
    expect(html).toContain('Chrome, Edge und persönliche Profile sind nicht verbunden');
    expect(html).toContain('Eigenes JavaScript können Agenten auf der Seite nicht ausführen');
    expect(html).not.toContain('checked');
    expect(html).toContain('Freigabe speichern');
  });

  it('locates the persisted project browser permission in Settings', () => {
    const html = renderToStaticMarkup(createElement(ProjectSettingsView, { project: { id: 'p1', name: 'Fixture Project', path: 'fixture', createdAt: '' } }));
    expect(html).toContain('Freigaben für Fixture Project');
    expect(html).toContain('aria-label="Browser-Automation für Agenten"');
    expect(html).toContain('Was Kartenagenten dort dürfen');
    expect(html).toContain('Freigabe speichern');
  });
});
