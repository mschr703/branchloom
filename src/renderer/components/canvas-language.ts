import type { AriaLabelConfig, Edge } from '@xyflow/react';
import type { LanguagePreference } from '../language';
import { phraseBook } from '../phrase-book';

export const canvasPhrases = phraseBook({
  'Ansicht steuern': ['View controls', 'Commandes d’affichage', '视图控件', 'Управление видом'],
  'Vergrößern': ['Zoom in', 'Agrandir', '放大', 'Увеличить'],
  'Verkleinern': ['Zoom out', 'Réduire', '缩小', 'Уменьшить'],
  'Alles einpassen': ['Fit everything', 'Tout ajuster à l’écran', '全部适应屏幕', 'Показать всё целиком'],
  'Anschlusspunkt': ['Connection point', 'Point de connexion', '连接点', 'Точка соединения'],
  'Enter oder Leertaste wählt aus, Esc hebt die Auswahl auf.': ['Enter or Space selects, Esc clears the selection.', 'Entrée ou Espace sélectionne, Échap annule la sélection.', '按 Enter 或空格键选择，按 Esc 取消选择。', 'Enter или пробел выделяет, Esc снимает выделение.'],
  'Neue Position: {0}, {1}': ['New position: {0}, {1}', 'Nouvelle position : {0}, {1}', '新位置：{0}, {1}', 'Новое положение: {0}, {1}'],
  'Verbindung von „{0}“ nach „{1}“': ['Connection from “{0}” to “{1}”', 'Connexion de « {0} » vers « {1} »', '从“{0}”到“{1}”的连接', 'Связь от «{0}» к «{1}»'],
  'Ohne Titel': ['Untitled', 'Sans titre', '无标题', 'Без названия'],
});

const made: Partial<Record<LanguagePreference, Partial<AriaLabelConfig>>> = {};

/** What the drawing library says on its own is English. The same object comes back each time, so nothing is drawn again. */
export function canvasLabels(language: LanguagePreference): Partial<AriaLabelConfig> {
  const t = canvasPhrases.speak(language);
  const keys = t('Enter oder Leertaste wählt aus, Esc hebt die Auswahl auf.');
  return made[language] ??= {
    'controls.ariaLabel': t('Ansicht steuern'), 'controls.zoomIn.ariaLabel': t('Vergrößern'), 'controls.zoomOut.ariaLabel': t('Verkleinern'),
    'controls.fitView.ariaLabel': t('Alles einpassen'), 'handle.ariaLabel': t('Anschlusspunkt'),
    'node.a11yDescription.default': keys, 'node.a11yDescription.keyboardDisabled': keys, 'edge.a11yDescription.default': keys,
    'node.a11yDescription.ariaLiveMessage': ({ x, y }) => t('Neue Position: {0}, {1}', x, y),
  };
}

/** A connection is read out with the titles at its ends instead of two IDs. */
export function namedEdges(language: LanguagePreference, edges: Edge[], boxes: Iterable<{ id: string; title: string }>): Edge[] {
  const t = canvasPhrases.speak(language), titles = new Map([...boxes].map(({ id, title }) => [id, title.trim()]));
  const title = (id: string) => titles.get(id) || t('Ohne Titel');
  return edges.map(edge => ({ ...edge, ariaLabel: t('Verbindung von „{0}“ nach „{1}“', title(edge.source), title(edge.target)) }));
}
