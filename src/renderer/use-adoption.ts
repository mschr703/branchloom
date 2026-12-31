import { useEffect, useRef, useState } from 'react';
import type { CardDiffPreview, CardMerge } from '../shared/diff-review';
import type { DivergentIntegration, JoinedChange } from '../shared/divergent-integration';
import type { AgentReviewAnswer, ChangedRequirement, LastRunDoubt, RequirementChanges, UntestedResult } from '../shared/integration-evidence';
import type { IntegrationItem } from '../shared/integration-queue';
import { mayHoldSecrets } from '../shared/worktree-extras';

/** What has to happen before the work of a card can go into the project. */
export type Obstacle = 'agent' | 'commit' | 'files' | 'target' | 'rerun' | 'qa' | 'review' | 'order' | 'merge' | 'other';

/** The main process has more to say about this one, see `requirements`. */
const OUTDATED = /decision, rule or source permission changed/;
const obstacles: [Obstacle, RegExp][] = [
  ['agent', /läuft noch ein Agent/],
  ['commit', /Worktree hat nicht committete Änderungen/],
  ['files', /im Arbeitsordner der Karte\.$|in \.gitignore|Git-Konflikt offen/],
  ['target', /eigene Änderungen im Projektordner überschreiben/],
  ['rerun', /latest card run (must finish|is no longer)/],
  ['rerun', OUTDATED],
  ['qa', /browser QA report failed/],
  ['review', /Öffne die Prüfer der Karte/],
  ['order', /Another card is going into/],
];
export const reasonText = (reason: unknown) => (reason instanceof Error ? reason.message : String(reason ?? ''))
  .replace(/^Error invoking remote method '[\w:-]+':\s*/, '').replace(/^Error:\s*/, '');
/** The main process puts its reasons one after the other. Two states can only be joined once nothing else is in the way. */
export function obstacleOf(reason: unknown): Obstacle {
  const text = reasonText(reason);
  return obstacles.find(([, pattern]) => pattern.test(text))?.[0]
    ?? (/^Branches sind auseinander[^.]*\.$/.test(text) ? 'merge' : 'other');
}
/** Reasons that pass by themselves. After any other one the project setting would wait for ever. */
const passes = (reason: unknown) => obstacleOf(reason) === 'order' || /Projekt ist sicher angehalten/.test(reasonText(reason));

export type AdoptionStep =
  | { kind: 'loading' | 'open' | 'moved' | 'checking' | 'saving' | 'merging' | 'adopting' | 'integrating' }
  /** `name` is the test the project already has. */
  | { kind: 'script'; name: string | null }
  | { kind: 'testing'; script: string }
  | { kind: 'testFailed'; script: string; output: string; openFiles?: true }
  /** `script` is the test that passed for exactly this state. `untested` says that two states were joined and no test exists for them.
   * `openFiles` says that the project folder has more than the last commit. The test did not see that, and it stays.
   * `nearby` may concern the card, which only a person can tell. `meanwhile` says that the last click came to nothing because of a change. */
  | { kind: 'confirm'; branch: string; script: string | null; untested?: UntestedResult; lastRun?: LastRunDoubt; openFiles?: true; nearby?: ChangedRequirement[]; agentReview?: AgentReviewAnswer; meanwhile?: true }
  | { kind: 'done'; branch: string }
  /** Released by a person. The project setting does the rest by itself. */
  | { kind: 'released'; reason: string | null }
  /** `files` are open in the project folder, and the result would overwrite them. `changed` is what the last run did not know yet. */
  | { kind: 'stuck'; reason: unknown; obstacle: Obstacle; files?: string[]; changed?: ChangedRequirement[] }
  /** Both states could not be joined without a person. `problem` says why Git did not go on in the folder. */
  | { kind: 'merge'; attempt: DivergentIntegration; problem?: unknown };
export const adoptionBusy = (step: AdoptionStep) => ['loading', 'checking', 'saving', 'testing', 'merging', 'adopting'].includes(step.kind);

/** Only a card that this device put in line itself can be taken out again here. */
const waiting = (item?: IntegrationItem) => !!item && item.sourceKind !== 'member-transfer' && ['queued', 'ready', 'blocked'].includes(item.state);
const unfinished = (item?: IntegrationItem) => !!item && item.state !== 'integrated';
const stuck = (reason: unknown): Extract<AdoptionStep, { kind: 'stuck' }> => ({ kind: 'stuck', reason, obstacle: obstacleOf(reason) });
const sameHints = (one?: ChangedRequirement[], other?: ChangedRequirement[]) => JSON.stringify(one ?? []) === JSON.stringify(other ?? []);

/**
 * The way of one card into the project, with one next step at any time. A page needs one for each card, so the card is its key.
 * Every answer here is only a wish: the main process checks the card, its folder, both commits and the evidence again right before it writes.
 */
export function useAdoption({ projectId, cardId, shown, startAtOnce, onStarted, refresh, reread, onAdopted, onChange }: {
  projectId: string; cardId: string;
  /** The comparison on screen. `null` without a folder, `undefined` while it is read. */
  shown: CardDiffPreview | null | undefined;
  /** The person already asked for it, so Git is checked as soon as the comparison is complete. */
  startAtOnce?: boolean; onStarted?: () => void;
  /** Changes when something else on the page changed the line or the rules. */
  refresh?: number;
  reread: () => void; onAdopted: () => void; onChange?: () => void;
}) {
  const [step, setStep] = useState<AdoptionStep>({ kind: 'loading' });
  const [item, setItem] = useState<IntegrationItem>();
  /** The result of a merge in its own folder, which is what gets adopted then. */
  const [mergeDiff, setMergeDiff] = useState<JoinedChange>();
  const [automatic, setAutomatic] = useState(false);
  /** Changes with the card and with the rules. An answer from before is not shown any more. */
  const visit = useRef(0), mounted = useRef(false);
  const working = useRef(false), stopping = useRef(false), job = useRef<Promise<unknown>>(Promise.resolve()), started = useRef(false), reading = useRef<Promise<unknown>>(Promise.resolve());
  const adoptedFrom = useRef<CardDiffPreview | null | undefined>(null);
  /** The card that got its place in the line only through a click here. */
  const place = useRef<string>(undefined);
  const complete = !!shown && shown.scope === 'base' && shown.files.every(file => !file.hidden);
  /** The project is being merged into the folder of the card. */
  const joining = shown?.merge;

  /** What a colleague handed over has its own place at the card. */
  const own = (queue: IntegrationItem[]) => queue.find(row => row.cardId === cardId && row.sourceKind !== 'member-transfer');
  const readQueue = () => window.studio.integrationQueue(projectId);

  useEffect(() => {
    visit.current += 1; mounted.current = true;
    if (!working.current) reading.current = read();
    return () => { visit.current += 1; mounted.current = false; };
  }, [projectId, cardId, refresh]);

  /** A card that was only looked at gives its place back. The app knows whether it is still needed. */
  function leave(id: string) {
    if (place.current !== id || working.current) return;
    place.current = undefined;
    void window.studio.releaseIntegration(id).catch(() => undefined);
  }
  const shownCard = useRef(cardId);
  useEffect(() => { shownCard.current = cardId; return () => leave(cardId); }, [cardId]);

  /** Shows a step only as long as the page still asks for the same thing. */
  function shower() {
    const now = visit.current;
    return (next: AdoptionStep) => { if (now === visit.current) setStep(next); };
  }

  async function read() {
    const now = visit.current, go = shower();
    try {
      const row = own(await readQueue());
      const policy = await window.studio.integrationPolicy(projectId);
      if (now !== visit.current) return;
      setItem(row); setAutomatic(policy.mode === 'automatic'); setMergeDiff(undefined);
      if (!row) return go({ kind: 'open' });
      if (row.state === 'integrated') return go({ kind: 'done', branch: row.targetBranch });
      if (row.state === 'integrating') return go({ kind: 'integrating' });
      const attempt = await window.studio.divergentIntegration(cardId);
      if (attempt?.conflicts.length) return go({ kind: 'merge', attempt });
      if (row.state === 'ready' && policy.mode === 'automatic' && (!row.reason || passes(row.reason))) {
        const { review, test, lastRun } = await window.studio.integrationEvidence(cardId);
        if (!lastRun && review?.current && test?.current && test.state === 'passed') return go({ kind: 'released', reason: row.reason });
      }
      // What kept it from going on last time may be solved by now. The next click looks again.
      go({ kind: 'open' });
    } catch (reason) { go(stuck(reason)); }
  }

  // Work that finishes without a click here: the project setting, or Git in another window.
  const watching = automatic ? !adoptionBusy(step) && step.kind !== 'done' : step.kind === 'integrating';
  useEffect(() => {
    if (!watching) return;
    const now = visit.current;
    const timer = window.setInterval(() => void readQueue().then(queue => {
      const row = own(queue);
      if (now !== visit.current || working.current || !row) return;
      if (row.state === 'integrated' && step.kind !== 'done') {
        adoptedFrom.current = shown;
        setItem(row); setStep({ kind: 'done', branch: row.targetBranch }); onAdopted(); onChange?.();
      }
      else if (step.kind === 'released' && row.reason !== step.reason) {
        if (!row.reason || passes(row.reason)) setStep({ kind: 'released', reason: row.reason });
        else void blocked(row.reason, shower());
      }
    }).catch(() => { /* The next look or the next click says what is wrong. */ }), 5_000);
    return () => window.clearInterval(timer);
  }, [watching, step, projectId, cardId]);

  function run(kind: 'checking' | 'merging' | 'adopting', work: (go: (next: AdoptionStep) => void) => Promise<void>) {
    if (working.current) return Promise.resolve();
    working.current = true;
    return job.current = (async () => {
      shower()({ kind });
      // A look that started before the click must not answer after it.
      await reading.current;
      const now = visit.current, go = shower();
      go({ kind });
      try { await work(go); } catch (reason) { await blocked(reason, go); }
      finally {
        working.current = false;
        if (!mounted.current || shownCard.current !== cardId) leave(cardId);
        // Another card was opened or the rules changed while this one was at work.
        if (now !== visit.current && mounted.current && !stopping.current) {
          reading.current = read();
          // New rules, but the card is still meant to go on.
          if (kind === 'checking') void readQueue().then(queue => { if (mounted.current && unfinished(own(queue))) void check(); }).catch(() => undefined);
        }
        onChange?.();
      }
    })();
  }

  /** The reason itself has room for three files, and it does not name the requirement that changed. */
  async function blocked(reason: unknown, go: (next: AdoptionStep) => void) {
    const next = stuck(reason);
    if (OUTDATED.test(reasonText(reason))) {
      const changed = await requirements().then(found => found?.changed, () => undefined);
      return go(changed?.length ? { ...next, changed } : next);
    }
    if (next.obstacle !== 'target') return go(next);
    const files = await Promise.all([window.studio.reviewCardWorktree(cardId), window.studio.divergentIntegration(cardId)])
      .then(([review, attempt]) => review?.overlap.length ? review.overlap : attempt?.overlap, () => undefined);
    go({ ...next, files });
  }

  const requirements = async (): Promise<RequirementChanges | undefined> => (await window.studio.integrationEvidence(cardId)).requirements;

  async function prepare(go: (next: AdoptionStep) => void) {
    const before = own(await readQueue());
    let head = shown?.sourceHead;
    // Agents often may not commit. The app does it for them, with exactly what is on screen.
    if (shown?.open) {
      go({ kind: 'saving' });
      const saved = await window.studio.saveCardWork({ cardId, fingerprint: shown.fingerprint });
      if (!saved.same) { reread(); return go({ kind: 'moved' }); }
      head = saved.head;
    }
    if (!unfinished(before)) {
      const queued = await window.studio.enqueueIntegration(cardId);
      place.current = cardId;
      setItem(queued);
      if (queued.state === 'integrated') { adoptedFrom.current = shown; return go({ kind: 'done', branch: queued.targetBranch }); }
    }
    let row = await window.studio.prepareIntegration(cardId);
    setItem(row);
    if (row.state !== 'ready' && obstacleOf(row.reason) === 'target') return blocked(row.reason, go);
    let attempt = await window.studio.divergentIntegration(cardId);
    // Only this is left between the card and the project. Everything else is for a person, and joining would not solve it.
    if (row.state !== 'ready' && (attempt ? row.reason === attempt.reason : obstacleOf(row.reason) === 'merge')) {
      go({ kind: 'merging' });
      try { attempt = await window.studio.joinDivergentIntegration(cardId); }
      catch (problem) {
        attempt = await window.studio.divergentIntegration(cardId);
        if (!attempt || obstacleOf(problem) === 'order') throw problem;
        return go({ kind: 'merge', attempt, problem });
      }
      row = await window.studio.prepareIntegration(cardId);
      setItem(row);
      if (attempt && row.state !== 'ready' && row.reason === attempt.reason && !attempt.overlap) return go({ kind: 'merge', attempt });
    }
    if (row.state !== 'ready') return blocked(row.reason, go);
    if (attempt) setMergeDiff(await window.studio.divergentIntegrationDiff(cardId));
    else {
      setMergeDiff(undefined);
      if (row.sourceHead !== head || row.targetHead !== shown?.targetHead) { reread(); return go({ kind: 'moved' }); }
    }
    await evidence(row, go);
  }

  /** The test of the project comes by itself, because a person entered it for exactly this. Only a failed one waits for a click. */
  async function evidence(row: IntegrationItem, go: (next: AdoptionStep) => void, repeat = false) {
    const { configuredScript: script, test, untested, lastRun, openFiles, agentReview, requirements: { nearby } = {} } = await window.studio.integrationEvidence(cardId);
    if (untested?.script) return go({ kind: 'script', name: untested.script });
    if (!script || (test?.current && test.state === 'passed')) return go({ kind: 'confirm', branch: row.targetBranch, script, untested, lastRun, openFiles, nearby, agentReview });
    if (test?.current && test.state === 'failed' && !repeat) return go({ kind: 'testFailed', script, output: test.outputTail, openFiles });
    go({ kind: 'testing', script });
    const result = await window.studio.runIntegrationTest(cardId);
    // Whoever stopped it goes on from here.
    if (stopping.current) return;
    const next = own(await readQueue());
    if (!next || next.state !== 'ready') return blocked(next?.reason ?? null, go);
    // Somebody went on in the project or in the card while it ran, so it says nothing about the present state.
    const now = result.current ? next : await window.studio.prepareIntegration(cardId);
    if (now.state !== 'ready') { setItem(now); return blocked(now.reason, go); }
    // A test that changes the project itself would never end this way.
    if (!result.current && !sameHints(nearby, (await requirements())?.nearby)) return evidence(now, go, true);
    go(result.current && result.state === 'passed' ? { kind: 'confirm', branch: next.targetBranch, script, lastRun, openFiles, nearby, agentReview } : { kind: 'testFailed', script, output: result.outputTail, openFiles });
  }

  const latest = useRef(prepare);
  latest.current = prepare;
  const check = () => run('checking', go => latest.current(go));
  useEffect(() => {
    if (!startAtOnce) started.current = false;
    if (!startAtOnce || started.current || !complete || step.kind !== 'open') return;
    started.current = true;
    onStarted?.();
    // Here a person decides first, and a click goes on from there.
    if (!joining?.open.length && !joining?.whole.length) void check();
  }, [startAtOnce, complete, step.kind]);
  // Git changed the folder, so the next step comes with the new comparison.
  const awaited = useRef(false);
  useEffect(() => {
    if (!awaited.current) return;
    awaited.current = false;
    setStep(old => adoptionBusy(old) ? { kind: 'open' } : old);
  }, [shown]);
  function readFolder() { place.current = undefined; awaited.current = true; setItem(undefined); setMergeDiff(undefined); reread(); }
  // An answer given for an older comparison does not count for the new one.
  const heads = shown ? shown.sourceHead + shown.targetHead : '';
  const answered = useRef(heads);
  useEffect(() => {
    // The commit that the first click made of the open work is not news.
    const checked = item && !shown?.open && heads === `${item.sourceHead}${item.targetHead}`;
    if (answered.current && heads && answered.current !== heads && mergeDiff === undefined && !checked)
      setStep(old => ['confirm', 'testFailed'].includes(old.kind) ? { kind: 'moved' } : old);
    answered.current = heads;
  }, [heads]);

  // New work in the folder starts over, also after an adoption.
  const newWork = step.kind === 'done' && !!shown?.files.length && shown !== adoptedFrom.current;
  return {
    projectId, cardId, step: newWork ? { kind: 'open' } as const : step, item,
    /** A new file on its way into the project that should not get there unnoticed. */
    secret: shown?.files.find(file => file.status === 'added' && mayHoldSecrets(file.path))?.path, inLine: waiting(item), complete, mergeDiff, check,
    fail: (reason: unknown) => setStep(stuck(reason)),
    /** The card itself goes on with the same place. */
    keep: () => { place.current = undefined; },
    test: () => run('checking', async go => {
      const row = own(await readQueue());
      if (!row || row.state !== 'ready') return go(stuck(row?.reason ?? null));
      await evidence(row, go, true);
    }),
    saveScript: (scriptName: string) => run('checking', async go => {
      await window.studio.setIntegrationTestScript({ projectId, scriptName });
      await prepare(go);
    }),
    /** The person says that one of the other scripts is the test. */
    nameTest: () => setStep({ kind: 'script', name: null }),
    adopt: (branch: string, { withoutTest, lastRun, nearby }: { withoutTest?: true; lastRun?: LastRunDoubt; nearby?: ChangedRequirement[] } = {}) => run('adopting', async go => {
      try { await window.studio.attestIntegrationReview({ cardId, confirm: true }); }
      catch (reason) {
        if (!/^Card changed since preparation/.test(reasonText(reason))) throw reason;
        const found = await requirements();
        if (!found?.changed.length && sameHints(nearby, found?.nearby)) throw reason;
        // The click was for what was on screen before.
        go({ kind: 'checking' });
        return prepare(next => go(next.kind === 'confirm' ? { ...next, meanwhile: true } : next));
      }
      let row: IntegrationItem;
      try { row = await window.studio.approveIntegration({ cardId, confirm: true, ...(withoutTest && { withoutTest }), ...(lastRun && { lastRun }) }); }
      catch (reason) {
        // The project setting may have been faster, or another card is going in right now.
        const now = automatic ? own(await readQueue()) : undefined;
        if (now?.state === 'ready' && passes(reason)) return go({ kind: 'released', reason: reasonText(reason) });
        if (now?.state !== 'integrated') throw reason;
        row = now;
      }
      setItem(row);
      if (row.state === 'integrating') return go({ kind: 'integrating' });
      // Someone went on in the folder after the confirmation was offered.
      if (row.state !== 'integrated' && obstacleOf(row.reason) === 'commit') { reread(); return go({ kind: 'moved' }); }
      if (row.state !== 'integrated') return blocked(row.reason, go);
      setMergeDiff(undefined); adoptedFrom.current = shown; place.current = undefined;
      go({ kind: 'done', branch });
      onAdopted();
    }),
    /** Joins both states once more in a new folder. The older one stays, because somebody may have worked in it. */
    startOver: () => run('merging', async go => {
      await window.studio.withdrawIntegration(cardId);
      setMergeDiff(undefined);
      await prepare(go);
    }),
    joining,
    /** Brings the project into the folder of the card, where an agent or a person only has to edit files then. Says what is open there. */
    joinHere: async () => {
      let begun: CardMerge | null = null;
      await run('merging', async () => { begun = await window.studio.startCardMerge({ cardId }); readFolder(); });
      return begun as CardMerge | null;
    },
    /** The card is then as it was before. */
    leaveJoin: () => run('checking', async () => { await window.studio.stopCardMerge({ cardId }); readFolder(); }),
    reread,
    /** Stepping back takes the card out of the line and leaves nothing behind that nobody worked on. Says whether that worked. */
    cancel: async () => {
      let free = false;
      if (step.kind === 'testing') {
        stopping.current = true;
        await window.studio.stopIntegrationTest(cardId).catch(() => undefined);
        await job.current;
        stopping.current = false;
      }
      await run('checking', async go => {
        await window.studio.withdrawIntegration(cardId);
        free = true; place.current = undefined;
        setItem(undefined); setMergeDiff(undefined);
        go({ kind: 'open' });
      });
      return free;
    },
  };
}
