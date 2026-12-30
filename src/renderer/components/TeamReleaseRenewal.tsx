import { useId, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { TeamAgentScope } from '../../shared/team-agent-setup';
import { checkedTeamCardReleaseResult, TEAM_RELEASE_AGREEMENT, TEAM_RELEASE_BUSY, TEAM_RELEASE_CHANGED, TEAM_RELEASE_DENIED,
  TEAM_RELEASE_OPEN, TEAM_RENEWAL_CHECKOUT, type TeamCardRelease, type TeamCardReleaseResult } from '../../shared/team-card-releases';
import type { ShownWait, WaitCard } from '../card-waits';
import { failureText } from '../failure-text';
import type { LanguagePreference } from '../language';
import { useModalDialog } from '../use-modal-dialog';
import { cardWaitsText } from './card-waits-language';
import type { Mutate } from './shared';
import { renewalText } from './team-release-renewal-language';
import './team-release-renewal.css';

type Preview = NonNullable<TeamCardReleaseResult['renewal']> & { folder: string };
type Scope = Required<TeamAgentScope>;
const review = 'Die Vorgängerkarte braucht seit der Rechteänderung eine neue unabhängige Pflichtprüfung. Wer die frühere Fassung erstellt hat, darf diese Prüfung nicht bestätigen.';
const folderChanged = 'Öffne unter „Team → Mitglieder“ den aktuellen Teamstand in einer vollständigen, unveränderten Kopie. Alle genannten Dateien müssen dort vorhanden sein.';
const unavailable = 'Die Folgekarte bleibt gesperrt. Prüfe die unabhängige QA „Funktion“ auf der Vorgängerkarte. Kläre offene Fragen im Kartengespräch.';

async function localFolder(scope: Scope, basis: Pick<Preview, 'commit' | 'revision'>) {
  const local = await window.studio.teamAgentSetup(scope);
  // “ready” alone can mean that the commit is available in Git but is not checked out.
  return local.canManage && !local.repositoryRequired && local.kind === 'commit' && local.ready &&
    local.localCommit === basis.commit && local.commit === basis.commit && local.revision === basis.revision ? local.checkoutPath : null;
}

type Props = { language: LanguagePreference; scope: Scope; child: WaitCard; wait: ShownWait; mutate: Mutate };
const nextStep = {
  workflow: 'Öffne die Vorgängerkarte und prüfe den zugehörigen Schritt im Workflow erneut.',
  branch: 'Prüfe den gewählten Branch beider Karten. Für eine Karte mit eigenem Branch lässt sich der gemeinsame Teamstand hier nicht bestätigen.',
  coordination: 'Öffne die Vorgängerkarte und prüfe die Team-Absprache vor dem nächsten Lauf.',
} as const;

export function TeamReleaseRenewal(props: Props) {
  const { language, wait } = props;
  if (!wait.withdrawn) return null;
  if (wait.withdrawn === 'manual' || wait.withdrawn === 'plan' || wait.withdrawn === 'split' || wait.withdrawn === 'whiteboard')
    return <EdgeRenewal key={wait.withdrawn} {...props} />;
  return <small>{cardWaitsText.message(language, 'Die frühere Freigabe gilt nicht mehr.')} {renewalText.speak(language)(nextStep[wait.withdrawn])}</small>;
}

/** One edge only. Changing the link, reader, project or either card revision unmounts the inspection. */
function EdgeRenewal({ language, scope, child, wait, mutate }: Props) {
  const t = renewalText.speak(language), waits = cardWaitsText.speak(language);
  const [preview, setPreview] = useState<Preview>();
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const alive = useRef(false), busy = useRef(false);
  useLayoutEffect(() => { alive.current = true; return () => { alive.current = false; }; }, []);

  async function send(renewal: NonNullable<TeamCardRelease['renewal']>) {
    const request = { ...scope, cardId: wait.cardId, expectedRevision: wait.revision, cardIds: [child.id], released: true, renewal };
    return checkedTeamCardReleaseResult(await window.studio.releaseTeamCards(request), request);
  }

  function problem(reason: unknown, approving: boolean) {
    const text = failureText(reason);
    if (text === TEAM_RENEWAL_CHECKOUT) return t(folderChanged);
    if ((approving && text === TEAM_RELEASE_CHANGED) || [TEAM_RELEASE_BUSY, TEAM_RELEASE_DENIED, TEAM_RELEASE_OPEN, TEAM_RELEASE_AGREEMENT].includes(text))
      return waits.message(text);
    return t(unavailable);
  }

  async function check(confirmed?: Preview) {
    if (busy.current) return;
    busy.current = true;
    setPending(true); setError('');
    try {
      const basis = confirmed ?? (await send({ action: 'inspect' })).renewal;
      if (!basis || !alive.current) return;
      const folder = await localFolder(scope, basis);
      if (!alive.current) return;
      if (!folder || (confirmed && folder !== confirmed.folder)) {
        setPreview(undefined); setError(t(folderChanged));
      } else if (!confirmed) {
        setPreview({ ...basis, folder });
      } else {
        let refusal = '';
        const saved = await mutate(async () => {
          try { await send({ action: 'approve', token: confirmed.token }); return true; }
          catch (reason) { refusal = problem(reason, true); return false; }
        });
        if (alive.current) {
          setPreview(undefined);
          if (!saved) setError(refusal || t(unavailable));
        }
      }
    } catch (reason) {
      if (!alive.current) return;
      setPreview(undefined);
      setError(problem(reason, !!confirmed));
    } finally {
      busy.current = false;
      if (alive.current) setPending(false);
    }
  }

  return <>
    <small>{waits.message('Die frühere Freigabe gilt nicht mehr.')} {t('Prüfe auf der Vorgängerkarte unter „Prüfer“, ob „Funktion“ neu und unabhängig bestätigt wurde.')}</small>
    <button type="button" className="text-button" aria-haspopup="dialog" disabled={pending} onClick={() => void check()}>
      {t(pending && !preview ? 'Stand wird geprüft …' : 'Aktuellen Stand prüfen')}</button>
    {error && <p className="inline-error" role="alert">{error}</p>}
    {preview && <ConfirmRelease language={language} preview={preview} source={wait.title} target={child.title} pending={pending}
      onCancel={() => setPreview(undefined)} onApprove={() => void check(preview)} />}
  </>;
}

function ConfirmRelease({ language, preview, source, target, pending, onCancel, onApprove }: {
  language: LanguagePreference; preview: Preview; source: string; target: string; pending: boolean; onCancel: () => void; onApprove: () => void;
}) {
  const dialog = useModalDialog(), heading = useId();
  const t = renewalText.speak(language);
  const [checked, setChecked] = useState(false);
  return createPortal(<dialog ref={dialog} className="card-waits-dialog team-release-renewal" aria-labelledby={heading}
    onCancel={event => { event.preventDefault(); if (!pending) onCancel(); }}>
    <h2 id={heading}>{t.rich('Freigabe für „{0}“', <bdi>{target}</bdi>)}</h2>
    <p>{t.rich('Prüfe die aktuellen Dateien von „{0}“ in diesem Ordner.', <bdi>{source}</bdi>)}</p>
    <div>{t('Teamstand {0}', preview.revision)} · <code>{preview.commit}</code></div>
    <code><bdi>{preview.folder}</bdi></code>
    <ul tabIndex={0}>{preview.paths.map(path => <li key={path}><code><bdi>{path}</bdi></code></li>)}</ul>
    <p>{t(review)}</p>
    <label><input type="checkbox" checked={checked} disabled={pending} onChange={event => setChecked(event.target.checked)} />
      {t('Ich habe diese Dateien im angezeigten Stand geprüft.')}</label>
    <p>{t('Die Freigabe gilt nur für diese Folgekarte. Es startet kein Agent.')}</p>
    <footer>
      <button type="button" className="secondary-button" disabled={pending} onClick={onCancel}>{t('Abbrechen')}</button>
      <button type="button" className="primary-button" disabled={!checked || pending} onClick={onApprove}>{t('Nur diese Karte freigeben')}</button>
    </footer>
  </dialog>, document.body);
}
