import { useEffect, useReducer, useRef, useState, type ReactNode } from 'react';
import { ChevronRight } from 'lucide-react';
import type { CardQuestion } from '../../shared/card-questions';
import { optionalStartParts, ruleVersions, startPartIds, type CardStartRequest, type MissingPredecessorCode, type OptionalStartPart, type StartPackagePreview, type StartPartChoice, type StartPartInfo } from '../../shared/start-package';
import { languageLocale } from '../language';
import { startPreviewText, useStartPreviewText } from './card-start-language';
import './card-start-preview.css';

const isOptional = (id: string): id is OptionalStartPart => (optionalStartParts as readonly string[]).includes(id);
const nothing: OptionalStartPart[] = [];
const allThere: MissingPredecessorCode[] = [];
const PAUSE = 400, LONGEST_PAUSE = 1_500;
const lacksRules = ({ left }: StartPackagePreview) => left.some(part => part.id === 'rules' || part.id === 'design' || part.id === 'repository');
const stops = (preview: StartPackagePreview) => lacksRules(preview) || preview.surplus > 0 || !!preview.memberCodeBlocked;
/** The start with the rules and the task this preview showed. Both are compared once more before the agent begins. */
const approve = <Request,>(start: Request, preview: StartPackagePreview): Request => ({ ...start,
  ...(preview.parts.some(part => part.version) && { expectedRules: ruleVersions(preview.parts) }),
  ...(preview.memberTask && { expectedMemberTask: preview.memberTask }) });

/** Where a preview comes from. Cards of this device are the default. */
interface PreviewSource<Request> {
  read: ((request: Request) => Promise<StartPackagePreview | null>) | undefined;
  message: (error: unknown) => string;
}

interface PreviewContext {
  revision: string;
  /** Answers refresh the text within a start the person already confirmed. */
  questions?: readonly CardQuestion[];
}

/** Shows what a start would hand over. Without a request, or where nobody can tell yet, it stays away. */
export function useStartPreview<Request extends { cardId: string; leaveOut?: StartPartChoice[] } = CardStartRequest>(request: Request | null, { revision, questions }: PreviewContext, disabled: boolean,
  source?: PreviewSource<Request>): {
  /** Exactly what the preview was asked for, to start with. */
  request: Request | null; blocked: boolean; /** This version of the card is still being read. A start pressed before it changed may go on, with what the person saw. */ reading?: true; memberCodeBlocked?: true; memberApartTask?: string; reset: () => void; view: ReactNode;
  /** Code of earlier cards this start would not find, as long as nobody decided about it. */
  missing: readonly MissingPredecessorCode[]; checking: boolean; refresh: () => void;
  /** Only the comparison for this exact, freshly stamped start. */
  replay?: StartPackagePreview['replay'];
  /** The normal agent prompt must stay hidden on local comparisons. */
  hasPackage?: true;
} {
  const t = useStartPreviewText();
  const [choice, setChoice] = useState<{ cardId: string; leaveOut: OptionalStartPart[] } | null>(null);
  const [again, readAgain] = useReducer((count: number) => count + 1, 0);
  const [answer, setAnswer] = useState<{ asked: string; revision: string; again: number } & ({ preview: StartPackagePreview | null } | { error: unknown }) | null>(null);
  const leaveOut = choice && choice.cardId === request?.cardId ? choice.leaveOut : nothing;
  const all = [...(request?.leaveOut ?? []), ...leaveOut];
  const start = request && all.length ? { ...request, leaveOut: all } : request;
  const read = source ? source.read : typeof window !== 'undefined' && typeof window.studio?.previewCardStart === 'function'
    ? (input: Request) => window.studio.previewCardStart(input as unknown as CardStartRequest) : undefined;
  const asked = start && read ? JSON.stringify(start) : '';
  const questionText = JSON.stringify(questions);
  const written = (request as Partial<CardStartRequest> | null)?.prompt, last = useRef({ written, took: 0 });

  useEffect(() => {
    // A folded form can be reopened after changes in other checkouts.
    if (!asked || !read) { setAnswer(null); return; }
    const writing = written !== last.current.written, soonest = performance.now() + PAUSE;
    last.current.written = written;
    let active = true;
    const ask = () => {
      stop();
      const began = performance.now();
      read(JSON.parse(asked) as Request)
        .then((preview) => { if (active) setAnswer({ asked, revision, again, preview }); }, (error: unknown) => { if (active) setAnswer({ asked, revision, again, error }); })
        .finally(() => { last.current.took = performance.now() - began; });
    };
    // Reading the code of earlier cards holds up the whole app. The longer it takes, the longer it waits for the end of a sentence.
    let timer = window.setTimeout(ask, writing ? Math.min(LONGEST_PAUSE, Math.max(PAUSE, 3 * last.current.took)) : PAUSE);
    // Once the mouse moves or another field has the focus, the writing is over, and the start button waits for this answer.
    const hurry = () => { window.clearTimeout(timer); timer = window.setTimeout(ask, Math.max(0, soonest - performance.now())); };
    const signs = writing ? ['pointermove', 'focusin'] as const : [];
    const stop = () => { window.clearTimeout(timer); for (const sign of signs) window.removeEventListener(sign, hurry); };
    for (const sign of signs) window.addEventListener(sign, hurry);
    return () => { active = false; stop(); };
  }, [asked, revision, questionText, again]);

  // Keep the summary while typing, but never offer an earlier revision of the card or its prerequisites.
  const cardId = request?.cardId, latest = asked && answer && (JSON.parse(answer.asked) as Request).cardId === cardId ? answer : null;
  const known = latest?.revision === revision ? latest : null;
  const missing = known && 'preview' in known ? known.preview?.missingCode.filter(({ accepted }) => !accepted) ?? allThere : allThere;
  const waiting = missing.length > 0;
  // A commit or a merge outside of this window can settle the question.
  useEffect(() => {
    if (!waiting) return;
    window.addEventListener('focus', readAgain);
    return () => window.removeEventListener('focus', readAgain);
  }, [waiting]);
  const checking = !!known && known.again !== again;
  const shared = { request: start, blocked: false, reset: () => setChoice(null), missing, checking, refresh: readAgain };
  if (!asked) return { ...shared, view: null };
  if (!known) {
    const seen = latest?.asked === asked && 'preview' in latest ? latest.preview : null;
    return { ...shared, ...(start && seen && !stops(seen) && { request: approve(start, seen), reading: true as const }), blocked: true,
      view: <p className="card-start-preview field-help" role="status">{t('Vorschau wird gelesen…')}</p> };
  }
  if ('error' in known) return { ...shared, blocked: true, view: <div className="card-start-preview inline-error" role="alert">
    {source ? source.message(known.error) : t.message(known.error)}
    {!source && <button className="secondary-button" type="button" disabled={disabled}
      aria-disabled={checking} onClick={() => { if (!checking) readAgain(); }}>
      {t(checking ? 'Prüfung läuft …' : 'Erneut prüfen')}</button>}
  </div> };
  if (!known.preview) return { ...shared, blocked: known.asked !== asked, view: null };

  const { preview } = known;
  const approved = start && known.asked === asked ? approve(start, preview) : start;
  // Explain this omission even with the details closed. A checkbox cannot grant access to the folder.
  const left = preview.left.filter(part => part.id !== 'pictures' || part.reason !== 'folder');
  const picturesSkipped = left.length !== preview.left.length;
  const amount = (count: number) => count.toLocaleString(languageLocale(t.language));
  // A part that stays behind keeps its place, so it can be taken along again.
  const rows: StartPartInfo[] = startPartIds.flatMap((id) => preview.parts.find((part) => part.id === id)
    ?? (left.some((part) => part.id === id) ? { id, characters: 0 } : []));
  const accepted = preview.missingCode.filter((item) => item.accepted).map(({ title }) => t('„{0}“', title));
  const toggle = (id: OptionalStartPart, take: boolean) =>
    setChoice({ cardId: cardId!, leaveOut: take ? leaveOut.filter((item) => item !== id) : [...leaveOut, id] });
  return { ...shared, request: approved, hasPackage: true,
    ...(known.asked === asked && !checking && preview.replay && { replay: preview.replay }),
    memberApartTask: preview.memberApartTask, ...(preview.memberCodeBlocked && { memberCodeBlocked: true as const }),
    blocked: known.asked !== asked || (waiting && checking) || stops(preview), view: <div className="card-start-preview">
    <details onToggle={(event) => { if (event.currentTarget.open) readAgain(); }}>
      <summary><ChevronRight size={14} aria-hidden="true" /><span role="status">
        {t('Der Agent bekommt: {0} · {1} Zeichen', startPreviewText.short(t.language, preview.parts), amount(preview.characters))}</span></summary>
      <ul>{rows.map((part) => {
        const away = left.find((item) => item.id === part.id);
        const name = startPreviewText.row(t.language, part);
        return <li key={part.id}>
          {isOptional(part.id) && (away?.reason ?? 'chosen') !== 'sensitive'
            ? <label><input type="checkbox" checked={!leaveOut.includes(part.id)} disabled={disabled}
              onChange={(event) => toggle(part.id as OptionalStartPart, event.currentTarget.checked)} />{name}</label>
            : <span>{name}</span>}
          <small>{[part.characters ? t('{0} Zeichen', amount(part.characters)) : '', away ? startPreviewText.left(t.language, away) : ''].filter(Boolean).join(' · ')}</small>
        </li>;
      })}</ul>
      <strong id="card-start-text">{t('Genauer Text')}</strong>
      <pre tabIndex={0} role="region" aria-labelledby="card-start-text">{preview.text}</pre>
    </details>
    {picturesSkipped && <p className="field-help" role="status">{t('Bilder ausgelassen. In diesem Ordner liegen auch andere Dateien.')}</p>}
    {accepted.length > 0 && <p className="field-help">{t('Der Code von {0} fehlt weiterhin. Du hast den Start ohne ihn bestätigt.', new Intl.ListFormat(languageLocale(t.language)).format(accepted))}</p>}
    {!source && !preview.parts.some((part) => part.id === 'criteria') && <p className="field-help">{t(preview.settles ? 'Auf der Karte steht noch nicht, wann sie fertig ist. Der Agent nimmt sich selbst Punkte vor und zeigt sie dir am Ende.' : 'Die Karte hat noch keine Abnahmekriterien. Damit weiß der Agent genauer, wann er fertig ist.')}</p>}
    {preview.parts.some((part) => part.id === 'report') && <p className="field-help">{t('Am Ende schreibt der Agent eine kurze Übergabe für den Teamserver. Lesen können sie Mitglieder, die hier Agenten starten dürfen.')}</p>}
    {preview.attachments > 0 && <p className="field-help">{t('{0} {0|Anhang geht|Anhänge gehen} nicht mit. Lege Dateien, die der Agent lesen soll, im Projekt ab und verknüpfe sie hier.', preview.attachments)}</p>}
    {lacksRules(preview) && <p className="inline-error" role="alert">{t.message('Die Projektregeln sind unvollständig. Lade den Auftrag mit allen geltenden Regeln neu.')}</p>}
    {preview.surplus > 0 && <p className="inline-error" role="alert">
      {t('Der Startauftrag ist um {0} Zeichen zu lang. Kürze Beschreibung, eigenen Auftrag, Kriterien oder ausgewähltes Wissen.', amount(preview.surplus))}</p>}
  </div> };
}
