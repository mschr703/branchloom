import type { ChatSource, ProjectChatReply, ProjectChatSuggestion } from '../shared/project-chat';
import type { StudioAPI, WhiteboardNode } from '../shared/types';
import { chatSavedText } from './components/chat-saved-text-language';
import { chatSourceKinds, projectChatText } from './components/project-chat-language';
import type { LanguagePreference } from './language';

/** An edited outline the way it is saved, with its steps below the text. */
export function outlineText(draft: ProjectChatSuggestion, language: LanguagePreference): string {
  const steps = draft.steps.map((step) => step.trim()).filter(Boolean);
  return [draft.body.trim(), steps.length ? `${chatSavedText.text(language, 'Schritte:')}\n${steps.map((step) => `- ${step}`).join('\n')}` : '']
    .filter(Boolean).join('\n\n');
}

/** Ideas and decisions are private and a whiteboard can be shared later, so a note leaves out their titles. */
function sourceLine({ kind, sourceId, title }: ChatSource, kinds: ReturnType<typeof chatSourceKinds>): string {
  const plain = (text: string) => text.replace(/[\s\p{Cc}]+/gu, ' ').trim();
  const name = [kinds[kind], kind === 'idea' || kind === 'decision' ? '' : plain(title)].filter(Boolean).join(' · ');
  // The title of a piece of code already is its path with the lines.
  return kind === 'code' ? `- ${name}` : `- ${name} (${kind === 'commit' ? '' : '#'}${plain(sourceId.slice(0, 8))})`;
}

/** Prepare a bounded, explicitly saved whiteboard note from an edited chat outline. */
export function prepareChatCanvasNode(projectId: string, reply: ProjectChatReply | null, draft: ProjectChatSuggestion | null, language: LanguagePreference = 'de') {
  if (!reply || !draft || draft.kind !== 'canvas' || reply.index.projectId !== projectId) {
    throw new Error('Der Canvas-Entwurf gehört nicht zu diesem Projekt. Stelle die Frage erneut.');
  }
  const title = draft.title.trim();
  if (!title || title.length > 120) throw new Error('Der Whiteboard-Titel muss 1 bis 120 Zeichen enthalten.');
  if (!draft.body.trim()) throw new Error('Der Whiteboard-Text darf nicht leer sein.');
  const t = chatSavedText.speak(language), kinds = chatSourceKinds(projectChatText[language]);
  const { indexedAt } = reply.index;
  const shown = indexedAt && Number.isFinite(Date.parse(indexedAt))
    ? t('Im Gespräch angezeigte Belege (Stand {0}):', t.date(indexedAt, { dateStyle: 'medium', timeStyle: 'short' })) : t('Im Gespräch angezeigte Belege:');
  const outline = outlineText(draft, language), sources = reply.sources.map((source) => sourceLine(source, kinds)), all = sources.length;
  const note = (listed: number) => {
    const rest = listed === all ? [] : ['- ' + (listed ? t('und {0} weitere', all - listed) : t('{0} {0|Quelle|Quellen}', all))];
    return [outline, ...(all ? [[shown, ...sources.slice(0, listed), ...rest].join('\n'), t('Diese Quellen belegen den später bearbeiteten Entwurf nicht automatisch.')]
      : [t('Im Gespräch ohne Projektquelle entstanden.')])].join('\n\n');
  };
  // The person's own text comes first. Sources that no longer fit are counted.
  let listed = all, description = note(listed);
  while (description.length > 2000 && listed > 0) description = note(--listed);
  if (description.length > 2000) throw new Error(`Der Whiteboard-Text ist zu lang (${description.length}/2000 Zeichen). Kürze Beschreibung oder Schritte.`);
  return { title, description };
}

/** Place a new note in the first unoccupied part of the saved board. */
export function nextChatCanvasPosition(nodes: Pick<WhiteboardNode, 'x' | 'y'>[]): { x: number; y: number } {
  for (let slot = 0; slot <= nodes.length; slot++) {
    const x = 40 + (slot % 4) * 320;
    const y = 40 + Math.floor(slot / 4) * 210;
    if (nodes.every((node) => Math.abs(node.x - x) >= 180 || Math.abs(node.y - y) >= 120)) return { x, y };
  }
  return { x: 40, y: 40 + (nodes.length + 1) * 210 };
}

/** Recheck the active project after the read, immediately before the only write. */
export async function savePreparedChatCanvasNode(
  api: Pick<StudioAPI, 'whiteboard' | 'createWhiteboardNode'>, projectId: string,
  title: string, description: string, isActiveProject: () => boolean,
): Promise<WhiteboardNode> {
  const board = await api.whiteboard(projectId);
  if (!isActiveProject()) throw new Error('Das Projekt wurde gewechselt. Die Skizze wurde nicht gespeichert.');
  return api.createWhiteboardNode({ projectId, title, description, ...nextChatCanvasPosition(board.nodes) });
}
