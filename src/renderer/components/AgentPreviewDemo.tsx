import { maxOfflineDemoSteps, type OfflineDemo } from '../../shared/agent-preview';
import type { previewText } from './agent-preview-language';

interface Props {
  t: typeof previewText[keyof typeof previewText];
  demo?: OfflineDemo;
  disabled: boolean;
  note: string;
  onNote: (value: string) => void;
  onAction: (op: 'demo-start' | 'demo-replay' | 'demo-discard') => void;
}

export function AgentPreviewDemo({ t, demo, disabled, note, onNote, onAction }: Props) {
  if (!demo) return <div className="agent-preview-row">
    <button type="button" className="text-button" disabled={disabled}
      onClick={() => onAction('demo-start')}>{t.demoStart}</button>
    <p>{t.demoHint}</p>
  </div>;

  const matched = demo.state === 'matched';
  const start = `${t.demoOrigin} ${demo.startY} px`;
  // Only the visible numbered actions, never labels, selectors or preview text.
  const steps = demo.steps.map(step => step.kind === 'toggle'
    ? `${t.demoSection} ${step.index + 1} ${step.open ? t.opened : t.folded} (${step.y} px)`
    : `${t[step.kind]} (${step.y} px)`);
  const summary = [`${t.demoOffline} · ${start}`, ...steps.map((text, i) => `${i + 1}. ${text}`)].join(' · ');
  const next = note ? note + ' · ' + summary : summary;
  const included = note.includes(summary);
  const full = next.length > 240 && !included;
  return <div className="agent-preview-demo">
    <p role="status">{matched ? t.demoMatched : <strong>{t.demoRecording} · {steps.length}/{maxOfflineDemoSteps}</strong>}</p>
    {!matched && <p>{steps.length >= maxOfflineDemoSteps ? t.demoLimit : t.demoGuide}</p>}
    <p>{start}</p>
    {steps.length > 0 && <ol>{steps.map((text, i) => <li key={i}>{text}</li>)}</ol>}
    <div className="agent-preview-row">
      {matched
        ? <button type="button" className="secondary-button" disabled={disabled || full || included}
          onClick={() => onNote(next)}>{t.demoAdd}</button>
        : <button type="button" className="secondary-button" disabled={disabled || !steps.length}
          onClick={() => onAction('demo-replay')}>{t.demoReplay}</button>}
      <button type="button" className="text-button" disabled={disabled}
        onClick={() => onAction('demo-discard')}>{matched ? t.demoEnd : t.demoDiscard}</button>
    </div>
    {matched && full && <p role="status">{t.demoSpace}</p>}
  </div>;
}
