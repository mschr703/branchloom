import { LabelMark, useLabelColor } from './LabelMark';

/** Both boards display only labels included in the caller's card projection. */
export function BoardCardLabels({ labels, id, expanded = false }: {
  labels?: readonly string[]; id?: string; expanded?: boolean;
}) {
  const color = useLabelColor();
  if (!labels?.length) return null;
  const visible = expanded ? labels : labels.slice(0, 3);
  const rest = labels.slice(visible.length);
  return <span className="task-card-metadata" id={id}>
    {visible.map(label => <span className="card-label" key={label} title={label}><LabelMark color={color(label)} />{label}</span>)}
    {rest.length > 0 && <span className="card-label" title={rest.join(', ')} aria-label={rest.join(', ')}>+{rest.length}</span>}
  </span>;
}
