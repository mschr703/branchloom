import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { GlobalInboxItem } from '../../src/shared/global-inbox';
import type { ReviewInboxItem } from '../../src/shared/review-inbox';
import { inboxEntry, inboxEntries, reviewEntry } from '../../src/renderer/components/inbox-entry-language';
import type { LanguagePreference } from '../../src/renderer/language';
import { phraseBook } from '../../src/renderer/phrase-book';

const others = ['en', 'fr', 'zh-CN', 'ru'] as const satisfies readonly LanguagePreference[];
const now = '2026-12-23T08:00:00.000Z';
const entry = (kind: GlobalInboxItem['kind'], title: string, detail: string): GlobalInboxItem =>
  ({ id: kind, kind, category: 'review', projectId: 'project', projectName: 'Garden', sourceId: 'source', title, detail, recordedAt: now });
const review = (kind: ReviewInboxItem['kind'], location: string, body: string): ReviewInboxItem =>
  ({ id: kind, kind, projectId: 'project', sourceId: 'source', sourceTitle: 'Project not found', location, body, createdAt: now });
const german = /\b(?:der|die|das|und|nicht|prüfen|ist|auf|von|deine|kein|keine|vor)\b/u;
const plain = phraseBook({});

describe('entries of the inbox', () => {
  it('localises a changed workflow without translating the project title', () => {
    const changed = entry('workflow', 'Morgen', 'Seit dem letzten Startversuch wurde eine Karte übernommen. Prüfe den nächsten Schritt im Workflow.');
    expect(inboxEntry('en', changed)).toEqual({ title: 'Morgen', detail: 'A card was adopted since the last start attempt. Check the next step in the workflow.' });
  });

  it('says what branchloom wrote and leaves what people wrote', () => {
    expect(inboxEntry('en', entry('session', 'Unterbrochener Agentenlauf: Die Tomaten', 'Gespeicherten Verlauf und Projektdateien prüfen; kein automatischer Neustart.')))
      .toEqual({ title: 'Interrupted agent run: Die Tomaten', detail: 'Check the saved history and the project files. Nothing restarts by itself.' });
    expect(inboxEntry('en', entry('plan', 'Project not found', 'Planzeile 3: Die Tomaten · Project not found · Datenschutz')))
      .toEqual({ title: 'Project not found', detail: 'Plan line 3: Die Tomaten · Project not found · Datenschutz' });
    expect(inboxEntry('fr', entry('guest', 'Datenschutz', 'Gastfeedback von Jörg: Karte nicht gefunden')))
      .toEqual({ title: 'Datenschutz', detail: 'Avis de Jörg (invité)\u00a0: Karte nicht gefunden' });
    expect(inboxEntry('en', entry('card', 'Tomaten', 'Wartet in „Prüfen“ auf deine Freigabe zum Weitergehen.')))
      .toEqual({ title: 'Tomaten', detail: 'Waiting in “Prüfen” for your approval to go on.' });
    expect(inboxEntry('ru', entry('diff', 'Datenschutz', 'Diff src/garden.ts:7 · Project not found')))
      .toEqual({ title: 'Datenschutz', detail: 'Diff src/garden.ts:7 · Project not found' });
    expect(inboxEntry('en', entry('workflow', 'Automatik pausiert', 'Workflow ist pausiert; Verlauf vor Fortsetzung prüfen.')).title).toBe('Automatik pausiert');
  });

  it('names a known cause and keeps an unknown one', () => {
    const failed = (cause: string) => inboxEntry('en', entry('workflow', 'Garden', `Workflow-Start fehlgeschlagen: ${cause}`)).detail;
    expect(failed('Auf dieser Karte läuft bereits ein Agent.')).toBe(`The workflow could not start: ${plain.message('en', 'Auf dieser Karte läuft bereits ein Agent.')}`);
    expect(failed('spawn EIO 17')).toBe('The workflow could not start: spawn EIO 17');
    const checked = (detail: string) => inboxEntry('en', entry('qa', 'Tomaten', detail)).detail;
    expect(checked('Browser-QA · Fehler: Keine Diagnose gespeichert.')).toBe('Browser QA · Error: No diagnosis was saved.');
    expect(checked('Browser-QA · Fehler: TypeError: Tür ist undefined')).toBe('Browser QA · Error: TypeError: Tür ist undefined');
    expect(checked('Browser-QA · Abbruch: Lokale Vorschau antwortete nicht innerhalb von 15 Sekunden.'))
      .toBe('Browser QA · Stopped: The local preview did not respond within 15 seconds.');
  });

  it('says why the queue stopped', () => {
    for (const language of others) {
      const shown = inboxEntry(language, entry('queue', 'Automatik pausiert',
        'Gerät meldete offline. Lauf und mögliche Änderungen prüfen; nach Rückkehr nur bewusst fortsetzen.'));
      expect(shown.title).not.toBe('Automatik pausiert');
      expect(shown.detail).not.toMatch(german);
      expect(inboxEntry(language, entry('queue', 'Automatik pausiert', 'Schalte sie am Board wieder ein, wenn es weitergehen soll.')).detail).not.toMatch(german);
    }
  });

  it('says the place and the text of a review', () => {
    expect(reviewEntry('en', review('plan', 'Planzeile 2: Datenschutz', 'Project not found'))).toEqual({ location: 'Plan line 2: Datenschutz', body: 'Project not found' });
    expect(reviewEntry('en', review('guest', 'Gastfeedback von Jörg', 'Datenschutz'))).toEqual({ location: 'Guest feedback from Jörg', body: 'Datenschutz' });
    expect(reviewEntry('en', review('qa', 'Route: http://localhost:5173/', 'Fehler gefunden: 2. Diagnose nicht lesbar.')))
      .toEqual({ location: 'Address: http://localhost:5173/', body: 'Errors found: 2. The diagnosis cannot be read.' });
    expect(reviewEntry('en', review('qa', 'Route: http://localhost:5173/', 'Prüfung nicht abgeschlossen: Keine Details gespeichert.')).body).toBe('Check not completed: No details were saved.');
    expect(reviewEntry('en', review('design', 'Aufnahme · 390 × 844 px', 'Design prüfen? Du entscheidest, ob du das Bild an ein Modell sendest.')))
      .toEqual({ location: 'Capture · 390 × 844 px', body: 'Check the design? You decide whether to send the image to a model.' });
    expect(reviewEntry('en', review('diff', 'Diff src/garden.ts:7', 'Datenschutz'))).toEqual({ location: 'Diff src/garden.ts:7', body: 'Datenschutz' });
  });

  it('says every notice of the privacy check in every language', () => {
    const source = readFileSync(new URL('../../src/main/disclosure-monitor.ts', import.meta.url), 'utf8');
    const notices = [...source.matchAll(/(?:THEN|ELSE) '([^']+\.)'/g)].map(found => found[1]!);
    expect(notices).toHaveLength(3);
    for (const language of others) for (const notice of notices) {
      expect(reviewEntry(language, review('disclosure', 'Git-Stand 1a2b3c4d', notice)).body, notice).not.toBe(notice);
      const { detail } = inboxEntry(language, entry('disclosure', 'Tomaten', `Datenschutz · Git-Stand 1a2b3c4d · ${notice}`));
      expect(detail).toContain('1a2b3c4d');
      expect(detail).not.toMatch(german);
      expect(detail).not.toContain('Datenschutz');
    }
  });

  it('leaves the German wording as it is', () => {
    const items = [entry('session', 'Unterbrochener Agentenlauf: Tomaten', 'Gespeicherten Verlauf und Projektdateien prüfen; kein automatischer Neustart.'),
      entry('plan', 'Plan', 'Planzeile 3: Text · Kommentar'), entry('design', 'Tomaten', 'Neue Aufnahme · 390 × 844 · Designprüfung optional')];
    for (const item of items) expect(inboxEntry('de', item)).toEqual({ title: item.title, detail: item.detail });
  });

  it('knows only what the main process still writes', () => {
    const source = ['global-inbox', 'review-inbox', 'disclosure-monitor'].map(file => readFileSync(new URL(`../../src/main/${file}.ts`, import.meta.url), 'utf8')).join('\n');
    for (const key of inboxEntries) for (const piece of key.split(/\{\d\}/).map(text => text.replace(/^[:.·]? /, '').trim()).filter(text => /\p{L}{3}/u.test(text)))
      expect(source, key).toContain(piece);
  });
});
