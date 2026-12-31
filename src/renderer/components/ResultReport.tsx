import { useState } from 'react';
import { parseMemoryBlocks } from '../../shared/memory-links';
import type { LanguagePreference } from '../language';
import { feedCopy } from './agent-feed-copy';
import { ModelAnswerText } from './ModelAnswerText';
import { resultReviewText } from './result-review-language';
import './result-report.css';

/** The final answer of a run as the agent wrote it. Only its own text, with simple formatting. */
export function ResultReport({ text, language }: { text: string; language: LanguagePreference }) {
  const [whole, setWhole] = useState(false);
  const long = text.length > 900 || text.split('\n').length > 14;
  return <>
    <div className="result-report" data-clamped={long && !whole || undefined}>{parseMemoryBlocks(text).map((block, index) => {
      if (block.kind === 'code') return <pre key={index} tabIndex={0}><code>{block.text}</code></pre>;
      if (block.kind === 'list') return <ul key={index}>{block.items.map((item, i) => <li key={i}><ModelAnswerText text={item} /></li>)}</ul>;
      if (block.kind === 'heading') return <h5 key={index}><ModelAnswerText text={block.text} /></h5>;
      if (block.kind === 'quote') return <blockquote key={index}><ModelAnswerText text={block.text} /></blockquote>;
      return <p key={index}><ModelAnswerText text={block.text} /></p>;
    })}</div>
    {long && <button type="button" className="text-button result-report-more" aria-expanded={whole} onClick={() => setWhole(!whole)}>
      {whole ? feedCopy(language)('less') : resultReviewText(language)('whole')}</button>}
  </>;
}
