import { useMemo } from 'react';
import { useUiLanguage } from '../ui-language';
import { guideLabels } from './design-guide-language';

interface Range { text: string; changed: boolean }

/** Both inputs are limited to 900 characters. Match whole words, including scripts without spaces. */
function compare(before: string, after: string, language: string) {
  const segmenter = new Intl.Segmenter(language, { granularity: 'word' });
  const a = Array.from(segmenter.segment(before), item => item.segment);
  const b = Array.from(segmenter.segment(after), item => item.segment);
  const matches = Array.from({ length: a.length + 1 }, () => new Uint16Array(b.length + 1));
  for (let i = a.length - 1; i >= 0; i--)
    for (let j = b.length - 1; j >= 0; j--)
      matches[i]![j] = a[i] === b[j] ? 1 + matches[i + 1]![j + 1]!
        : Math.max(matches[i + 1]![j]!, matches[i]![j + 1]!);

  const oldText: Range[] = [], newText: Range[] = [];
  function append(target: Range[], text: string, changed: boolean) {
    const last = target.at(-1);
    if (last && last.changed === changed) last.text += text;
    else target.push({ text, changed });
  }
  let i = 0, j = 0;
  while (i < a.length || j < b.length) {
    if (a[i] === b[j]) {
      append(oldText, a[i++]!, false);
      append(newText, b[j++]!, false);
    } else if (j === b.length || i < a.length && matches[i + 1]![j]! >= matches[i]![j + 1]!) {
      append(oldText, a[i++]!, true);
    } else append(newText, b[j++]!, true);
  }
  return { oldText, newText };
}

export function DesignRuleChange({ before, after, disabled, onApply, onDiscard }: {
  before: string; after: string; disabled: boolean; onApply: () => void; onDiscard: () => void;
}) {
  const language = useUiLanguage();
  const t = guideLabels(language);
  const { oldText, newText } = useMemo(() => compare(before, after, language), [before, after, language]);
  return <section className="design-rule-review" aria-label={t('review')}>
    {before && <div><h3>{t('previous')}</h3>
      <p>{oldText.map((item, index) => item.changed ? <del key={index}>{item.text}</del> : item.text)}</p>
    </div>}
    <div><h3>{t('proposed')}</h3>
      <p>{newText.map((item, index) => item.changed ? <ins key={index}>{item.text}</ins> : item.text)}</p>
    </div>
    <p className="design-guide-note">{t('applyHint')}</p>
    <div className="design-guide-actions">
      <button type="button" className="primary-button" disabled={disabled} onClick={onApply}>{t('apply')}</button>
      <button type="button" className="secondary-button" disabled={disabled} onClick={onDiscard}>{t('discard')}</button>
    </div>
  </section>;
}
