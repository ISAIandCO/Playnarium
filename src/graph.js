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

  const clampZoom = value => Math.max(.25, Math.min(1.5, value));

  function camera(viewport, canvas, scale, position = { x: 0, y: 0, zoom: 1 }) {
    let drag = null;

    function draw() {
      const { x, y, zoom } = position;
      canvas.style.transform = 'translate(' + x + 'px, ' + y + 'px) scale(' + zoom + ')';
      const label = Math.round(zoom * 100) + '%';
      if (scale.textContent !== label) scale.textContent = label;
    }

    function worldAt(x, y) {
      return { x: (x - position.x) / position.zoom, y: (y - position.y) / position.zoom };
    }

    function zoomBy(factor, x = viewport.clientWidth / 2, y = viewport.clientHeight / 2) {
      const world = worldAt(x, y);
      position.zoom = clampZoom(position.zoom * factor);
      position.x = x - world.x * position.zoom;
      position.y = y - world.y * position.zoom;
      draw();
    }

    function fit() {
      position.zoom = clampZoom(Math.min(1, viewport.clientWidth / canvas.offsetWidth));
      position.x = 0;
      position.y = 0;
      draw();
    }

    function center(node) {
      position.x = viewport.clientWidth / 2 - (node.x + blockWidth / 2) * position.zoom;
      position.y = viewport.clientHeight / 2 - (node.y + blockHeight / 2) * position.zoom;
      draw();
    }

    function reveal(node) {
      const margin = 12;
      const { zoom } = position;
      const left = node.x * zoom + position.x;
      const top = node.y * zoom + position.y;
      const right = viewport.clientWidth - margin - blockWidth * zoom;
      const bottom = viewport.clientHeight - margin - blockHeight * zoom;
      position.x += Math.max(margin, Math.min(left, right)) - left;
      position.y += Math.max(margin, Math.min(top, bottom)) - top;
      draw();
    }

    viewport.addEventListener('pointerdown', event => {
      if (drag || !event.isPrimary || (event.button !== 0 && event.button !== 1)) return;
      if (event.button === 0 && event.target.closest('button')) return;
      event.preventDefault();
      viewport.focus({ preventScroll: true });
      viewport.setPointerCapture(event.pointerId);
      drag = { pointer: event.pointerId, x: event.clientX - position.x, y: event.clientY - position.y };
      viewport.classList.add('panning');
    });
    viewport.addEventListener('pointermove', event => {
      if (event.pointerId !== drag?.pointer) return;
      position.x = event.clientX - drag.x;
      position.y = event.clientY - drag.y;
      draw();
    });
    function endDrag(event) {
      if (event.pointerId !== drag?.pointer) return;
      drag = null;
      viewport.classList.remove('panning');
    }
    viewport.addEventListener('pointerup', endDrag);
    viewport.addEventListener('pointercancel', endDrag);
    viewport.addEventListener('lostpointercapture', endDrag);
    viewport.addEventListener('auxclick', event => {
      if (event.button === 1) event.preventDefault();
    });

    viewport.addEventListener('wheel', event => {
      if (event.ctrlKey || event.metaKey) return;
      const delta = event.deltaY || event.deltaX;
      if (!delta) return;
      event.preventDefault();
      const unit = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? viewport.clientHeight : 1;
      const distance = Math.max(-240, Math.min(240, delta * unit));
      const rect = viewport.getBoundingClientRect();
      zoomBy(Math.exp(-distance * .002), event.clientX - rect.left - viewport.clientLeft, event.clientY - rect.top - viewport.clientTop);
    }, { passive: false });

    viewport.addEventListener('keydown', event => {
      if (event.altKey || event.ctrlKey || event.metaKey) return;
      const distance = event.shiftKey ? 144 : 48;
      switch (event.key) {
        case 'ArrowLeft': position.x += distance; break;
        case 'ArrowRight': position.x -= distance; break;
        case 'ArrowUp': position.y += distance; break;
        case 'ArrowDown': position.y -= distance; break;
        case '+':
        case '=':
        case '-':
          event.preventDefault();
          zoomBy(event.key === '-' ? 1 / 1.2 : 1.2);
          return;
        default: return;
      }
      event.preventDefault();
      draw();
    });
    viewport.addEventListener('focusin', event => {
      const element = event.target;
      if (element.parentElement === canvas && element.matches('button:focus-visible')) {
        reveal({ x: element.offsetLeft, y: element.offsetTop });
      }
    });

    viewport.setAttribute('aria-description', 'Перетаскивайте пустое поле. Используйте колёсико или клавиши плюс и минус для масштаба, стрелки для перемещения.');
    draw();
    return { get zoom() { return position.zoom; }, zoomBy, worldAt, fit, center, reveal };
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

  globalThis.Graph = { kindClass, svg, edgeLabel, edgeCondition, resize, camera, draw, card };
}());
