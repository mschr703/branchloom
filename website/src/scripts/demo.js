(() => {
  const root = document.querySelector('[data-demo-root]');
  const configEl = document.getElementById('demo-config');
  if (!root || !configEl) return;

  let config;
  try {
    config = JSON.parse(configEl.textContent || '{}');
  } catch {
    return;
  }

  const UI = config.ui;
  const RT = UI.runtime || {
    boardModeAria: 'Board display mode',
    unassigned: 'Unassigned',
    noAiManual: 'No AI (manual)',
    priorities: { High: 'High', Medium: 'Medium', Low: 'Low' },
    newTaskNextStep: 'Ready for scoping or worktree run',
    promotedNextStep: 'Refined from Whiteboard draft',
    runsActiveStatus: '{aOwner} ({aAgent}) & {bOwner} ({bAgent}) running in 2 isolated simulated worktrees.',
    defaultReturnFeedback: 'Needs revision before merge',
    gridPos: 'Grid ({col}, {row})',
    progressAria: '{owner} ({agent}) progress',
    touchedFilesPrefix: 'Touched (simulated):',
  };
  const INITIAL = config.initialData;
  const displayOwner = (val) => (val === 'Unassigned' ? RT.unassigned : val);
  const displayAgent = (val) => (val === 'No AI (manual)' ? RT.noAiManual : val);
  const displayPriority = (val) => (RT.priorities && RT.priorities[val]) || val;
  const formatGridPos = (col, row) => RT.gridPos.replace('{col}', String(col)).replace('{row}', String(row));
  const STAGES = ['todo', 'planning', 'executing', 'review', 'done'];
  const prefersReducedMotion =
    typeof window.matchMedia === 'function' &&
    window.matchMedia('(prefers-reduced-motion: reduce)').matches;

  const activeTimers = new Set();

  function scheduleTimer(fn, delayMs) {
    const id = window.setTimeout(() => {
      activeTimers.delete(id);
      fn();
    }, prefersReducedMotion ? Math.min(delayMs, 60) : delayMs);
    activeTimers.add(id);
    return id;
  }

  function clearAllTimers() {
    for (const id of activeTimers) {
      window.clearTimeout(id);
    }
    activeTimers.clear();
  }

  function deepClone(obj) {
    return JSON.parse(JSON.stringify(obj));
  }

  function createInitialState() {
    return {
      activeTab: 'board',
      boardView: 'kanban',
      tasks: deepClone(INITIAL.tasks),
      nextTaskNum: 104,
      editingTaskId: null,
      notes: deepClone(INITIAL.notes),
      edges: deepClone(INITIAL.edges),
      nextNoteNum: 4,
      selectedNoteId: INITIAL.notes[0]?.id || null,
      runState: {
        phase: 'idle', // idle | running | paused | completed
        slotCount: 0,
        alexProgress: 0,
        miraProgress: 0,
        alexTaskId: 'atlas-101',
        miraTaskId: 'atlas-102',
        resolutionChoice: '',
      },
      selectedReviewTaskId: '',
      completedCycle: false,
      statusMessage: '',
      checklist: {
        taskCreatedOrMoved: false,
        viewSwitched: false,
        whiteboardPromoted: false,
        parallelStarted: false,
        conflictResolved: false,
        reviewCompleted: false,
      },
    };
  }

  let state = createInitialState();

  function el(tag, attrs = {}, children = []) {
    const node = document.createElement(tag);
    for (const [k, v] of Object.entries(attrs)) {
      if (v === null || v === undefined || v === false) continue;
      if (k === 'className') node.className = v;
      else if (k === 'textContent') node.textContent = String(v);
      else if (k.startsWith('on') && typeof v === 'function') {
        node.addEventListener(k.slice(2).toLowerCase(), v);
      } else if (v === true) {
        node.setAttribute(k, '');
      } else {
        node.setAttribute(k, String(v));
      }
    }
    for (const child of children) {
      if (child === null || child === undefined) continue;
      node.appendChild(typeof child === 'string' ? document.createTextNode(child) : child);
    }
    return node;
  }

  function setStatus(msg) {
    state.statusMessage = msg;
    const live = root.querySelector('[data-demo-live]');
    if (live) live.textContent = msg;
  }

  function resetSimulation() {
    clearAllTimers();
    state = createInitialState();
    state.statusMessage = UI.resetDone;
    render();
  }

  function moveTask(taskId, delta) {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return;
    const idx = STAGES.indexOf(task.stage);
    const nextIdx = idx + delta;
    if (nextIdx < 0 || nextIdx >= STAGES.length) return;
    task.stage = STAGES[nextIdx];
    state.checklist.taskCreatedOrMoved = true;
    setStatus(`${task.title} -> ${UI.board.stages[task.stage]}`);
    render();
  }

  function setTaskStage(taskId, newStage) {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task || !STAGES.includes(newStage)) return;
    task.stage = newStage;
    state.checklist.taskCreatedOrMoved = true;
    setStatus(`${task.title} -> ${UI.board.stages[task.stage]}`);
    render();
  }

  function promoteSelectedNote() {
    const note = state.notes.find((n) => n.id === state.selectedNoteId);
    if (!note) return;
    if (note.promotedTaskId) {
      setStatus(`${note.title} (${UI.whiteboard.promotedBadge})`);
      return;
    }
    const newId = `atlas-${state.nextTaskNum++}`;
    state.tasks.unshift({
      id: newId,
      title: note.title,
      stage: 'todo',
      owner: 'Alex',
      agent: 'No AI (manual)',
      priority: 'Medium',
      nextStep: note.detail || RT.promotedNextStep,
      worktree: '',
      feedback: '',
    });
    note.promotedTaskId = newId;
    state.checklist.whiteboardPromoted = true;
    state.statusMessage = UI.whiteboard.promotedStatus.replace('{title}', note.title);
    render();
  }

  function startParallelRuns() {
    clearAllTimers();
    const alexTask = state.tasks.find((t) => t.id === state.runState.alexTaskId) || state.tasks[0];
    const miraTask = state.tasks.find((t) => t.id === state.runState.miraTaskId) || state.tasks[1];
    if (!alexTask || !miraTask) return;

    alexTask.stage = 'executing';
    miraTask.stage = 'executing';
    alexTask.worktree = alexTask.worktree || 'wt/atlas-tile-cache';
    miraTask.worktree = miraTask.worktree || 'wt/atlas-offline-ui';

    state.runState = {
      ...state.runState,
      phase: 'running',
      slotCount: 2,
      alexProgress: 25,
      miraProgress: 20,
      alexTaskId: alexTask.id,
      miraTaskId: miraTask.id,
      resolutionChoice: '',
    };
    state.checklist.parallelStarted = true;
    state.statusMessage = RT.runsActiveStatus
      .replace('{aOwner}', displayOwner(alexTask.owner))
      .replace('{aAgent}', displayAgent(alexTask.agent))
      .replace('{bOwner}', displayOwner(miraTask.owner))
      .replace('{bAgent}', displayAgent(miraTask.agent));
    render();

    scheduleTimer(() => {
      if (state.runState.phase !== 'running') return;
      state.runState.alexProgress = 75;
      state.runState.miraProgress = 55;
      render();
    }, 320);

    scheduleTimer(() => {
      if (state.runState.phase !== 'running') return;
      state.runState.phase = 'paused';
      state.runState.alexProgress = 90;
      state.runState.miraProgress = 60;
      state.statusMessage = UI.runs.conflictTitle;
      render();
    }, 680);
  }

  function resolveConflict(choiceLabel) {
    if (state.runState.phase !== 'paused') return;
    clearAllTimers();
    state.runState.phase = 'completed';
    state.runState.slotCount = 0;
    state.runState.alexProgress = 100;
    state.runState.miraProgress = 100;
    state.runState.resolutionChoice = choiceLabel;

    const alexTask = state.tasks.find((t) => t.id === state.runState.alexTaskId);
    const miraTask = state.tasks.find((t) => t.id === state.runState.miraTaskId);
    if (alexTask) alexTask.stage = 'review';
    if (miraTask) miraTask.stage = 'review';
    state.selectedReviewTaskId = miraTask?.id || alexTask?.id || '';
    state.checklist.conflictResolved = true;
    state.statusMessage = UI.runs.resolvedNote.replace('{choice}', choiceLabel);
    render();
  }

  function acceptReviewTask(taskId) {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return;
    task.stage = 'done';
    task.feedback = '';
    state.checklist.reviewCompleted = true;
    state.completedCycle = true;
    state.statusMessage = UI.review.acceptedStatus.replace('{title}', task.title);
    render();
  }

  function returnReviewTask(taskId, feedbackText) {
    const task = state.tasks.find((t) => t.id === taskId);
    if (!task) return;
    task.stage = 'planning';
    task.feedback = (feedbackText || '').trim() || RT.defaultReturnFeedback;
    state.checklist.reviewCompleted = true;
    state.statusMessage = UI.review.returnedStatus.replace('{title}', task.title);
    render();
  }

  function renderBoardPanel() {
    const panel = el('section', {
      className: 'demo-panel',
      id: 'demo-panel-board',
      role: 'tabpanel',
      'aria-labelledby': 'demo-tab-board',
      hidden: state.activeTab !== 'board',
    });

    // Toolbar: Kanban / Table switcher
    const switcher = el('div', { className: 'demo-segmented', role: 'group', 'aria-label': RT.boardModeAria }, [
      el('button', {
        type: 'button',
        'data-demo-view': 'kanban',
        'aria-pressed': state.boardView === 'kanban' ? 'true' : 'false',
        textContent: UI.board.kanbanBtn,
        onClick: () => {
          state.boardView = 'kanban';
          state.checklist.viewSwitched = true;
          render();
        },
      }),
      el('button', {
        type: 'button',
        'data-demo-view': 'table',
        'aria-pressed': state.boardView === 'table' ? 'true' : 'false',
        textContent: UI.board.tableBtn,
        onClick: () => {
          state.boardView = 'table';
          state.checklist.viewSwitched = true;
          render();
        },
      }),
    ]);

    panel.appendChild(el('div', { className: 'demo-toolbar' }, [switcher]));

    // Add task form
    const titleInput = el('input', {
      id: 'demo-new-title',
      type: 'text',
      required: true,
      maxlength: '90',
      placeholder: UI.board.titlePlaceholder,
    });
    const ownerSelect = el('select', { id: 'demo-new-owner' }, [
      el('option', { value: 'Alex', textContent: 'Alex' }),
      el('option', { value: 'Mira', textContent: 'Mira' }),
      el('option', { value: 'Unassigned', textContent: RT.unassigned }),
    ]);
    const agentSelect = el('select', { id: 'demo-new-agent' }, [
      el('option', { value: 'Codex CLI', textContent: 'Codex CLI' }),
      el('option', { value: 'Claude Code', textContent: 'Claude Code' }),
      el('option', { value: 'No AI (manual)', textContent: RT.noAiManual }),
    ]);
    const prioritySelect = el('select', { id: 'demo-new-priority' }, [
      el('option', { value: 'High', textContent: displayPriority('High') }),
      el('option', { value: 'Medium', textContent: displayPriority('Medium') }),
      el('option', { value: 'Low', textContent: displayPriority('Low') }),
    ]);

    const addForm = el(
      'form',
      {
        className: 'demo-form',
        'data-demo-add-task-form': 'true',
        onSubmit: (e) => {
          e.preventDefault();
          const title = titleInput.value.trim();
          if (!title) return;
          const id = `atlas-${state.nextTaskNum++}`;
          state.tasks.unshift({
            id,
            title,
            stage: 'todo',
            owner: ownerSelect.value,
            agent: agentSelect.value,
            priority: prioritySelect.value,
            nextStep: RT.newTaskNextStep,
            worktree: '',
            feedback: '',
          });
          state.checklist.taskCreatedOrMoved = true;
          state.statusMessage = `${UI.board.addBtn}: ${title} (${id})`;
          render();
        },
      },
      [
        el('div', { className: 'demo-field demo-field--wide' }, [
          el('label', { for: 'demo-new-title', textContent: UI.board.titleLabel }),
          titleInput,
        ]),
        el('div', { className: 'demo-field' }, [
          el('label', { for: 'demo-new-owner', textContent: UI.board.ownerLabel }),
          ownerSelect,
        ]),
        el('div', { className: 'demo-field' }, [
          el('label', { for: 'demo-new-agent', textContent: UI.board.agentLabel }),
          agentSelect,
        ]),
        el('div', { className: 'demo-field' }, [
          el('label', { for: 'demo-new-priority', textContent: UI.board.priorityLabel }),
          prioritySelect,
        ]),
        el('div', { className: 'demo-field' }, [
          el('button', { type: 'submit', className: 'btn btn--primary', textContent: UI.board.addBtn }),
        ]),
      ],
    );
    panel.appendChild(addForm);

    if (state.boardView === 'kanban') {
      const kanban = el('div', { className: 'demo-kanban', 'data-demo-kanban': 'true' });
      for (const stageKey of STAGES) {
        const items = state.tasks.filter((t) => t.stage === stageKey);
        const col = el('div', { className: 'demo-col', 'data-stage': stageKey }, [
          el('div', { className: 'demo-col-head' }, [
            el('span', { textContent: UI.board.stages[stageKey] }),
            el('span', { className: 'demo-col-count', textContent: String(items.length) }),
          ]),
        ]);

        for (const task of items) {
          const stageIdx = STAGES.indexOf(task.stage);
          const card = el('article', { className: 'demo-card', 'data-task-id': task.id }, [
            el('span', { className: 'demo-card-id', textContent: `#${task.id}` }),
            el('div', { className: 'demo-card-title', textContent: task.title }),
            el('div', {
              className: 'demo-card-meta',
              textContent: `${displayOwner(task.owner)} · ${displayAgent(task.agent)} · ${displayPriority(task.priority)}`,
            }),
            task.nextStep
              ? el('div', { className: 'demo-card-meta', textContent: task.nextStep })
              : null,
            task.feedback
              ? el('div', {
                  className: 'demo-card-feedback',
                  textContent: `${UI.board.feedbackPrefix} ${task.feedback}`,
                })
              : null,
            el('div', { className: 'demo-card-actions' }, [
              el('button', {
                type: 'button',
                className: 'demo-mini-btn',
                disabled: stageIdx === 0,
                'aria-label': `${UI.board.moveLeft}: ${task.title}`,
                textContent: '←',
                onClick: () => moveTask(task.id, -1),
              }),
              el('button', {
                type: 'button',
                className: 'demo-mini-btn',
                disabled: stageIdx === STAGES.length - 1,
                'aria-label': `${UI.board.moveRight}: ${task.title}`,
                textContent: '→',
                onClick: () => moveTask(task.id, 1),
              }),
              el('button', {
                type: 'button',
                className: 'demo-mini-btn',
                textContent: UI.board.editBtn,
                onClick: () => {
                  state.editingTaskId = state.editingTaskId === task.id ? null : task.id;
                  render();
                },
              }),
            ]),
          ]);

          if (state.editingTaskId === task.id) {
            const editTitle = el('input', { type: 'text', value: task.title, 'aria-label': UI.board.titleLabel });
            const editStep = el('input', { type: 'text', value: task.nextStep || '', 'aria-label': UI.board.nextStepLabel });
            const editAgent = el('select', { 'aria-label': UI.board.agentLabel }, [
              'Codex CLI', 'Claude Code', 'No AI (manual)',
            ].map((opt) => el('option', { value: opt, selected: task.agent === opt, textContent: displayAgent(opt) })));
            card.appendChild(
              el('div', { className: 'demo-edit-box' }, [
                editTitle,
                editStep,
                editAgent,
                el('div', { className: 'demo-card-actions' }, [
                  el('button', {
                    type: 'button',
                    className: 'demo-mini-btn',
                    textContent: UI.board.saveBtn,
                    onClick: () => {
                      const trimmed = editTitle.value.trim();
                      if (trimmed) task.title = trimmed;
                      task.nextStep = editStep.value.trim();
                      task.agent = editAgent.value;
                      state.editingTaskId = null;
                      state.checklist.taskCreatedOrMoved = true;
                      state.statusMessage = `${UI.board.saveBtn}: ${task.title}`;
                      render();
                    },
                  }),
                  el('button', {
                    type: 'button',
                    className: 'demo-mini-btn',
                    textContent: UI.board.cancelBtn,
                    onClick: () => {
                      state.editingTaskId = null;
                      render();
                    },
                  }),
                ]),
              ]),
            );
          }

          col.appendChild(card);
        }
        kanban.appendChild(col);
      }
      panel.appendChild(kanban);
    } else {
      const tbody = el('tbody');
      for (const task of state.tasks) {
        const stageSelect = el(
          'select',
          {
            'aria-label': `${UI.board.stageLabel}: ${task.title}`,
            onChange: (e) => setTaskStage(task.id, e.target.value),
          },
          STAGES.map((st) =>
            el('option', {
              value: st,
              selected: task.stage === st,
              textContent: UI.board.stages[st],
            }),
          ),
        );
        tbody.appendChild(
          el('tr', { 'data-table-task-id': task.id }, [
            el('th', { scope: 'row' }, [
              el('div', { textContent: task.title }),
              el('span', { className: 'demo-card-id', textContent: `#${task.id}` }),
            ]),
            el('td', {}, [stageSelect]),
            el('td', { textContent: displayOwner(task.owner) }),
            el('td', { textContent: displayAgent(task.agent) }),
            el('td', { textContent: displayPriority(task.priority) }),
            el('td', {}, [
              el('button', {
                type: 'button',
                className: 'demo-mini-btn',
                disabled: STAGES.indexOf(task.stage) === STAGES.length - 1,
                textContent: UI.board.moveRight,
                onClick: () => moveTask(task.id, 1),
              }),
            ]),
          ]),
        );
      }

      const tableWrap = el('div', { className: 'table-wrap', tabindex: '0', role: 'region', 'aria-label': UI.board.tableBtn, 'data-demo-table': 'true' }, [
        el('table', { className: 'data-table' }, [
          el('thead', {}, [
            el('tr', {}, [
              el('th', { scope: 'col', textContent: UI.board.tableHeaders.task }),
              el('th', { scope: 'col', textContent: UI.board.tableHeaders.stage }),
              el('th', { scope: 'col', textContent: UI.board.tableHeaders.owner }),
              el('th', { scope: 'col', textContent: UI.board.tableHeaders.agent }),
              el('th', { scope: 'col', textContent: UI.board.tableHeaders.priority }),
              el('th', { scope: 'col', textContent: UI.board.tableHeaders.actions }),
            ]),
          ]),
          tbody,
        ]),
      ]);
      panel.appendChild(tableWrap);
    }

    return panel;
  }

  function renderWhiteboardPanel() {
    const panel = el('section', {
      className: 'demo-panel',
      id: 'demo-panel-whiteboard',
      role: 'tabpanel',
      'aria-labelledby': 'demo-tab-whiteboard',
      hidden: state.activeTab !== 'whiteboard',
    });

    panel.appendChild(el('p', { textContent: UI.whiteboard.intro }));

    // Add note form
    const noteTitle = el('input', {
      id: 'demo-wb-title',
      type: 'text',
      required: true,
      maxlength: '70',
      placeholder: UI.whiteboard.addTitlePlaceholder,
    });
    const noteDetail = el('input', {
      id: 'demo-wb-detail',
      type: 'text',
      maxlength: '120',
      placeholder: UI.whiteboard.addDetailPlaceholder,
    });
    panel.appendChild(
      el(
        'form',
        {
          className: 'demo-form',
          'data-demo-wb-form': 'true',
          onSubmit: (e) => {
            e.preventDefault();
            const t = noteTitle.value.trim();
            if (!t) return;
            const id = `note-${state.nextNoteNum++}`;
            const idx = state.notes.length;
            state.notes.push({
              id,
              title: t,
              detail: noteDetail.value.trim(),
              col: idx % 3,
              row: Math.floor(idx / 3) % 2,
              promotedTaskId: '',
            });
            state.selectedNoteId = id;
            state.statusMessage = `${UI.whiteboard.addBtn}: ${t}`;
            render();
          },
        },
        [
          el('div', { className: 'demo-field' }, [
            el('label', { for: 'demo-wb-title', textContent: UI.whiteboard.addTitleLabel }),
            noteTitle,
          ]),
          el('div', { className: 'demo-field demo-field--wide' }, [
            el('label', { for: 'demo-wb-detail', textContent: UI.whiteboard.addDetailLabel }),
            noteDetail,
          ]),
          el('div', { className: 'demo-field' }, [
            el('button', { type: 'submit', className: 'btn btn--secondary', textContent: UI.whiteboard.addBtn }),
          ]),
        ],
      ),
    );

    // Canvas grid
    const grid = el('div', { className: 'demo-wb-grid', 'data-demo-wb-grid': 'true' });
    const sortedNotes = [...state.notes].sort((a, b) => a.row - b.row || a.col - b.col);
    for (const note of sortedNotes) {
      const selected = note.id === state.selectedNoteId;
      const card = el(
        'article',
        {
          className: `demo-wb-note${selected ? ' is-selected' : ''}`,
          tabindex: '0',
          'data-note-id': note.id,
          onClick: () => {
            state.selectedNoteId = note.id;
            render();
          },
          onKeydown: (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              state.selectedNoteId = note.id;
              render();
            }
          },
        },
        [
          el('div', { className: 'demo-wb-note-head' }, [
            el('strong', { textContent: note.title }),
            el('span', {
              className: 'demo-wb-badge',
              textContent: note.promotedTaskId ? UI.whiteboard.promotedBadge : UI.whiteboard.draftBadge,
            }),
          ]),
          el('p', { className: 'demo-card-meta', textContent: note.detail || '' }),
          el('span', { className: 'demo-card-id', textContent: formatGridPos(note.col + 1, note.row + 1) }),
        ],
      );
      grid.appendChild(card);
    }

    const edgeSummary = state.edges
      .map((edge) => {
        const from = state.notes.find((n) => n.id === edge.from);
        const to = state.notes.find((n) => n.id === edge.to);
        return from && to ? `${from.title} → ${to.title}` : null;
      })
      .filter(Boolean)
      .join(' · ');

    panel.appendChild(
      el('div', { className: 'demo-wb-canvas-wrap' }, [
        grid,
        el('p', {
          className: 'demo-wb-edges',
          textContent: `${UI.whiteboard.connectionsLabel} ${edgeSummary || '—'}`,
        }),
      ]),
    );

    // Move & Promote controls (100% keyboard/touch accessible)
    const selectedNote = state.notes.find((n) => n.id === state.selectedNoteId);
    const nudgeNote = (dc, dr) => {
      if (!selectedNote) return;
      selectedNote.col = Math.max(0, Math.min(2, selectedNote.col + dc));
      selectedNote.row = Math.max(0, Math.min(1, selectedNote.row + dr));
      state.statusMessage = `${selectedNote.title} -> ${formatGridPos(selectedNote.col + 1, selectedNote.row + 1)}`;
      render();
    };

    const fromSel = el(
      'select',
      { id: 'demo-edge-from', 'aria-label': UI.whiteboard.connectFromLabel },
      state.notes.map((n) => el('option', { value: n.id, textContent: n.title })),
    );
    const toSel = el(
      'select',
      { id: 'demo-edge-to', 'aria-label': UI.whiteboard.connectToLabel },
      state.notes.map((n, idx) => el('option', { value: n.id, selected: idx === 1, textContent: n.title })),
    );

    panel.appendChild(
      el('div', { className: 'demo-wb-controls' }, [
        el('button', { type: 'button', className: 'demo-mini-btn', disabled: !selectedNote, textContent: UI.whiteboard.moveLeft, onClick: () => nudgeNote(-1, 0) }),
        el('button', { type: 'button', className: 'demo-mini-btn', disabled: !selectedNote, textContent: UI.whiteboard.moveRight, onClick: () => nudgeNote(1, 0) }),
        el('button', { type: 'button', className: 'demo-mini-btn', disabled: !selectedNote, textContent: UI.whiteboard.moveUp, onClick: () => nudgeNote(0, -1) }),
        el('button', { type: 'button', className: 'demo-mini-btn', disabled: !selectedNote, textContent: UI.whiteboard.moveDown, onClick: () => nudgeNote(0, 1) }),
        el('button', {
          type: 'button',
          className: 'btn btn--primary',
          'data-demo-promote': 'true',
          disabled: !selectedNote || Boolean(selectedNote.promotedTaskId),
          textContent: UI.whiteboard.promoteBtn,
          onClick: promoteSelectedNote,
        }),
      ]),
    );

    panel.appendChild(
      el('div', { className: 'demo-wb-controls' }, [
        fromSel,
        el('span', { textContent: '→' }),
        toSel,
        el('button', {
          type: 'button',
          className: 'btn btn--secondary',
          'data-demo-connect': 'true',
          textContent: UI.whiteboard.connectBtn,
          onClick: () => {
            if (fromSel.value === toSel.value) return;
            const exists = state.edges.some((e) => e.from === fromSel.value && e.to === toSel.value);
            if (!exists) {
              state.edges.push({ from: fromSel.value, to: toSel.value });
              state.statusMessage = `${UI.whiteboard.connectBtn}: ${fromSel.selectedOptions[0].textContent} → ${toSel.selectedOptions[0].textContent}`;
              render();
            }
          },
        }),
      ]),
    );

    return panel;
  }

  function renderRunsPanel() {
    const panel = el('section', {
      className: 'demo-panel',
      id: 'demo-panel-runs',
      role: 'tabpanel',
      'aria-labelledby': 'demo-tab-runs',
      hidden: state.activeTab !== 'runs',
    });

    panel.appendChild(el('p', { textContent: UI.runs.intro }));

    const alexTask = state.tasks.find((t) => t.id === state.runState.alexTaskId) || state.tasks[0];
    const miraTask = state.tasks.find((t) => t.id === state.runState.miraTaskId) || state.tasks[1];
    const phase = state.runState.phase;

    panel.appendChild(
      el('div', { className: 'demo-toolbar' }, [
        el('strong', { textContent: `${UI.runs.slotLabel} ${state.runState.slotCount} / 4` }),
        el('button', {
          type: 'button',
          className: 'btn btn--primary',
          'data-demo-start-runs': 'true',
          disabled: phase === 'running',
          textContent:
            phase === 'running'
              ? UI.runs.runningBtn
              : phase === 'completed'
                ? UI.runs.restartBtn
                : UI.runs.startBtn,
          onClick: startParallelRuns,
        }),
      ]),
    );

    const makeRunCard = (slotKey, task, progress, branchName, touchedFiles, statusText) => {
      const taskSelect = el(
        'select',
        {
          id: `demo-run-task-${slotKey}`,
          disabled: phase === 'running',
          'aria-label': `${UI.board.tableHeaders.task} (${slotKey})`,
          onChange: (e) => {
            if (slotKey === 'a') state.runState.alexTaskId = e.target.value;
            else state.runState.miraTaskId = e.target.value;
            render();
          },
        },
        state.tasks.map((t) =>
          el('option', { value: t.id, selected: t.id === task.id, textContent: `#${t.id} — ${t.title}` }),
        ),
      );

      const cliSelect = el(
        'select',
        {
          id: `demo-run-cli-${slotKey}`,
          disabled: phase === 'running',
          'aria-label': `${UI.board.agentLabel} (${slotKey})`,
          onChange: (e) => {
            task.agent = e.target.value;
            render();
          },
        },
        ['Codex CLI', 'Claude Code', 'Gemini CLI', 'Antigravity CLI'].map((cli) =>
          el('option', { value: cli, selected: task.agent === cli, textContent: cli }),
        ),
      );

      return el('article', { className: 'demo-run-card', 'data-run-slot': slotKey }, [
        el('strong', { textContent: `${displayOwner(task.owner)} · ${displayAgent(task.agent)}` }),
        el('div', { className: 'demo-field' }, [
          el('label', { for: `demo-run-task-${slotKey}`, textContent: UI.board.tableHeaders.task }),
          taskSelect,
        ]),
        el('div', { className: 'demo-field' }, [
          el('label', { for: `demo-run-cli-${slotKey}`, textContent: UI.board.agentLabel }),
          cliSelect,
        ]),
        el('div', { className: 'demo-card-id', textContent: `Worktree: ${branchName}` }),
        el('div', { className: 'demo-card-meta', textContent: statusText }),
        el('progress', {
          className: 'demo-progress-meter',
          value: String(progress),
          max: '100',
          'aria-label': RT.progressAria
            .replace('{owner}', displayOwner(task.owner))
            .replace('{agent}', displayAgent(task.agent)),
        }),
        el('div', { className: 'demo-card-meta', textContent: `${RT.touchedFilesPrefix} ${touchedFiles}` }),
      ]);
    };

    const alexStatus =
      phase === 'idle'
        ? UI.runs.statusLabels.idle
        : phase === 'completed'
          ? UI.runs.statusLabels.completed
          : UI.runs.statusLabels.running;
    const miraStatus =
      phase === 'idle'
        ? UI.runs.statusLabels.idle
        : phase === 'paused'
          ? UI.runs.statusLabels.paused
          : phase === 'completed'
            ? UI.runs.statusLabels.completed
            : UI.runs.statusLabels.running;

    const runsGrid = el('div', { className: 'demo-runs-grid' }, [
      makeRunCard(
        'a',
        alexTask,
        state.runState.alexProgress,
        'wt/atlas-tile-cache',
        'src/offline/trail-store.ts, src/offline/tile-cache.ts',
        alexStatus,
      ),
      makeRunCard(
        'b',
        miraTask,
        state.runState.miraProgress,
        'wt/atlas-offline-ui',
        'src/offline/trail-store.ts, src/offline/map-panel.tsx',
        miraStatus,
      ),
    ]);
    panel.appendChild(runsGrid);

    panel.appendChild(el('p', { className: 'demo-card-meta', textContent: UI.runs.boundaryNote }));

    if (phase === 'paused') {
      panel.appendChild(
        el('div', { className: 'demo-alert-box', role: 'alert', 'data-demo-conflict': 'true' }, [
          el('h3', { textContent: UI.runs.conflictTitle }),
          el('p', { textContent: UI.runs.conflictBody }),
        ]),
      );
      panel.appendChild(
        el('div', { className: 'demo-inbox-box', 'data-demo-inbox': 'true' }, [
          el('h3', { textContent: UI.runs.inboxTitle }),
          el('p', { textContent: UI.runs.inboxQuestion }),
          el('div', { className: 'hero-actions' }, [
            el('button', {
              type: 'button',
              className: 'btn btn--primary',
              'data-demo-resolve': 'a',
              textContent: UI.runs.resolveOptionA,
              onClick: () => resolveConflict(UI.runs.resolveOptionA),
            }),
            el('button', {
              type: 'button',
              className: 'btn btn--secondary',
              'data-demo-resolve': 'b',
              textContent: UI.runs.resolveOptionB,
              onClick: () => resolveConflict(UI.runs.resolveOptionB),
            }),
          ]),
        ]),
      );
    }

    if (phase === 'completed') {
      panel.appendChild(
        el('div', { className: 'demo-receipt' }, [
          el('p', { textContent: UI.runs.resolvedNote.replace('{choice}', state.runState.resolutionChoice) }),
          el('div', { className: 'demo-card-actions' }, [
            el('button', {
              type: 'button',
              className: 'btn btn--primary',
              'data-demo-go-review': 'true',
              textContent: UI.runs.goToReviewBtn,
              onClick: () => {
                state.activeTab = 'review';
                render();
              },
            }),
          ]),
        ]),
      );
    }

    return panel;
  }

  function renderReviewPanel() {
    const panel = el('section', {
      className: 'demo-panel',
      id: 'demo-panel-review',
      role: 'tabpanel',
      'aria-labelledby': 'demo-tab-review',
      hidden: state.activeTab !== 'review',
    });

    panel.appendChild(el('p', { textContent: UI.review.intro }));

    const reviewTasks = state.tasks.filter((t) => t.stage === 'review');
    if (reviewTasks.length === 0) {
      panel.appendChild(el('p', { className: 'demo-card-meta', textContent: UI.review.noCardsInReview }));
    } else {
      const current =
        reviewTasks.find((t) => t.id === state.selectedReviewTaskId) || reviewTasks[0];
      state.selectedReviewTaskId = current.id;

      const cardSelect = el(
        'select',
        {
          id: 'demo-review-select',
          onChange: (e) => {
            state.selectedReviewTaskId = e.target.value;
            render();
          },
        },
        reviewTasks.map((t) =>
          el('option', {
            value: t.id,
            selected: t.id === current.id,
            textContent: `#${t.id} — ${t.title} (${displayOwner(t.owner)} · ${displayAgent(t.agent)})`,
          }),
        ),
      );
      panel.appendChild(
        el('div', { className: 'demo-field' }, [
          el('label', { for: 'demo-review-select', textContent: UI.review.selectCardLabel }),
          cardSelect,
        ]),
      );

      const diffLines = INITIAL.sampleDiffs[current.id] || INITIAL.sampleDiffs.default;
      const diffBox = el(
        'div',
        { className: 'demo-diff-view', 'aria-label': UI.review.diffHeading },
        diffLines.map((ln) =>
          el('span', {
            className: `demo-diff-line demo-diff-line--${ln.type}`,
            textContent: ln.text,
          }),
        ),
      );
      panel.appendChild(el('h3', { textContent: UI.review.diffHeading }));
      panel.appendChild(diffBox);
      panel.appendChild(el('div', { className: 'demo-receipt', textContent: UI.review.testReceiptBody }));

      const feedbackInput = el('input', {
        id: 'demo-review-feedback',
        type: 'text',
        maxlength: '140',
        placeholder: UI.review.feedbackPlaceholder,
      });
      panel.appendChild(
        el('div', { className: 'demo-field' }, [
          el('label', { for: 'demo-review-feedback', textContent: UI.review.feedbackLabel }),
          feedbackInput,
        ]),
      );
      panel.appendChild(
        el('div', { className: 'hero-actions' }, [
          el('button', {
            type: 'button',
            className: 'btn btn--primary',
            'data-demo-accept': 'true',
            textContent: UI.review.acceptBtn,
            onClick: () => acceptReviewTask(current.id),
          }),
          el('button', {
            type: 'button',
            className: 'btn btn--secondary',
            'data-demo-return': 'true',
            textContent: UI.review.returnBtn,
            onClick: () => returnReviewTask(current.id, feedbackInput.value),
          }),
        ]),
      );
    }

    if (state.completedCycle) {
      const downloadHref = config.links?.download || '/download/';
      const docsHref = config.links?.docs || '/docs/';
      panel.appendChild(
        el('div', { className: 'demo-complete-box', 'data-demo-complete': 'true' }, [
          el('h3', { textContent: UI.review.completeHeading }),
          el('p', { textContent: UI.review.completeBody }),
          el('div', { className: 'hero-actions' }, [
            el('a', {
              className: 'btn btn--primary',
              href: downloadHref,
              'data-track': 'download_page_click',
              textContent: UI.review.downloadCta,
            }),
            el('a', {
              className: 'btn btn--secondary',
              href: docsHref,
              textContent: UI.review.docsCta,
            }),
          ]),
        ]),
      );
    }

    return panel;
  }

  function render() {
    root.textContent = '';

    const shell = el('div', { className: 'demo-shell' });

    // Top bar with project info + always-visible Reset button
    shell.appendChild(
      el('div', { className: 'demo-topbar' }, [
        el('div', { className: 'demo-project-meta' }, [
          el('span', { className: 'demo-project-name', textContent: UI.projectTitle }),
          el('span', { className: 'demo-project-sub', textContent: UI.projectMilestone }),
        ]),
        el('button', {
          type: 'button',
          className: 'btn btn--secondary btn--compact',
          'data-demo-reset': 'true',
          textContent: UI.resetBtn,
          onClick: resetSimulation,
        }),
      ]),
    );

    // Accessible tablist with arrow-key support
    const tabKeys = ['board', 'whiteboard', 'runs', 'review'];
    const tablist = el('div', { className: 'demo-tablist', role: 'tablist', 'aria-label': UI.projectTitle });
    tabKeys.forEach((key, idx) => {
      tablist.appendChild(
        el('button', {
          type: 'button',
          role: 'tab',
          id: `demo-tab-${key}`,
          className: 'demo-tab',
          'data-demo-tab': key,
          'aria-selected': state.activeTab === key ? 'true' : 'false',
          'aria-controls': `demo-panel-${key}`,
          tabindex: state.activeTab === key ? '0' : '-1',
          textContent: UI.tabs[key],
          onClick: () => {
            state.activeTab = key;
            render();
          },
          onKeydown: (e) => {
            if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
              e.preventDefault();
              const nextIdx = (idx + (e.key === 'ArrowRight' ? 1 : -1) + tabKeys.length) % tabKeys.length;
              state.activeTab = tabKeys[nextIdx];
              render();
              const nextBtn = root.querySelector(`#demo-tab-${tabKeys[nextIdx]}`);
              if (nextBtn) nextBtn.focus();
            }
          },
        }),
      );
    });
    shell.appendChild(tablist);

    // Walkthrough progress checklist
    const checkItems = Object.entries(UI.checklist).map(([key, label]) => {
      const done = Boolean(state.checklist[key]);
      return el('li', { className: `demo-check-item${done ? ' is-done' : ''}`, 'data-check-key': key }, [
        el('span', { 'aria-hidden': 'true', textContent: done ? '✓' : '○' }),
        el('span', { textContent: label }),
      ]);
    });
    shell.appendChild(
      el('div', { className: 'demo-progress-bar' }, [
        el('div', { className: 'demo-progress-title', textContent: UI.checklistTitle }),
        el('ul', { className: 'demo-checklist' }, checkItems),
      ]),
    );

    // Live polite status bar
    shell.appendChild(
      el('div', {
        className: 'demo-status-live',
        role: 'status',
        'aria-live': 'polite',
        'data-demo-live': 'true',
        textContent: state.statusMessage,
      }),
    );

    const makeHiddenStub = (key) =>
      el('section', {
        className: 'demo-panel',
        id: `demo-panel-${key}`,
        role: 'tabpanel',
        'aria-labelledby': `demo-tab-${key}`,
        hidden: true,
      });

    shell.appendChild(state.activeTab === 'board' ? renderBoardPanel() : makeHiddenStub('board'));
    shell.appendChild(state.activeTab === 'whiteboard' ? renderWhiteboardPanel() : makeHiddenStub('whiteboard'));
    shell.appendChild(state.activeTab === 'runs' ? renderRunsPanel() : makeHiddenStub('runs'));
    shell.appendChild(state.activeTab === 'review' ? renderReviewPanel() : makeHiddenStub('review'));

    root.appendChild(shell);
  }

  render();
})();
