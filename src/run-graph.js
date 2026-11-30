(function () {
  'use strict';
  const { el, button } = UI;

  function create(playbook, nodes, stages) {
    const step = stages.at(-1);
    const current = nodes.get(step.node);
    const completed = new Set(stages.filter(stage => stage.finishedAt).map(stage => stage.node));
    const followed = new Set(stages.slice(0, -1).map(stage => Model.transition(nodes.get(stage.node), stage.answers)));
    const next = Model.transition(current, step.answers);
    const cards = new Map();
    const canvas = el('div', { class: 'diagram-canvas' });
    const viewport = el('div', { class: 'diagram-viewport', tabindex: '0', role: 'region', 'aria-label': 'Блоки и переходы' }, canvas);
    const layer = Graph.svg('svg', { class: 'diagram-wires', 'aria-hidden': 'true' });
    const scale = el('span', {}, '100%');
    const info = el('section', { class: 'diagram-info', 'aria-live': 'polite' });
    let zoom = 1;
    let inspected;
    canvas.append(layer);

    function inspect(node) {
      cards.get(inspected)?.setAttribute('aria-pressed', 'false');
      inspected = node.id;
      cards.get(inspected).setAttribute('aria-pressed', 'true');
      info.replaceChildren(el('h3', {}, node.title),
        el('p', { class: 'muted' }, Model.kinds[node.type] + ' · ' + Model.roles[node.role]),
        node.instructions && el('p', { class: 'prose' }, node.instructions),
        node.criteria && el('div', {}, el('strong', {}, 'Критерии решения'), el('p', { class: 'prose' }, node.criteria)),
        node.edges.length > 0 && el('ul', { 'aria-label': 'Исходящие переходы' }, node.edges.map(edge => {
          const label = Graph.edgeLabel(node, edge);
          const condition = Graph.edgeCondition(node, edge);
          return el('li', {}, label && el('b', {}, label + ' → '), nodes.get(edge.target).title,
            condition && condition !== label && el('div', { class: 'muted' }, condition));
        })));
    }

    function zoomTo(value) {
      const width = viewport.clientWidth;
      const height = viewport.clientHeight;
      const x = (viewport.scrollLeft + width / 2) / zoom;
      const y = (viewport.scrollTop + height / 2) / zoom;
      zoom = Graph.clampZoom(value);
      canvas.style.zoom = zoom;
      viewport.scrollTo(x * zoom - width / 2, y * zoom - height / 2);
      scale.textContent = Math.round(zoom * 100) + '%';
    }

    function fit() {
      zoomTo(Math.min(1, viewport.clientWidth / parseFloat(canvas.style.width)));
      viewport.scrollTo(0, 0);
    }

    for (const node of playbook.nodes) {
      const isCurrent = node.id === current.id;
      const status = isCurrent ? 'current' : completed.has(node.id) ? 'visited' : 'unvisited';
      const caption = isCurrent ? (step.finishedAt ? 'Текущий итог' : 'Текущий этап') : completed.has(node.id) ? 'Выполнен' : '';
      const card = Graph.card(button('', () => inspect(node), {
        class: 'diagram-node ' + Graph.kindClass[node.type] + ' ' + status, 'aria-pressed': 'false',
        'aria-current': isCurrent ? 'step' : null, title: node.title,
        'aria-label': node.title + ' · ' + (caption || Model.kinds[node.type])
      }), node, node.id === playbook.start, caption);
      cards.set(node.id, card);
      canvas.append(card);
    }

    Graph.resize(canvas, playbook.nodes);
    Graph.draw(layer, playbook.nodes, (_node, edge) => edge === next ? 'next' : followed.has(edge) ? 'taken' : 'idle',
      { idle: '#697b8a', taken: '#0b6955', next: '#255bbe' });
    inspect(current);

    const element = el('div', { class: 'run-diagram' },
      el('div', { class: 'diagram-toolbar' }, el('div', { class: 'diagram-legend' },
        el('span', { class: 'current' }, 'Текущий этап'),
        el('span', { class: 'visited' }, 'Пройденный маршрут'),
        next && el('span', { class: 'next' }, 'Следующий переход')),
      el('div', { class: 'diagram-tools', 'aria-label': 'Управление схемой' },
        button('−', () => zoomTo(zoom - .15), { 'aria-label': 'Уменьшить масштаб' }), scale,
        button('+', () => zoomTo(zoom + .15), { 'aria-label': 'Увеличить масштаб' }),
        button('По ширине', fit),
        button('К текущему этапу', () => { inspect(current); Graph.center(viewport, current, zoom); }))),
      viewport, info);

    return { element, show() { fit(); Graph.center(viewport, current, zoom); } };
  }

  globalThis.RunGraph = { create };
}());
