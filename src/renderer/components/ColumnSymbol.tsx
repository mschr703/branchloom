import { Bug, CircleCheck, CodeXml, Eye, FlaskConical, Hourglass, Inbox, Layers2, Lightbulb, ListTodo, PackageCheck, Palette, Play, Terminal, type LucideIcon } from 'lucide-react';
import type { ColumnSymbol } from '../../shared/column-plan';

const icons: Record<ColumnSymbol, LucideIcon> = {
  default: Layers2, inbox: Inbox, idea: Lightbulb, list: ListTodo, design: Palette, code: CodeXml,
  test: FlaskConical, review: Eye, wait: Hourglass, bug: Bug, ship: PackageCheck, done: CircleCheck,
};

/** The chosen symbol of a column. An agent sign stays next to it, so nobody misses that a column works by itself. Without a label nothing is known about an agent. */
export function ColumnIndicator({ symbol, agent, label }: { symbol?: ColumnSymbol; agent?: 'automatic' | 'manual'; label?: string }) {
  const Agent = agent === 'automatic' ? Play : Terminal;
  return <>
    {(symbol || !agent) && <span className="column-indicator" {...(symbol || !label ? { 'aria-hidden': true } : { role: 'img', 'aria-label': label, title: label })}>
      <ColumnSymbolIcon symbol={symbol} /></span>}
    {agent && <span className="column-indicator" role="img" aria-label={label} title={label}><Agent size={agent === 'automatic' ? 13 : 14} aria-hidden="true" /></span>}
  </>;
}

/** Decoration next to a name or label, never the only way to tell a column. */
export function ColumnSymbolIcon({ symbol = 'default', size = 14 }: { symbol?: ColumnSymbol; size?: number }) {
  const Icon = icons[symbol];
  return <Icon size={size} aria-hidden="true" />;
}
