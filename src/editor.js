(async function () {
  'use strict';
  const { el, replace, button, field, link, json, download, pick, attackEntry, attackState, mitreLanguage, mitreText, severityField } = UI;
  const app = document.querySelector('#app');
  const dialog = document.querySelector('#dialog');
  const flash = document.querySelector('#flash');
  const draftKey = 'playnarium-editor:draft@1';
  const panelsKey = 'playnarium-editor:panels@1';
  const gridKey = 'playnarium-editor:snap-grid@1';
  const gridSize = 20;
  const catalogKey = 'playnarium-editor:attack@1';
  const filesLimit = 100 * 1024 * 1024;
  const assets = JSON.parse(document.querySelector('#runner-assets').textContent);
  const builtin = Attack.normalize(globalThis.ATTACK_BUILTIN);
  const d3fend = globalThis.D3FEND_BUILTIN;
  const builtinEntries = new Map([...builtin.entries, ...builtin.mitigations].map(entry => [entry.id, entry]));
  const { kindClass } = Graph;
  let catalog = builtin;
  let p = Model.fresh();
  let history = EditorHistory.create(p);
  const panels = { blocks: true, properties: true };
  let meta = { key: Model.id() };
  let pending;
  let writing;
  let inFlight;
  let lastView;
  let ready = false;
  let journalKey = Drafts.rescue + Model.id();
  let journaled;
  let selected = '';
  let view = 'editor';
  let pane = 'details';
  let graphRoot = null;
  let canvas = null;
  const cards = new Map();
  let graphBounds;
  let snapToGrid = false;
  let routeDrag;
  let nodeList = null;
  let nodeResults = null;
  let nodeCount;
  let workspace;
  let search = '';
  let inspector = null;
  let heading = null;
  let camera;
  const graphPosition = { x: 0, y: 0, zoom: 1 };
  let changes = false;
  let storageAvailable = true;
  let saveTimer;
  let flashTimer;
  let issueFrame;
  let connectFrom = '';
  let editedEdge = null;
  let branch = null;
  let showIssues = false;

  try {
    const savedCatalog = localStorage.getItem(catalogKey);
    if (savedCatalog) {
      const saved = JSON.parse(savedCatalog);
      const imported = Attack.normalize(saved.catalog || saved);
      if (saved.builtinVersion === builtin.version || Attack.compareVersions(imported.version, builtin.version) > 0) catalog = withTranslations(imported);
    }
  } catch {}
  try {
    const preference = JSON.parse(localStorage.getItem(panelsKey));
    if (preference) {
      panels.blocks = preference.blocks !== false;
      panels.properties = preference.properties !== false;
    }
  } catch {}
  try { snapToGrid = localStorage.getItem(gridKey) === 'true'; } catch {}
  function report(text, error = false) {
    window.clearTimeout(flashTimer);
    flash.textContent = text;
    flash.className = error ? 'bad' : '';
    flash.hidden = false;
    flashTimer = window.setTimeout(() => { flash.hidden = true; }, error ? 11000 : 4200);
  }

  function withTranslations(source) {
    const localize = entry => {
      const original = builtinEntries.get(entry.id);
      return original?.ru && entry.name === original.name && entry.description === original.description
        ? { ...entry, ru: original.ru } : entry;
    };
    return { ...source, entries: source.entries.map(localize), mitigations: source.mitigations.map(localize) };
  }

  function state() {
    return { title: p.title, selected, pane, search, showIssues, panels: { ...panels }, snapToGrid,
      position: { ...graphPosition }, branch: branch && { source: branch.source,
        index: nodeById(branch.source)?.edges.indexOf(branch.edge) ?? -1 } };
  }

  function scheduleView() {
    if (!ready || saveTimer) return;
    saveTimer = setTimeout(flush, 150);
  }

  function queueProject() {
    pending = Model.id();
    queueMicrotask(flush);
  }

  function flush() {
    clearTimeout(saveTimer);
    saveTimer = null;
    if (writing) return writing;
    if (!pending && (!meta.revision || JSON.stringify(state()) === lastView)) return;
    writing = drain().catch(() => {
      storageAvailable = false;
      journal();
    }).finally(() => {
      inFlight = null;
      writing = null;
      updateHeading();
    });
    return writing;
  }

  async function drain() {
    do {
      const revision = pending;
      const viewState = state();
      inFlight = revision;
      const saved = await Drafts.write(meta, viewState, revision && history.snapshot, revision);
      inFlight = null;
      lastView = JSON.stringify(viewState);
      if (!saved) continue; // A stale tab may not replace another tab's viewport.
      if (saved.key !== meta.key) report('В другой вкладке изменили черновик. Ваши правки сохранены отдельной копией.');
      meta = saved;
      if (!journaled || pending === revision) Drafts.remember(meta.key);
      storageAvailable = true;
      if (revision === pending) {
        pending = null;
        if (journaled) {
          try { localStorage.removeItem(journalKey); journaled = false; } catch {}
        }
      }
    } while (pending || lastView !== JSON.stringify(state()));
  }

  function journal() {
    if (!pending || journaled === pending) return;
    try {
      // An earlier write can commit after hide but before the next page opens.
      const base = { key: meta.key, revision: meta.revision, copy: meta.copy, inFlight };
      localStorage.setItem(journalKey, JSON.stringify({ base, state: state(), snapshot: history.snapshot, revision: pending }));
      journaled = pending;
      Drafts.remember(pending);
    } catch {}
  }

  function hide() {
    if (!ready) return;
    flush();
    journal();
  }
  addEventListener('pagehide', hide);
  document.addEventListener('visibilitychange', () => { if (document.hidden) hide(); });

  function applyDraft({ project, meta: saved }) {
    p = project;
    meta = saved;
    history = EditorHistory.create(p);
    selected = nodeById(saved.selected) ? saved.selected : p.start;
    pane = saved.pane || 'details';
    search = saved.search || '';
    showIssues = Boolean(saved.showIssues);
    if (saved.panels) Object.assign(panels, saved.panels);
    if (saved.snapToGrid !== undefined) snapToGrid = saved.snapToGrid;
    Object.assign(graphPosition, saved.position);
    const focus = saved.branch;
    branch = focus && { source: focus.source, edge: nodeById(focus.source)?.edges[focus.index] };
    Drafts.remember(meta.key);
    lastView = JSON.stringify(state());
  }

  async function drafts() {
    try {
      const rows = await Drafts.list();
      const content = el('div', { class: 'draft-list' });
      if (!rows.length) content.append('Сохранённых черновиков пока нет.');
      for (const row of rows) {
        const current = row.key === meta.key && row.revision === meta.revision;
        const label = (row.title || 'Без названия') + (row.copy ? ' · Копия' : '') + ' · ' +
          new Date(row.updated).toLocaleString('ru') + ' · ' + row.key.slice(0, 6);
        content.append(el('div', { class: 'toolbar' },
          button(label + (current ? ' · Открыт' : ''), async () => {
            try {
              const draft = await Drafts.read(row.key);
              if (await openProject(draft.project, draft)) dialog.close();
            } catch (error) { report(error.message, true); }
          }, { disabled: current }),
          !current && button('Удалить', async () => {
            if (!confirm('Удалить черновик «' + label + '» из браузера?')) return;
            try { await Drafts.remove(row); await drafts(); }
            catch (error) { dialog.close(); report(error.message, true); }
          }, { class: 'danger' })));
      }
      modal('Черновики в этом браузере', content);
    } catch { report('Список черновиков недоступен. Сохраните JSON.', true); }
  }

  function markChanged() {
    changes = true;
    queueProject();
    updateHeading();
    if (showIssues) {
      cancelAnimationFrame(issueFrame);
      issueFrame = requestAnimationFrame(drawIssues);
    }
  }

  function changed({ redraw = false } = {}) {
    const active = document.activeElement;
    const typing = active?.matches('textarea, input:not([type=checkbox], [type=radio], [type=file])');
    if (history.record(p, typing ? active : null)) markChanged();
    if (redraw) {
      renderGraph();
      renderList();
    }
  }

  function replay(direction) {
    const restored = history[direction]();
    if (!restored) return;
    p = restored;
    if (!nodeById(selected)) selected = p.start || p.nodes[0]?.id || '';
    editedEdge = null;
    branch = null;
    connectFrom = '';
    markChanged();
    renderGraph();
    renderList();
    renderInspector();
  }

  async function openProject(next, draft = null) {
    if (changes && !confirm('Сменить плейбук? Текущий останется в списке черновиков.')) return;
    routeDrag?.(false);
    document.body.inert = true;
    try { await flush(); } finally { document.body.inert = false; }
    if (pending && !confirm('Не удалось сохранить черновик. Продолжить без сохранения?')) return;
    if (pending) journalKey = Drafts.rescue + Model.id();
    pending = null;
    meta = { key: Model.id() };
    p = next;
    if (!draft) history = EditorHistory.create(p);
    editedEdge = null;
    branch = null;
    search = '';
    selected = p.start || p.nodes[0]?.id || '';
    pane = 'details';
    changes = false;
    connectFrom = '';
    Object.assign(graphPosition, { x: 0, y: 0, zoom: 1 });
    showIssues = false;
    if (draft) {
      applyDraft(draft);
      meta.activate = true;
      lastView = null;
      flush();
    } else queueProject();
    switchView('editor');
    return true;
  }

  async function openFile() {
    try {
      const text = await pick('.json,.html,.htm,application/json,text/html', 24 * 1024 * 1024);
      if (text !== null && await openProject(ExportPlaybook.importProject(text))) report('Плейбук открыт для редактирования.');
    } catch (error) { report(error.message, true); }
  }

  function saveProject() {
    json(ExportPlaybook.safeName(p.title) + '.playnarium.json', Model.read(p));
    changes = false;
    updateHeading();
    report('Исходный JSON выгружен.');
  }

  function exportReady() {
    const found = Model.validate(p, catalog);
    if (found.some(item => item.level === 'error')) {
      showIssues = true;
      switchView('editor');
      drawIssues();
      document.querySelector('#validation-panel')?.focus();
      report('Исправьте ошибки проверки сценария.', true);
      return false;
    }
    if (found.length && !confirm('Проверка выявила предупреждения. Продолжить?')) {
      showIssues = true;
      switchView('editor');
      drawIssues();
      return false;
    }
    return true;
  }

  function modal(title, content) {
    dialog.replaceChildren(el('div', { class: 'dialog-head' }, el('h2', {}, title), button('Закрыть', () => dialog.close())), content);
    if (!dialog.open) dialog.showModal();
  }

  async function publish(preview = false) {
    try {
      if (!exportReady()) return;
      const html = await ExportPlaybook.make(p, catalog, assets, d3fend, preview ? document.documentElement.dataset.theme : undefined);
      if (preview) {
        const url = URL.createObjectURL(new Blob([html], { type: 'text/html;charset=utf-8' }));
        modal('Предварительный просмотр', el('iframe', { src: url, title: 'Интерактивный плейбук', sandbox: 'allow-scripts allow-downloads allow-modals' }));
        dialog.addEventListener('close', () => URL.revokeObjectURL(url), { once: true });
      } else {
        download(ExportPlaybook.safeName(p.title) + '.html', html, 'text/html;charset=utf-8');
        report('HTML со схемой выгружен. Откройте скачанный файл в браузере.');
      }
    } catch (error) { report(error.message, true); }
  }

  function updateHeading() {
    if (!heading) return;
    heading.title.textContent = p.title || 'Без названия';
    heading.undo.disabled = !history.canUndo;
    heading.redo.disabled = !history.canRedo;
    heading.draft.textContent = !storageAvailable ? 'Хранение ограничено · сохраните JSON'
      : pending ? 'Сохранение…' : meta.revision ? 'Сохранено в браузере' : 'Локальный проект';
  }

  function options(items, value, update, attrs = {}) {
    return el('select', { onchange: event => update(event.target.value), ...attrs },
      Object.entries(items).map(([id, label]) => el('option', { value: id, selected: id === value }, label)));
  }
  function textField(label, value, update, attrs = {}) {
    return field(label, el('input', { type: 'text', value, maxlength: 500, oninput: event => update(event.target.value), ...attrs }));
  }
  function area(label, value, update, rows = 4) {
    return field(label, el('textarea', { rows, maxlength: 16000, value, oninput: event => update(event.target.value) }));
  }
  const nodeById = id => p.nodes.find(node => node.id === id);
  const canHaveTransitions = node => node.type !== 'end' && node.type !== 'task';

  function select(id, scroll = false) {
    const target = nodeById(id);
    if (!target) return;
    if (branch && !visibleGraph().ids?.has(id)) branch = null;
    if (connectFrom) {
      const source = nodeById(connectFrom);
      connectFrom = '';
      if (source && canHaveTransitions(source)) {
        const parallel = target.type === 'task';
        const existing = parallel ? Model.launches(source).find(edge => edge.target === id) : !Model.isQuestion(source) && Model.routeEdges(source)[0];
        if (!existing && source.edges.length >= Model.maxLinks) {
          renderGraph();
          return report('Исчерпан лимит переходов.', true);
        }
        if (existing) existing.target = id;
        else source.edges.push({ target: id, label: '', fallback: false, when: [], loopReason: '', ...(parallel ? { kind: 'parallel' } : {}) });
        changed();
        editEdge(source, existing ? source.edges.indexOf(existing) : source.edges.length - 1);
        return;
      }
    }
    selected = id;
    editedEdge = null;
    renderGraph();
    renderInspector();
    renderList();
    if (scroll) camera.center(cards.get(id));
  }

  function visibleGraph() {
    if (!branch) return { nodes: p.nodes, ids: null, permits: () => true };
    const source = nodeById(branch.source);
    const edge = branch.edge;
    if (!source || (edge && (!source.edges.includes(edge) || !nodeById(edge.target)))) {
      branch = null;
      return { nodes: p.nodes, ids: null, permits: () => true };
    }
    const permits = (node, candidate) => !edge || node.id !== source.id || candidate === edge;
    const ids = Model.walk([edge ? edge.target : source.id], id => {
      const node = nodeById(id);
      return node.edges.filter(candidate => permits(node, candidate) && !candidate.loopReason?.trim() && nodeById(candidate.target))
        .map(candidate => candidate.target);
    });
    ids.add(source.id);
    return { nodes: p.nodes.filter(node => ids.has(node.id)), ids, permits };
  }

  function showBranch(node, edge = null) {
    branch = { source: node.id, edge };
    editedEdge = null;
    connectFrom = '';
    selected = node.id;
    renderGraph();
    renderList();
    renderInspector();
    fitView();
  }

  function fullGraph() {
    branch = null;
    renderGraph();
    renderList();
    if (cards.has(selected)) camera.center(cards.get(selected));
  }

  function fitView() {
    camera.fit(branch ? graphBounds : undefined);
  }

  function renderList() {
    scheduleView();
    if (!nodeResults) return;
    const normalize = value => value.toLowerCase().replaceAll('ё', 'е');
    const terms = normalize(search).trim().split(/\s+/).filter(Boolean);
    const items = terms.length ? p.nodes.filter(node => {
      const text = normalize(node.title + ' ' + node.instructions + ' ' + node.criteria);
      return terms.every(term => text.includes(term));
    }) : visibleGraph().nodes;
    nodeCount.textContent = items.length === p.nodes.length ? String(items.length) : items.length + ' / ' + p.nodes.length;
    nodeResults.replaceChildren(...items.map(node => button('', () => select(node.id, true), {
      class: 'list-node ' + (node.id === selected ? 'selected' : ''), 'aria-pressed': node.id === selected ? 'true' : 'false'
    })));
    items.forEach((node, i) => nodeResults.children[i].append(
      el('span', { class: 'dot ' + kindClass[node.type], 'aria-hidden': 'true' }),
      el('span', {}, node.title || 'Без названия', el('small', {}, p.start === node.id ? 'Старт · ' + Model.kinds[node.type] : Model.kinds[node.type]))));
    if (terms.length && !items.length) nodeResults.append(el('p', { class: 'muted search-empty' }, 'Совпадений нет.'));
  }

  const positionOnGrid = value => Model.coordinate(snapToGrid ? Math.round(value / gridSize) * gridSize : value);

  function lines() {
    graphBounds = Graph.measure(cards);
    const visible = visibleGraph();
    const paths = Graph.draw(canvas.querySelector('svg'), visible.nodes, graphBounds,
      (node, edge) => edge === editedEdge ? 'editing' : node.id === selected || edge.target === selected ? 'active' : 'idle',
      { idle: 'var(--wire-idle)', active: 'var(--accent)', editing: 'var(--amber)' },
      { select: editEdge, adjust: adjustRoute, title: id => nodeById(id)?.title || 'Без названия', visible: visible.permits });
    if (paths) graphBounds.set('', paths);
    Graph.resize(canvas, graphBounds, 960, 620);
  }

  function renderGraph() {
    scheduleView();
    if (!canvas) return;
    const layer = Graph.svg('svg', { class: 'wires' });
    canvas.replaceChildren(layer);
    cards.clear();
    const visible = visibleGraph();
    const roles = Model.rolesFor(p);
    for (const node of visible.nodes) {
      const element = button('', () => select(node.id), {
        class: 'graph-node ' + kindClass[node.type] + (node.id === selected ? ' selected' : ''),
        'aria-label': (node.title || 'Без названия') + ' · ' + Model.kinds[node.type],
        'aria-pressed': node.id === selected ? 'true' : 'false'
      });
      Graph.card(element, node, p.start === node.id, Object.hasOwn(roles, node.role) ? roles[node.role] : 'Роль не назначена');
      element.addEventListener('pointerdown', event => {
        if (event.button !== 0 || connectFrom) return;
        const start = { x: event.clientX, y: event.clientY, left: node.x, top: node.y };
        let moving = false;
        element.setPointerCapture(event.pointerId);
        const move = event => {
          const dx = (event.clientX - start.x) / camera.zoom;
          const dy = (event.clientY - start.y) / camera.zoom;
          if (!moving && Math.hypot(dx, dy) < 5) return;
          moving = true;
          node.x = positionOnGrid(start.left + dx);
          node.y = positionOnGrid(start.top + dy);
          element.style.left = node.x + 'px';
          element.style.top = node.y + 'px';
          lines();
        };
        const end = () => {
          element.removeEventListener('pointermove', move);
          element.removeEventListener('pointerup', end);
          element.removeEventListener('pointercancel', end);
          if (!moving) return;
          changed();
        };
        element.addEventListener('pointermove', move);
        element.addEventListener('pointerup', end);
        element.addEventListener('pointercancel', end);
      });
      cards.set(node.id, element);
      canvas.append(element);
    }
    lines();
    graphRoot.querySelector('.graph-empty').hidden = p.nodes.length > 0;
    graphRoot.querySelector('#branch-reset').hidden = !branch;
    graphRoot.querySelector('#arrange').disabled = Boolean(branch);
    const connection = graphRoot.querySelector('#connection-hint');
    connection.hidden = !connectFrom;
  }

  function arrange() {
    const groups = new Map();
    const queue = [[p.start, 0]];
    for (let i = 0; i < queue.length; i++) {
      const [id, depth] = queue[i];
      const node = nodeById(id);
      if (!node || groups.has(node.id)) continue;
      groups.set(node.id, depth);
      node.edges.filter(edge => !edge.loopReason).forEach(edge => queue.push([edge.target, depth + 1]));
    }
    const nextRow = new Map();
    const boxes = Graph.measure(cards);
    p.nodes.forEach(node => {
      const column = groups.get(node.id) ?? 0;
      const y = nextRow.get(column) ?? 70;
      node.x = positionOnGrid(50 + column * 278);
      node.y = positionOnGrid(y);
      nextRow.set(column, node.y + (boxes.get(node.id)?.height || 102) + 54);
    });
    changed({ redraw: true });
    camera.fit();
  }

  function createNode(type, from = null, point = null) {
    const previous = cards.get(from?.id || selected);
    const position = point || (previous
      ? { x: previous.offsetLeft + previous.offsetWidth + 68, y: previous.offsetTop }
      : camera.worldAt(52, 64));
    const x = positionOnGrid(position.x);
    const y = positionOnGrid(position.y);
    return from ? Model.normalizeNode({ ...from, id: Model.id(), x, y, edges: [], waitFor: [] })
      : Model.newNode(type, Model.kinds[type], x, y);
  }

  function addNode(type, from = null, point = null) {
    if (p.nodes.length >= Model.maxNodes) return report('Достигнут предел в 250 блоков.', true);
    finishNode(createNode(type, from, point));
  }

  function finishNode(node) {
    p.nodes.push(node);
    if (!p.start && node.type !== 'task') p.start = node.id;
    branch = null;
    editedEdge = null;
    connectFrom = '';
    selected = node.id;
    pane = 'details';
    changed({ redraw: true });
    renderInspector();
    camera.reveal(cards.get(node.id));
  }

  function moveRoute(edge, value) {
    const offset = Model.routeOffset(value);
    if ((edge.routeOffset?.x || 0) === (offset?.x || 0) && (edge.routeOffset?.y || 0) === (offset?.y || 0)) return false;
    if (offset) edge.routeOffset = offset;
    else delete edge.routeOffset;
    lines();
    return true;
  }

  function commitRoute() {
    history.endGroup();
    changed();
    renderInspector();
  }

  function resetRoute(edge) {
    if (moveRoute(edge, null)) commitRoute();
  }

  function adjustRoute(event, route) {
    if (routeDrag || connectFrom) return;
    const { edge, anchor, automatic } = route;
    const original = edge.routeOffset;
    const shift = (dx, dy) => moveRoute(edge, {
      x: Math.max(12, anchor.x + dx) - automatic.x,
      y: Math.max(12, anchor.y + dy) - automatic.y
    });
    if (event.type === 'keydown') {
      const step = event.shiftKey ? 10 : 1;
      const directions = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
      if (!Object.hasOwn(directions, event.key) && event.key !== 'Home') return;
      event.preventDefault();
      event.stopPropagation();
      if (event.key === 'Home') resetRoute(edge);
      else if (shift(...directions[event.key])) commitRoute();
      canvas.querySelector('.wire-handle')?.focus({ preventScroll: true });
      return;
    }

    if (event.button !== 0 || !event.isPrimary) return;
    event.preventDefault();
    event.stopPropagation();
    const viewport = canvas.parentElement;
    const { clientX, clientY, pointerId } = event;
    const scope = new AbortController();
    const options = { signal: scope.signal };
    let moved = false;

    viewport.focus({ preventScroll: true });
    viewport.setPointerCapture(pointerId);
    viewport.classList.add('routing');
    routeDrag = end;

    viewport.addEventListener('pointermove', move => {
      if (move.pointerId !== pointerId) return;
      const dx = move.clientX - clientX;
      const dy = move.clientY - clientY;
      if (!moved && Math.hypot(dx, dy) < 3) return;
      moved = true;
      shift(dx / camera.zoom, dy / camera.zoom);
    }, options);
    viewport.addEventListener('pointerup', up => { if (up.pointerId === pointerId) end(true); }, options);
    viewport.addEventListener('pointercancel', cancel => { if (cancel.pointerId === pointerId) end(false); }, options);
    viewport.addEventListener('lostpointercapture', lost => { if (lost.pointerId === pointerId) end(false); }, options);

    function end(commit) {
      scope.abort();
      routeDrag = null;
      viewport.classList.remove('routing');
      if (viewport.hasPointerCapture(pointerId)) viewport.releasePointerCapture(pointerId);
      if (!commit) moveRoute(edge, original);
      else if (moved && (edge.routeOffset?.x !== original?.x || edge.routeOffset?.y !== original?.y)) commitRoute();
    }
  }

  function editEdge(node, index) {
    const edge = node.edges[index];
    if (!edge) return;
    connectFrom = '';
    selected = node.id;
    editedEdge = edge;
    pane = 'edges';
    setPanel('properties', true);
    renderGraph();
    renderList();
    renderInspector();
    const row = inspector.querySelector('.current-edge');
    row?.scrollIntoView({ block: 'nearest' });
    row?.querySelector('select')?.focus({ preventScroll: true });
  }

  function insertNode(source, edge, type) {
    if (p.nodes.length >= Model.maxNodes) return report('Достигнут предел в 250 блоков.', true);
    const target = nodeById(edge.target);
    if (!source.edges.includes(edge) || !target) return;
    const sourceCard = cards.get(source.id);
    const targetCard = cards.get(target.id);
    const x = Math.round((source.x + target.x) / 2);
    const y = Math.max(source.y + (sourceCard?.offsetHeight || 102), target.y + (targetCard?.offsetHeight || 102)) + 36;
    const node = createNode(type, null, { x, y });
    node.edges.push({ target: target.id, label: '', when: [], fallback: Model.isQuestion(node), loopReason: '' });
    edge.target = node.id;
    finishNode(node);
  }

  function addFollowing(source) {
    if (p.nodes.length >= Model.maxNodes) return report('Достигнут предел в 250 блоков.', true);
    const question = Model.isQuestion(source);
    const existing = Model.routeEdges(source)[0];
    if (!question && nodeById(existing?.target)) return insertNode(source, existing, 'action');
    if (source.edges.length >= Model.maxLinks) return report('Исчерпан лимит переходов.', true);
    const card = cards.get(source.id);
    const node = createNode('action', null, { x: source.x + (card?.offsetWidth || 210) + 68, y: source.y });
    const edge = { target: node.id, label: '', when: [], fallback: false, loopReason: '' };
    if (!question && existing) source.edges.splice(source.edges.indexOf(existing), 1, edge);
    else source.edges.push(edge);
    finishNode(node);
    if (question) editEdge(source, source.edges.length - 1);
  }

  function addParallelTask(source) {
    if (p.nodes.length >= Model.maxNodes || source.edges.length >= Model.maxLinks) return report('Исчерпан лимит блоков или переходов.', true);
    const card = cards.get(source.id);
    const siblings = Model.launches(source).map(edge => nodeById(edge.target)).filter(Boolean);
    const y = Math.max(source.y + (card?.offsetHeight || 102) + 70,
      ...siblings.map(node => node.y + (cards.get(node.id)?.offsetHeight || 102) + 36));
    const task = createNode('task', null, { x: source.x + 278, y });
    source.edges.push({ kind: 'parallel', target: task.id, label: '' });
    finishNode(task);
  }

  function setStart(node) {
    p.start = node.id;
    changed({ redraw: true });
    renderInspector();
  }

  function deleteNode(node) {
    if (!confirm('Удалить блок «' + node.title + '» и переходы к нему?')) return;
    p.nodes = p.nodes.filter(item => item !== node);
    p.nodes.forEach(item => {
      item.edges = item.edges.filter(edge => edge.target !== node.id);
      if (item.type === 'wait') item.waitFor = item.waitFor.filter(id => id !== node.id);
    });
    if (p.start === node.id) p.start = '';
    selected = p.nodes[0]?.id || '';
    branch = null;
    editedEdge = null;
    connectFrom = '';
    changed({ redraw: true });
    renderInspector();
  }

  function listEditor(title, addLabel, values, create, draw, limit, onRemove = () => {}) {
    const content = el('div', { class: 'row-stack' });
    function refresh() {
      content.replaceChildren(...values.map((item, i) => el('div', { class: 'repeat-row' + (item === editedEdge ? ' current-edge' : '') }, draw(item, refresh, i),
        button('Удалить', () => {
          values.splice(i, 1);
          if (editedEdge === item) editedEdge = null;
          onRemove(item);
          changed({ redraw: true });
          refresh();
        }, { class: 'plain danger' }))),
      button(addLabel, () => { values.push(create()); changed({ redraw: true }); refresh(); }, { disabled: values.length >= limit, class: 'dashed' }));
    }
    refresh();
    return el('section', { class: 'property-section' }, el('h3', {}, title), content);
  }

  function tagEditor(ids) {
    const target = el('div', { class: 'row-stack' });
    function refresh() {
      const values = new Map(catalog.entries.map(entry => [entry.id, entry]));
      target.replaceChildren(...ids.map((id, index) => el('div', { class: 'tag-row' }, attackEntry(id, values),
        button('Удалить', () => { ids.splice(index, 1); changed(); refresh(); }, { class: 'plain danger' }))),
      button('Добавить из справочника', () => attackPicker(entry => {
        if (!ids.includes(entry.id)) {
          ids.push(entry.id);
          changed();
          refresh();
        }
        dialog.close();
      }), { class: 'dashed' }));
    }
    refresh();
    return target;
  }

  function properties(node) {
    const checklist = node.type === 'checklist';
    const question = Model.isQuestion(node);
    const roles = Model.rolesFor(p);
    if (!Object.hasOwn(roles, node.role)) Object.defineProperty(roles, node.role, { value: 'Роль не назначена', enumerable: true });
    return [
      textField('Название блока', node.title, value => { node.title = value; changed({ redraw: true }); }, { maxlength: 180 }),
      field('Тип блока', options(Model.kinds, node.type, value => {
        node.type = value;
        if (value === 'wait') {
          node.waitFor = [];
          node.waitMode = 'all';
        } else {
          delete node.waitFor;
          delete node.waitMode;
        }
        changed({ redraw: true });
        renderInspector();
      }, { 'aria-label': 'Тип блока' })),
      field('Исполнитель', options(roles, node.role, value => { node.role = value; changed({ redraw: true }); }, { 'aria-label': 'Исполнитель' })),
      area('Инструкция', node.instructions, value => { node.instructions = value; changed(); }, 5),
      area('Комментарий редактора (только в черновике)', node.editorComment || '', value => {
        node.editorComment = value;
        changed();
      }, 2),
      node.type === 'task' && el('p', { class: 'muted' }, 'Работа выполняется отдельно. Аналитик подтверждает её выполнение в блоке «Ожидание задач».'),
      node.type !== 'task' && area('Критерии решения', node.criteria, value => { node.criteria = value; changed(); }, 3),
      node.type !== 'task' && (node.type === 'end' ? el('div', { class: 'split-fields' },
        field('Результат', options(Model.disposition, node.outcome, value => { node.outcome = value; changed(); })),
        severityField('Критичность', node.severity, value => { node.severity = value; changed(); }))
        : textField('Промежуточный результат', node.waypoint, value => { node.waypoint = value; changed(); }, { maxlength: 1000 })),
      (checklist || question) && listEditor(checklist ? 'Пункты проверок' : 'Варианты ответа', checklist ? 'Добавить пункт' : 'Добавить вариант', node.items,
        () => ({ id: Model.id(), label: '', required: false }), item => [
          area(checklist ? 'Проверка' : 'Ответ', item.label, value => { item.label = value.slice(0, 500); changed(); }, 2),
          checklist && el('label', { class: 'choice' }, el('input', { type: 'checkbox', checked: item.required, onchange: event => { item.required = event.target.checked; changed(); } }), 'Обязательный пункт')
        ], Model.maxItems, item => { node.edges.forEach(edge => { if (edge.when) edge.when = edge.when.filter(id => id !== item.id); }); }),
      listEditor('Материалы', 'Добавить материал', node.materials, () => ({ type: 'note', title: '', value: '' }), (item, refresh) => [
        field('Тип материала', options(Model.materials, item.type, value => {
          const changesSource = item.type === 'defense' || value === 'defense';
          item.type = value;
          if (value !== 'defense') delete item.url;
          changed();
          if (changesSource) refresh();
        })),
        textField('Подпись', item.title, value => { item.title = value; changed(); }, { maxlength: 180 }),
        area('Текст или HTTPS-ссылка', item.value, value => { item.value = value; changed(); }, 3),
        item.type === 'defense' && textField('Источник (HTTPS)', item.url || '', value => { item.url = value.trim(); changed(); }, { maxlength: 2000 })
      ], Model.maxItems)
    ];
  }

  function editableFields(node) {
    return listEditor('Поля для аналитика', 'Добавить поле', node.fields,
      () => ({ id: Model.id(), label: '', type: 'text', required: false, choices: [] }),
      (item, refresh) => [
        textField('Название поля', item.label, value => { item.label = value; changed(); }, { maxlength: 180 }),
        field('Тип поля', options(Model.fieldTypes, item.type, value => { item.type = value; changed(); refresh(); })),
        el('label', { class: 'choice' }, el('input', {
          type: 'checkbox', checked: item.required, onchange: event => { item.required = event.target.checked; changed(); }
        }), 'Обязательное поле'),
        item.type === 'select' && area('Варианты по одному на строку', item.choices.join('\n'), value => {
          item.choices = value.split('\n').map(choice => choice.trim().slice(0, 180)).filter(Boolean).slice(0, Model.maxItems);
          changed();
        }, 4)
      ], Model.maxFields);
  }

  function transitions(node) {
    const question = Model.isQuestion(node);
    const targets = Object.fromEntries([['', 'Выберите блок'], ...p.nodes.map(item => [item.id, item.title || 'Без названия'])]);
    const roots = Model.taskLaunchers(p);
    const taskOptions = new Set([...roots.keys()].filter(id => nodeById(id)));
    if (node.type === 'wait') node.waitFor.forEach(id => taskOptions.add(id));
    return [
      node.type === 'end' && el('p', { class: 'muted' }, 'Итог завершает прохождение. Удалите переходы, если они остались при смене типа.'),
      node.type === 'task' && el('p', { class: 'muted' }, 'Выберите эту задачу в блоке «Ожидание задач». Связь подтверждения появится на схеме.'),
      node.type === 'wait' && el('section', { class: 'property-section' }, el('h3', {}, 'Условие продолжения'),
        field('Правило ожидания', options(Model.waitModes, node.waitMode, value => { node.waitMode = value; changed(); }, { 'aria-label': 'Правило ожидания' })),
        taskOptions.size ? el('fieldset', {}, el('legend', {}, 'Дождаться завершения задач'),
          [...taskOptions].map(id => el('label', { class: 'choice' }, el('input', { type: 'checkbox', checked: node.waitFor.includes(id),
            onchange: event => {
              node.waitFor = event.target.checked ? [...node.waitFor, id] : node.waitFor.filter(item => item !== id);
              changed({ redraw: true });
            } }), nodeById(id)?.title || 'Без названия', !roots.has(id) && el('small', { class: 'muted' }, 'Нет связи запуска'))))
          : el('p', { class: 'muted' }, 'Добавьте связь «Запрос внешней задачи» на предыдущем шаге основного потока.')),
      !question && canHaveTransitions(node) && el('p', { class: 'muted' }, 'У блока должен быть один последовательный переход.'),
      node.type === 'single' && el('p', { class: 'muted' }, 'Укажите ответ в условии перехода. «Иначе» обрабатывает ответы без отдельного перехода.'),
      node.type === 'multiple' && el('p', { class: 'muted' },
        'Точное сочетание имеет приоритет, затем действует «Иначе». Если ветка «Иначе» отсутствует, несколько ответов ведут в общий блок, когда у каждого из них есть отдельный переход в этот блок.'),
      (node.type !== 'task' || node.edges.length > 0) && listEditor('Переходы', 'Добавить переход', node.edges, () => ({ target: '', label: '', fallback: false, when: [], loopReason: '' }), (edge, refresh) => [
        field('Тип связи', options({ route: 'Последовательный переход', parallel: 'Запрос внешней задачи' },
          Model.isParallel(edge) ? 'parallel' : 'route', value => {
            if (value === 'parallel') {
              edge.kind = value;
              edge.when = [];
              edge.fallback = false;
              edge.loopReason = '';
            } else delete edge.kind;
            changed({ redraw: true });
            refresh();
          }, { 'aria-label': 'Тип связи' })),
        field('Цель перехода', options(targets, edge.target, value => { edge.target = value; changed({ redraw: true }); })),
        textField('Подпись на схеме', edge.label || '', value => { edge.label = value; changed({ redraw: true }); }, { maxlength: 180 }),
        edge === editedEdge && el('p', { class: 'muted' }, 'Перетащите маркер на схеме, чтобы сместить стрелку.'),
        edge.routeOffset && button('Сбросить положение стрелки', () => resetRoute(edge), { class: 'plain' }),
        question && !Model.isParallel(edge) && el('label', { class: 'choice' }, el('input', { type: 'checkbox', checked: edge.fallback, onchange: event => {
          edge.fallback = event.target.checked;
          changed({ redraw: true });
          refresh();
        } }), 'Иначе'),
        question && !Model.isParallel(edge) && !edge.fallback && el('fieldset', {}, el('legend', {}, 'Условие перехода'), node.items.map(item =>
          el('label', { class: 'choice' }, el('input', { type: node.type === 'single' ? 'radio' : 'checkbox',
            name: 'edge-' + node.edges.indexOf(edge), checked: (edge.when || []).includes(item.id), onchange: event => {
              const selected = edge.when || [];
              edge.when = node.type === 'single' ? [item.id] : event.target.checked ? [...selected, item.id] : selected.filter(id => id !== item.id);
              changed({ redraw: true });
            }
          }), item.label || 'Без подписи'))),
        !Model.isParallel(edge) && el('details', {}, el('summary', {}, 'Разрешённый повтор'), area('Когда и зачем нужно повторять этап', edge.loopReason || '', value => {
          edge.loopReason = value.slice(0, 1000); changed({ redraw: true });
        }, 2))
      ], node.type === 'task' ? 0 : Model.maxLinks),
      canHaveTransitions(node) && [
        button('Связать на схеме', () => { connectFrom = node.id; renderGraph(); }, { class: 'dashed' }),
        button('Добавить параллельную задачу', () => addParallelTask(node), { class: 'dashed' })
      ]
    ];
  }

  function projectDetails() {
    dialog.addEventListener('close', renderInspector, { once: true });
    modal('Свойства плейбука', el('div', { class: 'dialog-content' },
      textField('Название', p.title, value => { p.title = value; changed(); }, { maxlength: 180 }),
      area('Описание и область применения', p.summary, value => { p.summary = value; changed(); }),
      listEditor('Дополнительные роли', 'Добавить роль', p.customRoles, () => ({ id: Model.id(), label: '' }), role =>
        textField('Название роли', role.label, value => { role.label = value; changed({ redraw: true }); }, { maxlength: 120 }), Model.maxItems,
      role => { p.nodes.filter(node => node.role === role.id).forEach(node => { node.role = 'l1'; }); }),
      el('section', { class: 'property-section' }, el('h3', {}, 'Привязки Enterprise ATT&CK ' + catalog.version), tagEditor(p.attack)),
      listEditor('Источники', 'Добавить источник', p.sources, () => ({ title: '', url: '' }), source => [
        textField('Название', source.title, value => { source.title = value; changed(); }, { maxlength: 250 }),
        textField('HTTPS-ссылка', source.url, value => { source.url = value; changed(); }, { maxlength: 2000 })
      ], Model.maxItems)));
  }

  function renderInspector() {
    scheduleView();
    if (!inspector) return;
    const node = nodeById(selected);
    if (!node) {
      inspector.replaceChildren(el('h2', {}, 'Свойства блока'), el('p', { class: 'muted' }, 'Выберите блок на схеме или добавьте новый.'));
      return;
    }
    const panes = { details: 'Содержание', edges: 'Переходы', ...(node.type !== 'task' ? { fields: 'Поля' } : {}), attack: 'ATT&CK' };
    if (!Object.hasOwn(panes, pane)) pane = 'details';
    inspector.replaceChildren(el('div', { class: 'inspector-title' }, el('h2', {}, 'Свойства блока'),
      p.start === node.id ? el('span', { class: 'tag' }, 'Начальный') : node.type !== 'task' && button('Сделать начальным', () => setStart(node), { class: 'plain' })),
      el('nav', { class: 'subtabs', 'aria-label': 'Свойства блока' }, Object.entries(panes).map(([id, label]) =>
        button(label, () => { pane = id; renderInspector(); }, { 'aria-pressed': pane === id ? 'true' : 'false' }))),
      el('div', { class: 'inspector-content' }, pane === 'details' ? properties(node) : pane === 'edges' ? transitions(node) : pane === 'fields' ? editableFields(node) :
        [tagEditor(node.attack), el('section', { class: 'property-section' }, el('h3', {}, 'Защитные меры'),
          button('Подобрать защитные меры', () => defensePicker(node), { class: 'dashed' }))]),
      el('div', { class: 'inspector-actions' },
        button('Копировать блок', () => addNode(node.type, node), { class: 'plain' }),
        button('Выгрузить блок', () => json(ExportPlaybook.safeName(node.title) + '.block.json',
          Model.readBlock({ format: Model.blockFormat, node, customRole: p.customRoles.find(role => role.id === node.role) })), { class: 'plain' }),
        button('Удалить блок', () => deleteNode(node), { class: 'plain danger' })));
  }

  function drawIssues() {
    scheduleView();
    const panel = document.querySelector('#validation-panel');
    if (!panel) return;
    panel.hidden = !showIssues;
    if (!showIssues) return;
    const issues = Model.validate(p, catalog);
    panel.replaceChildren(el('div', { class: 'validation-head' }, el('h2', {}, 'Проверка сценария'),
      button('Свернуть', () => { showIssues = false; drawIssues(); }, { class: 'plain' })),
    issues.length ? el('ul', {}, issues.map(issue => el('li', { class: issue.level === 'error' ? 'bad' : 'warn' },
      el('span', {}, issue.level === 'error' ? 'Ошибка' : 'Предупреждение'),
      issue.node ? button((nodeById(issue.node)?.title || 'Без названия') + ' · ' + issue.message, () => {
        if (issue.section === 'edges') {
          connectFrom = '';
          pane = 'edges';
          setPanel('properties', true);
        }
        select(issue.node, true);
      }, { class: 'plain' })
        : el('p', {}, issue.message)))) : el('p', { class: 'good' }, 'Ошибок и предупреждений нет. Сценарий готов к экспорту.'));
  }

  async function importBlock() {
    try {
      const content = await pick('.json,application/json', 2 * 1024 * 1024);
      if (content === null) return;
      const { node, customRole } = Model.readBlock(JSON.parse(content));
      if (p.nodes.length >= Model.maxNodes) throw new Error('Достигнут предел в 250 блоков.');
      if (customRole) {
        const known = p.customRoles.find(role => role.id === customRole.id);
        if (!known || known.label !== customRole.label) {
          if (p.customRoles.length >= Model.maxItems) throw new Error('Достигнут предел дополнительных ролей.');
          const id = known ? Model.id() : customRole.id;
          p.customRoles.push({ ...customRole, id });
          node.role = id;
        }
      }
      addNode(node.type, node);
    } catch (error) { report(error.message, true); }
  }

  function syncPanels() {
    scheduleView();
    if (!workspace) return;
    nodeList.hidden = !panels.blocks;
    inspector.hidden = !panels.properties;
    workspace.classList.toggle('hide-blocks', !panels.blocks);
    workspace.classList.toggle('hide-properties', !panels.properties);
    for (const name of Object.keys(panels)) heading.panelButtons[name].setAttribute('aria-expanded', String(panels[name]));
  }

  function setPanel(name, visible) {
    if (panels[name] === visible) return;
    panels[name] = visible;
    syncPanels();
    try { localStorage.setItem(panelsKey, JSON.stringify(panels)); } catch {}
  }

  function toggleGrid(button, viewport) {
    scheduleView();
    snapToGrid = !snapToGrid;
    button.setAttribute('aria-pressed', String(snapToGrid));
    viewport.classList.toggle('snap-grid', snapToGrid);
    try { localStorage.setItem(gridKey, String(snapToGrid)); } catch {}
  }

  function editor() {
    heading = { title: el('h1'), draft: el('p', { class: 'muted' }),
      undo: button('Отменить', () => replay('undo'), { title: 'Ctrl+Z' }),
      redo: button('Повторить', () => replay('redo'), { title: 'Ctrl+Shift+Z или Ctrl+Y' }),
      panelButtons: {
        blocks: button('Панель блоков', () => setPanel('blocks', !panels.blocks), { 'aria-controls': 'block-panel' }),
        properties: button('Панель свойств', () => setPanel('properties', !panels.properties), { 'aria-controls': 'inspector-panel' })
      },
      restore: button('Черновики', drafts) };
    nodeCount = el('span');
    nodeResults = el('div', { class: 'step-list-results' });
    nodeList = el('section', { id: 'block-panel', class: 'step-list', 'aria-label': 'Блоки плейбука' },
      el('div', { class: 'step-list-title' }, el('h2', {}, 'Блоки'), nodeCount),
      el('input', { class: 'block-search', type: 'search', 'aria-label': 'Поиск по блокам', placeholder: 'Название или инструкция',
        value: search, oninput: event => { search = event.target.value; renderList(); } }), nodeResults);
    const panel = el('section', { id: 'validation-panel', class: 'validation', tabindex: '-1', hidden: true });
    inspector = el('aside', { id: 'inspector-panel', class: 'inspector', 'aria-label': 'Свойства выбранного блока' });
    canvas = el('div', { class: 'canvas graph-canvas' });
    const graphScroller = el('div', { class: 'graph-scroll graph-viewport' + (snapToGrid ? ' snap-grid' : ''), tabindex: '0', role: 'region', 'aria-label': 'Схема сценария' },
      canvas, el('p', { class: 'graph-empty' }, 'Добавьте первый блок через «+ Блок» или откройте шаблон.'));
    const scale = el('span', { id: 'zoom-level' });
    camera = Graph.camera(graphScroller, canvas, scale, graphPosition, gridSize, scheduleView);
    const grid = button('Привязка к сетке', () => toggleGrid(grid, graphScroller), {
      class: 'grid-toggle', 'aria-pressed': String(snapToGrid), title: 'Привязка блоков к сетке с шагом ' + gridSize
    });
    Graph.contextMenu(graphScroller, (id, pointer, index) => {
      const node = nodeById(id);
      const edge = node?.edges[index];
      if (edge) return [
        ['Изменить переход', () => editEdge(node, index)],
        ...(edge.routeOffset ? [['Сбросить положение стрелки', () => resetRoute(edge)]] : []),
        ...(!Model.isParallel(edge) ? Object.entries(Model.kinds).filter(([type]) => type !== 'end' && type !== 'task')
          .map(([type, name]) => ['Вставить · ' + name, () => insertNode(node, edge, type)]) : []),
        ['Показать ветку перехода', () => showBranch(node, edge)]
      ];
      if (node) return [
        ['Свойства блока', () => {
          connectFrom = ''; pane = 'details'; setPanel('properties', true); select(node.id); cards.get(node.id).focus({ preventScroll: true });
        }],
        ...(canHaveTransitions(node) ? [
          ['Добавить следующий блок', () => addFollowing(node)],
          ['Добавить параллельную задачу', () => addParallelTask(node)],
          ['Показать ветку от блока', () => showBranch(node)]
        ] : []),
        ...(p.start !== id && node.type !== 'task' ? [['Сделать начальным', () => setStart(node)]] : []),
        ['Копировать блок', () => addNode(node.type, node)],
        ['Удалить блок', () => deleteNode(node)]
      ];
      const rect = graphScroller.getBoundingClientRect();
      const point = pointer && camera.worldAt(pointer.x - rect.left, pointer.y - rect.top);
      return [
        ...Object.entries(Model.kinds).map(([type, title]) => ['Добавить · ' + title, () => addNode(type, null, point)]),
        ['По ширине', fitView]
      ];
    });
    const typeMenu = el('details', { class: 'type-menu' }, el('summary', {}, '+ Блок'),
      el('div', {}, Object.entries(Model.kinds).map(([type, label]) => button(label, () => { typeMenu.open = false; addNode(type); })),
        button('Открыть типовой блок', () => { typeMenu.open = false; importBlock(); })));
    graphRoot = el('section', { class: 'graph' },
      el('div', { class: 'graph-bar' }, typeMenu, grid, button('Разложить', arrange, { id: 'arrange', title: 'Автоматически разложить блоки' }),
        button('Вся схема', fullGraph, { id: 'branch-reset', hidden: true }),
        el('div', { class: 'zoom-control', 'aria-label': 'Масштаб' },
          button('−', () => camera.zoomBy(1 / 1.2), { 'aria-label': 'Уменьшить масштаб' }),
          scale,
          button('+', () => camera.zoomBy(1.2), { 'aria-label': 'Увеличить масштаб' }),
          button('По ширине', fitView))),
      el('div', { id: 'connection-hint', class: 'connection-hint', hidden: true }, 'Выберите целевой блок',
        button('Отмена', () => { connectFrom = ''; renderGraph(); }, { class: 'plain' })),
      graphScroller, panel);
    workspace = el('div', { class: 'workspace' }, nodeList, graphRoot, inspector);
    app.replaceChildren(
      el('header', { class: 'project-bar' },
        el('div', {}, heading.title, heading.draft),
        el('div', { class: 'toolbar' },
          button('Новый', () => openProject(Model.fresh())),
          heading.restore, heading.undo, heading.redo, heading.panelButtons.blocks, heading.panelButtons.properties,
          button('Свойства', projectDetails),
          button('Тесты', () => EditorTests.open(p, modal, changed)),
          button('Проверить', () => { showIssues = !showIssues; drawIssues(); }),
          button('Предпросмотр', () => publish(true), { class: 'preview-button' }))),
      workspace);
    syncPanels();
    updateHeading();
    renderList();
    renderGraph();
    renderInspector();
    drawIssues();
  }

  function templates() {
    const grid = el('div', { class: 'template-grid' });
    const filter = el('input', { type: 'search', placeholder: 'Название или описание', 'aria-label': 'Поиск шаблона', oninput: refresh });
    function refresh() {
      const query = filter.value.trim().toLowerCase();
      const cards = Templates.list.filter(item => (item.title + ' ' + item.signal).toLowerCase().includes(query));
      grid.replaceChildren(...cards.map(item => el('article', { class: 'template-card' }, el('h2', {}, item.title),
        el('p', { class: 'muted' }, item.signal), button('Открыть шаблон', () => openProject(Templates.open(item.id)), { class: 'preview-button' }))));
      if (!cards.length) grid.append(el('p', { class: 'muted' }, 'Шаблоны не найдены.'));
    }
    app.replaceChildren(el('section', { class: 'page' }, el('div', { class: 'page-head' }, el('div', {}, el('h1', {}, 'Шаблоны реагирования'),
      el('p', { class: 'muted' }, 'Готовые сценарии триажа первой линии SOC. Откройте шаблон и адаптируйте полномочия и критичность под свой регламент.')), filter), grid));
    refresh();
  }

  function catalogList(onPick) {
    const wrap = el('div', { class: 'catalog' });
    const items = el('div', { class: 'catalog-list' });
    const query = el('input', { type: 'search', placeholder: 'Например, T1059 или PowerShell', 'aria-label': 'Поиск по ATT&CK', oninput: refresh });
    const types = options({ '': 'Все типы', tactic: 'Тактики', technique: 'Техники', subtechnique: 'Подтехники' }, '', refresh, { 'aria-label': 'Тип объекта ATT&CK' });
    const inactive = el('input', { type: 'checkbox', onchange: refresh });
    let page = 0;
    function render() {
      const results = Attack.search(catalog, query.value, types.value, inactive.checked);
      const visible = results.slice(page * 30, (page + 1) * 30);
      const entries = new Map(catalog.entries.map(entry => [entry.id, entry]));
      items.replaceChildren(el('p', { class: 'muted' }, 'Найдено: ' + results.length),
        ...visible.map(entry => el('div', { class: 'catalog-row' }, attackEntry(entry.id, entries),
          onPick && button('Привязать ' + entry.id, () => onPick(entry), { title: attackState(entry) }))),
        el('div', { class: 'toolbar pager' }, button('Назад', () => { page--; render(); }, { disabled: page === 0 }),
          el('span', {}, (page + 1) + ' / ' + Math.max(1, Math.ceil(results.length / 30))),
          button('Далее', () => { page++; render(); }, { disabled: (page + 1) * 30 >= results.length })));
    }
    function refresh() { page = 0; render(); }
    wrap.append(el('div', { class: 'catalog-controls' }, query, types,
      el('label', { class: 'choice' }, inactive, 'Включить архивные')), items);
    refresh();
    return wrap;
  }

  function attackPicker(callback) {
    modal('Привязка Enterprise ATT&CK ' + catalog.version, catalogList(callback));
  }

  function defensePicker(node) {
    const attached = new Set(node?.attack);
    const active = catalog.entries.filter(entry => entry.status === 'active' && entry.kind !== 'tactic');
    const linked = active.filter(entry => attached.has(entry.id)).map(entry => entry.id);
    const tacticTechniques = active.filter(entry => !attached.has(entry.id) && entry.tactics.some(id => attached.has(id)));
    const scopes = {
      ...(linked.length ? { linked: 'Привязанные техники' } : {}),
      ...(tacticTechniques.length ? { tactic: 'Выберите технику привязанной тактики' } : {}),
      all: 'Весь справочник',
      ...Object.fromEntries(tacticTechniques.map(entry => [entry.id, entry.id + ' · ' +
        (document.documentElement.dataset.mitreLang === 'ru' ? entry.ru?.name || entry.name : entry.name)]))
    };
    const scope = options(scopes, Object.keys(scopes)[0], refresh, { 'aria-label': 'Техника для подбора мер' });
    const query = el('input', { type: 'search', placeholder: 'Например, M1032, D3-MFA или пароль', 'aria-label': 'Поиск защитных мер', oninput: refresh });
    const source = options({ all: 'Все источники', attack: 'ATT&CK Mitigations', d3fend: 'D3FEND' }, 'all', refresh, { 'aria-label': 'Источник защитных мер' });
    const items = el('div', { class: 'catalog-list' });
    let page = 0;
    function render() {
      if (scope.value === 'tactic') {
        items.replaceChildren(el('p', { class: 'muted' }, 'Выберите конкретную технику тактики или откройте весь справочник.'));
        return;
      }
      const terms = query.value.trim().toLowerCase().split(/\s+/);
      const techniques = scope.value === 'all' ? null : scope.value === 'linked' ? linked : [scope.value];
      const matches = Defense.candidates(catalog, d3fend, techniques).filter(item =>
        (source.value === 'all' || (source.value === 'd3fend') === (item.kind === 'D3FEND')) &&
        terms.every(term => [item.id, item.name, item.description, item.ru?.name, item.ru?.description].join(' ').toLowerCase().includes(term)));
      const saved = new Set(node?.materials.map(item => item.url));
      const visible = matches.slice(page * 20, (page + 1) * 20);
      replace(items, el('p', { class: 'muted' }, matches.length ? 'Найдено: ' + matches.length : 'Подходящие меры не найдены. Попробуйте весь справочник или измените запрос.'),
        ...visible.map(item => el('div', { class: 'catalog-row' },
          el('details', { class: 'attack-entry' }, el('summary', {}, el('code', {}, item.id), ' · ', mitreText(item.name, item.ru?.name)),
            el('p', { class: 'muted' }, item.kind === 'D3FEND' ? 'D3FEND · сопоставления через артефакты' : item.kind),
            mitreText(item.description, item.ru?.description, true), link('Открыть на сайте MITRE ↗', item.url)),
          node && button(saved.has(item.url) ? 'Добавлено' : 'Добавить ' + item.id, () => {
            node.materials.push({ type: 'defense', title: item.id + ' · ' + item.name, value: item.description || item.name, url: item.url });
            changed();
            render();
          }, { disabled: saved.has(item.url) || node.materials.length >= Model.maxItems }))),
        matches.length > 20 && el('div', { class: 'toolbar pager' }, button('Назад', () => { page--; render(); }, { disabled: page === 0 }),
          el('span', {}, (page + 1) + ' / ' + Math.ceil(matches.length / 20)),
          button('Далее', () => { page++; render(); }, { disabled: (page + 1) * 20 >= matches.length })));
    }
    function refresh() { page = 0; render(); }
    modal('Защитные меры MITRE', el('div', { class: 'catalog' },
      el('p', { class: 'muted' }, 'ATT&CK предлагает меры снижения риска. Связи D3FEND выводятся через общие артефакты. Оцените применимость к своей инфраструктуре и полномочиям этапа.'),
      node && el('p', { class: 'muted' }, 'Выбранную меру можно отредактировать во вкладке «Содержание» → «Материалы».'),
      el('div', { class: 'catalog-controls' }, query, source, node && scope), items));
    refresh();
  }

  async function importCatalog() {
    try {
      const content = await pick('.json,application/json', filesLimit);
      if (content === null) return;
      const parsed = JSON.parse(content);
      const next = parsed?.format === Attack.format ? Attack.normalize(parsed) : Attack.fromStix(parsed);
      if (Attack.compareVersions(next.version, catalog.version) < 0 && !confirm('У файла более ранняя версия ATT&CK. Продолжить замену?')) return;
      catalog = withTranslations(next);
      try {
        localStorage.setItem(catalogKey, JSON.stringify({ builtinVersion: builtin.version, catalog: next }));
        report('Установлена база Enterprise ATT&CK ' + catalog.version + '.');
      } catch {
        report('Обновление действует до закрытия этой вкладки. Сохраните компактную копию для повторного импорта.', true);
      }
      attackPage();
    } catch (error) { report(error.message, true); }
  }

  function attackPage() {
    app.replaceChildren(el('section', { class: 'page' }, el('div', { class: 'page-head' },
      el('div', {}, el('h1', {}, 'Enterprise ATT&CK ' + catalog.version),
        el('p', { class: 'muted' }, 'Привязывайте технику к наблюдаемому поведению. D3FEND ' + d3fend.version + ' доступен в справочнике защитных мер.')),
      el('div', { class: 'toolbar' }, button('Загрузить STIX / JSON', importCatalog, { class: 'primary' }),
        button('Выгрузить базу', () => json('Enterprise-ATTACK-' + catalog.version + '.json', catalog)),
        button('Защитные меры', () => defensePicker()),
        catalog !== builtin && button('Вернуть встроенную', () => {
          catalog = builtin;
          try { localStorage.removeItem(catalogKey); } catch {}
          attackPage();
        }))),
      catalogList(),
      el('footer', { class: 'attack-footer' }, link('Официальные пакеты STIX 2.1 ↗', Attack.source),
        el('p', {}, 'Русская версия подготовлена Playnarium с редакторской вычиткой и машинным переводом. Через US доступен оригинал MITRE.'),
        el('p', {}, Attack.copyright), el('p', {}, Attack.license), link('Условия использования ATT&CK ↗', Attack.terms),
        el('p', {}, link('Онтология D3FEND ↗', Defense.source)),
        el('p', {}, Defense.copyright), el('p', {}, Defense.license), link('Условия использования D3FEND ↗', Defense.terms))));
  }

  function switchView(next) {
    routeDrag?.(false);
    view = next;
    document.querySelectorAll('[data-view]').forEach(item => item.setAttribute('aria-pressed', item.dataset.view === view ? 'true' : 'false'));
    heading = null;
    nodeList = null;
    nodeResults = null;
    workspace = null;
    canvas = null;
    cards.clear();
    inspector = null;
    if (view === 'templates') templates();
    else if (view === 'attack') attackPage();
    else editor();
  }

  document.addEventListener('focusout', event => {
    if (event.target.matches('input, textarea')) history.endGroup();
  });
  document.addEventListener('keydown', event => {
    if (view !== 'editor' || dialog.open || event.target.closest('.graph-context')) return;
    if (routeDrag) {
      if (event.key === 'Escape') routeDrag(false);
      return;
    }
    if (event.key === 'Escape' && branch) {
      fullGraph();
      return;
    }
    if (!(event.ctrlKey || event.metaKey) || event.altKey || event.target.closest('input, textarea, [contenteditable]')) return;
    const key = event.key.toLowerCase();
    if (key !== 'z' && key !== 'y') return;
    event.preventDefault();
    replay(key === 'y' || event.shiftKey ? 'redo' : 'undo');
  });

  document.body.inert = true;
  try {
    const draft = await Drafts.restore(report);
    if (draft) applyDraft(draft);
    else {
      const old = localStorage.getItem(draftKey);
      if (old) {
        p = Model.read(JSON.parse(old));
        history = EditorHistory.create(p);
        selected = p.start;
        pending = Model.id();
        await flush();
        if (!pending) localStorage.removeItem(draftKey);
      }
    }
  } catch {
    storageAvailable = false;
    report('Не удалось восстановить черновик. Проверьте доступ к хранилищу браузера.', true);
  }
  document.body.inert = false;
  ready = true;
  document.querySelector('.logo').addEventListener('click', event => { event.preventDefault(); switchView('editor'); });
  document.querySelectorAll('[data-view]').forEach(item => item.addEventListener('click', () => switchView(item.dataset.view)));
  document.querySelector('#import').addEventListener('click', openFile);
  document.querySelector('#save').addEventListener('click', saveProject);
  document.querySelector('#export').addEventListener('click', () => publish());
  document.querySelector('.top-actions').append(mitreLanguage(), Theme.control());
  switchView('editor');
}());
