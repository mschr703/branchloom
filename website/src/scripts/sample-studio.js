// The only bridge the web bundle receives. A tab owns exactly one in-memory project.
export const sampleStudio = {};
const shortId = task => task.id.replace('atlas-', 'BL-');
const titleCase = value => value[0].toUpperCase() + value.slice(1);

export function bindSample({ state, ui, runtime, onChange, onLayout }) {
  const members = ['Alex', 'Mira'].map(id => ({ id, displayName: id }));
  const find = id => state.tasks.find(item => shortId(item) === id);
  const commit = item => {
    state.checklist.taskCreatedOrMoved = true;
    onChange(item);
    return { id: shortId(item) };
  };
  Object.assign(sampleStudio, {
    state, ui, runtime, find, onLayout,
    hostedTeamMemberActivity: async () => null,
    hostedProjectMembers: async () => members,
    copyCardId: ({ cardId }) => navigator.clipboard.writeText(cardId),
    createCard({ title, columnId }) {
      const item = {
        id: 'atlas-' + state.nextTaskNum++, title, stage: columnId, owner: 'Unassigned',
        agent: 'No AI (manual)', priority: 'Medium', nextStep: '', worktree: '', feedback: '',
      };
      state.tasks.unshift(item);
      return commit(item);
    },
    updateCard({ id, priority, ...patch }) {
      const item = find(id);
      if (priority) item.priority = titleCase(priority);
      Object.assign(item, patch);
      return commit(item);
    },
    moveCard({ id, columnId }) {
      return sampleStudio.updateCard({ id, stage: columnId });
    },
    reorderCard({ id, direction }) {
      const item = find(id);
      const cards = state.tasks.filter(t => t.stage === item.stage);
      const other = cards[cards.indexOf(item) + (direction === 'up' ? -1 : 1)];
      if (!other) return false;
      const a = state.tasks.indexOf(item);
      const b = state.tasks.indexOf(other);
      [state.tasks[a], state.tasks[b]] = [other, item];
      return commit(item);
    },
    snapshot() {
      return {
        project: { id: 'sample', name: ui.projectTitle },
        workflows: [], agents: [], sessions: [],
        columns: Object.entries(ui.board.stages).map(([id, name], position) => ({
          id, name, position, autoStart: false, agentId: null,
        })),
        cards: state.tasks.map((item, position) => ({
          id: shortId(item), position, title: item.title, columnId: item.stage,
          description: item.feedback || item.nextStep || '', priority: item.priority.toLowerCase(),
          labels: item.agent === 'No AI (manual)' ? [] : [item.agent],
          assigneeMemberId: item.owner === 'Unassigned' ? null : item.owner,
          planningArea: item.planningArea ?? ui.projectMilestone, nextStep: item.nextStep || '',
          plannedDueDate: item.plannedDueDate || null, createdAt: position, updatedAt: position,
        })),
      };
    },
  });
}
