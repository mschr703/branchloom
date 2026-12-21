import { describe, expect, it } from 'vitest';
import { mentionsBoard } from '../../src/renderer/components/chat-board-context';

describe('chat board context', () => {
  it.each([
    'was steht gerade im Kanban', 'Karte #42 verschieben', 'welche Karten stehen in Review',
    'Nenne die Spalten.', 'Zeig das Kanbanboard!', 'Welche Aufgaben sind offen?', 'Öffne das Board.',
    'add a task', 'Which cards are blocked?', 'Move this to the next column', 'Show my BOARDS!',
    'Affiche le tableau.', 'Quelles cartes sont à revoir ?', 'Crée une ta\u0302che', 'Change de colonne.',
    'Что на доске?', 'Перемести карточку в «Готово»', 'Сколько открытых задач?', 'Покажи все столбцы.',
    '列出看板上的内容', '移动这张卡片', '添加一个任务', '这是哪一列？', '现在有几张卡片？',
    'What about #42?', 'Wie weit ist #７?', 'Move #a1B2c3 to Review', 'Archiviere #6a3d08ff',
    '添加一列', '请把#42归档', 'Déplace #65ab21.', 'Перемести #abcdef.', 'Aufgabenliste anzeigen',
    'PR #42 ist erledigt. Bitte #37 verschieben.',
    'Which cardId is missing?', 'Zeig mir die Spalten-ID', 'Move a card from the whiteboard to the board.',
    'Neben der Kreditkarte ist auch die Aufgabe falsch.', 'Du tableau blanc au tableau Kanban',
  ])('recognizes explicit references in “%s”', text => {
    expect(mentionsBoard(text)).toBe(true);
  });

  it.each([
    '', 'Was steht gerade an?', 'Review', 'To do', 'Move this to Done', 'Was ist offen?', 'Liste die IDs.',
    'Whiteboard', 'White-Board', 'Wechsel zur Mini-Map', 'Tastatur', 'Kreditkarte', 'Kredit-Karte',
    'Visitenkarten', 'Kartenhaus', 'Aufgabenstellung', 'Spielkarten', 'Zeitspaltenbreite',
    'Fix my keyboard', 'white board', 'onboarding', 'dashboard', 'clipboard', 'board game', 'board meeting',
    'credit cards', 'business card', 'Task Manager', 'taskbar', 'postcards', 'columnist', 'discard this',
    'tableau blanc', 'tableau de bord', 'carte de crédit', 'carte bancaire', 'le clavier',
    'покажи мини-карту', 'кредитная карта', 'белая доска', 'диспетчер задач', 'клавиатура',
    '打开白板', '打开小地图', '信用卡', '键盘', '列出文件', '这是列表', '任务管理器', '任务栏',
    'PR #42', 'issue #37', 'color #123', 'background: #aabbcc', 'Farbe #c0ffee', '#work',
    'Whiteboard #42', 'Whiteboard-Karte', 'Mini-Map #123', 'background: #123', 'color: #987', '##12',
    'https://example.org/board/cards/#42', '9d935637-e273-41d7-ae40-e2e908c026f1',
  ])('ignores unrelated language in “%s”', text => {
    expect(mentionsBoard(text)).toBe(false);
  });
});
