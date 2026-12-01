(function () {
  'use strict';
  const centerX = box => box.x + box.width / 2;
  const centerY = box => box.y + box.height / 2;
  const right = box => box.x + box.width;
  const bottom = box => box.y + box.height;
  const coord = point => point.x + ' ' + point.y;
  const verticalSide = side => side === 'top' || side === 'bottom';
  const normals = { left: [-1, 0], right: [1, 0], top: [0, -1], bottom: [0, 1] };

  function port(box, side, position) {
    if (verticalSide(side)) return { x: position, y: side === 'top' ? box.y : bottom(box) };
    return { x: side === 'left' ? box.x : right(box), y: position };
  }

  const facingCenter = (box, side) => port(box, side, verticalSide(side) ? centerX(box) : centerY(box));
  const transpose = ({ x, y, width, height }) => ({ x: y, y: x, width: height, height: width });

  function chooseSides(source, target, loop) {
    if (loop) return { fromSide: 'right', toSide: 'bottom', vertical: false, direct: false };
    const directions = [];
    if (right(source) <= target.x) directions.push(['right', 'left']);
    else if (right(target) <= source.x) directions.push(['left', 'right']);
    if (bottom(source) <= target.y) directions.push(['bottom', 'top']);
    else if (bottom(target) <= source.y) directions.push(['top', 'bottom']);
    if (!directions.length) return { fromSide: 'right', toSide: 'right', vertical: false, direct: false };

    let best;
    for (const [fromSide] of directions) {
      for (const [, toSide] of directions) {
        const from = facingCenter(source, fromSide);
        const to = facingCenter(target, toSide);
        const dx = Math.abs(to.x - from.x);
        const dy = Math.abs(to.y - from.y);
        const length = Math.hypot(dx, dy);
        if (!best || length < best.length) {
          const vertical = verticalSide(fromSide) === verticalSide(toSide) ? verticalSide(fromSide) : dy > dx;
          best = { fromSide, toSide, vertical, direct: true, length };
        }
      }
    }
    return best;
  }

  function sideToward(box, anchor, fallback) {
    let best = fallback;
    let nearest = Infinity;
    for (const [side, [nx, ny]] of Object.entries(normals)) {
      const face = facingCenter(box, side);
      const dx = anchor.x - face.x;
      const dy = anchor.y - face.y;
      if (dx * nx + dy * ny < 0) continue;
      const distance = Math.hypot(dx, dy);
      if (distance < nearest) {
        nearest = distance;
        best = side;
      }
    }
    return best;
  }

  function assignPorts(groups) {
    const buckets = new Map();

    function add(id, side, box, path, key, order) {
      const bucketKey = id + ':' + side;
      if (!buckets.has(bucketKey)) buckets.set(bucketKey, []);
      buckets.get(bucketKey).push({ box, side, path, key, order });
    }

    for (const { routes, source, target, fromSide, toSide, node, targetId, direct, loop } of groups) {
      for (const route of routes) {
        const side = route.sides?.fromSide || fromSide;
        const aim = route.sides ? route.anchor : { x: centerX(target), y: centerY(target) };
        add(node.id, side, source, route, 'from', verticalSide(side) ? aim.x : aim.y);
      }
      const incoming = !direct && !loop ? [...routes].reverse() : routes;
      for (const route of incoming) {
        const side = route.sides?.toSide || toSide;
        const aim = route.sides ? route.anchor : { x: centerX(source), y: centerY(source) };
        add(targetId, side, target, route, 'to', verticalSide(side) ? aim.x : aim.y);
      }
    }

    for (const bucket of buckets.values()) {
      bucket.sort((a, b) => a.order - b.order);
      const { box, side } = bucket[0];
      const size = verticalSide(side) ? box.width : box.height;
      const middle = verticalSide(side) ? centerX(box) : centerY(box);
      const gap = Math.max(0, Math.min(16, (size - 26) / Math.max(1, bucket.length - 1)));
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
    if (group.direct || route.sides) {
      const { fromSide, toSide } = route.sides || group;
      const [fx, fy] = normals[fromSide];
      const [tx, ty] = normals[toSide];
      const dx = to.x - from.x;
      const dy = to.y - from.y;
      const startLead = route.sides ? Math.max(0, (x - from.x) * fx + (y - from.y) * fy) / 2 : Math.abs(dx * fx + dy * fy) / 4;
      const endLead = route.sides ? Math.max(0, (x - to.x) * tx + (y - to.y) * ty) / 2 : Math.abs(dx * tx + dy * ty) / 4;
      const midLead = Math.min(startLead, endLead) / 2;
      const length = Math.hypot(dx, dy) || 1;
      const sameAxis = verticalSide(fromSide) === verticalSide(toSide);
      const midway = !route.sides && sameAxis ? [fx, fy] : [dx / length, dy / length];
      const mx = midway[0] * midLead;
      const my = midway[1] * midLead;
      return 'M ' + coord(from) + ' C ' + (from.x + startLead * fx) + ' ' + (from.y + startLead * fy)
        + ' ' + (x - mx) + ' ' + (y - my) + ' ' + x + ' ' + y
        + ' C ' + (x + mx) + ' ' + (y + my) + ' ' + (to.x + endLead * tx) + ' ' + (to.y + endLead * ty) + ' ' + coord(to);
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
          const loop = node.id === edge.target;
          group = { node, targetId: edge.target, source, target, loop, ...chooseSides(source, target, loop), routes: [] };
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
      const { source, target, routes, loop, direct, vertical } = group;
      const axis = vertical ? 'y' : 'x';
      const gap = Math.abs(routes[0].from[axis] - routes[0].to[axis]);
      const maxText = vertical ? 178 : direct && gap >= 155 ? Math.min(244, gap - 32) : 224;
      const largest = Math.max(0, ...routes.map(route => {
        route.label = route.caption ? captionSize(route.caption, maxText) : null;
        return route.label?.[vertical ? 'height' : 'width'] || 0;
      }));
      const spacing = 12;
      const laneSize = route => Math.max(28, route.label?.[vertical ? 'width' : 'height'] || 0);
      const bandHeight = routes.reduce((sum, route) => sum + laneSize(route), 0) + spacing * (routes.length - 1);
      const along = direct ? (routes[0].from[axis] + routes[0].to[axis]) / 2
        : Math.max(right(source), right(target)) + 33 + Math.max(40, largest / 2);
      const crossAxis = vertical ? 'x' : 'y';
      const center = direct ? (facingCenter(source, group.fromSide)[crossAxis] + facingCenter(target, group.toSide)[crossAxis]) / 2
        : loop ? bottom(source) + 30 : (centerY(source) + centerY(target)) / 2;
      const desired = Math.max(9, center - bandHeight / 2);
      const sideSpacing = direct ? 0 : 20;
      const bandWidth = largest + sideSpacing * (routes.length - 1);
      const bandLeft = along - largest / 2;
      const bandTop = largest ? closestFreeBand(desired, bandHeight, bandLeft, bandWidth, vertical ? occupied.map(transpose) : occupied) : desired;
      const band = { x: bandLeft, y: bandTop, width: bandWidth, height: bandHeight };
      if (largest) occupied.push(vertical ? transpose(band) : band);

      let top = bandTop;
      for (const [index, route] of routes.entries()) {
        const rank = !loop && centerY(source) < centerY(target) ? routes.length - 1 - index : index;
        const cross = top + laneSize(route) / 2;
        const automatic = vertical ? { x: cross, y: along } : { x: along + sideSpacing * rank, y: cross };
        const offset = route.edge.routeOffset;
        const x = offset ? Math.max(12, automatic.x + offset.x) : automatic.x;
        const y = offset ? Math.max(12, automatic.y + offset.y) : automatic.y;
        route.anchor = { x, y };
        route.automatic = automatic;
        if (offset) route.sides = {
          fromSide: sideToward(source, route.anchor, group.fromSide),
          toSide: sideToward(target, route.anchor, group.toSide)
        };
        route.parallel = routes.length > 1;
        if (route.label) {
          route.label = { ...route.label, x: x - route.label.width / 2, y: y - route.label.height / 2 };
        }
        top += laneSize(route) + spacing;
      }
    }

    // Keep the offset relative to the automatic route when the moved bend changes sides.
    if (result.some(route => route.sides)) assignPorts(groups.values());
    for (const group of groups.values()) {
      for (const route of group.routes) {
        const { x, y } = route.anchor;
        route.path = curve(group, route, x, y);
        const clearance = group.direct || route.sides ? 0 : 22;
        const loopPadding = group.loop && !route.sides ? 38 : 0;
        const left = Math.min(route.from.x, route.to.x, route.label?.x ?? x);
        const upper = Math.min(route.from.y, route.to.y, (route.label?.y ?? y) - clearance);
        route.bounds = { x: left, y: Math.max(0, upper),
          width: Math.max(route.from.x, route.to.x, (route.label?.x ?? x) + (route.label?.width || 0)) - left,
          height: Math.max(route.from.y + loopPadding, route.to.y + loopPadding,
            (route.label?.y ?? y) + (route.label?.height || 0) + clearance) - Math.max(0, upper) };
      }
    }

    return result;
  }

  globalThis.GraphRoutes = { layout };
}());
