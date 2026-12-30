import { useId, useLayoutEffect, useRef } from 'react';
import { ArrowDown, ArrowUp, X } from 'lucide-react';
import type { ProjectCheckStep as Step, ProjectCheckTarget as Target } from '../../shared/project-check';
import { validSiteRoute } from '../../shared/project-check-site';
import type { CheckText } from './project-check-language';

const studioActions = {
  click: 'Anklicken', visible: 'Sichtbares Bedienelement', text: 'Sichtbarer Text',
  seated: 'Figur sitzt', standing: 'Figur steht', camera: 'Kamera', moving: 'Bewegung', visiblePart: 'Sichtbares Objekt',
} as const;
const actions = { ...studioActions, page: 'Lokale HTML-Seite' } as const;
const targets = {
  page: 'Lokale HTML-Seite',
  click: 'Genauer Name oder sichtbarer Text', visible: 'Genauer Name oder sichtbarer Text',
  text: 'Feldname oder Pfad (optional)', seated: 'Sitzname (optional)',
  camera: 'Kameratyp oder „changed“ nach einem Klick (optional)',
  moving: 'Teil oder Modell (leer für die Figur)', visiblePart: 'Name des Teils oder Modells',
} as const;

const needsTarget = (action: Step['action']) => ['click', 'visible', 'visiblePart'].includes(action);
function misplacedCamera(steps: Step[], index: number) {
  return steps[index]?.action === 'camera' && steps[index]?.target.trim() === 'changed' &&
    !steps.slice(0, index).some(step => step.action === 'click');
}
export function validSteps(steps: Step[], kind: Target['kind']) {
  if (kind === 'site') return validSiteRoute(steps) && steps.every(step => !step.manual && !step.expected);
  return steps.length >= 1 && steps.length <= 48 && steps.at(-1)?.action !== 'click' &&
    steps.every(({ action, target, expected, manual }, i) => !misplacedCamera(steps, i) &&
    (!manual || kind === 'project' && !!manual.detail.trim() && manual.detail.length <= 240) &&
    Object.hasOwn(studioActions, action) && target.length <= 120 && expected.length <= 240 &&
    (kind === 'studio' || action === 'text' && !target) && (action !== 'standing' || !target) &&
    (!needsTarget(action) || !!target.trim()) && (action === 'text' ? !!expected.trim() : !expected));
}

export function targetName(target: Target, t: CheckText) {
  if (target.kind === 'site') return t('Statische Website · {0}', target.name.replace(/^Statische Website · /, ''));
  return target.kind === 'project' ? t('Projektbelege') : target.name;
}

export function stepName(step: Step, target: Target | undefined, t: CheckText) {
  const name = step.action === 'text' && target?.kind === 'project' ? t('Erwartetes Ergebnis') : t(actions[step.action]);
  return [name, step.target, step.expected].filter(Boolean).join(' · ');
}

export function withoutObservations(steps: Step[]): Step[] {
  return steps.map(({ action, target, expected }) => ({ action, target, expected }));
}

export function ProjectCheckSteps({ t, kind, steps, update, disabled }: {
  t: CheckText;
  kind: Target['kind'];
  steps: Step[];
  update: (steps: Step[]) => void;
  disabled: boolean;
}) {
  const list = useRef<HTMLOListElement>(null);
  const hintId = useId();
  const add = useRef<HTMLButtonElement>(null);
  const focus = useRef<number | null>(null);
  useLayoutEffect(() => {
    if (focus.current === null) return;
    const field = list.current?.children[focus.current]?.querySelector<HTMLElement>('select, input, textarea');
    (field ?? add.current)?.focus();
    focus.current = null;
  }, [steps]);
  function move(index: number, by: -1 | 1) {
    if (steps.some(step => step.manual) && !window.confirm(t('Änderungen an der Reihenfolge entfernen deine Beobachtungen. Fortfahren?'))) return;
    const next = withoutObservations(steps);
    const moved = next.splice(index, 1)[0]!;
    next.splice(index + by, 0, moved);
    focus.current = index + by;
    update(next);
  }
  const studio = kind === 'studio';
  const site = kind === 'site';
  return <>
    {site && <p>{t('Beginne mit index.html. Folge bis zu drei Links, zum Beispiel zu angebote/index.html.')}</p>}
    <ol className="project-check-steps" ref={list}>
      {steps.map(({ action, target, expected, manual }, i) => {
        function clear() {
          return !manual?.detail || window.confirm(t('Beim Ändern dieses Schritts wird deine Beobachtung entfernt. Fortfahren?'));
        }
        function change(patch: Partial<Step>) {
          if (!('manual' in patch) && !clear()) return;
          const step = { action, target, expected, ...patch };
          if (!step.manual) delete step.manual;
          update(steps.map((s, j) => i === j ? step : s));
        }
        const title = t('Schritt {0}', i + 1);
        const textHint = studio && action === 'text' ? hintId + '-' + i : undefined;
        return <li key={i} aria-label={title}>
          <div className="project-check-row">
            <strong>{title}</strong>
            <div className="project-check-tools">
              {steps.length > 1 && <>
                <button className="icon-button" type="button" disabled={disabled || i === 0}
                  aria-label={t('Schritt {0} nach oben', i + 1)} onClick={() => move(i, -1)}><ArrowUp size={16} aria-hidden /></button>
                <button className="icon-button" type="button" disabled={disabled || i === steps.length - 1}
                  aria-label={t('Schritt {0} nach unten', i + 1)} onClick={() => move(i, 1)}><ArrowDown size={16} aria-hidden /></button>
              </>}
              <button className="icon-button" type="button" disabled={disabled} aria-label={t('Schritt {0} entfernen', i + 1)}
                onClick={() => { if (!clear()) return; focus.current = Math.min(i, steps.length - 2); update(steps.filter((_, j) => i !== j)); }}>
                <X size={15} aria-hidden />
              </button>
            </div>
          </div>
          <div className="project-check-grid">
            {studio && <label>{t('Aktion')}
              <select value={action} disabled={disabled}
                onChange={event => change({ action: event.currentTarget.value as Step['action'], target: '', expected: '' })}>
                {Object.entries(studioActions).map(([key, label]) => <option value={key} key={key}>{t(label)}</option>)}
              </select>
            </label>}
            {(studio || site) && action !== 'standing' && <label>{t(targets[action])}
              <input value={target} aria-describedby={textHint} autoComplete="off" disabled={disabled} maxLength={120} required={site || needsTarget(action)}
                aria-invalid={misplacedCamera(steps, i) || (site || needsTarget(action)) && !target.trim()} onChange={event => change({ target: event.currentTarget.value })} />
            </label>}
            {action === 'text' && <label>{t(studio ? 'Erwarteter Text' : 'Erwartetes Ergebnis')}
              <textarea rows={2} aria-describedby={textHint} autoComplete="off" disabled={disabled} value={expected} maxLength={240} required
                aria-invalid={!expected.trim()} onChange={event => change({ expected: event.currentTarget.value })} />
            </label>}
            {kind === 'project' && <label>{t('Eigener Test (optional)')}
              <select value={manual?.status ?? ''} disabled={disabled}
                onChange={event => {
                  const value = event.currentTarget.value;
                  if (value === 'pass' || value === 'fail') change({ manual: { status: value, detail: manual?.detail ?? '' } });
                  else if (clear()) change({ manual: undefined });
                }}>
                <option value="">{t('Nicht selbst geprüft')}</option>
                <option value="pass">{t('Bestanden')}</option>
                <option value="fail">{t('Fehlgeschlagen')}</option>
              </select>
            </label>}
          </div>
          {textHint && <p id={textHint}>{t('Ein Ausschnitt genügt. Mit einem = am Anfang wie in „=10 Pkt.“ prüfst du den gesamten Text. Bei gleichen Feldnamen nutze einen eindeutigen Pfad wie HUD.Status.Points.')}</p>}
          {kind === 'project' && manual && <label>{t('Eigene Beobachtung')}
            <textarea required rows={2} maxLength={240} placeholder={t('Was war tatsächlich zu sehen?')}
              value={manual.detail} disabled={disabled} aria-invalid={!manual.detail.trim()}
              onChange={event => change({ manual: { ...manual, detail: event.currentTarget.value } })} />
          </label>}
        </li>;
      })}
    </ol>
    {steps.length > 0 && !validSteps(steps, kind) && <p role="status">{t(site
      ? 'Gib lokale HTML-Pfade ohne URL, / am Anfang, .., ? oder # ein. Zwei aufeinanderfolgende Seiten müssen verschieden sein.'
      : steps.at(-1)?.action === 'click'
      ? 'Nach dem letzten Klick fehlt ein sichtbares Ergebnis zum Prüfen.' : steps.some((_, index) => misplacedCamera(steps, index))
        ? 'Prüfe eine Kameraveränderung erst nach einem Klick.' : 'Ergänze die markierten Schritte.')}</p>}
    <button className="text-button project-check-add" type="button" ref={add} disabled={disabled || steps.length >= (site ? 4 : 48)}
      onClick={() => {
        focus.current = steps.length;
        update([...steps, { action: site ? 'page' : studio ? 'visible' : 'text', target: site && !steps.length ? 'index.html' : '', expected: '' }]);
      }}>{t('Schritt hinzufügen')}</button>
  </>;
}
