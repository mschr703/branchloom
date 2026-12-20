import { boardLabels as appLabels, boardCount as appCount } from '../../../src/renderer/board-language';

// The site also offers Spanish, Japanese and Brazilian Portuguese. These labels
// only cover the sample project. They do not change the desktop language list.
const index = ['es', 'ja', 'pt'].indexOf(document.documentElement.lang.split('-')[0]);
const labels = {
  layout: ['Vista del tablero', '表示形式', 'Visualização do quadro'],
  table: ['Tabla', 'テーブル', 'Tabela'],
  kanban: ['Kanban', 'カンバン', 'Kanban'],
  task: ['Tarea', 'タスク', 'Tarefa'],
  column: ['Columna', '列', 'Coluna'],
  priority: ['Prioridad', '優先度', 'Prioridade'],
  none: ['Ninguna', 'なし', 'Nenhuma'],
  low: ['Baja', '低', 'Baixa'],
  medium: ['Media', '中', 'Média'],
  high: ['Alta', '高', 'Alta'],
  urgent: ['Urgente', '緊急', 'Urgente'],
  unassigned: ['Sin asignar', '未割り当て', 'Sem responsável'],
  archived: ['Archivada', 'アーカイブ済み', 'Arquivada'],
  notSet: ['Sin definir', '未設定', 'Indefinido'],
  notPlanned: ['Sin planificar', '未定', 'Sem data'],
  areaHint: ['Tareas agrupadas por área.', '分野ごとに表示します。', 'Tarefas agrupadas por área.'],
  dateHint: ['Primero las fechas más próximas.', '期限の近い順に表示します。', 'Prazos mais próximos primeiro.'],
  noTasks: ['No hay tareas', 'タスクなし', 'Nenhuma tarefa'],
  noCards: ['No hay tarjetas', 'カードなし', 'Nenhum cartão'],
  noArea: ['Sin área', '分野なし', 'Sem área'],
  responsibility: ['Responsable', '担当者', 'Responsável'],
  nextStep: ['Siguiente paso', '次のステップ', 'Próximo passo'],
  due: ['Fecha límite', '期限', 'Prazo'],
  plannedDay: ['Día previsto', '予定日', 'Data planejada'],
  noDescription: ['Sin descripción', '説明なし', 'Sem descrição'],
  editPlan: ['Editar plan', '計画を編集', 'Editar plano'],
  editDate: ['Editar fecha', '日付を編集', 'Editar data'],
  area: ['Área', '分野', 'Área'],
  savePlan: ['Guardar', '保存', 'Salvar'],
  cancel: ['Cancelar', 'キャンセル', 'Cancelar'],
  newTask: ['Nueva tarea', '新規タスク', 'Nova tarefa'],
  filters: ['Filtros', 'フィルター', 'Filtros'],
  searchHint: ['Buscar tarjetas…', 'カードを検索…', 'Buscar cartões…'],
  search: ['Buscar tarjetas', 'カードを検索', 'Buscar cartões'],
  group: ['Agrupar', 'グループ化', 'Agrupar'],
  stage: ['Etapa', 'ステージ', 'Etapa'],
  sort: ['Orden', '並べ替え', 'Ordenar'],
  boardOrder: ['Orden del tablero', 'ボード順', 'Ordem do quadro'],
  dueSoon: ['Por fecha', '期限順', 'Por prazo'],
  filter: ['Filtros', '絞り込み', 'Filtros'],
  active: ['Activos', '有効', 'Ativos'],
  priorities: ['Todas', 'すべて', 'Todas'],
  label: ['Etiqueta', 'ラベル', 'Etiqueta'],
  labels: ['Todas', 'すべて', 'Todas'],
  columns: ['Todas', 'すべて', 'Todas'],
  status: ['Estado', '状態', 'Estado'],
  activeCards: ['Activas', '有効なカード', 'Ativos'],
  archive: ['Archivo', 'アーカイブ', 'Arquivo'],
  allCards: ['Todas', 'すべて', 'Todos'],
  taskName: ['Nombre de la tarea', 'タスク名', 'Nome da tarefa'],
  newCard: ['Nueva tarjeta', '新規カード', 'Novo cartão'],
  addTask: ['Añadir tarea', '追加', 'Adicionar tarefa'],
  create: ['Crear', '作成', 'Criar'],
  newTaskIn: ['Nueva tarea en {0}', '{0}に追加', 'Nova tarefa em {0}'],
  addTaskFooter: ['Añadir tarea', 'タスクを追加', 'Adicionar tarefa'],
  copyId: ['Copiar ID', 'IDをコピー', 'Copiar ID'],
  targetFor: ['Destino de {0}', '{0} の移動先', 'Destino de {0}'],
  move: ['Mover', '移動', 'Mover'],
  moveTo: ['Mover a {0}', '{0} に移動', 'Mover para {0}'],
  before: ['Antes de {0}', '{0} の前に移動', 'Antes de {0}'],
  after: ['Después de {0}', '{0} の後に移動', 'Depois de {0}'],
};

export function boardLabels(language) {
  const fallback = appLabels(language);
  return (key, ...args) => labels[key]?.[index]?.replace(/\{(\d+)\}/g, (_, i) => args[i] ?? '') ?? fallback(key, ...args);
}

export function boardCount(language, unit, count, more) {
  const word = { tasks: ['tareas', '件のタスク', 'tarefas'], matches: ['resultados', '件', 'resultados'] }[unit]?.[index];
  return word ? count + (more ? '+ ' : ' ') + word : appCount(language, unit, count, more);
}
