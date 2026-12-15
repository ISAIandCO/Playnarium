(function () {
  'use strict';
  const { el, button } = UI;
  const kindClass = { action: 'blue', checklist: 'teal', single: 'purple', multiple: 'purple', wait: 'teal', task: 'purple', end: 'amber' };
  const captionContext = document.createElement('canvas').getContext('2d');
  const captionCache = new Map();
  const lineHeight = 16;
  if (captionContext) captionContext.font = '600 12px system-ui, sans-serif';
  const fallbackTextWidth = value => captionContext?.measureText(value).width ?? Array.from(value).length * 12;

  function svg(tag, attributes = {}) {
    const element = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [key, value] of Object.entries(attributes)) element.setAttribute(key, value);
    return element;
  }

  function edgeCondition(node, edge) {
    if (Model.isParallel(edge)) return 'Запрос внешней задачи';
    if (edge.kind === 'dependency') return 'Подтверждение выполнения';
    if (!Model.isQuestion(node)) return '';
    if (edge.fallback) return 'Иначе';
    return node.items.filter(item => edge.when?.includes(item.id)).map(item => item.label).join(' + ');
  }

  const edgeLabel = (node, edge) => edge.label?.trim() || edgeCondition(node, edge);

  function bounds(element) {
    return { x: element.offsetLeft, y: element.offsetTop, width: element.offsetWidth, height: element.offsetHeight };
  }

  function resize(canvas, boxes, minWidth = 0, minHeight = 0) {
    canvas.style.width = Math.max(minWidth, ...[...boxes.values()].map(box => box.x + box.width + 140)) + 'px';
    canvas.style.height = Math.max(minHeight, ...[...boxes.values()].map(box => box.y + box.height + 132)) + 'px';
  }

  const measure = cards => new Map([...cards].map(([id, card]) => [id, bounds(card)]));

  const clampZoom = value => Math.max(.25, Math.min(1.5, value));

  function camera(viewport, canvas, scale, position = { x: 0, y: 0, zoom: 1 }, gridSize, onMove) {
    let drag = null;

    function draw() {
      const { x, y, zoom } = position;
      canvas.style.transform = 'translate(' + x + 'px, ' + y + 'px) scale(' + zoom + ')';
      if (gridSize) {
        const spacing = gridSize * zoom;
        viewport.style.setProperty('--grid-spacing', spacing + 'px');
        viewport.style.setProperty('--grid-x', (x % spacing - spacing / 2) + 'px');
        viewport.style.setProperty('--grid-y', (y % spacing - spacing / 2) + 'px');
      }
      const label = Math.round(zoom * 100) + '%';
      if (scale.textContent !== label) scale.textContent = label;
      onMove?.();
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

    function fit(boxes) {
      const items = boxes ? [...boxes.values()] : [];
      if (items.length) {
        const left = Math.min(...items.map(box => box.x));
        const top = Math.min(...items.map(box => box.y));
        const right = Math.max(...items.map(box => box.x + box.width));
        const bottom = Math.max(...items.map(box => box.y + box.height));
        position.zoom = clampZoom(Math.min(1, (viewport.clientWidth - 48) / (right - left),
          (viewport.clientHeight - 48) / (bottom - top)));
        position.x = 24 - left * position.zoom;
        position.y = 24 - top * position.zoom;
      } else {
        position.zoom = clampZoom(Math.min(1, viewport.clientWidth / canvas.offsetWidth));
        position.x = 0;
        position.y = 0;
      }
      draw();
    }

    function center(element) {
      const { x, y, width, height } = bounds(element);
      position.x = viewport.clientWidth / 2 - (x + width / 2) * position.zoom;
      position.y = viewport.clientHeight / 2 - (y + height / 2) * position.zoom;
      draw();
    }

    function reveal(element) {
      const margin = 12;
      const { zoom } = position;
      const { x, y, width, height } = bounds(element);
      const left = x * zoom + position.x;
      const top = y * zoom + position.y;
      const right = viewport.clientWidth - margin - width * zoom;
      const bottom = viewport.clientHeight - margin - height * zoom;
      position.x += Math.max(margin, Math.min(left, right)) - left;
      position.y += Math.max(margin, Math.min(top, bottom)) - top;
      draw();
    }

    viewport.addEventListener('pointerdown', event => {
      if (drag || !event.isPrimary || (event.button !== 0 && event.button !== 1)) return;
      if (event.button === 0 && event.target.closest('button, .wire-hit, .wire-label-hit')) return;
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
        reveal(element);
      }
    });

    viewport.setAttribute('aria-description', 'Перетаскивайте пустое поле. Используйте колёсико или клавиши плюс и минус для масштаба, стрелки для перемещения.');
    draw();
    return { get zoom() { return position.zoom; }, zoomBy, worldAt, fit, center, reveal };
  }

  function captionSize(caption, maxWidth, textWidth) {
    const key = maxWidth + ':' + caption;
    if (captionCache.has(key)) return captionCache.get(key);
    const lines = [];
    const paragraphs = caption.split(/\r?\n/);
    paragraphs.forEach((paragraph, index) => {
      let line = '';
      for (const word of paragraph.trim().split(/\s+/)) {
        const next = line ? line + ' ' + word : word;
        if (textWidth(next) <= maxWidth) {
          line = next;
          continue;
        }
        if (line) lines.push(line + ' ');
        line = '';
        for (const letter of word) {
          if (line && textWidth(line + letter) > maxWidth) {
            lines.push(line);
            line = '';
          }
          line += letter;
        }
      }
      lines.push(line + (index < paragraphs.length - 1 ? '\n' : ''));
    });
    const width = 16 + Math.ceil(Math.max(...lines.map(textWidth)));
    const size = { lines, width, height: 8 + lines.length * lineHeight };
    if (captionCache.size >= 1500) captionCache.clear();
    captionCache.set(key, size);
    return size;
  }

  function edgeAttributes(route) {
    return { 'data-node-id': route.node.id, 'data-edge-index': route.index };
  }

  function labelFor(route, state, controls) {
    const { x, y, width, height, lines } = route.label;
    const className = 'wire-label ' + state + (controls?.select ? ' wire-label-hit' : '');
    const group = svg('g', { class: className, 'aria-hidden': 'true', ...edgeAttributes(route) });
    group.append(svg('rect', { x, y, width, height, rx: 5 }));
    const text = svg('text', { 'text-anchor': 'middle' });
    lines.forEach((line, index) => {
      const row = svg('tspan', { x: x + width / 2, y: y + 16 + index * lineHeight });
      row.textContent = line;
      text.append(row);
    });
    group.append(text);
    if (controls?.select) group.addEventListener('click', () => controls.select(route.node, route.index));
    return group;
  }

  function draw(layer, nodes, boxes, stateFor, colors, controls) {
    const defs = svg('defs');
    for (const [name, fill] of Object.entries({ ...colors, task: 'var(--flow-accent)' })) {
      const marker = svg('marker', { id: 'arrow-' + name, viewBox: '0 0 10 10', refX: 9, refY: 5, markerWidth: 6, markerHeight: 6, orient: 'auto' });
      marker.append(svg('path', { d: 'M 0 0 L 10 5 L 0 10 z', fill }));
      defs.append(marker);
    }
    const lines = [];
    const labels = [];
    const hits = [];
    const handles = [];
    // Measure with the same SVG font fallback and shaping as the visible labels.
    const ruler = svg('g', { class: 'wire-label', visibility: 'hidden', 'aria-hidden': 'true' });
    const rulerText = svg('text', { 'text-anchor': 'middle' });
    const rulerRow = svg('tspan');
    rulerText.append(rulerRow);
    ruler.append(rulerText);
    function textWidth(value) {
      if (!ruler.parentNode) layer.append(ruler);
      rulerRow.textContent = value;
      return rulerRow.getComputedTextLength() || fallbackTextWidth(value);
    }
    const dependencies = new Map();
    for (const node of nodes) {
      for (const task of node.waitFor || []) {
        if (!dependencies.has(task)) dependencies.set(task, []);
        dependencies.get(task).push({ target: node.id, kind: 'dependency' });
      }
    }
    const routes = GraphRoutes.layout(nodes, boxes, edgeLabel,
      (caption, maxWidth) => captionSize(caption, maxWidth, textWidth), controls?.visible || (() => true),
      node => [...node.edges, ...(dependencies.get(node.id) || [])]);

    for (const route of routes) {
      const { node, edge, index, path, caption, parallel } = route;
      const dependency = edge.kind === 'dependency';
      const task = dependency || Model.isParallel(edge);
      const state = dependency ? 'idle' : stateFor(node, edge, index) || 'idle';
      const color = task && state === 'idle' ? 'task' : state;
      const line = svg('path', { d: path, class: 'wire ' + color + (task ? ' task-link ' + edge.kind : ''),
        'aria-hidden': 'true', 'marker-end': 'url(#arrow-' + color + ')' });
      if (task || edge.loopReason) line.setAttribute('stroke-dasharray', dependency ? '3 5' : '7 5');
      lines.push(line);
      if (!dependency && controls?.select) {
        const title = 'Переход из «' + (node.title || 'Без названия') + '» в «' + controls.title(edge.target) + '»'
          + (caption ? ' · ' + caption : '');
        const hit = svg('path', { d: path, class: 'wire-hit' + (parallel ? ' parallel' : ''), tabindex: '0', role: 'button',
          'aria-label': title, 'aria-pressed': state === 'editing' ? 'true' : 'false', ...edgeAttributes(route) });
        hit.append(svg('title'));
        hit.firstChild.textContent = title;
        hit.addEventListener('click', () => controls.select(node, index));
        hit.addEventListener('keydown', event => {
          if (event.key !== 'Enter' && event.key !== ' ') return;
          event.preventDefault();
          controls.select(node, index);
        });
        hits.push(hit);
      }
      if (route.label) labels.push(labelFor(route, color, dependency ? null : controls));
      if (controls?.adjust && state === 'editing') {
        const { x, y } = route.anchor;
        const handleY = route.label ? route.label.y + route.label.height + 11 : y;
        if (route.label) handles.push(svg('path', { class: 'wire-handle-stem',
          d: 'M ' + x + ' ' + (handleY - 11) + ' V ' + handleY, 'aria-hidden': 'true' }));
        const handle = svg('circle', { class: 'wire-handle', cx: x, cy: handleY, r: 8, tabindex: '0',
          role: 'button', 'aria-label': 'Переместить линию', ...edgeAttributes(route) });
        handle.append(svg('title'));
        handle.firstChild.textContent = 'Перетащите для смещения линии. Стрелки перемещают её, Home возвращает автомаршрут.';
        handle.addEventListener('pointerdown', event => controls.adjust(event, route));
        handle.addEventListener('keydown', event => controls.adjust(event, route));
        handles.push(handle);
      }
    }
    layer.replaceChildren(defs, ...lines, ...hits, ...labels, ...handles);

    if (!routes.length) return null;
    const routeBounds = routes.map(route => route.bounds);
    const x = Math.min(...routeBounds.map(box => box.x));
    const y = Math.min(...routeBounds.map(box => box.y));
    return { x, y, width: Math.max(...routeBounds.map(box => box.x + box.width)) - x,
      height: Math.max(...routeBounds.map(box => box.y + box.height)) - y };
  }

  function card(element, node, isStart, footer = Model.roles[node.role]) {
    element.classList.add('graph-card');
    element.dataset.nodeId = node.id;
    element.style.left = node.x + 'px';
    element.style.top = node.y + 'px';
    element.append(el('small', {}, el('span', { class: 'dot ' + kindClass[node.type], 'aria-hidden': 'true' }),
      Model.kinds[node.type], isStart && el('b', {}, 'Старт')),
    el('strong', {}, node.title || 'Без названия'),
    el('span', { class: 'node-footer' }, footer));
    return element;
  }

  function contextMenu(viewport, actionsFor) {
    let close;
    function open(origin, point) {
      close?.();
      const actions = actionsFor(origin.dataset.nodeId || '', point, origin.dataset.edgeIndex == null ? null : Number(origin.dataset.edgeIndex));
      if (!actions.length) return;

      const scope = new AbortController();
      const menu = el('div', { class: 'graph-context', role: 'menu', 'aria-label': 'Меню схемы Playnarium' });
      close = (restoreFocus = false) => {
        scope.abort();
        menu.remove();
        close = null;
        if (restoreFocus) origin.focus({ preventScroll: true });
      };
      const items = actions.map(([label, run]) => button(label, () => {
        close(true);
        run();
      }, { role: 'menuitem', tabindex: '-1' }));
      menu.append(...items);
      document.body.append(menu);
      const rect = origin.getBoundingClientRect();
      const x = point?.x ?? rect.left;
      const y = point?.y ?? rect.top;
      menu.style.left = Math.max(4, Math.min(x, document.documentElement.clientWidth - menu.offsetWidth - 4)) + 'px';
      menu.style.top = Math.max(4, Math.min(y, window.innerHeight - menu.offsetHeight - 4)) + 'px';
      items[0].focus({ preventScroll: true });

      menu.addEventListener('keydown', key => {
        const index = items.indexOf(document.activeElement);
        let next;
        switch (key.key) {
          case 'ArrowDown': next = (index + 1) % items.length; break;
          case 'ArrowUp': next = (index + items.length - 1) % items.length; break;
          case 'Home': next = 0; break;
          case 'End': next = items.length - 1; break;
          case 'Escape': key.stopPropagation(); close(true); break;
          case 'Tab': close(true); return;
          default: return;
        }
        key.preventDefault();
        if (next !== undefined) items[next].focus();
      });
      document.addEventListener('pointerdown', pointer => {
        if (!menu.contains(pointer.target)) close();
      }, { signal: scope.signal, capture: true });
      window.addEventListener('resize', () => close(true), { signal: scope.signal });
      window.addEventListener('scroll', event => {
        if (event.target === document || (event.target instanceof Element && event.target.contains(viewport))) close();
      }, { signal: scope.signal, capture: true });
    }

    viewport.addEventListener('contextmenu', event => {
      event.preventDefault();
      open(event.target.closest('.graph-card, .wire-hit, .wire-label-hit, .wire-handle') || viewport, event.button === 2 ? { x: event.clientX, y: event.clientY } : null);
    });
    viewport.addEventListener('keydown', event => {
      if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return;
      event.preventDefault();
      open(event.target.closest('.graph-card, .wire-hit, .wire-label-hit, .wire-handle') || viewport, null);
    });
  }

  globalThis.Graph = { kindClass, svg, edgeLabel, edgeCondition, measure, resize, camera, draw, card, contextMenu };
}());
