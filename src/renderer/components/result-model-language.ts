import { russianCountForm, type LanguagePreference } from '../language';

const labels = {
  models: ['Modelle', 'Models', 'Modèles', '模型', 'Модели'],
  project: ['Projekt', 'Project', 'Projet', '项目', 'Проект'],
  close: ['Schließen', 'Close', 'Fermer', '关闭', 'Закрыть'],
  draft: ['Entwurf', 'Draft', 'Brouillon', '草稿', 'Черновик'],
  skipped: ['Ausgelassen', 'Skipped', 'Ignorés', '已跳过', 'Пропущено'],
  rotate: ['Ziehen zum Drehen', 'Drag to rotate', 'Glisser pour tourner', '拖动旋转', 'Перетащите для вращения'],
  controls: [
    'Ziehen oder Pfeiltasten zum Drehen, mit Umschalt zum Verschieben. Mausrad oder + und − zum Zoomen. 1 für vorne, W für Drahtgitter, 0 zum Zurücksetzen.',
    'Drag or use arrows to rotate. Hold Shift to pan. Zoom with the wheel or + and −. Press 1 for front view, W for wireframe, 0 to reset.',
    'Glissez ou utilisez les flèches pour tourner. Maintenez Maj pour déplacer. Zoom avec la molette ou + et −. 1 pour la vue avant, W pour le filaire, 0 pour réinitialiser.',
    '拖动或按方向键旋转，按住 Shift 平移。滚轮或 + 和 − 缩放。1 为正视图，W 为线框，0 重置。',
    'Поворот мышью или стрелками, перемещение с Shift. Масштаб колесом или клавишами + и −. 1 для вида спереди, W для каркаса, 0 для сброса.',
  ],
  zoomIn: ['Vergrößern', 'Zoom in', 'Agrandir', '放大', 'Приблизить'],
  zoomOut: ['Verkleinern', 'Zoom out', 'Réduire', '缩小', 'Отдалить'],
  front: ['Vorderansicht', 'Front view', 'Vue de face', '正视图', 'Вид спереди'],
  wire: ['Drahtgitter', 'Wireframe', 'Filaire', '线框', 'Каркас'],
  reset: ['Ansicht zurücksetzen', 'Reset view', 'Réinitialiser la vue', '重置视图', 'Сбросить вид'],
  expand: ['Vollbild', 'Full screen', 'Plein écran', '全屏', 'Во весь экран'],
  shrink: ['Vollbild verlassen', 'Exit full screen', 'Quitter le plein écran', '退出全屏', 'Выйти из полноэкранного режима'],
  loading: ['Modell wird geladen …', 'Loading model…', 'Chargement du modèle…', '正在加载模型…', 'Загрузка модели…'],
  unavailable: ['Für die 3D-Ansicht wird WebGL 2 benötigt.', 'The 3D viewer requires WebGL 2.', 'La vue 3D nécessite WebGL 2.', '3D 视图需要 WebGL 2。', 'Для просмотра 3D необходим WebGL 2.'],
  failed: ['Das Modell konnte nicht angezeigt werden.', 'Could not display this model.', 'Impossible d’afficher le modèle.', '无法显示此模型。', 'Не удалось отобразить модель.'],
  retry: ['Erneut versuchen', 'Try again', 'Réessayer', '重试', 'Повторить'],
} satisfies Record<string, [string, string, string, string, string]>;

const index = { de: 0, en: 1, fr: 2, 'zh-CN': 3, ru: 4 } as const;

export const modelCopy = (language: LanguagePreference) => (key: keyof typeof labels) => labels[key][index[language]];

export function partCount(n: number, language: LanguagePreference) {
  const word = { de: n === 1 ? 'Teil' : 'Teile', en: n === 1 ? 'part' : 'parts',
    fr: n === 1 ? 'pièce' : 'pièces', 'zh-CN': '个部件', ru: russianCountForm(n, 'деталь', 'детали', 'деталей') };
  return n + ' ' + word[language];
}
