import { useId, type ReactNode, type Ref } from 'react';
import type { LucideIcon } from 'lucide-react';
import './setting-rows.css';

/** Stands beside the title of a subject, so that the eye finds it before it reads. */
export const SettingIcon = ({ icon: Icon }: { icon: LucideIcon }) => <span className="setting-icon" aria-hidden="true"><Icon size={18} strokeWidth={1.8} /></span>;

/** One subject of the settings. What it changes stands on the left, its control on the right. */
export function SettingGroup({ title, icon, hint, id, className = '', action, children, ref }: {
  title: string; icon?: LucideIcon; hint?: ReactNode; id?: string; className?: string; action?: ReactNode; children?: ReactNode; ref?: Ref<HTMLDivElement>;
}) {
  const own = useId(), heading = id ?? own;
  return <div className={`setting-group ${className}`.trim()} role="group" aria-labelledby={heading} ref={ref}>
    {icon && <SettingIcon icon={icon} />}
    <div className="setting-group-heading"><div><h4 id={heading}>{title}</h4>{hint && <p>{hint}</p>}</div>{action}</div>
    {children}
  </div>;
}

const Label = ({ label, hint }: { label: ReactNode; hint?: ReactNode }) => <span className="setting-row-label">{label}{hint && <small>{hint}</small>}</span>;

export function SettingSwitch({ label, hint, checked, disabled, name, className = '', onChange }: {
  label: ReactNode; hint?: ReactNode; checked: boolean; disabled?: boolean; name?: string; className?: string; onChange: (checked: boolean) => void;
}) {
  return <label className={`setting-row ${className}`.trim()}><Label label={label} hint={hint} />
    <input type="checkbox" className="setting-switch" name={name} checked={checked} disabled={disabled} onChange={event => onChange(event.target.checked)} /></label>;
}

/** The third value of an option stands for one that cannot be chosen right now. */
export function SettingSelect<T extends string | number>({ label, hint, value, options, name, disabled, onChange }: {
  label: string; hint?: ReactNode; value: T; options: readonly (readonly [value: T, text: string, disabled?: boolean])[]; name?: string; disabled?: boolean; onChange: (value: T) => void;
}) {
  return <label className="setting-row"><Label label={label} hint={hint} />
    <select name={name} value={value} disabled={disabled} onChange={event => { const chosen = options.find(([item]) => String(item) === event.target.value); if (chosen) onChange(chosen[0]); }}>
      {options.map(([item, text, unusable]) => <option key={item} value={item} disabled={unusable}>{text}</option>)}
    </select></label>;
}

/** A row for a control that brings its own state. It names itself after the row with aria-labelledby. */
export function SettingRow({ label, hint, id, className = '', children }: { label: ReactNode; hint?: ReactNode; id?: string; className?: string; children: ReactNode }) {
  return <div className={`setting-row ${className}`.trim()}><span className="setting-row-label"><span id={id}>{label}</span>{hint && <small>{hint}</small>}</span>{children}</div>;
}

/** A few choices that are worth seeing side by side. */
export function SettingChoice<T extends string>({ label, hint, value, options, disabled, onChange }: {
  label: string; hint?: string; value: T; options: readonly (readonly [T, string])[]; disabled?: boolean; onChange: (value: T) => void;
}) {
  const id = useId();
  return <div className="setting-row" role="radiogroup" aria-labelledby={id}>
    <span className="setting-row-label" id={id}>{label}{hint && <small>{hint}</small>}</span>
    <span className="setting-choice">{options.map(([item, text]) => <label key={item}>
      <input type="radio" name={id} value={item} checked={value === item} disabled={disabled} onChange={() => onChange(item)} /><span>{text}</span></label>)}</span>
  </div>;
}

/** Stands at the title of a group and says that its last change was kept. Render it empty before that, or a screen reader misses it. */
export const SettingSaved = ({ children }: { children: ReactNode }) => <span role="status" className="setting-saved">{children}</span>;
