import { useEffect, useRef, useState } from 'react';
import type { TestApproval } from '../../shared/card-test';
import { CardTestResult } from './CardTestResult';
import { useCardTestText } from './card-test-language';
import { useDesignCheckText } from './design-check-language';
import { SettingSelect } from './SettingRows';
import { useCardCheck } from './use-card-check';
import './design-check.css';

const waits = {
  'no-run': 'Du kannst ihn starten, sobald ein Agent an dieser Karte gearbeitet hat.',
  running: 'Du kannst ihn starten, sobald der Agent fertig ist.',
} as const;
const messageOf = (reason: unknown) => reason instanceof Error ? reason.message : String(reason);

/** The test of the project on the work of one card. The command is chosen once and then holds for every card. */
export function CardProjectTest({ projectId, cardId, stamp, shared, archived }: {
  projectId: string; cardId: string;
  /** Another value means that the card may have new work. */
  stamp: string;
  /** Reviewers of a shared card have a place of their own, because the work may be on another device. */
  shared: boolean;
  archived: boolean;
}) {
  const t = useCardTestText();
  const d = useDesignCheckText();
  const { check: read, error, busy, ask } = useCardCheck({ projectId, cardId, stamp });
  const [stopped, setStopped] = useState('');
  const [tests, setTests] = useState<TestApproval>();
  const [saving, setSaving] = useState(false);
  const [refused, setRefused] = useState('');
  const mounted = useRef(true);
  useEffect(() => { mounted.current = true; return () => { mounted.current = false; }; }, []);

  const check = read && shared ? { ...read, reviewers: [], correctable: [], testReview: null, team: [], next: read.next === 'test' ? read.next : null } : read;
  const unset = Boolean(check && !archived && !check.missing && !check.testable && check.test?.state !== 'running');
  useEffect(() => {
    if (!unset) return;
    window.studio.designCheck({ action: 'settings', projectId })
      .then(view => { if (mounted.current) setTests(view.tests); }, reason => { if (mounted.current) setRefused(messageOf(reason)); });
  }, [unset, projectId]);

  const choose = async (scriptName: string) => {
    setSaving(true); setRefused('');
    try {
      await window.studio.setIntegrationTestScript({ projectId, scriptName });
      const view = await window.studio.designCheck({ action: 'settings', projectId });
      if (!mounted.current) return;
      setTests(view.tests);
      await ask({ action: 'card', projectId, cardId });
    } catch (reason) { if (mounted.current) setRefused(messageOf(reason)); }
    finally { if (mounted.current) setSaving(false); }
  };

  if (archived && !check?.test) return null;
  const { script = null, scripts = [], command } = tests ?? {};
  const names = script && !scripts.includes(script) ? [...scripts, script] : scripts;
  // The choice stays until the first test, so a wrong one can be changed right here.
  const choosing = tests && (unset || (check?.testable && !check.test));
  const failure = refused || error;
  const note = <>
    {failure && <p className="inline-error" role="alert">{t.message(failure)}</p>}
    {!check && !failure && <p role="status">{d('Änderung wird aus Git gelesen …')}</p>}
    {!archived && check?.missing && <p>{check.missing === 'unreadable' ? d('Die Änderung dieser Karte lässt sich nicht aus Git lesen.') : t(waits[check.missing])}</p>}
    {choosing && (names.length ? <SettingSelect name="script" label={t('Testbefehl')} hint={t('Gilt auch für die Warteschlange und das Übernehmen.')} value={script ?? ''} disabled={saving || busy}
      onChange={next => void choose(next)} options={[['', t('Kein Test')], ...names.map(name => [name, name] as const)]} />
      : <p>{t('Dafür braucht das Projekt einen Befehl in seiner package.json, zum Beispiel „test“.')}</p>)}
    {choosing && script && !command && <p>{t('Diesen Befehl gibt es in der package.json nicht mehr.')}</p>}
  </>;
  return <div className="card-project-test">
    <CardTestResult check={check} assigned={false} writable={!archived} busy={busy || saving} stopped={stopped} ask={ask} note={note}
      onStop={(id, action) => { setStopped(id); void ask({ action, projectId, cardId }); }} />
  </div>;
}
