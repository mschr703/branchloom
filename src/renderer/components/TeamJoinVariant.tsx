import { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { jointMessage } from '../../shared/team-joint-messages';
import type { JointResult, JointScope } from '../../shared/team-joint-result';
import type { TeamManagerCheck } from '../../shared/team-manager-coordination';
import type { JoinPoint } from '../../shared/team-join-point';
import { direction, joinBasis, joinVariant, type JoinCurve, type JoinIssue, type JoinVariant } from '../../shared/team-join-variant';
import { languageLocale } from '../language';
import { useVariantText } from './team-join-variant-language';
import './team-join-variant.css';

const errors = {
  invalid: 'Prüfe die Koordinaten, die Richtung und die Grenzwerte.',
  unchanged: 'Keine Änderung eingegeben.',
  unit: 'Die Einheiten unterscheiden sich. Miss beide Seiten in derselben Einheit.',
  profile: 'Breite oder Höhe weicht ab. Die beiden Enden müssen zuerst zusammenpassen.',
  direction: 'Von diesem Punkt führt die Verbindung zurück. Prüfe Richtung und Ausgangspunkt.',
  grade: 'Die Steigung ist nicht gesichert. Prüfe einen weiter entfernten Ausgangspunkt.',
  radius: 'Der Mindestradius ist nicht gesichert. Prüfe einen früheren Ausgangspunkt oder eine andere Richtung.',
  bounds: 'Die Kurve liegt außerhalb des zulässigen Bereichs.',
  connection: 'Lage oder Richtung des Anschlusses stimmt nach der Anpassung nicht.',
} as const satisfies Record<JoinIssue, string>;

function Geometry({ previous, variant }: { previous: JoinPoint; variant: JoinVariant }) {
  const { end, curve } = variant;
  const t = useVariantText();
  type Point = Pick<JoinPoint, 'x' | 'z'>;
  const points = [previous, end, ...(curve?.controls ?? [])];
  const range = (axis: keyof Point) => {
    const values = points.map(p => p[axis]);
    return [Math.min(...values), Math.max(...values)] as const;
  };
  const [left, right] = range('x'), [low, high] = range('z');
  const scale = Math.min(364 / (right - left || 1), 102 / (high - low || 1));
  const x = (p: Point) => 210 + (p.x - (left + right) / 2) * scale;
  const y = (p: Point) => 79 - (p.z - (low + high) / 2) * scale;
  const at = (p: Point) => x(p) + ',' + y(p);
  const c = curve?.controls;
  function marker(p: JoinPoint, past: boolean) {
    const d = direction(p.heading);
    return <g className={past ? 'join-old' : 'join-end'}><circle cx={x(p)} cy={y(p)} r={past ? 7 : 4} />
      <line x1={x(p)} y1={y(p)} x2={x(p) + 22 * d.x} y2={y(p) - 22 * d.z} /></g>;
  }
  return <figure>
    <svg role="img" aria-label={t('Draufsicht · X nach rechts, Z nach oben')} viewBox="0 0 420 158">
      {c ? <>
        <path d={'M' + at(c[0]) + ' C' + c.slice(1).map(at).join(' ')} />
        <rect x={x(c[0]) - 4} y={y(c[0]) - 4} width="8" height="8" />
      </> : <path className="join-old" d={'M' + at(previous) + ' L' + at(end)} />}
      {marker(previous, true)}{marker(end, false)}
    </svg>
    <figcaption>{t('Draufsicht · X nach rechts, Z nach oben')}<br />{t('Ring · bisheriges Ende. Punkt · neues Ende.')}
      {curve && ' ' + t('Quadrat · fester Punkt.')}</figcaption>
  </figure>;
}

// The last control edge gives the signed tangent at the join. maxGrade bounds the whole curve.
function endGrade(curve: JoinCurve, locale: string) {
  const [, , before, end] = curve.controls;
  const grade = (end.y - before.y) / Math.hypot(end.x - before.x, end.z - before.z);
  return new Intl.NumberFormat(locale, { style: 'percent', signDisplay: 'exceptZero', maximumSignificantDigits: 3 }).format(grade);
}

const fields = ['x', 'y', 'z', 'heading'] as const;
type Field = typeof fields[number] | 'width' | 'height' | 'minRadius' | 'maxGrade';
const captions = { x: 'X', y: 'Y', z: 'Z', heading: 'Richtung (°)', width: 'Breite', height: 'Höhe',
  minRadius: 'Mindestradius', maxGrade: 'Max. Steigung (%)' } as const;

export function TeamJoinVariant({ check, scope, result, disabled, onBusy, invalidate }: {
  check: TeamManagerCheck; scope: JointScope; result: JointResult; disabled: boolean;
  onBusy: (busy: boolean) => void; invalidate: (reason: unknown) => void;
}) {
  const t = useVariantText();
  const basis = useMemo(() => joinBasis(check, result), [check, result]);
  const [fixed, setFixed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [answer, setAnswer] = useState<JoinIssue | (JoinVariant & { measured: JoinPoint })>();
  const request = useRef(0);
  const revision = useRef(0);
  const pending = useRef(false);
  useLayoutEffect(() => () => { request.current++; if (pending.current) onBusy(false); }, [onBusy]);
  if (!basis) return null;
  const { owner, other, ownerFile, otherFile } = basis;
  const { commit, fingerprint } = result;

  const field = (name: Field, anchor = false) => <label key={name}>
    {name === 'x' || name === 'y' || name === 'z' ? captions[name] : t(captions[name])}
    <input name={(anchor ? 'fixed-' : '') + name} type="text" inputMode="decimal" maxLength={14}
      defaultValue={anchor || name === 'minRadius' || name === 'maxGrade' ? '' : owner[name]} />
  </label>;

  async function inspect(form: HTMLFormElement) {
    if (pending.current || disabled || !basis) return;
    const data = new FormData(form);
    const number = (name: string, fraction = false) => {
      const raw = String(data.get(name) ?? '').trim().replace(',', '.');
      return (fraction ? /^\d+(?:\.\d+)?$/ : /^-?\d+$/).test(raw) ? Number(raw) : NaN;
    };
    const position = (prefix: string) => ({ x: number(prefix + 'x'), y: number(prefix + 'y'),
      z: number(prefix + 'z'), heading: number(prefix + 'heading') });
    const moved = { ...position(''), width: number('width'), height: number('height'), unit: data.get('unit') as JoinPoint['unit'] };
    const variant = joinVariant(basis, moved, fixed ? { fixed: { ...other, ...position('fixed-') },
      minRadius: number('fixed-minRadius', true), maxGrade: number('fixed-maxGrade', true) } : undefined);
    if (typeof variant === 'string') { setAnswer(variant); return; }
    const token = ++request.current, edit = revision.current;
    pending.current = true;
    setAnswer(undefined); setBusy(true); onBusy(true);
    try {
      // A list read verifies both original grants, the receipt and actual checkout twice.
      // No new test is registered and none of the alternate coordinates leave this form.
      const current = await window.studio.checkTeamJointResult({ ...scope, action: 'list', commit, fingerprint, confirmed: true });
      if (token !== request.current) return;
      if (current.commit !== commit || current.fingerprint !== fingerprint) throw Error(jointMessage.changed);
      if (edit === revision.current) setAnswer({ ...variant, measured: moved });
    } catch (reason) { if (token === request.current) invalidate(reason); }
    finally { if (token === request.current) { pending.current = false; setBusy(false); onBusy(false); } }
  }

  return <details className="join-variant">
    <summary>{t('Versetzten Anschluss prüfen')}</summary>
    <p>{t('Neue Messung für {0} eintragen. Beide Entwürfe bleiben unverändert.', ownerFile)}</p>
    <p>{t('Bisher')} · {owner.x}, {owner.y}, {owner.z} {owner.unit} · {owner.heading}° · {owner.width} × {owner.height} {owner.unit}</p>
    <form noValidate onChange={() => { revision.current++; setAnswer(undefined); }} onSubmit={event => {
      event.preventDefault(); void inspect(event.currentTarget);
    }}>
      <fieldset disabled={disabled || busy}>
        <legend>{t('Neue Lage')} · {ownerFile}</legend>
        <div className="join-values">{fields.map(name => field(name))}</div>
        <details><summary>{t('Maße und Einheit')}</summary>
          <div className="join-values">{field('width')}{field('height')}
            <label>{t('Einheit')}<select name="unit" defaultValue={owner.unit}>
              {['stud', 'm', 'cm'].map(unit => <option key={unit}>{unit}</option>)}
            </select></label>
          </div>
        </details>
        <label className="join-fixed"><input type="checkbox" checked={fixed} onChange={e => setFixed(e.currentTarget.checked)} />
          {t('Nur ab einem festen Punkt neu verbinden')}</label>
        {fixed ? <fieldset>
          <legend>{t('Fester Punkt')} · {otherFile} · {other.unit}</legend>
          <p>{t('Die Richtung zeigt zum neuen Ende. 0° zeigt nach +Z, 90° nach +X.')}</p>
          <div className="join-values">{fields.map(name => field(name, true))}{field('minRadius', true)}{field('maxGrade', true)}</div>
        </fieldset> : <p>{t('Nur für ein frei bewegliches Ende von {0}.', otherFile)}</p>}
        <button type="submit" className="secondary-button" aria-busy={busy}>
          {busy ? t('Prüfung läuft …') : t('Variante prüfen')}</button>
      </fieldset>
    </form>
    {typeof answer === 'string' ? <p role="status">{t(errors[answer])}</p> : answer &&
      <div className="join-answer" role="status">
        <strong>{answer.curve ? t('Radius und Steigung innerhalb der Vorgaben') : t('Freies Ende passt rechnerisch')} · <bdi>{otherFile}</bdi></strong>
        <p>{t('Gleiche Lage und Maße am Anschluss')} · {answer.measured.width} × {answer.measured.height} {answer.measured.unit}
          {' · '}{answer.measured.heading}° ↔ {answer.end.heading}°</p>
        <p>{other.x}, {other.y}, {other.z} · {other.heading}° → {answer.end.x}, {answer.end.y}, {answer.end.z} {other.unit} · {answer.end.heading}°</p>
        <p>ΔX {answer.move.x} · ΔY {answer.move.y} · ΔZ {answer.move.z} {answer.end.unit} · {answer.move.rotation}°</p>
        <Geometry previous={other} variant={answer} />
        {answer.curve && <p>{t('Max. Steigung (%)')} ≤ {Math.ceil(answer.curve.maxGrade * 100) / 100}
          {' · '}{answer.curve.minRadius === null ? t('Gerade') : t('Mindestradius') + ' ≥ ' + Math.floor(answer.curve.minRadius * 100) / 100 + ' ' + answer.end.unit}</p>}
        {answer.curve ? <>
          <p>{t('Längsneigung am neuen Ende ≈ {0}. Die Neigung dahinter ist unbekannt.', endGrade(answer.curve, languageLocale(t.language)))}</p>
          <p>{t('Bei einem Knick kann ein Fahrzeug aufsetzen. Prüfe Kollisionen und beide Fahrtrichtungen in der Testkopie.')}</p>
        </> : <>
          <p>{t('Ohne festen Punkt bleibt der Verlauf ungeprüft.')}</p>
          <p>{t('Getrennte Vorschau. Kollisionen und Funktion in der Testkopie prüfen.')}</p>
        </>}
        <details><summary>{t('Koordinaten der Variante')}</summary>
          <pre>{JSON.stringify(answer.end, null, 2)}</pre>
          {answer.curve && <><p>{t('Kontrollpunkte der kubischen Bézierkurve')}</p>
            <pre>{JSON.stringify(answer.curve.controls, null, 2)}</pre></>}
        </details>
      </div>}
  </details>;
}
