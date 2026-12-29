// Inspect only the pane about to be removed, including any hidden tabs.
// The markers contain a translated question or a flag, never the draft.
export function canLeaveFeedback(scope: ParentNode | null = document): boolean {
  if (scope?.querySelector('[data-feedback-saving]')) return false;
  const question = scope?.querySelector<HTMLElement>('[data-feedback-discard]')?.dataset.feedbackDiscard;
  return !question || window.confirm(question);
}

// The results dialog keeps Workflows mounted. Reading the same round a second
// time would invalidate its one-use grant even when there is no draft text yet.
export function focusOpenRoundEditor(): boolean {
  const editor = document.querySelector<HTMLElement>('.wf-round-results [data-feedback-editor]');
  if (!editor) return false;
  const field = editor.querySelector<HTMLElement>('textarea:enabled, select:enabled, button:enabled');
  field?.focus();
  return true;
}

export function canCloseResults() {
  return canLeaveFeedback(document.querySelector('dialog.project-result-view'));
}
