import { passageTitle } from '../../shared/idea-split';
import type { PlanningDivision } from '../../shared/project-planning';
import type { LanguagePreference } from '../language';
import { ideaSplitText } from './idea-split-language';
import { planningText } from './project-planning-language';

/** A blank name falls back to the last one. */
function Name({ className, label, value, disabled, onChange }: { className: string; label: string; value: string; disabled: boolean; onChange(value: string): void }) {
  return <label className="pp-field">{label}
    <input key={value} className={className} autoComplete="off" maxLength={160} defaultValue={value} disabled={disabled}
      onKeyDown={event => { if (event.key === 'Enter') event.currentTarget.blur(); }}
      onBlur={event => {
        const name = event.target.value.trim() || value;
        event.target.value = name;
        if (name !== value) onChange(name);
      }} />
  </label>;
}

/** Which sentences of a mixed note are the task. Everything else stays the rule. */
export function PlanningDivisionEditor({ title, passages, division, language, disabled, onChange }: {
  title: string; passages: string[]; division?: PlanningDivision; language: LanguagePreference; disabled: boolean; onChange(division: PlanningDivision): void;
}) {
  const s = ideaSplitText(language), t = planningText(language, true);
  const task = division?.task ?? [];
  const nameOf = (numbers: number[]) => passageTitle(passages[Math.min(...numbers)] ?? '');
  const toggle = (index: number) => {
    const next = task.includes(index) ? task.filter(number => number !== index) : [...task, index].sort((a, b) => a - b);
    // The name follows the first ticked sentence until somebody writes another one.
    const own = division?.title && division.title !== nameOf(task) ? division.title : nameOf(next);
    onChange({ title: own, ruleTitle: division?.ruleTitle || title, task: next });
  };
  return <section className="pp-division" aria-label={s('heading')}>
    <b>{s('heading')}</b>
    <p>{s('pick')}</p>
    <ul>{passages.map((text, index) => <li key={index}><label className="pp-choice">
      <input type="checkbox" checked={task.includes(index)} disabled={disabled} onChange={() => toggle(index)} /><span>{text}</span></label></li>)}</ul>
    {!task.length ? <small role="status">{s('noTask')}</small> : task.length === passages.length ? <small role="status">{s('noRule')}</small> : <>
      <Name className="pp-task-title" label={s('taskTitle')} value={division!.title} disabled={disabled} onChange={name => onChange({ ...division!, title: name })} />
      <Name className="pp-rule-title" label={s('ruleTitle')} value={division!.ruleTitle} disabled={disabled} onChange={name => onChange({ ...division!, ruleTitle: name })} />
      <small>{t('divisionHint')}</small>
    </>}
  </section>;
}
