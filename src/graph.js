(function () {
  'use strict';
  const { el } = UI;
  const blockWidth = 210;
  const blockHeight = 102;
  const kindClass = { action: 'blue', checklist: 'teal', single: 'purple', multiple: 'purple', end: 'amber' };

  function svg(tag, attributes = {}) {
    const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    return element;
  }

  function edgeCondition(node, edge) {
    if (!Model.isQuestion(node)) return '';
    if (edge.fallback) return 'Иначе';
    return node.items.filter(item => edge.when?.includes(item.id)).map(item => item.label).join(' + ');
  }

  const edgeLabel = (node, edge) => edge.label?.trim() || edgeCondition(node, edge);

  function resize(canvas, nodes, minWidth = 0, minHeight = 0) {
    canvas.style.width = Math.max(minWidth, ...nodes.map(node => node.x + blockWidth + 140)) + 'px';
    canvas.style.height = Math.max(minHeight, ...nodes.map(node => node.y + blockHeight + 132)) + 'px';
  }

  function center(viewport, node, zoom) {
    viewport.scrollTo({
      left: (node.x + blockWidth / 2) * zoom - viewport.clientWidth / 2,
      top: (node.y + blockHeight / 2) * zoom - viewport.clientHeight / 2
    });
  }

  function clampZoom(value) {
    return Math.max(.25, Math.min(1.5, value));
  }

  function connection(node, target, index) {
    const fromY = node.y + blockHeight / 2 + (index - (node.edges.length - 1) / 2) * Math.min(12, 60 / node.edges.length);
    const toY = target.y + blockHeight / 2;
    if (node.id === target.id) {
      const right = node.x + blockWidth;
      return {
        path: 'M ' + right + ' ' + fromY + ' C ' + (right + 100) + ' ' + fromY + ' '
          + (right + 95) + ' ' + (node.y + 151) + ' ' + (node.x + 154) + ' ' + (node.y + blockHeight),
        x: right + 53, y: node.y + blockHeight + 11
      };
    }

    const offset = target.x - node.x;
    if (Math.abs(offset) <= blockWidth + 24) {
      const fromX = node.x + blockWidth;
      const toX = target.x + blockWidth;
      const bend = Math.max(fromX, toX) + 66;
      return {
        path: 'M ' + fromX + ' ' + fromY + ' C ' + bend + ' ' + fromY + ' ' + bend + ' ' + toY + ' ' + toX + ' ' + toY,
        x: (fromX + toX + bend * 6) / 8, y: (fromY + toY) / 2 - 7
      };
    }

    const direction = Math.sign(offset);
    const fromX = node.x + (direction > 0 ? blockWidth : 0);
    const toX = target.x + (direction < 0 ? blockWidth : 0);
    const bend = Math.abs(toX - fromX) / 2;
    return {
      path: 'M ' + fromX + ' ' + fromY + ' C ' + (fromX + direction * bend) + ' ' + fromY + ' '
        + (toX - direction * bend) + ' ' + toY + ' ' + toX + ' ' + toY,
      x: (fromX + toX) / 2, y: (fromY + toY) / 2 - 7
    };
  }

  function draw(layer, nodes, stateFor, colors) {
    const byId = new Map(nodes.map(node => [node.id, node]));
    const defs = svg('defs');
    for (const [name, fill] of Object.entries(colors)) {
      const marker = svg('marker', { id: 'arrow-' + name, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto' });
      marker.append(svg('path', { d: 'M 0 0 L 10 5 L 0 10 z', fill }));
      defs.append(marker);
    }
    const lines = [];
    const labels = [];
    for (const node of nodes) {
      node.edges.forEach((edge, index) => {
        const target = byId.get(edge.target);
        if (!target) return;
        const state = stateFor(node, edge) || 'idle';
        const { path, x, y } = connection(node, target, index);
        const line = svg('path', { d: path, class: 'wire ' + state, 'marker-end': 'url(#arrow-' + state + ')' });
        if (edge.loopReason) line.setAttribute('stroke-dasharray', '6 5');
        lines.push(line);
        const caption = edgeLabel(node, edge);
        if (caption) {
          const label = svg('text', { x, y, class: 'wire-label ' + state, 'text-anchor': 'middle' });
          label.textContent = caption.length > 25 ? caption.slice(0, 24) + '…' : caption;
          labels.push(label);
        }
      });
    }
    layer.replaceChildren(defs, ...lines, ...labels);
  }

  function card(element, node, isStart, indicator = '') {
    element.style.left = node.x + 'px';
    element.style.top = node.y + 'px';
    element.append(el('small', {}, el('span', { class: 'dot ' + kindClass[node.type], 'aria-hidden': 'true' }),
      Model.kinds[node.type], isStart && el('b', {}, 'Старт')),
    el('strong', {}, node.title || 'Без названия'),
    el('span', { class: 'node-footer' }, indicator || Model.roles[node.role]));
    return element;
  }

  globalThis.Graph = { kindClass, svg, edgeLabel, edgeCondition, resize, center, clampZoom, draw, card };
}());
