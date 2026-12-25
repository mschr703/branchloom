import { useEffect, useLayoutEffect, useRef, useState, type CSSProperties, type DragEvent, type ReactNode } from 'react';
import { Check, ImagePlus, Palette, Plus, Undo2, X } from 'lucide-react';
import type { AgentPreset } from '../../shared/types';
import { sameStyle, saysSomething, STYLE_COLOUR_NAME, STYLE_COLOURS, STYLE_EXAMPLE_LIKE, STYLE_EXAMPLE_NAME, STYLE_EXAMPLES, STYLE_PICTURES, STYLE_SUMMARY, STYLE_TEXT,
  type StyleCard, type StyleColour, type StylePicture, type StyleScope } from '../../shared/project-style';
import { stylePhrases } from '../project-style-language';
import { NO_PICTURE, readStylePicture } from '../style-pictures';
import { usePictureUrl } from '../use-feedback-round';
import { useProjectStyle } from '../use-project-style';
import { ConversationAgentSetup } from './ConversationAgentSetup';
import type { AgentOffer } from './IdeaAgentSetup';
import './idea-composer.css';
import './project-style.css';

type Text = ReturnType<typeof stylePhrases.useText>;
interface Props { scope: StyleScope; open: boolean; onOpen(): void; onClose(): void; onOpenAgents?: () => void }

export const StyleSwatches = ({ colours }: { colours: StyleColour[] }) => colours.length ? <span className="style-swatches" aria-hidden>{colours.map(({ hex }, index) => <i key={index} style={{ background: hex }} />)}</span> : null;
const shortOf = ({ summary, shapes, detail, avoid }: StyleCard) => summary || shapes || detail || avoid;
/** Pictures of the browser or the desktop. Text and cards that are dragged around belong to somebody else. */
const bringsPicture = (event: DragEvent) => event.dataTransfer.types.some(type => type === 'Files' || type === 'text/uri-list');

/** The look of the project at the top of the Design tab: one slim line, and behind it pictures, examples and the card. */
export function ProjectStyle(props: Props) { return <Style key={JSON.stringify(props.scope)} {...props} />; }

function Style({ scope, open, onOpen, onClose, onOpenAgents }: Props) {
  const t = stylePhrases.useText(), style = useProjectStyle(scope), { view, card, error, run } = style;
  const [over, setOver] = useState(false), strip = useRef<HTMLButtonElement>(null), section = useRef<HTMLElement>(null), wasOpen = useRef(open);
  useLayoutEffect(() => {
    if (wasOpen.current === open || !view) return;
    wasOpen.current = open;
    (open ? section : strip).current?.focus({ preventScroll: true });
  }, [open, view]);

  const add = async (files: Iterable<File>) => {
    const found = [...files];
    if (!found.length) { await run(() => Promise.reject(new Error(NO_PICTURE))); return; }
    for (const file of found) if (!await run(async () => ({ action: 'addPicture', ...await readStylePicture(file) }))) return;
  };
  const mine = Boolean(view?.desk), locked = !mine || style.asking;
  const drop = locked ? {} : {
    onDragOver: (event: DragEvent) => { if (bringsPicture(event)) { event.preventDefault(); event.dataTransfer.dropEffect = 'copy'; setOver(true); } },
    onDragLeave: (event: DragEvent) => { if (!event.currentTarget.contains(event.relatedTarget as Node)) setOver(false); },
    onDrop: (event: DragEvent) => { event.preventDefault(); setOver(false); if (!open) onOpen(); void add(event.dataTransfer.files); },
  };
  useEffect(() => {
    if (!open || locked) return;
    const paste = (event: ClipboardEvent) => { const files = event.clipboardData?.files; if (files?.length) { event.preventDefault(); void add(files); } };
    document.addEventListener('paste', paste);
    return () => document.removeEventListener('paste', paste);
  }, [open, locked]);

  if (!view) return error && open ? <p role="alert" className="inline-error">{t.message(error)}</p> : null;
  if (open) return <section ref={section} className="project-style" aria-label={t('Stil fürs Projekt')} tabIndex={-1} data-over={over || undefined} {...drop}>
    <header><h2>{t('Stil fürs Projekt')}</h2>
      <button type="button" className="icon-button" aria-label={t('Schließen')} title={t('Schließen')} onClick={onClose}><X size={18} aria-hidden /></button></header>
    {error !== undefined && <p role="alert" className="inline-error">{t.message(error)}</p>}
    {mine ? <Desk {...{ scope, style, t, add, onOpenAgents }} /> : view.approved ? <ReadCard card={view.approved} t={t} /> : null}
  </section>;

  const drafted = mine && saysSomething(card), shown = view.approved ?? (drafted ? card : null);
  if (!shown && !mine) return null;
  const invitation = t(over ? 'Zum Hinzufügen loslassen' : 'Zieh Bilder hierher oder nenne ein Vorbild');
  const words = style.asking ? t('Der Design-Agent schreibt die Stilkarte.') : shown && !over ? shortOf(shown) : invitation;
  return <button ref={strip} type="button" className="project-style-strip" data-empty={!shown || undefined} data-over={over || undefined} {...drop}
    aria-label={[t('Stil fürs Projekt'), !view.approved && drafted && t('Entwurf'), words].filter(Boolean).join(' · ')} onClick={onOpen}>
    {shown ? <StyleSwatches colours={shown.colours} /> : <Palette size={17} aria-hidden />}
    <strong>{t('Stil fürs Projekt')}</strong>
    {!view.approved && drafted && <em>{t('Entwurf')}</em>}
    <span className="project-style-words">{words}</span>
    {shown && <span className="project-style-more">{t(mine ? 'Ändern' : 'Ansehen')}</span>}
  </button>;
}

function ReadCard({ card, t }: { card: StyleCard; t: Text }) {
  const rows = ([['Formen', card.shapes], ['Details', card.detail], ['Passt nicht', card.avoid]] as const).filter(([, words]) => words);
  return <article className="style-card" aria-label={t('Stilkarte')}>
    {card.colours.length > 0 && <ul className="style-colours">{card.colours.map(({ hex, name }, index) => <li key={index} className="style-colour"><span className="style-colour-field" style={{ background: hex }} /><small>{name || hex}</small></li>)}</ul>}
    <div className="style-words">{card.summary && <p className="style-summary">{card.summary}</p>}
      <dl>{rows.map(([name, words]) => <div key={name}><dt>{t(name)}</dt><dd>{words}</dd></div>)}
        {card.examples.length > 0 && <div><dt>{t('Vorbilder')}</dt><dd>{card.examples.map(({ name, like }) => like ? `${name} (${like})` : name).join(', ')}</dd></div>}</dl></div>
  </article>;
}

function Desk({ scope, style, t, add, onOpenAgents }: { scope: StyleScope; style: ReturnType<typeof useProjectStyle>; t: Text; add(files: Iterable<File>): Promise<void>; onOpenAgents?: () => void }) {
  const { card, edit, run, asking, busy } = style, view = style.view!, desk = view.desk!, { approved } = view;
  const same = Boolean(approved && sameStyle(card, approved)), says = saysSomething(card), full = card.colours.length >= STYLE_COLOURS;
  const rows = card.examples.length < STYLE_EXAMPLES && card.examples.at(-1)?.name !== '' ? [...card.examples, { name: '', like: '' }] : card.examples;
  const example = (index: number, change: Partial<StyleCard['examples'][number]>) => edit({ examples: rows.map((row, at) => at === index ? { ...row, ...change } : row) });
  const colours = (change: (list: StyleColour[]) => StyleColour[]) => edit({ colours: change(card.colours) });
  const state = same ? 'Gilt für das Projekt' : approved ? 'Noch nicht übernommen' : says ? 'Entwurf' : null;
  const words = (key: 'shapes' | 'detail' | 'avoid', name: 'Formen' | 'Details' | 'Passt nicht', hint: Parameters<Text>[0]) => <label><span>{t(name)}</span>
    <textarea rows={2} maxLength={STYLE_TEXT} value={card[key]} disabled={asking} placeholder={t(hint)} onChange={event => edit({ [key]: event.target.value })} /></label>;

  return <div className="project-style-desk">
    <div className="style-source">
      <section aria-label={t('Bilder')}><h3>{t('Bilder')}</h3>
        <div className="style-pictures">
          {desk.pictures.map((picture, index) => <Picture key={picture.id} {...{ scope, picture, t }} number={index + 1} locked={asking || busy} full={full || asking}
            onColour={hex => colours(list => [...list, { hex, name: '' }])} onRemove={() => void run({ action: 'removePicture', pictureId: picture.id })} />)}
          {desk.pictures.length < STYLE_PICTURES && <label className="style-add" title={t('Bild hinzufügen')}>
            <input type="file" accept="image/*" multiple disabled={asking || busy} aria-label={t('Bild hinzufügen')} onChange={event => { const files = [...event.target.files ?? []]; event.target.value = ''; if (files.length) void add(files); }} />
            <ImagePlus size={20} aria-hidden />{!desk.pictures.length && <span>{t('Bilder hineinziehen, einfügen oder auswählen')}</span>}</label>}
        </div>
        <p className="style-note">{t('Bleiben auf diesem Computer. Nur der Design-Agent sieht sie.')}</p>
      </section>
      <section aria-label={t('Vorbilder')}><h3>{t('Vorbilder')}</h3>
        <ul className="style-examples">{rows.map(({ name, like }, index) => <li key={index}>
          <input aria-label={t('Vorbild {0}', index + 1)} placeholder={t('Spiel, App oder Film')} maxLength={STYLE_EXAMPLE_NAME} value={name} disabled={asking} onChange={event => example(index, { name: event.target.value })} />
          <input aria-label={t('Was gefällt dir daran? {0}', index + 1)} placeholder={t('Was gefällt dir daran?')} maxLength={STYLE_EXAMPLE_LIKE} value={like} disabled={asking || !name.trim()} onChange={event => example(index, { like: event.target.value })} />
        </li>)}</ul>
        {desk.unknown.map(name => <p key={name} className="style-note" role="status">{t('„{0}“ kennt der Design-Agent nicht. Schreib dazu, was dir gefällt, oder zieh ein Bild davon hinein.', name)}</p>)}
      </section>
      <Ask {...{ scope, style, t, onOpenAgents }} again={Boolean(card.summary)} ready={says || desk.pictures.length > 0 || card.examples.some(({ name }) => name.trim())} />
    </div>
    <article className="style-card" aria-label={t('Stilkarte')} aria-busy={asking} data-asking={asking || undefined} data-fresh={desk.undo || undefined}>
      <ul className="style-colours">
        {card.colours.map(({ hex, name }, index) => <li key={index} className="style-colour" style={{ '--at': index } as CSSProperties}>
          <span className="style-colour-field" style={{ background: hex }}>
            <input type="color" value={hex} disabled={asking} aria-label={t('Farbe {0}', index + 1)} title={hex} onChange={event => colours(list => list.map((colour, at) => at === index ? { ...colour, hex: event.target.value } : colour))} />
            {!asking && <button type="button" aria-label={t('Farbe {0} entfernen', index + 1)} title={t('Farbe {0} entfernen', index + 1)} onClick={() => colours(list => list.filter((_, at) => at !== index))}><X size={12} aria-hidden /></button>}
          </span>
          <input value={name} maxLength={STYLE_COLOUR_NAME} disabled={asking} placeholder={t('Wofür')} title={name} aria-label={t('Name der Farbe {0}', index + 1)} onChange={event => colours(list => list.map((colour, at) => at === index ? { ...colour, name: event.target.value } : colour))} />
        </li>)}
        {!full && <li className="style-colour style-colour-new"><button type="button" className="style-colour-field" disabled={asking} aria-label={t('Farbe hinzufügen')} title={t('Farbe hinzufügen')}
          onClick={() => colours(list => [...list, { hex: '#8a8f98', name: '' }])}><Plus size={18} aria-hidden /></button></li>}
      </ul>
      <div className="style-words">
        <label className="style-summary"><span>{t('Kurz gesagt')}</span>
          <textarea rows={2} maxLength={STYLE_SUMMARY} value={card.summary} disabled={asking} placeholder={t('So soll es wirken, in einem Satz')} onChange={event => edit({ summary: event.target.value })} /></label>
        {words('shapes', 'Formen', 'Rund oder kantig, dick oder fein')}
        {words('detail', 'Details', 'Wie viel davon, welches Material, welches Licht')}
        {words('avoid', 'Passt nicht', 'Was es hier nicht geben soll')}
      </div>
      {desk.undo && !asking && <div className="style-proposal"><span>{desk.usage && t('Vorschlag von {0}', desk.usage.name)}</span>
        <button type="button" className="text-button" disabled={busy} onClick={() => void run({ action: 'undo' })}><Undo2 size={15} aria-hidden />{t('Vorschlag zurücknehmen')}</button></div>}
      <footer>
        {state && <p className="style-state" role="status" data-same={same || undefined}>{same && <Check size={16} aria-hidden />}<strong>{t(state)}</strong>{same && <span>{t('Jeder Agent, der etwas Sichtbares baut, bekommt diese Karte mit.')}</span>}</p>}
        {view.unsupported ? <p className="style-note">{t('Der Teamserver kennt den Stil noch nicht. Bis zu seinem nächsten Update bleibt die Karte hier als Entwurf.')}</p>
          : view.waiting ? <p className="style-note">{t('Das Projekt ist jetzt in einem Team. Bestätige den Stil dafür noch einmal.')}</p>
            : view.workspaceId && says && !same && <p className="style-note">{t('Gilt dann für alle im Team.')}</p>}
        <div className="style-decide">
          {!same && <button type="button" className={card.summary ? 'primary-button' : 'secondary-button'} disabled={!says || asking || busy || view.unsupported} onClick={() => void run(async () => ({ action: 'use', expectedRevision: view.revision, card: style.latest() }))}>{t('Für das Projekt verwenden')}</button>}
          {approved && !same && <button type="button" className="text-button" disabled={asking || busy} onClick={() => {
            const { revision: _, ...chosen } = approved;
            if (window.confirm(t('Änderungen an der Stilkarte verwerfen?'))) edit(chosen);
          }}>{t('Änderungen verwerfen')}</button>}
          {approved && same && <button type="button" className="text-button" disabled={asking || busy} onClick={() => void run({ action: 'stop', expectedRevision: view.revision })}>{t('Nicht mehr verwenden')}</button>}
        </div>
      </footer>
    </article>
  </div>;
}

function Picture({ scope, picture, number, t, locked, full, onColour, onRemove }: { scope: StyleScope; picture: StylePicture; number: number; t: Text; locked: boolean; full: boolean; onColour(hex: string): void; onRemove(): void }) {
  const url = usePictureUrl(picture.id, () => window.studio.stylePicture({ ...scope, pictureId: picture.id }));
  return <figure className="style-picture">
    {url ? <img src={url} alt={t('Bild {0}', number)} decoding="async" /> : <span />}
    <button type="button" className="style-picture-remove" disabled={locked} aria-label={t('Bild {0} entfernen', number)} title={t('Bild {0} entfernen', number)} onClick={onRemove}><X size={13} aria-hidden /></button>
    <figcaption>{picture.colours.map(hex => <button key={hex} type="button" style={{ background: hex }} disabled={full} aria-label={t('Farbe {0} aus Bild {1} übernehmen', hex, number)} title={t('Farbe {0} aus Bild {1} übernehmen', hex, number)} onClick={() => onColour(hex)} />)}</figcaption>
  </figure>;
}

/** The agent that answers, and the button that asks it. An agent that is only offered is saved with the first question. */
function Ask({ scope, style, t, again, ready, onOpenAgents }: { scope: StyleScope; style: ReturnType<typeof useProjectStyle>; t: Text; again: boolean; ready: boolean; onOpenAgents?: () => void }) {
  const [agents, setAgents] = useState<AgentPreset[]>([]), [chosen, setChosen] = useState(false), [offer, setOffer] = useState<AgentOffer<unknown> | null>();
  const { run, busy, asking } = style, view = style.view!, paused = view.paused, failure = view.desk?.failure;
  useEffect(() => {
    let live = true;
    void window.studio.agents().then(found => { if (live) setAgents(found); }, () => {});
    return () => { live = false; };
  }, []);
  let note: ReactNode = null;
  if (asking) note = <p className="style-asking" role="status"><i aria-hidden />{t('Der Design-Agent schreibt die Stilkarte.')}</p>;
  else if (failure) note = <p className="inline-error" role="alert">{t.message(failure)}</p>;
  else if (paused) note = <p className="style-note">{t('Das Projekt ist angehalten. Der Design-Agent startet erst wieder, wenn es weitergeht.')}</p>;
  return <div className="style-ask">
    {note}
    <div>{asking ? <button type="button" className="secondary-button" onClick={() => void run({ action: 'cancel' })}>{t('Abbrechen')}</button>
      : <button type="button" className={again ? 'secondary-button' : 'primary-button'} disabled={!ready || busy || paused || !chosen && !offer}
        onClick={() => void run(async () => { if (!chosen) await offer!.take(); return { action: 'propose', language: t.language }; })}>{t(again ? 'Neu vorschlagen' : 'Stilkarte vorschlagen')}</button>}
      <ConversationAgentSetup scope={{ projectId: scope.projectId, role: 'design', ...(scope.team && { team: scope.team }) }} agents={agents} popup disabled={busy || asking} onReadyChange={setChosen} onOffer={setOffer} onOpenAgents={onOpenAgents} />
    </div>
  </div>;
}
