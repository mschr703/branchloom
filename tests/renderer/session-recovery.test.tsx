import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import type { SessionRecoveryState } from '../../src/shared/session-recovery';
import { SessionRecoveryDetails } from '../../src/renderer/components/SessionRecoveryPanel';

const base: SessionRecoveryState = { sessionId: 'synthetic', signal: 'online', checkedAt: '2026-11-24T12:00:00.000Z', sessionState: 'running', process: 'attached', events: [] };

describe('session recovery wording', () => {
  it('distinguishes a running local program from an online provider claim', () => {
    const html = renderToStaticMarkup(createElement(SessionRecoveryDetails, { state: base }));
    expect(html).toContain('Gerät meldet online');
    expect(html).toContain('keine Verbindung zum Modellanbieter');
    expect(html).toContain('läuft auf diesem Gerät');
    expect(html).not.toContain('erfolgreich fortgesetzt');
  });

  it('shows offline pause and a lost app binding without promising a replay', () => {
    const html = renderToStaticMarkup(createElement(SessionRecoveryDetails, { state: {
      ...base, signal: 'offline', process: 'interrupted', events: [{ signal: 'offline', observedAt: '2026-11-24T12:00:00.000Z' }],
    } }));
    expect(html).toContain('Gerät meldet offline');
    expect(html).toContain('nicht mehr mit Branchloom verbunden');
    expect(html).toContain('Warteschlange werden pausiert');
    expect(html).toContain('Netzbeobachtungen (1)');
  });

  it('leaves the cause of a failed CLI run to its actual terminal output', () => {
    const html = renderToStaticMarkup(createElement(SessionRecoveryDetails, { state: { ...base, sessionState: 'failed', process: 'ended' } }));
    expect(html).toContain('mit Fehler beendet');
    expect(html).toContain('gespeicherte Terminalverlauf');
    expect(html).not.toContain('WLAN verursachte');
  });

  it('describes stop as a request until process exit has its own proof', () => {
    const html = renderToStaticMarkup(createElement(SessionRecoveryDetails, { state: { ...base, sessionState: 'stopped', process: 'ended' } }));
    expect(html).toContain('Stoppen angefordert');
    expect(html).toContain('Terminalbeleg');
  });

  it('explains a source-backed skipped Review move without claiming card completion', () => {
    const html = renderToStaticMarkup(createElement(SessionRecoveryDetails, { state: {
      ...base, sessionState: 'exited', process: 'ended',
      autoReview: { sessionId: 'synthetic', state: 'skipped', reason: 'revision', resolvedAt: '2026-12-12T12:00:00.000Z' },
    } }));
    expect(html).toContain('Automatischer Review-Wechsel blieb aus');
    expect(html).toContain('Karte oder aktueller Lauf haben sich geändert');
    expect(html).not.toContain('Karte abgeschlossen');
  });
});
