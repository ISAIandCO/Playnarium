(function () {
  'use strict';
  const { el, replace, button, severityBadge } = UI;

  function create(playbook, nodes, session) {
    const roles = Model.rolesFor(playbook);
    const stages = session.stages;
    const tasks = Model.taskLaunchers(playbook);
    const { launched, confirmed } = Session.taskStatus(playbook, stages);
    const taskCaption = id => confirmed.has(id) ? 'Выполнение подтверждено' : launched.has(id) ? 'Ожидает подтверждения' : 'Запрос не сделан';
    const step = stages.at(-1);
    const current = nodes.get(step.node);
    const completed = new Set(stages.filter(stage => stage.finishedAt).map(stage => stage.node));
    const followed = new Set(stages.slice(0, -1).flatMap(stage => {
      const node = nodes.get(stage.node);
      return [...Model.matchingTransitions(node, stage.answers), ...Model.launches(node)];
    }));
    const next = new Set(current.type === 'wait' && !Model.waitsSatisfied(current, confirmed) ? [] : Model.matchingTransitions(current, step.answers));
    const cards = new Map();
    const canvas = el('div', { class: 'diagram-canvas graph-canvas' });
    const viewport = el('div', { class: 'diagram-viewport graph-viewport', tabindex: '0', role: 'region', 'aria-label': 'Блоки и переходы' }, canvas);
    const layer = Graph.svg('svg', { class: 'diagram-wires' });
    const scale = el('span');
    const camera = Graph.camera(viewport, canvas, scale);
    const info = el('section', { class: 'diagram-info', 'aria-live': 'polite' });
    let inspected;
    canvas.append(layer);

    function inspect(node) {
      cards.get(inspected)?.setAttribute('aria-pressed', 'false');
      inspected = node.id;
      cards.get(inspected).setAttribute('aria-pressed', 'true');
      replace(info, el('h3', {}, node.title),
        el('p', { class: 'muted' }, Model.kinds[tasks.has(node.id) ? 'task' : node.type] + ' · ' + roles[node.role]),
        tasks.has(node.id) && el('p', {}, taskCaption(node.id)),
        node.type === 'end' && !tasks.has(node.id) && el('p', { class: 'run-outcome' }, Model.disposition[node.outcome], severityBadge(node.severity)),
        node.instructions && el('p', { class: 'prose' }, node.instructions),
        node.criteria && el('div', {}, el('strong', {}, 'Критерии решения'), el('p', { class: 'prose' }, node.criteria)),
        node.type === 'wait' && el('div', {}, el('strong', {}, Model.waitModes[node.waitMode]),
          el('ul', {}, node.waitFor.map(id => el('li', {}, nodes.get(id).title + ' · ' + taskCaption(id))))),
        node.edges.length > 0 && el('ul', { 'aria-label': 'Исходящие переходы' }, node.edges.map(edge => {
          const label = Graph.edgeLabel(node, edge);
          const condition = Graph.edgeCondition(node, edge);
          return el('li', {}, label && el('b', {}, label + ' → '), nodes.get(edge.target).title,
            condition && condition !== label && el('div', { class: 'muted' }, condition));
        })));
    }

    for (const node of playbook.nodes) {
      const isCurrent = node.id === current.id;
      const task = tasks.has(node.id);
      const type = task ? 'task' : node.type;
      const status = isCurrent ? 'current' : confirmed.has(node.id) || completed.has(node.id) ? 'visited' : launched.has(node.id) ? 'task-pending' : 'unvisited';
      const caption = task ? taskCaption(node.id) : isCurrent ? (step.finishedAt ? 'Текущий итог' : 'Текущий этап') : completed.has(node.id) ? 'Выполнен' : '';
      const card = Graph.card(button('', () => inspect(node), {
        class: 'diagram-node ' + Graph.kindClass[type] + ' ' + status, 'aria-pressed': 'false',
        'aria-current': isCurrent ? 'step' : null, title: node.title,
        'aria-label': node.title + ' · ' + (caption || Model.kinds[node.type])
      }), task ? { ...node, type } : node, node.id === playbook.start, caption || roles[node.role]);
      cards.set(node.id, card);
      canvas.append(card);
    }

    function inspectEdge(node, index) {
      const edge = node.edges[index];
      if (!edge) return;
      cards.get(inspected)?.setAttribute('aria-pressed', 'false');
      inspected = null;
      const label = Graph.edgeLabel(node, edge);
      const condition = Graph.edgeCondition(node, edge);
      replace(info, el('h3', {}, label || 'Переход'),
        condition && condition !== label && el('p', { class: 'prose' }, condition),
        el('p', { class: 'muted' }, node.title + ' → ' + nodes.get(edge.target).title));
    }

    function centerCurrent() {
      inspect(current);
      camera.center(cards.get(current.id));
    }

    Graph.contextMenu(viewport, (id, _point, index) => [
      ...(index !== null ? [['Показать переход', () => inspectEdge(nodes.get(id), index)]]
        : id ? [['Показать блок', () => inspect(nodes.get(id))]] : []),
      ['К текущему этапу', centerCurrent],
      ['По ширине', () => camera.fit()]
    ]);
    inspect(current);

    const element = el('div', { class: 'run-diagram' },
      el('div', { class: 'diagram-toolbar' }, el('div', { class: 'diagram-legend' },
        el('span', { class: 'current' }, 'Текущий этап'),
        el('span', { class: 'visited' }, 'Пройденный маршрут'),
        next.size > 0 && el('span', { class: 'next' }, 'Следующий переход')),
      el('div', { class: 'diagram-tools', 'aria-label': 'Управление схемой' },
        button('−', () => camera.zoomBy(1 / 1.2), { 'aria-label': 'Уменьшить масштаб' }), scale,
        button('+', () => camera.zoomBy(1.2), { 'aria-label': 'Увеличить масштаб' }),
        button('По ширине', () => camera.fit()),
        button('К текущему этапу', centerCurrent))),
      viewport, info);

    return { element, show() {
      const boxes = Graph.measure(cards);
      const paths = Graph.draw(layer, playbook.nodes, boxes, (_node, edge) => next.has(edge) ? 'next' : followed.has(edge) ? 'taken' : 'idle',
        { idle: 'var(--wire-idle)', taken: 'var(--accent)', next: 'var(--next)' }, { select: inspectEdge, title: id => nodes.get(id).title });
      if (paths) boxes.set('', paths);
      Graph.resize(canvas, boxes);
      camera.fit();
      camera.reveal(cards.get(current.id));
    } };
  }

  globalThis.RunGraph = { create };
}());
