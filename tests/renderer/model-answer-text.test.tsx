// @vitest-environment jsdom
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it, vi } from 'vitest';
import { ModelAnswerText } from '../../src/renderer/components/ModelAnswerText';
import { TeamManagerReplyItem } from '../../src/renderer/components/TeamManagerReplyItem';

function render(text: string) {
  const host = document.createElement('p');
  host.innerHTML = renderToStaticMarkup(<ModelAnswerText text={text} />);
  return host;
}

it('keeps newlines and unpaired markers and treats code as literal text inside bold answers', () => {
  const answer = render('**Teste `status`** und `**raw**`.\n**offen und `offen');
  expect(answer.textContent).toBe('Teste status und **raw**.\n**offen und `offen');
  expect(answer.querySelector('strong code')?.textContent).toBe('status');
  expect(answer.querySelectorAll('code')).toHaveLength(2);
  expect(answer.querySelectorAll('strong')).toHaveLength(1);
});

it('does not interpret raw HTML, Markdown destinations or wiki links as interactive elements', () => {
  const text = '<img src=x onerror=alert(1)> [Link](https://example.test/) [[Notiz]] <a href="x">text</a>';
  const answer = render(`**${text}** \`<script>run()</script>\``);
  expect(answer.textContent).toBe(text + ' <script>run()</script>');
  expect(answer.querySelector('img, a, button, script, [onerror]')).toBeNull();
});

it('formats a model reply while leaving the quoted human question and source controls intact', () => {
  const raw = '**Wichtig** für `status`';
  const date = '2026-01-01T10:00:00Z';
  const reply = { id: 'reply', projectId: 'project', mutationId: 'send', sourceMessageId: 'question',
    sourceCreatedAt: date, topicCardId: null, body: raw, question: raw, citedMessageIds: ['question'],
    agentId: 'agent', agentName: 'Manager', createdAt: date };
  const host = document.createElement('ol');
  host.innerHTML = renderToStaticMarkup(<TeamManagerReplyItem reply={reply} visibleMessageIds={new Set(['question'])}
    onOpenSource={vi.fn()} onLoadSource={vi.fn()} />);
  expect(host.querySelector('.team-manager-reply-question')?.textContent).toBe('Gefragt: ' + raw);
  expect(host.querySelector('.model-answer-text strong')?.textContent).toBe('Wichtig');
  expect(host.querySelector('.model-answer-text code')?.textContent).toBe('status');
  expect(host.querySelector('[aria-label="Quellnachricht question anzeigen"]')).not.toBeNull();
  expect(reply.body).toBe(raw);
});
