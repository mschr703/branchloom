import type { ReactNode } from 'react';
import { memorySpans, type MemorySpan } from '../../shared/memory-links';
import './model-answer-text.css';

function inline(span: MemorySpan, index: number): ReactNode {
  if (span.kind === 'code') return <code key={index}>{span.text}</code>;
  if (span.kind === 'strong') return <strong key={index}>{span.children.map(inline)}</strong>;
  // Keep even wiki references as literal text. Only verified source controls can navigate.
  return span.text;
}

export function ModelAnswerText({ text }: { text: string }) {
  return <span className="model-answer-text">{memorySpans(text).map(inline)}</span>;
}
