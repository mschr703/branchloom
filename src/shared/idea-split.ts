/** One mixed note becomes a rule and a task. The original stays unchanged and leads to both. */
export type IdeaPart = { title: string; body: string };
export type IdeaSplitInput = { projectId: string; ideaId: string; expectedUpdatedAt: string; task: IdeaPart; rule: IdeaPart; confirmed: true };
export type IdeaSplitResult = { taskId: string; ruleId: string };
export type IdeaSplitRole =
  /** undo is true while nobody has worked with the parts. */
  | ({ role: 'source'; undo: boolean } & IdeaSplitResult)
  | { role: 'task' | 'rule'; sourceId: string };

/** gap is the exact text before the passage. */
export type IdeaPassage = { text: string; gap: string };

/** Sentences and lines, so that each one can go to the rule or to the task. No model reads the text here. */
export function ideaPassages(value: string): IdeaPassage[] {
  const text = value.trim(), passages: IdeaPassage[] = [];
  // A new sentence starts after its punctuation. Short forms such as "z. B." and numbers stay together.
  const breaks = /(?<!\s)\s*\n\s*|(?<!(?:^|[^\p{L}])\p{L}[.])(?<=[.!?…][”“"»)]?)[ \t]+(?=[\p{Lu}„“"«¿¡(])|(?<=[。！？])[ \t]*(?=\S)/gu;
  let start = 0, gap = '';
  for (const match of text.matchAll(breaks)) {
    if (match.index <= start) continue;
    passages.push({ text: text.slice(start, match.index), gap });
    gap = match[0]; start = match.index + gap.length;
  }
  if (start < text.length) passages.push({ text: text.slice(start), gap });
  return passages;
}

/** The kept passages in their order. The widest skipped gap wins, so separate paragraphs never run together. */
export function joinPassages(passages: IdeaPassage[], keep: (index: number) => boolean): string {
  const width = (gap: string) => gap.split('\n').length;
  let result = '', gap = '';
  passages.forEach((passage, index) => {
    if (width(passage.gap) > width(gap) || !gap) gap = passage.gap;
    if (!keep(index)) return;
    result += (result ? gap : '') + passage.text;
    gap = '';
  });
  return result;
}

export function passageTitle(text: string): string {
  return text.trim().replace(/^(?:[-*•#>\s]+|\d+[.)]\s+)/, '').replace(/[.:;,\s]+$/, '').replace(/\s+/g, ' ').slice(0, 100).trim();
}
