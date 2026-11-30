(function () {
  'use strict';
  const { el, button, field, link, json, download, pick, attackEntry, attackState } = UI;
  const app = document.querySelector('#app');
  const dialog = document.querySelector('#dialog');
  const flash = document.querySelector('#flash');
  const draftKey = 'playnarium-editor:draft@1';
  const catalogKey = 'playnarium-editor:attack@1';
  const filesLimit = 100 * 1024 * 1024;
  const assets = JSON.parse(document.querySelector('#runner-assets').textContent);
  const builtin = Attack.normalize(globalThis.ATTACK_BUILTIN);
  const { kindClass } = Graph;
  let catalog = builtin;
  let p = Model.fresh();
  let savedDraft = null;
  let selected = '';
  let view = 'editor';
  let pane = 'details';
  let graphRoot = null;
  let canvas = null;
  const cards = new Map();
  let nodeList = null;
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
  let showIssues = false;

  try {
    const savedCatalog = localStorage.getItem(catalogKey);
    if (savedCatalog) catalog = Attack.normalize(JSON.parse(savedCatalog));
  } catch {}
  try {
    const saved = localStorage.getItem(draftKey);
    if (saved) savedDraft = Model.read(JSON.parse(saved));
  } catch {
    storageAvailable = false;
  }

  function report(text, error = false) {
    window.clearTimeout(flashTimer);
    flash.textContent = text;
    flash.className = error ? 'bad' : '';
    flash.hidden = false;
    flashTimer = window.setTimeout(() => { flash.hidden = true; }, error ? 11000 : 4200);
  }

  function autoSave() {
    clearTimeout(saveTimer);
    saveTimer = undefined;
    try {
      const snapshot = Model.read(p);
      localStorage.setItem(draftKey, JSON.stringify(snapshot));
      savedDraft = snapshot;
      storageAvailable = true;
    } catch {
      storageAvailable = false;
    }
    updateHeading();
  }

  addEventListener('pagehide', () => {
    if (saveTimer) autoSave();
  });

  function changed({ redraw = false } = {}) {
    changes = true;
    updateHeading();
    if (redraw) {
      renderGraph();
      renderList();
    }
    if (showIssues) {
      cancelAnimationFrame(issueFrame);
      issueFrame = requestAnimationFrame(drawIssues);
    }
    clearTimeout(saveTimer);
    saveTimer = setTimeout(autoSave, 220);
  }

  function openProject(next, ask = true) {
    if (ask && changes && !confirm('Текущий сценарий изменён. Сохраните JSON, если хотите сохранить копию. Заменить сценарий?')) return;
    if (saveTimer) autoSave();
    p = next;
    selected = p.start || p.nodes[0]?.id || '';
    pane = 'details';
    changes = false;
    connectFrom = '';
    Object.assign(graphPosition, { x: 0, y: 0, zoom: 1 });
    showIssues = false;
    switchView('editor');
    return true;
  }

  async function openFile() {
    try {
      const text = await pick('.json,.html,.htm,application/json,text/html', 24 * 1024 * 1024);
      if (text !== null && openProject(ExportPlaybook.importProject(text))) report('Плейбук открыт для редактирования.');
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
      const html = await ExportPlaybook.make(p, catalog, assets);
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
    heading.restore.hidden = !savedDraft || savedDraft.id === p.id;
    heading.draft.textContent = storageAvailable ? (changes ? 'Изменён · сохранение в браузере' : 'Локальный проект') : 'Хранение ограничено · сохраните JSON';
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

  function select(id, scroll = false) {
    if (!nodeById(id)) return;
    if (connectFrom) {
      const source = nodeById(connectFrom);
      connectFrom = '';
      if (source && source.type !== 'end') {
        if (!Model.isQuestion(source)) source.edges = [{ ...source.edges[0], target: id }];
        else if (source.edges.length < Model.maxLinks) source.edges.push({ target: id, label: '', fallback: false, when: [], loopReason: '' });
        else report('Исчерпан лимит переходов.', true);
        selected = source.id;
        pane = 'edges';
        changed();
        report('Переход добавлен. Для вопроса задайте условие.');
        renderGraph();
        renderInspector();
        renderList();
        return;
      }
    }
    selected = id;
    renderGraph();
    renderInspector();
    renderList();
    if (scroll) camera.center(cards.get(id));
  }

  function renderList() {
    if (!nodeList) return;
    const summary = el('div', { class: 'step-list-title' }, el('h2', {}, 'Блоки'), el('span', {}, String(p.nodes.length)));
    nodeList.replaceChildren(summary, ...p.nodes.map(node => button('', () => select(node.id, true), {
      class: 'list-node ' + (node.id === selected ? 'selected' : ''), 'aria-pressed': node.id === selected ? 'true' : 'false'
    })));
    p.nodes.forEach((node, i) => nodeList.children[i + 1].append(
      el('span', { class: 'dot ' + kindClass[node.type], 'aria-hidden': 'true' }),
      el('span', {}, node.title || 'Без названия', el('small', {}, p.start === node.id ? 'Старт · ' + Model.kinds[node.type] : Model.kinds[node.type]))));
  }

  function lines() {
    const boxes = Graph.measure(cards);
    Graph.resize(canvas, boxes, 960, 620);
    Graph.draw(canvas.querySelector('svg'), p.nodes, boxes,
      (node, edge) => node.id === selected || edge.target === selected ? 'active' : 'idle',
      { idle: '#72849c', active: '#62e3bd' });
  }

  function renderGraph() {
    if (!canvas) return;
    const layer = Graph.svg('svg', { class: 'wires', 'aria-hidden': 'true' });
    canvas.replaceChildren(layer);
    cards.clear();
    for (const node of p.nodes) {
      const element = button('', () => select(node.id), {
        class: 'graph-node ' + kindClass[node.type] + (node.id === selected ? ' selected' : ''),
        'aria-label': (node.title || 'Без названия') + ' · ' + Model.kinds[node.type],
        'aria-pressed': node.id === selected ? 'true' : 'false'
      });
      Graph.card(element, node, p.start === node.id);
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
          node.x = Math.min(12000, Math.max(0, Math.round(start.left + dx)));
          node.y = Math.min(12000, Math.max(0, Math.round(start.top + dy)));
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
      node.x = Math.min(12000, 50 + column * 278);
      node.y = Math.min(12000, y);
      nextRow.set(column, y + boxes.get(node.id).height + 54);
    });
    changed({ redraw: true });
    camera.fit();
  }

  function addNode(type, from = null, point = null) {
    if (p.nodes.length >= Model.maxNodes) return report('Достигнут предел в 250 блоков.', true);
    const previous = cards.get(from?.id || selected);
    const { x, y } = point || (previous
      ? { x: previous.offsetLeft + previous.offsetWidth + 68, y: previous.offsetTop }
      : camera.worldAt(52, 64));
    const node = from ? Model.normalizeNode({ ...from, id: Model.id(), x, y, edges: [] })
      : Model.newNode(type, Model.kinds[type], x, y);
    p.nodes.push(node);
    if (!p.start) p.start = node.id;
    connectFrom = '';
    selected = node.id;
    pane = 'details';
    changed({ redraw: true });
    renderInspector();
    camera.reveal(cards.get(node.id));
  }

  function setStart(node) {
    p.start = node.id;
    changed({ redraw: true });
    renderInspector();
  }

  function deleteNode(node) {
    if (!confirm('Удалить блок «' + node.title + '» и переходы к нему?')) return;
    p.nodes = p.nodes.filter(item => item !== node);
    p.nodes.forEach(item => { item.edges = item.edges.filter(edge => edge.target !== node.id); });
    if (p.start === node.id) p.start = '';
    selected = p.nodes[0]?.id || '';
    connectFrom = '';
    changed({ redraw: true });
    renderInspector();
  }

  function listEditor(title, addLabel, values, create, draw, limit, onRemove = () => {}) {
    const content = el('div', { class: 'row-stack' });
    function refresh() {
      content.replaceChildren(...values.map((item, i) => el('div', { class: 'repeat-row' }, draw(item, refresh, i),
        button('Удалить', () => {
          values.splice(i, 1);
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
    return [
      textField('Название блока', node.title, value => { node.title = value; changed({ redraw: true }); }, { maxlength: 180 }),
      field('Тип блока', options(Model.kinds, node.type, value => {
        node.type = value;
        changed({ redraw: true });
        renderInspector();
      })),
      field('Исполнитель', options(Model.roles, node.role, value => { node.role = value; changed({ redraw: true }); })),
      area('Инструкция', node.instructions, value => { node.instructions = value; changed(); }, 5),
      area('Критерии решения', node.criteria, value => { node.criteria = value; changed(); }, 3),
      node.type === 'end' ? el('div', { class: 'split-fields' },
        field('Результат', options(Model.disposition, node.outcome, value => { node.outcome = value; changed(); })),
        field('Критичность', options(Model.severity, node.severity, value => { node.severity = value; changed(); })))
        : textField('Промежуточный результат', node.waypoint, value => { node.waypoint = value; changed(); }, { maxlength: 1000 }),
      (checklist || question) && listEditor(checklist ? 'Пункты проверок' : 'Варианты ответа', checklist ? 'Добавить пункт' : 'Добавить вариант', node.items,
        () => ({ id: Model.id(), label: '', required: false }), item => [
          area(checklist ? 'Проверка' : 'Ответ', item.label, value => { item.label = value.slice(0, 500); changed(); }, 2),
          checklist && el('label', { class: 'choice' }, el('input', { type: 'checkbox', checked: item.required, onchange: event => { item.required = event.target.checked; changed(); } }), 'Обязательный пункт')
        ], Model.maxItems, item => { node.edges.forEach(edge => { if (edge.when) edge.when = edge.when.filter(id => id !== item.id); }); }),
      listEditor('Материалы', 'Добавить материал', node.materials, () => ({ type: 'note', title: '', value: '' }), item => [
        field('Тип материала', options(Model.materials, item.type, value => { item.type = value; changed(); })),
        textField('Подпись', item.title, value => { item.title = value; changed(); }, { maxlength: 180 }),
        area('Текст или HTTPS-ссылка', item.value, value => { item.value = value; changed(); }, 3)
      ], Model.maxItems)
    ];
  }

  function transitions(node) {
    const question = Model.isQuestion(node);
    const targets = Object.fromEntries([['', 'Выберите блок'], ...p.nodes.map(item => [item.id, item.title || 'Без названия'])]);
    return [
      node.type === 'end' && el('p', { class: 'muted' }, 'Итоговый блок завершает прохождение. Удалите переходы, если они остались при смене типа.'),
      !question && node.type !== 'end' && el('p', { class: 'muted' }, 'Действие или чек-лист ведёт в один следующий блок.'),
      question && el('p', { class: 'muted' }, 'Условие срабатывает при точном совпадении выбранных ответов. «Иначе» применяется к остальным ответам.'),
      listEditor('Переходы', 'Добавить переход', node.edges, () => ({ target: '', label: '', fallback: false, when: [], loopReason: '' }), (edge, refresh) => [
        field('Цель перехода', options(targets, edge.target, value => { edge.target = value; changed({ redraw: true }); })),
        textField('Подпись на схеме', edge.label || '', value => { edge.label = value; changed({ redraw: true }); }, { maxlength: 180 }),
        question && el('label', { class: 'choice' }, el('input', { type: 'checkbox', checked: edge.fallback, onchange: event => {
          edge.fallback = event.target.checked;
          changed({ redraw: true });
          refresh();
        } }), 'Иначе'),
        question && !edge.fallback && el('fieldset', {}, el('legend', {}, 'Условие перехода'), node.items.map(item =>
          el('label', { class: 'choice' }, el('input', { type: node.type === 'single' ? 'radio' : 'checkbox',
            name: 'edge-' + node.edges.indexOf(edge), checked: (edge.when || []).includes(item.id), onchange: event => {
              const selected = edge.when || [];
              edge.when = node.type === 'single' ? [item.id] : event.target.checked ? [...selected, item.id] : selected.filter(id => id !== item.id);
              changed({ redraw: true });
            }
          }), item.label || 'Без подписи'))),
        el('details', {}, el('summary', {}, 'Разрешённый повтор'), area('Когда и зачем нужно повторять этап', edge.loopReason || '', value => {
          edge.loopReason = value.slice(0, 1000); changed({ redraw: true });
        }, 2))
      ], Model.maxLinks),
      node.type !== 'end' && button('Связать на схеме', () => { connectFrom = node.id; renderGraph(); }, { class: 'dashed' })
    ];
  }

  function projectDetails() {
    modal('Свойства плейбука', el('div', { class: 'dialog-content' },
      textField('Название', p.title, value => { p.title = value; changed(); }, { maxlength: 180 }),
      area('Описание и область применения', p.summary, value => { p.summary = value; changed(); }),
      el('section', { class: 'property-section' }, el('h3', {}, 'Привязки Enterprise ATT&CK ' + catalog.version), tagEditor(p.attack)),
      listEditor('Источники', 'Добавить источник', p.sources, () => ({ title: '', url: '' }), source => [
        textField('Название', source.title, value => { source.title = value; changed(); }, { maxlength: 250 }),
        textField('HTTPS-ссылка', source.url, value => { source.url = value; changed(); }, { maxlength: 2000 })
      ], Model.maxItems)));
  }

  function renderInspector() {
    if (!inspector) return;
    const node = nodeById(selected);
    if (!node) {
      inspector.replaceChildren(el('h2', {}, 'Свойства блока'), el('p', { class: 'muted' }, 'Выберите блок на схеме или добавьте новый.'));
      return;
    }
    const panes = { details: 'Содержание', edges: 'Переходы', attack: 'ATT&CK' };
    inspector.replaceChildren(el('div', { class: 'inspector-title' }, el('h2', {}, 'Свойства блока'),
      p.start === node.id ? el('span', { class: 'tag' }, 'Начальный') : button('Сделать начальным', () => setStart(node), { class: 'plain' })),
      el('nav', { class: 'subtabs', 'aria-label': 'Свойства блока' }, Object.entries(panes).map(([id, label]) =>
        button(label, () => { pane = id; renderInspector(); }, { 'aria-pressed': pane === id ? 'true' : 'false' }))),
      el('div', { class: 'inspector-content' }, pane === 'details' ? properties(node) : pane === 'edges' ? transitions(node) : tagEditor(node.attack)),
      el('div', { class: 'inspector-actions' },
        button('Копировать блок', () => addNode(node.type, node), { class: 'plain' }),
        button('Выгрузить блок', () => json(ExportPlaybook.safeName(node.title) + '.block.json', Model.readBlock({ format: Model.blockFormat, node })), { class: 'plain' }),
        button('Удалить блок', () => deleteNode(node), { class: 'plain danger' })));
  }

  function drawIssues() {
    const panel = document.querySelector('#validation-panel');
    if (!panel) return;
    panel.hidden = !showIssues;
    if (!showIssues) return;
    const issues = Model.validate(p, catalog);
    panel.replaceChildren(el('div', { class: 'validation-head' }, el('h2', {}, 'Проверка сценария'),
      button('Свернуть', () => { showIssues = false; drawIssues(); }, { class: 'plain' })),
    issues.length ? el('ul', {}, issues.map(issue => el('li', { class: issue.level === 'error' ? 'bad' : 'warn' },
      el('span', {}, issue.level === 'error' ? 'Ошибка' : 'Предупреждение'),
      issue.node ? button((nodeById(issue.node)?.title || 'Без названия') + ' · ' + issue.message, () => select(issue.node, true), { class: 'plain' })
        : el('p', {}, issue.message)))) : el('p', { class: 'good' }, 'Ошибок и предупреждений нет. Сценарий готов к экспорту.'));
  }

  async function importBlock() {
    try {
      const content = await pick('.json,application/json', 2 * 1024 * 1024);
      if (content === null) return;
      const { node } = Model.readBlock(JSON.parse(content));
      addNode(node.type, node);
    } catch (error) { report(error.message, true); }
  }

  function editor() {
    heading = { title: el('h1'), draft: el('p', { class: 'muted' }),
      restore: button('Восстановить черновик', () => { if (savedDraft) openProject(Model.read(savedDraft)); }, { hidden: true }) };
    nodeList = el('section', { class: 'step-list', 'aria-label': 'Блоки плейбука' });
    const panel = el('section', { id: 'validation-panel', class: 'validation', tabindex: '-1', hidden: true });
    inspector = el('aside', { class: 'inspector', 'aria-label': 'Свойства выбранного блока' });
    canvas = el('div', { class: 'canvas graph-canvas' });
    const graphScroller = el('div', { class: 'graph-scroll graph-viewport', tabindex: '0', role: 'region', 'aria-label': 'Схема сценария' },
      canvas, el('p', { class: 'graph-empty' }, 'Добавьте первый блок через «+ Блок» или откройте шаблон.'));
    const scale = el('span', { id: 'zoom-level' });
    camera = Graph.camera(graphScroller, canvas, scale, graphPosition);
    Graph.contextMenu(graphScroller, (id, pointer) => {
      const node = nodeById(id);
      if (node) return [
        ['Свойства блока', () => { connectFrom = ''; pane = 'details'; select(node.id); cards.get(node.id).focus({ preventScroll: true }); }],
        ...(p.start !== id ? [['Сделать начальным', () => setStart(node)]] : []),
        ['Копировать блок', () => addNode(node.type, node)],
        ['Удалить блок', () => deleteNode(node)]
      ];
      const rect = graphScroller.getBoundingClientRect();
      const point = pointer && camera.worldAt(pointer.x - rect.left, pointer.y - rect.top);
      return [
        ...Object.entries(Model.kinds).map(([type, title]) => ['Добавить · ' + title, () => addNode(type, null, point)]),
        ['По ширине', () => camera.fit()]
      ];
    });
    const typeMenu = el('details', { class: 'type-menu' }, el('summary', {}, '+ Блок'),
      el('div', {}, Object.entries(Model.kinds).map(([type, label]) => button(label, () => { typeMenu.open = false; addNode(type); })),
        button('Открыть типовой блок', () => { typeMenu.open = false; importBlock(); })));
    graphRoot = el('section', { class: 'graph' },
      el('div', { class: 'graph-bar' }, typeMenu, button('Разложить', arrange, { title: 'Автоматически разложить блоки' }),
        el('div', { class: 'zoom-control', 'aria-label': 'Масштаб' },
          button('−', () => camera.zoomBy(1 / 1.2), { 'aria-label': 'Уменьшить масштаб' }),
          scale,
          button('+', () => camera.zoomBy(1.2), { 'aria-label': 'Увеличить масштаб' }),
          button('По ширине', () => camera.fit()))),
      el('div', { id: 'connection-hint', class: 'connection-hint', hidden: true }, 'Выберите целевой блок',
        button('Отмена', () => { connectFrom = ''; renderGraph(); }, { class: 'plain' })),
      graphScroller, panel);
    app.replaceChildren(
      el('header', { class: 'project-bar' },
        el('div', {}, heading.title, heading.draft),
        el('div', { class: 'toolbar' },
          button('Новый', () => openProject(Model.fresh())),
          heading.restore,
          button('Свойства', projectDetails),
          button('Проверить', () => { showIssues = !showIssues; drawIssues(); }),
          button('Предпросмотр', () => publish(true), { class: 'preview-button' }))),
      el('div', { class: 'workspace' }, nodeList, graphRoot, inspector));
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

  async function importCatalog() {
    try {
      const content = await pick('.json,application/json', filesLimit);
      if (content === null) return;
      const parsed = JSON.parse(content);
      const next = parsed?.format === Attack.format ? Attack.normalize(parsed) : Attack.fromStix(parsed);
      const version = value => value.split('.').map(Number);
      const [major, minor] = version(next.version);
      const [oldMajor, oldMinor] = version(catalog.version);
      if ((major < oldMajor || (major === oldMajor && minor < oldMinor)) && !confirm('У файла более ранняя версия ATT&CK. Продолжить замену?')) return;
      catalog = next;
      try {
        localStorage.setItem(catalogKey, JSON.stringify(catalog));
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
        el('p', { class: 'muted' }, 'Привязывайте технику к наблюдаемому поведению. Статусы отзыва и замены берутся из MITRE.')),
      el('div', { class: 'toolbar' }, button('Загрузить STIX / JSON', importCatalog, { class: 'primary' }),
        button('Выгрузить базу', () => json('Enterprise-ATTACK-' + catalog.version + '.json', catalog)),
        catalog !== builtin && button('Вернуть встроенную', () => {
          catalog = builtin;
          try { localStorage.removeItem(catalogKey); } catch {}
          attackPage();
        }))),
      catalogList(),
      el('footer', { class: 'attack-footer' }, link('Официальные пакеты STIX 2.1 ↗', Attack.source),
        el('p', {}, Attack.copyright), el('p', {}, Attack.license), link('Условия использования ↗', Attack.terms))));
  }

  function switchView(next) {
    view = next;
    document.querySelectorAll('[data-view]').forEach(item => item.setAttribute('aria-pressed', item.dataset.view === view ? 'true' : 'false'));
    heading = null;
    nodeList = null;
    canvas = null;
    cards.clear();
    inspector = null;
    if (view === 'templates') templates();
    else if (view === 'attack') attackPage();
    else editor();
  }

  document.querySelector('.logo').addEventListener('click', event => { event.preventDefault(); switchView('editor'); });
  document.querySelectorAll('[data-view]').forEach(item => item.addEventListener('click', () => switchView(item.dataset.view)));
  document.querySelector('#import').addEventListener('click', openFile);
  document.querySelector('#save').addEventListener('click', saveProject);
  document.querySelector('#export').addEventListener('click', () => publish());
  switchView('editor');
}());
