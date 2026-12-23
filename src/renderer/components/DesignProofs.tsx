import { useEffect, useState, type ReactNode } from 'react';
import { ArrowUpRight } from 'lucide-react';
import type { DesignProof } from '../../shared/design-guide';
import type { ProofScope } from '../../shared/team-design-proofs';
import { useUiLanguage } from '../ui-language';
import { previewLabels } from './design-preview-language';
import { useDesignToolText, type DesignToolPhrase } from './design-tool-phrases-language';
import './design-proofs.css';

export function ProofCard({ cardId, title, onOpenCard }: {
  cardId: string; title: string; onOpenCard?: (id: string) => void | Promise<void>;
}) {
  const t = useDesignToolText();
  return onOpenCard && cardId ? <button type="button" className="text-button design-proof-card" title={t('Karte öffnen')}
    aria-label={`${t('Karte „{0}“ öffnen', title)} · #${cardId.slice(0, 6)}`} onClick={() => void onOpenCard(cardId)}>
    <bdi>{title}</bdi> <small>#{cardId.slice(0, 6)}</small> <ArrowUpRight size={14} aria-hidden />
  </button> : <strong>{title}</strong>;
}

export function DesignProofs({ projectId, team, teamRuleRevision, onOpenCard, onQa, refresh = 0, renderActions, onRemoved, cardId }: {
  projectId: string; team?: ProofScope; refresh?: number; cardId?: string;
  teamRuleRevision?: number | null;
  renderActions?: (item: DesignProof) => ReactNode;
  onRemoved?: (runId: string) => void;
  onOpenCard?: (id: string) => void | Promise<void>; onQa?: (id: string) => void;
}) {
  const t = useDesignToolText();
  const preview = previewLabels(useUiLanguage());
  const [proofs, setProofs] = useState<DesignProof[]>([]);
  const [loaded, setLoaded] = useState(false);
  const [expanded, setExpanded] = useState<string | null>(null);
  const [error, setError] = useState<DesignToolPhrase | ''>('');
  const [removeError, setRemoveError] = useState<DesignToolPhrase | ''>('');
  const [localRuleRevision, setLocalRuleRevision] = useState<number | null>();
  const [deletions, setDeletions] = useState(0);
  async function remove(item: DesignProof) {
    if (!window.confirm(t('Lokale Aufnahme zu „{0}“ löschen?', item.cardTitle) +
      (team ? ` ${t('Eine Freigabe auf dem Teamserver bleibt bestehen.')}` : ''))) return;
    try {
      await window.studio.removeLocalProof({ projectId, runId: item.sessionId, team });
      onRemoved?.(item.sessionId);
      setProofs(current => current.filter(proof => proof.sessionId !== item.sessionId));
      setDeletions(count => count + 1);
      setRemoveError('');
    } catch { setRemoveError('Lokale Aufnahme konnte nicht gelöscht werden. Bitte prüfe den Projektzugriff.'); }
  }
  useEffect(() => {
    let current = true;
    let version = 0;
    const load = () => {
      const request = ++version;
      const result = team ? window.studio.teamDesignProofs?.(team) : window.studio.designProofs?.(projectId);
      if (!result && team) setError('Kartenaufnahmen konnten nicht geladen werden.');
      void result?.then(items => {
        if (!current || request !== version) return;
        setProofs(cardId === undefined ? items : items.filter(item => item.cardId === cardId));
        setLoaded(true); setError(''); setLocalRuleRevision(undefined);
        if (!team && items.length) {
          void window.studio.designGuide?.(projectId).then(guide => {
            if (current && request === version && guide.projectId === projectId)
              setLocalRuleRevision(guide.approved?.workspaceId === guide.workspaceId ? guide.approved.revision : null);
          }).catch(() => { /* Keep dated evidence visible without claiming a rule comparison. */ });
        }
      }).catch(() => {
        if (current && request === version) { setProofs([]); setError('Kartenaufnahmen konnten nicht geladen werden.'); }
      });
    };
    load();
    const unsubscribe = team ? window.studio.onTeamMemberWorkerEvent?.(event => {
      if (event.projectId === projectId && event.workspaceId === team.workspaceId &&
        event.actorId === team.expectedMemberId && event.type === 'state') load();
    }) : window.studio.onSessionEvent?.(event => {
      if (event.type === 'state' && event.state === 'exited') load();
    });
    return () => { current = false; unsubscribe?.(); };
  }, [projectId, team?.workspaceId, team?.expectedMemberId, refresh, deletions, cardId]);
  if (error) return <p className="inline-error" role="alert">{cardId ? preview('proofAccess') : t(error)}</p>;
  if (!proofs.length) return team ? <p className="design-proof-status" role="status">{loaded
    ? cardId ? preview('noLocalProofs') : t('Auf diesem Gerät liegen noch keine Aufnahmen aus deinen Kartenläufen vor.')
    : preview('loadingCaptures')}</p> : null;
  const images = proofs.filter(item => item.image);
  // The store returns newest insertions first, including ties in the capture time. Compare only the same card.
  const latest = new Map<string, DesignProof>();
  for (const proof of proofs) if (!latest.has(proof.cardId)) latest.set(proof.cardId, proof);
  const gaps = [...latest.values()].filter(item => !item.image);
  const ruleRevision = team ? teamRuleRevision : localRuleRevision;
  function details(item: DesignProof) {
    const rule = ruleRevision === null ? ` · ${t('keine aktive Regelfreigabe')}`
      : ruleRevision !== undefined && ruleRevision !== item.revision ? ` · ${t('inzwischen freigegeben v{0}', ruleRevision)}` : '';
    return `${t.date(item.capturedAt)} · ${t('Regeln v{0}', item.revision)}${rule}`;
  }
  return <section className="design-proofs" aria-label={t('Aufnahmen aus Kartenläufen')}>
    <h3>{team ? t('Deine Aufnahmen auf diesem Gerät') : t('Aufnahmen aus Kartenläufen')}</h3>
    <p>{t('Bis zu acht Aufnahmen bleiben auf diesem Gerät. Jedes Bild zeigt einen einzelnen Lauf. Der aktuelle Kartenstand kann abweichen.')}</p>
    {removeError && <p role="alert">{t(removeError)}</p>}
    {gaps.length > 0 && <div className="design-proof-gaps" role="status">
      <strong>{t('Zuletzt erfasste Läufe ohne Bild')}</strong>
      {gaps.map(item => <div key={item.sessionId} className="design-proof-missing">
        <div><ProofCard cardId={item.cardId} title={item.cardTitle} onOpenCard={team ? onOpenCard : undefined} />
          <p>{item.source === 'storage' ? t('Bildspeicher voll. Lösche alte Aufnahmen, um Platz zu schaffen.') :
            t('Kein Screenshot eingegangen.')} {details(item)}</p>
        </div>
        {onQa && <button className="text-button" type="button" onClick={() => onQa(item.cardId)}>{t('Browser-QA öffnen')}</button>}
      </div>)}
      <p>{t('Bei sichtbaren Änderungen in nativen Apps muss der Agent selbst eine Aufnahme liefern.')}</p>
    </div>}
    {images.length > 0 && <div className="design-proof-list">{images.map(item => {
      const recent = latest.get(item.cardId)!;
      const earlier = recent.sessionId !== item.sessionId;
      const label = earlier ? (recent.image ? t('Früherer Lauf') : `${t('Früherer Lauf')} · ${t('späterer Lauf ohne Bild')}`)
        : ruleRevision != null && ruleRevision !== item.revision ? t('Frühere Regelversion') : '';
      return <figure key={item.sessionId} className={expanded === item.sessionId ? 'expanded' : undefined}>
        <button type="button" className="design-proof-expand" aria-expanded={expanded === item.sessionId}
          aria-label={t(expanded === item.sessionId ? 'Aufnahme „{0}“ verkleinern' : 'Aufnahme „{0}“ vergrößern', item.cardTitle) + (label ? ' · ' + label : '')}
          onClick={() => setExpanded(expanded === item.sessionId ? null : item.sessionId)}>
          <img src={item.image!} alt={t('Aufnahme zur Karte {0}', item.cardTitle)} />
        </button>
        <figcaption><ProofCard cardId={item.cardId} title={item.cardTitle} onOpenCard={onOpenCard} />
          {label && <strong>{label}</strong>}
          <span>{item.source === 'browser' ? t('Agentenbrowser') : t('Vom Agenten geliefert')} · {details(item)}</span>
          {renderActions?.(item)}
          <button type="button" className="text-button" onClick={() => void remove(item)}>{t('Lokal löschen')}</button>
        </figcaption>
      </figure>;
    })}</div>}
  </section>;
}
