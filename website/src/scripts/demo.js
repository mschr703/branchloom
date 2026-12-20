import { mountBoard } from './browser-board.jsx';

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
  const formatGridPos = (col, row) => RT.gridPos.replace('{col}', String(col)).replace('{row}', String(row));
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

  const locale = document.documentElement.lang.split('-')[0];
  const [hint, ...examples] = {
    en: ['Drag a card or open it to edit', 'Check the saved map size', 'Show trail length in kilometres', 'Import the sample route'],
    de: ['Zieh eine Karte in eine andere Spalte oder öffne sie zum Bearbeiten', 'Größe der gespeicherten Karte prüfen', 'Weglänge in Kilometern anzeigen', 'Beispielroute importieren'],
    fr: ['Déplacez une carte ou ouvrez-la pour la modifier', 'Vérifier la taille de la carte', 'Afficher la distance en kilomètres', 'Importer le parcours exemple'],
    es: ['Arrastra una tarjeta o ábrela para editarla', 'Revisar el tamaño del mapa', 'Mostrar la distancia en kilómetros', 'Importar la ruta de ejemplo'],
    ja: ['カードをドラッグするか、開いて編集します', '保存した地図の容量を確認', 'ルートの長さをキロメートルで表示', 'サンプルルートを読み込む'],
    zh: ['拖动卡片，或打开卡片进行编辑', '检查已保存的地图大小', '以公里显示路线长度', '导入示例路线'],
    pt: ['Arraste um cartão ou abra-o para editar', 'Verificar o tamanho do mapa salvo', 'Mostrar a distância em quilômetros', 'Importar a rota de exemplo'],
    ru: ['Перетащите карточку или откройте её для правки', 'Проверить размер карты', 'Показать длину маршрута в километрах', 'Импортировать пример маршрута'],
  }[locale];

  function createInitialState() {
    return {
      activeTab: 'board',
      boardView: 'kanban',
      tasks: [...deepClone(INITIAL.tasks), ...examples.map((title, i) => ({
        title, id: 'atlas-' + (98 + i), stage: ['executing', 'review', 'done'][i],
        owner: ['Mira', 'Alex', 'Mira'][i], priority: ['Low', 'Medium', 'Low'][i],
        agent: 'No AI (manual)', nextStep: ['map-size.ts', 'trail-notes.ts', 'atlas.gpx'][i],
        worktree: '', feedback: '',
      }))],
      nextTaskNum: 104,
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
    if (!alexTask || !miraTask || alexTask === miraTask) return;
    if (alexTask.agent === 'No AI (manual)') alexTask.agent = 'Codex CLI';
    if (miraTask.agent === 'No AI (manual)') miraTask.agent = 'Claude Code';

    alexTask.stage = 'executing';
    miraTask.stage = 'executing';
    alexTask.worktree = alexTask.worktree || 'wt/atlas-tile-cache';
    miraTask.worktree = miraTask.worktree || 'wt/atlas-offline-ui';

    state.completedCycle = false;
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
      if (state.activeTab === 'runs') {
        root.querySelector('[data-run-slot="a"] progress').value = 75;
        root.querySelector('[data-run-slot="b"] progress').value = 55;
      }
    }, 550);

    scheduleTimer(() => {
      if (state.runState.phase !== 'running') return;
      state.runState.phase = 'paused';
      state.runState.alexProgress = 90;
      state.runState.miraProgress = 60;
      if (state.activeTab === 'runs') {
        state.statusMessage = UI.runs.conflictTitle;
        render();
      } else {
        setStatus(UI.runs.conflictTitle);
      }
    }, 1150);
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

  let unmount;
  let expanded = false;
  const tabKeys = ['board', 'whiteboard', 'runs', 'review'];
  const labels = {
    en: ['Board', 'Whiteboard', 'Runs', 'Review', 'Expand workspace', 'Exit expanded view'],
    de: ['Board', 'Whiteboard', 'Läufe', 'Review', 'Arbeitsfläche vergrößern', 'Ansicht verkleinern'],
    fr: ['Tableau', 'Tableau blanc', 'Exécutions', 'Revue', 'Agrandir', 'Réduire'],
    zh: ['看板', '白板', '运行', '审查', '展开工作区', '缩小工作区'],
    es: ['Tablero', 'Pizarra', 'Ejecuciones', 'Revisión', 'Ampliar', 'Reducir'],
    ja: ['ボード', 'ホワイトボード', '実行', 'レビュー', '拡大する', '縮小する'],
    pt: ['Quadro', 'Lousa', 'Execuções', 'Revisão', 'Ampliar', 'Reduzir'],
    ru: ['Доска', 'Холст', 'Запуски', 'Проверка', 'Развернуть', 'Свернуть'],
  }[locale];

  function icon(key) {
    return document.getElementById('sample-' + key).content.cloneNode(true);
  }

  function updateGuide() {
    const guide = root.querySelector('.demo-guide');
    const steps = Object.keys(UI.checklist);
    const next = steps.find(key => !state.checklist[key]);
    guide.querySelectorAll('li').forEach(li => {
      const done = state.checklist[li.dataset.checkKey];
      li.classList.toggle('is-done', done);
      li.firstElementChild.textContent = done ? '✓' : '○';
    });
    guide.querySelector('strong').textContent = steps.filter(key => state.checklist[key]).length + ' / ' + steps.length;
    guide.querySelector('summary span').textContent = next === 'taskCreatedOrMoved' ? hint : next ? UI.checklist[next] : UI.checklistTitle + ' ✓';
  }

  function changeTab(key) {
    state.activeTab = key;
    state.statusMessage = '';
    render();
    root.querySelector('#demo-tab-' + key).focus({ preventScroll: true });
  }

  function expand() {
    expanded = !expanded;
    root.classList.toggle('is-expanded', expanded);
    document.body.classList.toggle('demo-expanded', expanded);
    for (let node = root; node !== document.body; node = node.parentElement) {
      for (const other of node.parentElement.children) {
        if (other !== node && other.matches('header, footer, section, div, p, a')) other.inert = expanded;
      }
    }
    const button = root.querySelector('[data-expand]');
    button.setAttribute('aria-label', button.title = labels[expanded ? 5 : 4]);
    button.replaceChildren(icon(expanded ? 'collapse' : 'expand'));
    button.focus({ preventScroll: true });
  }
  document.addEventListener('keydown', e => {
    if (expanded && e.key === 'Escape' && !e.defaultPrevented &&
        !document.querySelector('dialog[open],.card-quick-popover,.card-move-popover')) expand();
  });

  function placeNote(note, col, row) {
    const other = state.notes.find(n => n !== note && n.col === col && n.row === row);
    if (other) Object.assign(other, { col: note.col, row: note.row });
    Object.assign(note, { col, row });
    state.selectedNoteId = note.id;
    state.statusMessage = note.title + ' · ' + formatGridPos(col + 1, row + 1);
    render();
    root.querySelector('[data-note-id="' + note.id + '"]').focus({ preventScroll: true });
  }

  function connectNotes() {
    const grid = root.querySelector('[data-demo-wb-grid]');
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('aria-hidden', 'true');
    grid.prepend(svg);
    const observer = new ResizeObserver(() => {
      svg.replaceChildren();
      for (const edge of state.edges) {
        const [from, to] = [edge.from, edge.to].map(id => grid.querySelector('[data-note-id="' + id + '"]'));
        if (!from || !to) continue;
        const path = document.createElementNS(svg.namespaceURI, 'path');
        const x = from.offsetLeft + from.offsetWidth / 2;
        const y = from.offsetTop + from.offsetHeight / 2;
        const u = to.offsetLeft + to.offsetWidth / 2;
        const v = to.offsetTop + to.offsetHeight / 2;
        const mid = (x + u) / 2;
        path.setAttribute('d', 'M' + x + ',' + y + ' C' + mid + ',' + y + ' ' + mid + ',' + v + ' ' + u + ',' + v);
        svg.append(path);
      }
    });
    observer.observe(grid);
    unmount = () => observer.disconnect();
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
            let idx = 0;
            while (state.notes.some(n => n.col === idx % 3 && n.row === Math.floor(idx / 3))) idx++;
            state.notes.push({
              id,
              title: t,
              detail: noteDetail.value.trim(),
              col: idx % 3,
              row: Math.floor(idx / 3),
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
            placeNote(note, note.col, note.row);
          },
          onKeydown: (e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              placeNote(note, note.col, note.row);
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
      card.style.gridArea = (note.row + 1) + ' / ' + (note.col + 1);
      card.setAttribute('role', 'button');
      card.setAttribute('aria-pressed', String(selected));
      card.addEventListener('pointerdown', event => {
        if (event.button !== 0 || !event.isPrimary) return;
        card.setPointerCapture(event.pointerId);
        const delta = e => [e.clientX - event.clientX, e.clientY - event.clientY];
        card.onpointermove = e => {
          const [x,y] = delta(e);
          card.style.translate = x + 'px ' + y + 'px';
          card.classList.add('is-moving');
        };
        card.onpointerup = card.onpointercancel = e => {
          card.onpointermove = card.onpointerup = card.onpointercancel = null;
          card.style.translate = '';
          card.classList.remove('is-moving');
          if (e.type === 'pointercancel') return;
          const [x,y] = delta(e);
          if (Math.hypot(x,y) > 5) {
            const css = getComputedStyle(grid);
            const col = note.col + Math.round(x / (card.offsetWidth + parseFloat(css.columnGap)));
            const row = note.row + Math.round(y / (card.offsetHeight + parseFloat(css.rowGap)));
            placeNote(note, Math.max(0, Math.min(2, col)), Math.max(0, Math.min(state.notes.length, row)));
          }
        };
      });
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
      placeNote(selectedNote, Math.max(0, Math.min(2, selectedNote.col + dc)),
        Math.max(0, Math.min(state.notes.length, selectedNote.row + dr)));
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
          disabled: phase === 'running' || phase === 'paused',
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
      const selectedAgent = task.agent === 'No AI (manual)' ? (slotKey === 'a' ? 'Codex CLI' : 'Claude Code') : task.agent;
      const taskSelect = el(
        'select',
        {
          id: `demo-run-task-${slotKey}`,
          disabled: phase === 'running' || phase === 'paused',
          'aria-label': `${UI.board.tableHeaders.task} (${slotKey})`,
          onChange: (e) => {
            if (slotKey === 'a') state.runState.alexTaskId = e.target.value;
            else state.runState.miraTaskId = e.target.value;
            render();
          },
        },
        state.tasks.filter(t => t.id !== (slotKey === 'a' ? state.runState.miraTaskId : state.runState.alexTaskId)).map((t) =>
          el('option', { value: t.id, selected: t.id === task.id, textContent: `#${t.id.replace('atlas-', 'BL-')} · ${t.title}` }),
        ),
      );

      const cliSelect = el(
        'select',
        {
          id: `demo-run-cli-${slotKey}`,
          disabled: phase === 'running' || phase === 'paused',
          'aria-label': `${UI.board.agentLabel} (${slotKey})`,
          onChange: (e) => {
            task.agent = e.target.value;
            render();
          },
        },
        ['Codex CLI', 'Claude Code', 'Gemini CLI', 'Antigravity CLI'].map((cli) =>
          el('option', { value: cli, selected: selectedAgent === cli, textContent: cli }),
        ),
      );

      return el('article', { className: 'demo-run-card', 'data-run-slot': slotKey }, [
        el('strong', { textContent: `${displayOwner(task.owner)} · ${selectedAgent}` }),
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
            .replace('{agent}', selectedAgent),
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
    const pair = [state.runState.alexTaskId, state.runState.miraTaskId];
    reviewTasks.sort((a, b) => Number(pair.includes(b.id)) - Number(pair.includes(a.id)));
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
            textContent: `#${t.id.replace('atlas-', 'BL-')} · ${t.title} (${displayOwner(t.owner)} · ${displayAgent(t.agent)})`,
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
    unmount?.();
    unmount = null;
    root.replaceChildren();
    const shell = el('div', { className: 'demo-shell' });
    const bar = el('div', { className: 'demo-topbar' });
    bar.append(el('div', { className: 'demo-project-meta' }, [
      icon('project'), el('strong', { textContent: UI.projectTitle }),
    ]));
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
          title: UI.tabs[key],
          onClick: () => changeTab(key),
          onKeydown: (e) => {
            if (e.key === 'ArrowRight' || e.key === 'ArrowLeft') {
              e.preventDefault();
              const nextIdx = (idx + (e.key === 'ArrowRight' ? 1 : -1) + tabKeys.length) % tabKeys.length;
              changeTab(tabKeys[nextIdx]);
            }
          },
        }, [icon(key), labels[idx]]),
      );
    });
    bar.append(tablist,
      el('button', { type: 'button', 'data-demo-reset': 'true', title: UI.resetBtn, 'aria-label': UI.resetBtn,
        onClick: () => { resetSimulation(); root.querySelector('[data-demo-reset]').focus({ preventScroll: true }); },
      }, [icon('reset'), el('span', { textContent: UI.resetBtn })]),
      el('button', { type: 'button', 'data-expand': 'true', title: labels[expanded ? 5 : 4],
        'aria-label': labels[expanded ? 5 : 4], onClick: expand }, [icon(expanded ? 'collapse' : 'expand')]));
    shell.append(bar);

    // Walkthrough progress checklist
    const checkItems = Object.entries(UI.checklist).map(([key, label]) => {
      const done = Boolean(state.checklist[key]);
      return el('li', { className: `demo-check-item${done ? ' is-done' : ''}`, 'data-check-key': key }, [
        el('span', { 'aria-hidden': 'true', textContent: done ? '✓' : '○' }),
        el('button', { type: 'button', textContent: label, onClick: () => changeTab({
          taskCreatedOrMoved: 'board', viewSwitched: 'board', whiteboardPromoted: 'whiteboard',
          parallelStarted: 'runs', conflictResolved: 'runs', reviewCompleted: 'review',
        }[key]) }),
      ]);
    });
    const guide = el('details', { className: 'demo-guide' }, [
      el('summary', { title: UI.checklistTitle }, [
        icon('guide'), el('strong'), el('span'), icon('chevron'),
      ]),
      el('ul', { className: 'demo-checklist' }, checkItems),
    ]);
    shell.append(guide);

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

    const board = makeHiddenStub('board');
    board.hidden = state.activeTab !== 'board';
    board.classList.add('bl-app');
    shell.append(board);
    shell.appendChild(state.activeTab === 'whiteboard' ? renderWhiteboardPanel() : makeHiddenStub('whiteboard'));
    shell.appendChild(state.activeTab === 'runs' ? renderRunsPanel() : makeHiddenStub('runs'));
    shell.appendChild(state.activeTab === 'review' ? renderReviewPanel() : makeHiddenStub('review'));

    root.appendChild(shell);
    updateGuide();
    if (state.activeTab === 'whiteboard') connectNotes();
    if (state.activeTab === 'board') {
      unmount = mountBoard(board, {
        state, ui: UI, runtime: RT, onLayout: updateGuide,
        onChange(item) {
          updateGuide();
          setStatus(item.title + ' · ' + UI.board.stages[item.stage]);
        },
      });
    }
  }

  render();
})();
