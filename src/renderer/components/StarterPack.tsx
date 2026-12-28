import { useCallback, useEffect, useId, useState, type ReactNode } from 'react';
import { AppWindow, Check, Gamepad2, Globe, PackageOpen, Shapes, X, type LucideIcon } from 'lucide-react';
import { columnNameKey } from '../../shared/column-plan';
import type { RoleScope } from '../../shared/custom-roles';
import { isTodoColumn } from '../../shared/queue-route';
import type { ProjectStudio } from '../../shared/roblox-studio';
import { chosenCards, STARTER_KINDS, STARTER_RULE, STARTER_TITLE, type StarterCards, type StarterKind } from '../../shared/starter-pack';
import { languageLocale } from '../language';
import { freshDraft, keepDraft, readDraft, type StarterDraft } from '../starter-draft';
import { starterPhrases, type StarterPhrase, type StarterText } from '../starter-pack-language';
import { readStarterPlace, type StarterPlace } from '../starter-place';
import { columnPurposes, starterTemplates } from '../starter-templates';
import { canSelectStudioGame, studioCopy } from '../studio-copy';
import type { SharedExtensions } from '../team-extensions';
import { scopeKey } from '../use-feedback-round';
import { useModalDialog } from '../use-modal-dialog';
import { sharedSkillEntry, sharedSkillItem, useSkillPreviews, useSkillShelf } from '../use-skill-shelf';
import { extensionCopy, extensionFailures } from './extension-copy';
import { licenseName } from './SkillReview';
import { skillLibraryCopy } from './skill-library-copy';
import { taskText } from './idea-task-language';
import { RobloxSetup } from './RobloxSetup';
import { ProjectGitSetup } from './ProjectGitSetup';
import './starter-pack.css';

interface Props {
  onPlanWithManager?: (text: string) => boolean;
  onStudio?: () => boolean;
  scope: RoleScope;
  shared: SharedExtensions | undefined;
  open: boolean;
  onOpen: (open: boolean) => void;
  /** Something of it is there now. Without a message a part is still missing, and the window stays. */ onChanged: (message?: string) => void;
  onExtensions: () => void;
}

const kinds: Record<StarterKind, { icon: LucideIcon; name: StarterPhrase; text: StarterPhrase }> = {
  website: { icon: Globe, name: 'Webseite', text: 'Seiten für den Browser' },
  app: { icon: AppWindow, name: 'App oder Programm', text: 'Für Computer, Handy oder Server' },
  roblox: { icon: Gamepad2, name: 'Roblox-Spiel', text: 'Ein Spiel in Roblox Studio' },
  other: { icon: Shapes, name: 'Etwas anderes', text: 'Zum Beispiel Texte, Daten oder ein Plan' },
};
/** More rows than this start folded. */
const SHOWN_SKILLS = 7;
const available = () => typeof window.studio?.starterCards === 'function';
const fold = (title: string) => title.trim().toLocaleLowerCase();

/** In the menu of a board, and in its first column as long as the board is empty. */
export function StarterPackButton({ onOpen, menu }: { onOpen: () => void; menu?: boolean }) {
  const t = starterPhrases.useText();
  return available() ? <button type="button" className={menu ? 'secondary-button' : 'secondary-button small starter-offer'} aria-haspopup="dialog" onClick={event => {
    if (menu) event.currentTarget.closest('details')!.open = false;
    onOpen();
  }}><PackageOpen size={16} aria-hidden />{menu ? t('Startpaket') : t('Startpaket ansehen')}</button> : null;
}

export function StarterPack({ open, ...props }: Props) {
  const { scope, onOpen } = props;
  useEffect(() => {
    if (!scope.team || !available()) return;
    let live = true;
    // The app ended while cards were on their way to the team. Only this person knows whether the rest should follow.
    window.studio.starterCards({ ...scope, action: 'read' }).then(({ cards }) => { if (live && cards.length) onOpen(true); }, () => { /* The window says what is wrong once somebody opens it. */ });
    return () => { live = false; };
  }, [scopeKey(scope)]);
  return open && available() ? <StarterDialog {...props} /> : null;
}

type Part = 'cards' | 'rules' | 'settings' | 'skills';
interface Entry { id: string; there: boolean; on: boolean }
interface Setting extends Entry { label: string; hint?: ReactNode; run: () => Promise<unknown> }

function StarterDialog({ scope, shared, onOpen, onChanged, onExtensions, onPlanWithManager, onStudio }: Omit<Props, 'open'>) {
  const t = starterPhrases.useText(), id = useId(), { projectId, team } = scope;
  const dialog = useModalDialog(() => {
    // A new project opened the window, or an entry in the menu that is hidden again.
    const at = document.activeElement;
    return !at || at === document.body || at.closest('.starter-pack') ? document.querySelector<HTMLElement>('.starter-offer, .board-more-tools:not(.board-team-tools) > summary') : null;
  });
  const [draft, setDraft] = useState(() => readDraft(scope)), [choosing, setChoosing] = useState(!draft);
  const [place, setPlace] = useState<StarterPlace | null>(null), [unread, setUnread] = useState(''), [studio, setStudio] = useState<ProjectStudio | null>(null);
  const [busy, setBusy] = useState(false), [failed, setFailed] = useState<Partial<Record<Part, string>>>({});
  const close = () => { if (!busy) onOpen(false); };
  const load = useCallback(() => readStarterPlace(scope).then(next => { setPlace(next); setUnread(''); }, reason => setUnread(t.message(reason))), [scopeKey(scope), t]);
  useEffect(() => { void load(); }, [load]);
  const change = (next: Partial<StarterDraft>) => setDraft(old => { const kept = { ...old!, ...next }; keepDraft(scope, kept); return kept; });
  const choose = (kind: StarterKind) => { const next = draft?.kind === kind ? draft : freshDraft(kind, draft?.goal); keepDraft(scope, next); setDraft(next); setFailed({}); setChoosing(false); };

  const game = draft?.kind === 'roblox' && place?.canChooseStudio;
  useEffect(() => {
    setStudio(null);
    if (!game || !window.studio.projectStudio) return;
    let request = 0;
    async function ask(look: boolean) {
      const current = ++request;
      try {
        const next = await window.studio.projectStudio({ projectId, look });
        if (current !== request) return;
        if (next.projectId !== projectId || (team && !next.shared)) { setStudio(null); return; }
        setStudio(next);
        if (!look && next.state !== 'unsupported' && next.state !== 'missing') void ask(true);
      } catch { if (current === request) setStudio(null); }
    }
    const look = () => void ask(true);
    void ask(false);
    // Somebody comes back from Studio, where they opened their game.
    window.addEventListener('focus', look);
    return () => { request++; window.removeEventListener('focus', look); };
  }, [game, scopeKey(scope)]);

  async function settle(task: (fail: (part: Part, reason: string) => void) => Promise<string>, still: Partial<Record<Part, string>> = {}) {
    if (busy) return;
    const reasons = { ...still };
    setBusy(true); setFailed({});
    try {
      const message = await task((part, reason) => { reasons[part] = reason; });
      if (!Object.keys(reasons).length) { keepDraft(scope, null); onChanged(message); onOpen(false); return; }
      onChanged();
      await load();
      setFailed(reasons);
    } finally { setBusy(false); }
  }
  const told = (result: StarterCards, message: string) => result.unordered ? `${message} ${t('Die Karten sind da, warten aber nicht aufeinander. Die Reihenfolge kannst du an jeder Karte festlegen.')}` : message;
  const left = place?.work.cards.length ? place.work.cards : null, done = left?.filter(({ cardId }) => cardId !== null).length ?? 0;
  const resume = () => settle(async fail => {
    const result = await window.studio.starterCards({ ...scope, action: 'create', columnId: '', cards: [], ordered: true }).catch((reason: unknown): StarterCards => ({ cards: [], failure: t.message(reason) }));
    if (result.failure) fail('cards', t.message(result.failure));
    return told(result, t('Übernommen: {0}.', t('{0} {0|Karte|Karten}', result.cards.length)));
  }, Object.fromEntries(Object.entries(failed).filter(([part]) => part !== 'cards')));
  const drop = () => window.studio.starterCards({ ...scope, action: 'drop' }).then(() => { setFailed({}); return load(); }, reason => setFailed({ cards: t.message(reason) }));
  const rest = place?.work.pendingAppend ? <p role="status">{taskText(t.language)('resumeAppend')}</p> : left && <div className="starter-left">
    <p>{t('{0} von {1} Karten sind angelegt. Ein neuer Versuch legt keine doppelt an.', done, left.length)}</p>
    <ul>{left.map(({ key, title, cardId }) => <li key={key} data-there={cardId !== null || undefined}>{title}{cardId !== null && <small>{t('Schon angelegt')}</small>}</li>)}</ul>
    {failed.cards && <p role="alert">{failed.cards}</p>}
    <div><button type="button" className="secondary-button" disabled={busy} onClick={() => void resume()}>{t('Rest anlegen')}</button>
      <button type="button" className="text-button" disabled={busy} onClick={() => void drop()}>{t('Rest nicht anlegen')}</button></div>
  </div>;

  const picking = choosing || !draft;
  useEffect(() => { if (picking) dialog.current?.querySelector<HTMLElement>('.starter-kinds button')?.focus(); }, [picking]);
  return <dialog ref={dialog} className="starter-pack" data-step={picking ? 'kind' : 'all'} aria-labelledby={id} onCancel={event => { event.preventDefault(); close(); }}>
    <header>
      <h2 id={id}>{picking ? t('Startpaket') : t('Startpaket: {0}', t(kinds[draft.kind].name))}</h2>
      <button type="button" className="icon-button" aria-label={t('Schließen')} title={t('Schließen')} onClick={close} disabled={busy}><X size={18} aria-hidden /></button>
    </header>
    {picking ? <>
      <div className="starter-body">
        {rest && <section><h3>{t('Erste Karten')}</h3>{rest}</section>}
        <div role="group" aria-labelledby={id + 'kind'}><h3 id={id + 'kind'}>{t('Was baust du?')}</h3>
          <div className="starter-kinds">{STARTER_KINDS.map(kind => { const { icon: Icon, name, text } = kinds[kind];
            return <button key={kind} type="button" disabled={busy} onClick={() => choose(kind)}><Icon size={20} strokeWidth={1.7} aria-hidden /><strong>{t(name)}</strong><span>{t(text)}</span></button>; })}</div></div>
        <p>{t('Die Vorlage schlägt Regeln, Skills und Einstellungen vor. Nichts davon gilt, bevor du es übernimmst.')}</p>
        {!team && typeof window.studio.projectGitSetup === 'function' && <ProjectGitSetup key={projectId} projectId={projectId}
          language={t.language} disabled={busy} onSaving={setBusy} onChanged={() => void load()} />}
      </div>
      <footer>
        <button type="button" className="text-button" onClick={close} disabled={busy}>{t('Ohne Startpaket weiter')}</button>
      </footer>
    </> : place ? <Suggestions {...{ scope, shared, draft, change, place, studio, busy, failed, settle, told, rest, t }} onPlanWithManager={onPlanWithManager && (goal => {
      if (!onPlanWithManager(goal)) return false;
      close(); return true;
    })} onStudio={onStudio && (() => { if (!onStudio()) return false; close(); return true; })} onBack={() => setChoosing(true)} onExtensions={() => { close(); onExtensions(); }} />
      : <div className="starter-body">{unread ? <p role="alert">{t('Das Projekt lässt sich gerade nicht lesen.')} {unread} <button type="button" className="text-button" onClick={() => void load()}>{t('Noch einmal')}</button></p>
        : <p role="status">{t('Projekt wird gelesen …')}</p>}</div>}
  </dialog>;
}

function Suggestions({ scope, shared, draft, change, place, studio, busy, failed, settle, told, rest, t, onBack, onExtensions, onPlanWithManager, onStudio }: Pick<Props, 'scope' | 'shared' | 'onExtensions' | 'onPlanWithManager' | 'onStudio'> & {
  draft: StarterDraft; change: (next: Partial<StarterDraft>) => void; place: StarterPlace; studio: ProjectStudio | null; busy: boolean; failed: Partial<Record<Part, string>>;
  settle: (task: (fail: (part: Part, reason: string) => void) => Promise<string>) => Promise<void>; told: (result: StarterCards, message: string) => string; rest: ReactNode; t: StarterText; onBack: () => void;
}) {
  const plan = taskText(t.language);
  const id = useId(), { projectId, team } = scope, template = starterTemplates[draft.kind], words = skillLibraryCopy(t.language), [allSkills, setAllSkills] = useState(false);
  const entry = (name: string, there: boolean, ticked: boolean): Entry => ({ id: name, there, on: !there && (draft.picked[name] ?? ticked) });
  const pick = (names: string[], on: boolean) => change({ picked: { ...draft.picked, ...Object.fromEntries(names.map(name => [name, on])) } });

  const titles = new Set(place.cards?.titles.map(fold)), suggested = Object.entries(template.cards).map(([key, [title, text, ...after]]) =>
    ({ key, after, title: draft.cards[key]?.title ?? t(title), description: draft.cards[key]?.description ?? t(text) }));
  // Cards for the first steps do not fit a project that is already under way.
  const begun = !!place.work.filled || titles.size > 0;
  const cards = suggested.map(card => ({ ...card, ...entry('card:' + card.key, titles.has(fold(card.title)), false) }));
  const column = place.columns.find(({ id: known }) => known === draft.column) ?? place.columns.find(isTodoColumn) ?? place.columns[0], newCards = rest || !place.cards || !column ? [] : cards.filter(({ on }) => on);

  const known = new Set(place.rules?.bodies), prefix = t('Ziel des Projekts: {0}', '').trim(), aim = place.rules?.bodies.find(body => body.startsWith(prefix));
  const goal = !aim && draft.goal.trim() && t('Ziel des Projekts: {0}', draft.goal.trim());
  const rules = Object.entries(template.rules).map(([key, text]) => { const body = draft.rules[key] ?? t(text); return { key, body, ...entry('rule:' + key, known.has(body.trim()), draft.kind !== 'roblox' || key !== 'progress') }; });
  const newRules = place.rules ? [...goal ? [goal] : [], ...rules.filter(({ on, body }) => on && body.trim()).map(({ body }) => body.trim())] : [];

  const settings: Setting[] = [], { purposes, git, check } = place, purposeOf = (name: string) => columnPurposes[columnNameKey(name)];
  const usual = purposes?.columns.filter(({ name }) => purposeOf(name)) ?? [];
  if (purposes && usual.length) settings.push({ ...entry('set:purposes', usual.every(({ purpose }) => purpose), true), label: t('Kurze Erklärung in jeder Spalte'),
    hint: <dl>{usual.map(({ id: key, name, purpose }) => <div key={key}><dt>{name}</dt><dd>{purpose || t(purposeOf(name)!)}</dd></div>)}</dl>,
    run: () => purposes.save(purposes.columns.map(item => ({ ...item, purpose: item.purpose || (purposeOf(item.name) ? t(purposeOf(item.name)!) : '') }))) });
  // A repository without any commit cannot give a card its own folder yet.
  if (git?.branches.length) settings.push({ ...entry('set:folder', git.defaults.ownFolder, true), label: t('Eigener Arbeitsordner für jede Karte'), hint: t('Agenten kommen sich nicht in die Quere. Das Ergebnis übernimmst du danach mit einem Klick.'),
    run: () => window.studio.saveGitDefaults({ projectId, repositoryId: git.repositoryId, defaults: { ...git.defaults, ownFolder: true } }) });
  const save = async (next: (view: NonNullable<StarterPlace['check']>) => { tests?: string; reviewer?: { agentId: string; model: null; effort: null } }) => {
    const view = await window.studio.designCheck({ action: 'settings', projectId }), { tests, ...who } = next(view);
    return window.studio.designCheck({ action: 'save', projectId, revision: view.revision, settings: { ...view.settings, ...(tests && { tests }) }, ...who });
  };
  // Both let something run by itself later, so the person ticks them.
  const command = check?.tests.command ?? check?.tests.offer, reviewer = check?.reviewer ?? check?.reviewers[0];
  if (command) settings.push({ ...entry('set:tests', check!.tests.state === 'on', false), label: t('Test nach jeder Arbeit'), hint: t.rich('Auf diesem Computer läuft dann von selbst: {0}', <code>{command.steps.join(' && ')}</code>),
    run: async () => {
      if (!check!.tests.command) await window.studio.setIntegrationTestScript({ projectId, scriptName: command.name });
      await save(() => ({ tests: command.fingerprint }));
    } });
  if (reviewer && (draft.kind === 'website' || draft.kind === 'app')) settings.push({ ...entry('set:review', !!check!.reviewer, false), label: t('Ein Agent prüft das Aussehen'),
    hint: t('{0} sieht sich größere Änderungen an der Oberfläche an. Das verbraucht etwas von deinem Kontingent.', reviewer.name), run: () => save(() => ({ reviewer: { agentId: reviewer.id, model: null, effort: null } })) });
  // A shared project can also be hosted on this computer. Only offer saved local copies for it.
  const gameText = studioCopy(t.language), usable = (key: string) => canSelectStudioGame(!!studio?.shared, key);
  const games = studio?.open.filter(({ saved, key }) => saved && usable(key)) ?? [];
  const chosenGame = games.find(({ key }) => key === draft.game) ?? (!studio?.shared && !studio?.place && games.length === 1 ? games[0] : undefined);
  if (draft.kind === 'roblox' && place.canChooseStudio && studio && studio.state !== 'unsupported') {
    const previousWindow = studio.place?.key.startsWith('file:') && !games.some(game => game.key === studio.place?.key);
    const bound = studio.place && !previousWindow && usable(studio.place.key) ? studio.place : null;
    const choice = bound ? bound.name : studio.state === 'missing' ? t('Roblox Studio ist auf diesem Computer nicht installiert.')
      : !games.length ? studio.state === 'checking' ? t('Roblox Studio wird gesucht …') : studio.shared ? gameText('openCopy') : t('Öffne dein gespeichertes Spiel in Roblox Studio, dann kannst du es hier wählen.')
      : <select aria-label={t('Spiel in Roblox Studio')} title={chosenGame?.name} value={chosenGame?.key ?? ''} disabled={busy} onChange={event => change({ game: event.target.value, picked: { ...draft.picked, 'set:game': true } })}>
        {!chosenGame && <option value="" disabled>{t('Spiel wählen')}</option>}{games.map(({ key, name }) => <option key={key} value={key}>{name}</option>)}</select>;
    settings.push({ ...entry('set:game', !!bound, !studio.shared), ...(!chosenGame && { on: false }),
      label: studio.shared ? gameText('localCopy') : t('Karten bauen in deinem offenen Spiel'),
      hint: <span className="starter-studio">{choice}
        {!bound && chosenGame && chosenGame.name.length > 30 && <bdi>{chosenGame.name}</bdi>}
        {studio.place && !bound && (previousWindow ? gameText('reselect') : gameText('replace'))}
        {studio.state !== 'missing' && <>{gameText('grants')}{onStudio && <button type="button" className="text-button" disabled={busy} onClick={onStudio}>{gameText('studioRights')}</button>}</>}
      </span>,
      run: () => window.studio.setProjectStudio({ projectId, shared: studio.shared, place: { key: chosenGame!.key, name: chosenGame!.name } }) });
  }
  const newSettings = settings.filter(({ on }) => on), canPick = ({ id: name }: Entry) => name !== 'set:game' || !!chosenGame;

  const shelf = useSkillShelf(scope, shared), catalog = shelf.view?.catalog, canShare = !!shared?.list?.canAdd && !shared.readOnly, forAll = canShare && draft.forAll;
  const robloxPack = draft.robloxPack ?? 'roblox-dev';
  const packs = draft.kind === 'roblox' ? [robloxPack] : template.packs;
  const listed = [...new Set(packs.flatMap(name => catalog?.packs.find(pack => pack.id === name)?.skills ?? []))].flatMap(name => catalog?.skills.find(skill => skill.id === name) ?? []);
  const { answers, retry } = useSkillPreviews(scope, listed.map(skill => ({ from: 'catalog', id: skill.id })), catalog);
  const skills = listed.map((skill, index) => ({ skill, answer: answers[index], ...entry('skill:' + skill.id, !!shelf.use(skill), template.skills) })), newSkills = skills.filter(({ on }) => on);
  const loaded = newSkills.filter(({ answer }) => answer).length, loading = loaded < newSkills.length, problems = [...new Set(newSkills.flatMap(({ answer }) => answer && 'error' in answer ? [answer.error] : []))];

  const summary = [newCards.length && t('{0} {0|Karte|Karten}', newCards.length), newRules.length && t('{0} {0|Regel|Regeln}', newRules.length), newSettings.length && t('{0} {0|Einstellung|Einstellungen}', newSettings.length),
    newSkills.length && t('{0} {0|Skill|Skills}', newSkills.length)].filter(text => typeof text === 'string');
  const nothingLeft = [...rules, ...settings, ...skills, ...cards].every(({ there }) => there), counted = new Intl.ListFormat(languageLocale(t.language), { type: 'conjunction' }).format(summary);

  // Settings and rules come first, so they already count when somebody starts the first card.
  const accept = () => settle(async fail => {
    const attempt = async (part: Part, task: () => Promise<unknown>) => { try { await task(); } catch (reason) { fail(part, t.message(reason)); } };
    let message = newCards.length ? t('Übernommen: {0}.', counted) : plan('ready');
    for (const { run } of newSettings) await attempt('settings', run);
    if (newRules.length) await attempt('rules', () => place.rules!.add(newRules));
    if (newSkills.length) await attempt('skills', async () => {
      const previews = newSkills.flatMap(({ answer }) => answer && 'preview' in answer ? [answer.preview] : []);
      if (forAll) for (const { skill } of previews) {
        const reason = await shared!.change({ action: 'put', item: sharedSkillItem(skill), expected: sharedSkillEntry(shared, skill)?.stamp ?? null });
        if (reason) return fail('skills', extensionCopy(t.language)(extensionFailures[reason]));
      } else if (previews.length) {
        const reason = await shelf.install(previews.map(({ ticket }) => ticket));
        if (reason) return fail('skills', words.failure(reason));
      }
      // Their texts never arrived. The list says why, and asks for them again.
      if (problems.length) { fail('skills', ''); retry(); }
    });
    if (newCards.length) await attempt('cards', async () => {
      const chosen = new Set(newCards.map(({ key }) => key));
      const result = await window.studio.starterCards({ ...scope, action: 'create', columnId: column!.id, ordered: draft.ordered && place.cards!.order,
        cards: chosenCards(suggested, key => chosen.has(key)) });
      if (result.failure) fail('cards', t.message(result.failure));
      message = told(result, message);
    });
    return message;
  });

  const section = (part: Part, title: string, hint: string, entries: Entry[], content: ReactNode, refused?: string) => {
    const free = entries.filter(item => !item.there && canPick(item)), on = free.filter(item => item.on).length;
    return <section aria-labelledby={id + part}>
      <h3 id={id + part}>{!refused && free.length > 0 && <input type="checkbox" checked={on === free.length} ref={box => { if (box) box.indeterminate = on > 0 && on < free.length; }} disabled={busy}
        aria-label={t('{0}: alle auswählen', title)} onChange={() => pick(free.map(item => item.id), on < free.length)} />}{title}</h3>
      <p>{refused ?? hint}</p>
      {!refused && content}
      {failed[part] && <p role="alert">{failed[part]}</p>}
    </section>;
  };
  const box = (item: Entry, label: string) => item.there ? <Check size={16} aria-hidden /> : <input type="checkbox" checked={item.on} disabled={busy || !canPick(item)} aria-label={label} onChange={event => pick([item.id], event.target.checked)} />;
  const mark = (item: Entry) => ({ 'data-there': item.there || undefined, 'data-off': !item.there && !item.on || undefined });
  const locked = (item: Entry) => busy || !item.on, already = <small>{t('Schon da')}</small>;

  return <>
    <div className="starter-body">
      {place.rules && !aim && <label className="starter-goal"><span>{t('Worum geht es?')}</span>
        <input autoFocus value={draft.goal} maxLength={300} disabled={busy} placeholder={t(template.example)} aria-describedby={id + 'goal'} onChange={event => change({ goal: event.target.value })} />
        <small id={id + 'goal'}>{t('Jeder Agent bekommt diesen Satz als erste Regel.')}</small></label>}
      <div className="starter-options">
        <p>{plan('setupHint')}</p>
        {onPlanWithManager && !rest && place.cards?.order && <button type="button" className="secondary-button" disabled={busy}
          onClick={() => onPlanWithManager([t(kinds[draft.kind].name), aim || draft.goal.trim()].filter(Boolean).join('\n'))}>{plan('plan')}</button>}
      </div>
      {draft.kind === 'roblox' && <div className="starter-roblox">
        <label>{plan('package')}
          <select value={robloxPack} disabled={busy} onChange={event => {
            change({ robloxPack: event.target.value as StarterDraft['robloxPack'] }); setAllSkills(false);
          }}>
            {template.packs.map(packId => <option key={packId} value={packId}>
              {catalog?.packs.find(pack => pack.id === packId)?.title[t.language] ?? (packId === 'roblox-dev' ? 'Roblox Dev' : 'Roblox MVP')}
            </option>)}
          </select>
        </label>
        <p>{catalog?.packs.find(pack => pack.id === robloxPack)?.text[t.language]}</p>
        <RobloxSetup language={t.language} packId={robloxPack} />
      </div>}
      <div className="starter-parts">
        <div>
          {rest && <section aria-labelledby={id + 'cards'}><h3 id={id + 'cards'}>{t('Erste Karten')}</h3>{rest}</section>}
          {section('rules', t('Regeln'), t('Jeder Agent im Projekt bekommt sie.'), rules, <ul>{aim && <li data-there><Check size={16} aria-hidden /><div>{aim}</div>{already}</li>}{rules.map(rule => <li key={rule.key} {...mark(rule)}>{box(rule, t('Regel übernehmen: {0}', rule.body))}
            {rule.there ? <><div>{rule.body}</div>{already}</>
              : <textarea rows={1} value={rule.body} maxLength={STARTER_RULE} disabled={locked(rule)} aria-label={t('Regel')} onChange={event => change({ rules: { ...draft.rules, [rule.key]: event.target.value } })} />}</li>)}</ul>,
          place.rules ? undefined : place.rulesProblem ? t.message(place.rulesProblem) : t('Regeln für alle legt der Team-Owner fest.'))}
          {(settings.length > 0 || !team) && section('settings', t('Einstellungen'), settings.length ? '' : t('Hier ist nichts einzustellen.'), settings, <ul>{settings.map(item => <li key={item.id} {...mark(item)}>{box(item, item.label)}
            <div>{typeof item.hint === 'object' && item.id === 'set:purposes' ? <details><summary>{item.label}</summary>{item.hint}</details> : <><span>{item.label}</span>{item.hint && <small>{item.hint}</small>}</>}</div>{item.there && already}</li>)}</ul>)}
        </div>
        <div>
          {section('skills', t('Skills'), t('Claude Code und Codex lesen sie, wenn eine Aufgabe dazu passt.'), skills, <>
            {canShare && newSkills.length > 0 && <select aria-label={t('Skills')} value={forAll ? 'all' : 'mine'} disabled={busy} onChange={event => change({ forAll: event.target.value === 'all' })}><option value="all">{words('putAll')}</option><option value="mine">{words('putMine')}</option></select>}
            <ul>{skills.slice(0, allSkills || skills.length <= SHOWN_SKILLS ? undefined : SHOWN_SKILLS - 1).map(({ skill, answer, ...item }) => <li key={skill.id} {...mark(item)}>{box(item, t('Skill übernehmen: {0}', skill.title))}
              <div><details><summary><bdi>{skill.title}</bdi><small>{skill.text[t.language]}</small></summary>
                <p>{skill.author}, <bdi dir="ltr">{skill.repository}</bdi>, {licenseName(skill.license, words)}</p>
                {answer && 'preview' in answer ? answer.preview.files.map(file => <details key={file.path} open={answer.preview.files.length === 1}><summary><bdi dir="ltr">{file.path}</bdi></summary><pre dir="auto">{file.text}</pre></details>)
                  : <p>{answer ? words.failure(answer.error) : words('loading', { n: loaded, m: newSkills.length })}</p>}</details>
                </div>{item.there && already}</li>)}</ul>
            {!allSkills && skills.length > SHOWN_SKILLS && <button type="button" className="text-button" onClick={() => setAllSkills(true)}>{words('showAll', { n: skills.length })}</button>}
            {problems.length > 0 && !failed.skills && <p role="alert">{problems.map(reason => words.failure(reason)).join(' ')} <button type="button" className="text-button" disabled={busy || loading} onClick={retry}>{t('Noch einmal')}</button></p>}
            <button type="button" className="text-button" disabled={busy} onClick={onExtensions}>{t('Mehr unter Erweiterungen')}</button></>)}
          {!rest && <details className="starter-examples" open={!!newCards.length || !!failed.cards}>
            <summary>{plan('examples')}</summary>
            <p>{t('Nur zum Ausprobieren. Jede ausgewählte Beispielkarte wird zu einer echten Aufgabe im Board.')}</p>
            {section('cards', t('Erste Karten'), begun && cards.some(({ there }) => !there) ? t('In diesem Projekt gibt es schon etwas. Karten für den Anfang sind deshalb nicht angehakt.') : t('Kein Agent startet dadurch.'), cards, <>
            <ol>{cards.map(card => <li key={card.key} {...mark(card)}>{box(card, t('Karte anlegen: {0}', card.title))}
              {card.there ? <><div><strong>{card.title}</strong></div>{already}</> : <div>
                <input value={card.title} maxLength={STARTER_TITLE} disabled={locked(card)} aria-label={t('Titel')} aria-invalid={card.on && !card.title.trim()} onChange={event => change({ cards: { ...draft.cards, [card.key]: { ...draft.cards[card.key], title: event.target.value } } })} />
                <textarea rows={2} value={card.description} maxLength={4_000} disabled={locked(card)} aria-label={t('Beschreibung')} onChange={event => change({ cards: { ...draft.cards, [card.key]: { ...draft.cards[card.key], description: event.target.value } } })} /></div>}
            </li>)}</ol>
            {newCards.length > 0 && <div className="starter-card-options">
              {place.cards!.order && newCards.length > 1 && <label><input type="checkbox" checked={draft.ordered} disabled={busy} onChange={event => change({ ordered: event.target.checked })} />{t('Jede Karte wartet auf die Karten davor')}</label>}
              {place.columns.length > 1 && <label>{t('Spalte')}<select value={column?.id} disabled={busy} onChange={event => change({ column: event.target.value })}>{place.columns.map(({ id: key, name }) => <option key={key} value={key}>{name}</option>)}</select></label>}
            </div>}</>, !place.cards ? t('In diesem Projekt darfst du keine Karten mit Beschreibung anlegen. Das kann der Owner erlauben.') : column ? undefined : t('In jeder Spalte startet gerade von selbst ein Agent. Schalte das in einer Spalte aus, dann gehen hier auch Karten.'))}</details>}
        </div>
      </div>
    </div>
    <footer>
      <button type="button" className="text-button" disabled={busy} onClick={onBack}>{t('Andere Auswahl')}</button>
      <span role="status">{busy ? t('Wird übernommen …') : summary.length ? loading ? `${t('Skills')}: ${words('loading', { n: loaded, m: newSkills.length })}` : counted : nothingLeft ? t('Alles davon ist schon da.') : t('Nichts ausgewählt')}</span>
      <button type="button" className="primary-button" disabled={busy || loading || !summary.length || newCards.some(({ title }) => !title.trim())} onClick={() => void accept()}>
        {Object.keys(failed).length ? t('Rest übernehmen') : newCards.length ? t('Übernehmen') : plan('setup')}</button>
    </footer>
  </>;
}
