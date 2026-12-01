(function () {
  'use strict';
  const centerY = box => box.y + box.height / 2;
  const right = box => box.x + box.width;
  const bottom = box => box.y + box.height;
  const coord = point => point.x + ' ' + point.y;

  function port(box, side, position) {
    if (side === 'bottom') return { x: position, y: bottom(box) };
    return { x: side === 'left' ? box.x : right(box), y: position };
  }

  function assignPorts(groups) {
    const buckets = new Map();

    function add(id, side, box, path, key, order) {
      const bucketKey = id + ':' + side;
      if (!buckets.has(bucketKey)) buckets.set(bucketKey, []);
      buckets.get(bucketKey).push({ box, side, path, key, order });
    }

    for (const { routes, source, target, fromSide, toSide, node, targetId, horizontal, loop } of groups) {
      for (const route of routes) add(node.id, fromSide, source, route, 'from', centerY(target));
      const incoming = !horizontal && !loop ? [...routes].reverse() : routes;
      for (const route of incoming) add(targetId, toSide, target, route, 'to', centerY(source));
    }

    for (const bucket of buckets.values()) {
      bucket.sort((a, b) => a.order - b.order);
      const { box, side } = bucket[0];
      const horizontal = side === 'bottom';
      const size = horizontal ? box.width : box.height;
      const middle = (horizontal ? box.x : box.y) + size / 2;
      const gap = Math.min(16, (size - 26) / Math.max(1, bucket.length - 1));
      bucket.forEach(({ path, key }, index) => {
        path[key] = port(box, side, middle + (index - (bucket.length - 1) / 2) * gap);
      });
    }
  }

  function closestFreeBand(desired, height, x, width, occupied) {
    const obstacles = occupied
      .filter(box => x < right(box) + 8 && x + width > box.x - 8)
      .map(box => ({ top: box.y - 9, end: bottom(box) + 9 }))
      .sort((a, b) => a.top - b.top);
    let floor = 9;
    let best;
    const consider = top => {
      if (best === undefined || Math.abs(top - desired) < Math.abs(best - desired)) best = top;
    };
    for (const obstacle of obstacles) {
      const ceiling = obstacle.top - height;
      if (ceiling >= floor) consider(Math.max(floor, Math.min(desired, ceiling)));
      floor = Math.max(floor, obstacle.end);
    }
    consider(Math.max(floor, desired));
    return best;
  }

  function curve(group, route, x, y) {
    const { from, to } = route;
    if (group.horizontal) {
      const advance = (to.x - from.x) / 4;
      return 'M ' + coord(from) + ' C ' + (from.x + advance) + ' ' + from.y + ' ' + (x - advance / 2) + ' ' + y + ' ' + x + ' ' + y
        + ' C ' + (x + advance / 2) + ' ' + y + ' ' + (to.x - advance) + ' ' + to.y + ' ' + coord(to);
    }

    const turn = Math.sign(to.y - from.y) || 1;
    const radius = Math.min(18, Math.abs(to.y - from.y) / 2);
    if (!group.loop && y >= Math.min(from.y, to.y) + radius && y <= Math.max(from.y, to.y) - radius) {
      return 'M ' + coord(from) + ' H ' + (x - radius) + ' Q ' + x + ' ' + from.y + ' ' + x + ' ' + (from.y + radius * turn)
        + ' V ' + (to.y - radius * turn) + ' Q ' + x + ' ' + to.y + ' ' + (x - radius) + ' ' + to.y + ' H ' + to.x;
    }

    const spread = Math.max(20, (x - Math.max(from.x, to.x)) / 2);
    const approach = group.loop ? to.x + ' ' + (to.y + 38) : (to.x + spread) + ' ' + to.y;
    return 'M ' + coord(from) + ' C ' + (from.x + spread) + ' ' + from.y + ' ' + x + ' ' + (y - 22 * turn) + ' ' + x + ' ' + y
      + ' C ' + x + ' ' + (y + 22 * turn) + ' ' + approach + ' ' + coord(to);
  }

  function layout(nodes, boxes, captionFor, captionSize, permits, linksFor = node => node.edges) {
    const groups = new Map();
    const result = [];
    for (const node of nodes) {
      const source = boxes.get(node.id);
      linksFor(node).forEach((edge, index) => {
        const target = boxes.get(edge.target);
        if (!target || !permits(node, edge)) return;
        const key = node.id + ':' + edge.target;
        let group = groups.get(key);
        if (!group) {
          const forward = right(source) <= target.x;
          const reverse = right(target) <= source.x;
          const loop = node.id === edge.target;
          group = { node, targetId: edge.target, source, target, loop, horizontal: forward || reverse,
            fromSide: reverse ? 'left' : 'right', toSide: loop ? 'bottom' : forward ? 'left' : 'right', routes: [] };
          groups.set(key, group);
        }
        const route = { node, edge, index, caption: captionFor(node, edge) };
        group.routes.push(route);
        result.push(route);
      });
    }

    assignPorts(groups.values());
    const occupied = [...boxes.values()];
    for (const group of groups.values()) {
      const { source, target, routes, loop, horizontal } = group;
      const gap = Math.abs(routes[0].from.x - routes[0].to.x);
      const maxText = horizontal && gap >= 155 ? Math.min(244, gap - 32) : 224;
      const largest = Math.max(0, ...routes.map(route => {
        route.label = route.caption ? captionSize(route.caption, maxText) : null;
        return route.label?.width || 0;
      }));
      const spacing = 12;
      const laneSize = route => Math.max(28, route.label?.height || 0);
      const bandHeight = routes.reduce((sum, route) => sum + laneSize(route), 0) + spacing * (routes.length - 1);
      const centerX = horizontal ? (routes[0].from.x + routes[0].to.x) / 2
        : Math.max(right(source), right(target)) + 33 + Math.max(40, largest / 2);
      const center = loop ? bottom(source) + 30 : (centerY(source) + centerY(target)) / 2;
      const desired = Math.max(9, center - bandHeight / 2);
      const sideSpacing = horizontal ? 0 : 20;
      const bandWidth = largest + sideSpacing * (routes.length - 1);
      const bandLeft = centerX - largest / 2;
      const bandTop = largest ? closestFreeBand(desired, bandHeight, bandLeft, bandWidth, occupied) : desired;
      if (largest) occupied.push({ x: bandLeft, y: bandTop, width: bandWidth, height: bandHeight });

      let top = bandTop;
      for (const [index, route] of routes.entries()) {
        const rank = !loop && centerY(source) < centerY(target) ? routes.length - 1 - index : index;
        const automatic = { x: centerX + sideSpacing * rank, y: top + laneSize(route) / 2 };
        const offset = route.edge.routeOffset;
        const x = offset ? Math.max(12, automatic.x + offset.x) : automatic.x;
        const y = offset ? Math.max(12, automatic.y + offset.y) : automatic.y;
        route.anchor = { x, y };
        route.automatic = automatic;
        route.path = curve(group, route, x, y);
        route.parallel = routes.length > 1;
        if (route.label) {
          route.label = { ...route.label, x: x - route.label.width / 2, y: y - route.label.height / 2 };
        }
        const left = Math.min(route.from.x, route.to.x, route.label?.x ?? x);
        const upper = Math.min(route.from.y, route.to.y, (route.label?.y ?? y) - (horizontal ? 0 : 22));
        route.bounds = { x: left, y: Math.max(0, upper),
          width: Math.max(route.from.x, route.to.x, (route.label?.x ?? x) + (route.label?.width || 0)) - left,
          height: Math.max(route.from.y + (loop ? 38 : 0), route.to.y + (loop ? 38 : 0),
            (route.label?.y ?? y) + (route.label?.height || 0) + (horizontal ? 0 : 22)) - Math.max(0, upper) };
        top += laneSize(route) + spacing;
      }
    }

    return result;
  }

  globalThis.GraphRoutes = { layout };
}());
