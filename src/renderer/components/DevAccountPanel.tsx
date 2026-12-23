import { useEffect, useState } from 'react';
import type { CreateDevAccount, DevAccountOverview, DevAccountProbe, DevAccountSeedCheck, DevAccountSeedConfig, DevAccountSeedAttempt, DevAccountSavedLoginStatus } from '../../shared/dev-account';
import { languageLocale } from '../language';
import { useCheckText } from './check-phrases-language';
import './dev-account-panel.css';
const emptyDraft = (projectId: string): CreateDevAccount => ({ projectId, service: '', environment: 'local', role: '', subject: '', probePath: '/api/me' });

export function DevAccountPanel({ projectId, cardId }: { projectId: string; cardId: string }) {
  const t = useCheckText();
  const [open, setOpen] = useState(false);
  const [overview, setOverview] = useState<DevAccountOverview | null>(null);
  const [draft, setDraft] = useState<CreateDevAccount>(() => emptyDraft(projectId));
  const [selectedId, setSelectedId] = useState('');
  const [previewReady, setPreviewReady] = useState(false);
  const [probe, setProbe] = useState<DevAccountProbe | null>(null);
  const [savedLogin, setSavedLogin] = useState<DevAccountSavedLoginStatus | null>(null);
  const [seedConfig, setSeedConfig] = useState<DevAccountSeedConfig | null>(null);
  const [seedPath, setSeedPath] = useState('/__branchloom/accounts');
  const [seedTargetId, setSeedTargetId] = useState('');
  const [seedCheck, setSeedCheck] = useState<DevAccountSeedCheck | null>(null);
  const [seedAttempt, setSeedAttempt] = useState<DevAccountSeedAttempt | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');

  useEffect(() => {
    setOverview(null); setProbe(null); setSavedLogin(null); setSeedCheck(null); setSeedConfig(null); setSeedAttempt(null); setDraft(emptyDraft(projectId)); setSelectedId('');
  }, [projectId, cardId]);

  useEffect(() => {
    if (!open) return;
    let live = true;
    void Promise.all([window.studio.devAccountOverview({ projectId, cardId }), window.studio.cardDevEnvironment(cardId)])
      .then(async ([next, run]) => { if (live) { setOverview(next); setSelectedId(next.assignment?.accountId ?? next.accounts[0]?.id ?? ''); setPreviewReady(run?.state === 'ready' && run.managed); }
        if (next.assignment) { const [config, login] = await Promise.all([window.studio.devAccountSeedConfig(cardId), window.studio.devAccountSavedLoginStatus(cardId)]); if (live) { setSeedConfig(config); setSeedPath(config?.path ?? '/__branchloom/accounts'); setSavedLogin(login); } }
      })
      .catch((reason: unknown) => { if (live) setError(t.message(reason)); });
    return () => { live = false; };
  }, [open, projectId, cardId]);

  async function refresh() {
    const [next, run] = await Promise.all([window.studio.devAccountOverview({ projectId, cardId }), window.studio.cardDevEnvironment(cardId)]);
    setOverview(next); setPreviewReady(run?.state === 'ready' && run.managed);
    setSelectedId((current) => next.accounts.some((item) => item.id === current) ? current : next.assignment?.accountId ?? next.accounts[0]?.id ?? '');
    if (next.assignment) { const [config, login] = await Promise.all([window.studio.devAccountSeedConfig(cardId), window.studio.devAccountSavedLoginStatus(cardId)]); setSeedConfig(config); setSeedPath(config?.path ?? '/__branchloom/accounts'); setSavedLogin(login); }
    else { setSeedConfig(null); setSeedCheck(null); setSavedLogin(null); }
  }

  async function action(work: () => Promise<void>) {
    if (busy) return;
    setBusy(true); setError(''); setNotice('');
    try { await work(); }
    catch (reason) { setError(t.message(reason)); await refresh().catch(() => undefined); }
    finally { setBusy(false); }
  }

  const assigned = overview?.accounts.find((item) => item.id === overview.assignment?.accountId) ?? null;
  const seedTargets = overview?.accounts.filter((item) => assigned && item.id !== assigned.id && item.service === assigned.service && item.environment === assigned.environment) ?? [];
  const effectiveTargetId = seedTargets.some((item) => item.id === seedTargetId) ? seedTargetId : seedTargets[0]?.id ?? '';
  const seedTarget = seedTargets.find((item) => item.id === effectiveTargetId);

  useEffect(() => {
    if (!open || !assigned || !effectiveTargetId) return;
    let live = true;
    void window.studio.lastDevAccountSeedAttempt({ cardId, targetId: effectiveTargetId })
      .then((attempt) => { if (live) setSeedAttempt(attempt); })
      .catch(() => { if (live) setSeedAttempt(null); });
    return () => { live = false; };
  }, [open, cardId, assigned?.id, effectiveTargetId]);

  return <section className="dev-account-panel" aria-label={t('Dev-Konto der Karte')}>
    <div className="dev-account-heading"><div><h3>{t('Dev-Konto')}</h3><p>{assigned ? `${assigned.service} · ${assigned.environment} · ${assigned.role}` : t('Kein Konto zugewiesen')}</p></div><button type="button" className="text-button" aria-expanded={open} onClick={() => setOpen((value) => !value)}>{open ? t('Schließen') : t('Öffnen')}</button></div>
    {open ? <>
      <p className="dev-account-copy">{t('Jedes Konto nutzt ein getrenntes, flüchtiges Browserprofil. Die Anmeldung erfolgt im sichtbaren Fenster. Auf Wunsch können nur lokale Login-Cookies für einen Neustart geschützt gespeichert werden; kein Agent erhält die Sitzung.')}</p>
      <div className="dev-account-row"><button type="button" className="text-button" disabled={busy} onClick={() => void action(refresh)}>{t('Status aktualisieren')}</button><span>{previewReady ? t('Karten-Vorschau bereit') : t('Karten-Vorschau zuerst starten')}</span></div>
      {overview?.accounts.length ? <div className="dev-account-row"><label>{t('Projektkonto')}<select value={selectedId} disabled={busy} onChange={(event) => { setSelectedId(event.target.value); setProbe(null); setSeedCheck(null); }}>
        {overview.accounts.map((item) => <option value={item.id} key={item.id}>{item.service} · {item.environment} · {item.role} · {item.subject}</option>)}
      </select></label><button type="button" className="secondary-button" disabled={busy || !selectedId || assigned?.id === selectedId} onClick={() => void action(async () => { setOverview(await window.studio.assignDevAccount({ projectId, cardId, accountId: selectedId, expectedCardRevision: overview.cardRevision })); setProbe(null); setSeedCheck(null); await refresh(); })}>{t('Dieser Karte zuweisen')}</button></div> : null}
      {assigned ? <><div className="dev-account-actions"><button type="button" className="secondary-button" disabled={busy || !previewReady} onClick={() => void action(async () => { await window.studio.openDevAccount(cardId); setSavedLogin(await window.studio.devAccountSavedLoginStatus(cardId)); setNotice(t('Anmeldefenster für dieses Konto geöffnet.')); })}>{t('Anmeldefenster öffnen')}</button><button type="button" className="secondary-button" disabled={busy || !previewReady} onClick={() => void action(async () => { setProbe(await window.studio.probeDevAccount(cardId)); setSavedLogin(await window.studio.devAccountSavedLoginStatus(cardId)); })}>{t('Zugang prüfen')}</button><button type="button" className="text-button" disabled={busy} onClick={() => void action(async () => { setOverview(await window.studio.assignDevAccount({ projectId, cardId, accountId: null, expectedCardRevision: overview!.cardRevision })); setProbe(null); setSavedLogin(null); })}>{t('Zuweisung entziehen')}</button><button type="button" className="text-button" disabled={busy} onClick={() => void action(async () => { await window.studio.forgetDevAccountSession({ projectId, accountId: assigned.id }); setProbe(null); setSavedLogin(await window.studio.devAccountSavedLoginStatus(cardId)); setNotice(t('Gespeicherte und aktuelle Anmeldung dieses Kontos entfernt.')); })}>{t('Anmeldung vergessen')}</button></div>
        <div className="dev-account-row"><span role="status">{savedLogin?.state === 'restored' ? `${t('Geschützte Cookies geladen')} · ${t('Zugang erneut prüfen')}` : savedLogin?.state === 'unavailable' ? `${t('Gespeicherte Anmeldung nicht verfügbar')} · ${t('erneut anmelden oder vergessen')}` : savedLogin?.state === 'saved' ? `${t('Für Neustart geschützt gespeichert')} · ${t.date(savedLogin.savedAt!)}` : t('Für Neustart nicht gespeichert')}</span><button type="button" className="text-button" disabled={busy || !previewReady || probe?.state !== 'verified'} onClick={() => void action(async () => { setSavedLogin(await window.studio.saveDevAccountLogin(cardId)); setNotice(t('Login-Cookies dieses Kontos geschützt für den nächsten Start gespeichert.')); })}>{t('Anmeldung für Neustart speichern')}</button></div></> : null}
      {probe ? <p className={probe.state === 'verified' ? 'dev-account-result' : 'inline-error'} role="status">{probe.state === 'verified' ? t('Konto und Rolle bestätigt') : probe.state === 'login-required' ? t('Anmeldung abgelaufen oder fehlt') : probe.state === 'access-denied' ? t('Zugriff entzogen oder nicht erlaubt') : probe.state === 'wrong-account' ? t('Anderes Konto oder andere Rolle angemeldet') : t('Identitätsprüfung nicht erreichbar')} · {new Date(probe.checkedAt).toLocaleTimeString(languageLocale(t.language))}</p> : null}
      {assigned ? <details className="dev-account-create"><summary>{t('Testkonto in dieser App anlegen')}</summary>
        <p>{t('Nur für diese lokale Karten-Vorschau.')} {t.rich('Das angemeldete Konto muss über {0} bestätigt sein.', <code>{assigned.probePath}</code>)} {t('Die Ziel-App muss den Seed-Vertrag selbst anbieten. Es werden weder Passwörter noch Sitzungen an Agenten gegeben.')}</p>
        <div className="dev-account-fields"><label>{t('Lokaler Seed-Pfad')}<input value={seedPath} onChange={(event) => { setSeedPath(event.target.value); setSeedCheck(null); }} maxLength={121} /></label>
          <label>{t('Zielkonto')}<select value={effectiveTargetId} onChange={(event) => { setSeedTargetId(event.target.value); setSeedCheck(null); setSeedAttempt(null); }}>
            {seedTargets.map((item) => <option key={item.id} value={item.id}>{item.role} · {item.subject}</option>)}
          </select></label></div>
        <div className="dev-account-actions"><button type="button" className="secondary-button" disabled={busy || !seedTargets.length || seedPath === seedConfig?.path} onClick={() => void action(async () => { const saved = await window.studio.saveDevAccountSeedConfig({ cardId, path: seedPath }); setSeedConfig(saved); setSeedCheck(null); setNotice(t('Lokaler Seed-Pfad gespeichert.')); })}>{t('Pfad speichern')}</button>
          <button type="button" className="secondary-button" disabled={busy || !previewReady || !effectiveTargetId || !seedConfig || seedPath !== seedConfig.path} onClick={() => void action(async () => { setSeedCheck(await window.studio.checkDevAccountSeed({ cardId, targetId: effectiveTargetId })); setSeedAttempt(await window.studio.lastDevAccountSeedAttempt({ cardId, targetId: effectiveTargetId })); })}>{t('Zielkonto prüfen')}</button></div>
        {seedCheck ? <p className="dev-account-result" role="status">{seedCheck.state === 'missing' ? t('Zielkonto fehlt in der aktuellen Vorschau.') : seedCheck.state === 'exists' ? t('Zielkonto ist bereits vorhanden.') : seedCheck.state === 'login-required' ? t('Anmeldung fehlt.') : seedCheck.state === 'access-denied' ? t('Zugriff verweigert.') : seedCheck.state === 'wrong-account' ? t('Anderes Konto angemeldet.') : t('Seed-API nicht erreichbar oder Antwort ungültig.')}</p> : null}
        {seedCheck?.state === 'missing' && seedCheck.id && seedTarget ? <div className="dev-account-confirm"><p>{t.rich('Jetzt {0} mit Rolle {1} über {2} in dieser Vorschau anlegen?', <strong>{seedTarget.subject}</strong>, <strong>{seedTarget.role}</strong>, <code>{seedConfig?.path}</code>)}</p><button type="button" className="secondary-button" disabled={busy} onClick={() => void action(async () => { const result = await window.studio.createDevAccountSeed({ cardId, targetId: effectiveTargetId, checkId: seedCheck.id! }); setSeedAttempt(result); setSeedCheck(null); setNotice(result.state === 'created' ? t('Ziel-App hat die Kontoanlage bestätigt.') : t('Zielkonto war inzwischen bereits vorhanden.')); })}>{t('Jetzt anlegen')}</button></div> : null}
        {seedAttempt ? <p className="dev-account-result" role="status">{t('Letzter Versuch: {0}', seedAttempt.state === 'created' ? t('bestätigt') : seedAttempt.state === 'already-exists' ? t('bereits vorhanden') : seedAttempt.state === 'unknown' || seedAttempt.state === 'requested' ? t('Ausgang unbekannt; vor erneutem Versuch prüfen') : t('abgelehnt'))} · {t.date(seedAttempt.at)}</p> : null}
      </details> : null}
      <details className="dev-account-create"><summary>{t('Projektkonto erfassen')}</summary><form onSubmit={(event) => { event.preventDefault(); void action(async () => { const created = await window.studio.createDevAccount(draft); await refresh(); setSelectedId(created.id); setDraft(emptyDraft(projectId)); setNotice(t('Konto erfasst. Weise es der Karte zu.')); }); }}>
        <div className="dev-account-fields"><label>{t('App/Dienst')}<input value={draft.service} maxLength={120} onChange={(event) => setDraft({ ...draft, service: event.target.value })} required /></label><label>{t('Umgebung')}<input value={draft.environment} maxLength={120} onChange={(event) => setDraft({ ...draft, environment: event.target.value })} required /></label><label>{t('Rolle')}<input value={draft.role} maxLength={120} onChange={(event) => setDraft({ ...draft, role: event.target.value })} required /></label><label>{t('Konto-ID')}<input value={draft.subject} maxLength={120} onChange={(event) => setDraft({ ...draft, subject: event.target.value })} required /></label><label>{t('Identitätsprüfpfad')}<input value={draft.probePath} maxLength={121} onChange={(event) => setDraft({ ...draft, probePath: event.target.value })} required placeholder="/api/me" /></label></div>
        <p>{t.rich('Die lokale App muss dort nach Login JSON mit {0} und {1} liefern.', <code>subject</code>, <code>role</code>)} {t('Ein HTTP 401 bedeutet Anmeldung nötig, 403 verweigerten Zugriff. Zugangsdaten werden nicht erfasst.')}</p><button type="submit" className="secondary-button" disabled={busy}>{t('Konto erfassen')}</button>
      </form></details>
      {notice ? <p className="dev-account-result" role="status">{notice}</p> : null}{error ? <p className="inline-error" role="alert">{error}</p> : null}
    </> : null}
  </section>;
}
