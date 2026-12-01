(function () {
  'use strict';
  const Attack = typeof module !== 'undefined' ? require('./attack.js') : globalThis.Attack;
  const format = 'playnarium@1';
  const blockFormat = 'playnarium-block@1';
  const kinds = { action: 'Действие', checklist: 'Чек-лист', single: 'Один ответ', multiple: 'Несколько ответов',
    wait: 'Ожидание задач', task: 'Внешняя задача', end: 'Итог' };
  const waitModes = { all: 'Все выбранные задачи', any: 'Хотя бы одна задача' };
  const roles = {
    l1: 'SOC L1', l2: 'SOC L2', l3: 'SOC L3', ir: 'Группа реагирования', approval: 'Требуется согласование',
    admin: 'Системные администраторы', network: 'Сетевые инженеры', helpdesk: 'Техподдержка L1',
    appowner: 'Владелец сервиса', devops: 'Инженеры эксплуатации'
  };
  const fieldTypes = { text: 'Строка', multiline: 'Многострочный текст', number: 'Число', date: 'Дата', select: 'Выбор из списка' };
  const maxFields = 24;
  const maxTests = 50;
  const maxTestSteps = 1000;
  const maxFieldValue = 4000;
  const severity = { info: 'Информационная', low: 'Низкая', medium: 'Средняя', high: 'Высокая', critical: 'Критическая' };
  const disposition = { benign: 'Легитимное событие', monitoring: 'Недостаточно данных / наблюдение', incident: 'Инцидент', escalation: 'Эскалация', other: 'Другой результат' };
  const materials = { note: 'Пояснение', warning: 'Предупреждение', command: 'Команда', query: 'Запрос', link: 'Ссылка', defense: 'Защитная мера' };
  const maxNodes = 250;
  const maxItems = 40;
  const maxLinks = 80;
  const text = (value, limit = 16000) => typeof value === 'string' ? value.slice(0, limit) : '';
  const list = (value, limit = maxItems) => Array.isArray(value) ? value.slice(0, limit) : [];
  const token = value => typeof value === 'string' && /^[a-z\d_-]{1,80}$/i.test(value) ? value : '';
  const choose = (options, value, fallback) => typeof value === 'string' && Object.hasOwn(options, value) ? value : fallback;
  const attacks = value => [...new Set(list(value, 882).filter(item => typeof item === 'string' && Attack.idPattern.test(item)))];
  const id = () => Array.from(crypto.getRandomValues(new Uint8Array(12)), byte => byte.toString(16).padStart(2, '0')).join('');
  const coordinate = value => Number.isFinite(value) ? Math.max(0, Math.min(12000, Math.round(value))) : 0;
  function routeOffset(raw) {
    const clean = value => Number.isFinite(value) ? Math.max(-12000, Math.min(12000, Math.round(value))) : 0;
    const x = clean(raw?.x);
    const y = clean(raw?.y);
    return x || y ? { x, y } : undefined;
  }

  function normalizeEdge(edge) {
    const offset = routeOffset(edge?.routeOffset);
    return {
      target: token(edge?.target), label: text(edge?.label, 180), fallback: edge?.fallback === true,
      when: list(edge?.when).map(token), loopReason: text(edge?.loopReason, 1000),
      ...(edge?.kind === 'parallel' ? { kind: 'parallel' } : {}),
      ...(offset ? { routeOffset: offset } : {})
    };
  }

  function safeUrl(value) {
    try {
      const url = new URL(value);
      return url.protocol === 'https:' && !url.username && !url.password ? url.href : '';
    } catch {
      return '';
    }
  }

  function normalizeRole(role) {
    return { id: token(role?.id), label: text(role?.label, 120) };
  }

  function rolesFor(playbook) {
    return Object.fromEntries([...Object.entries(roles), ...(playbook.customRoles || [])
      .filter(role => role.id && !Object.hasOwn(roles, role.id))
      .map(role => [role.id, role.label.trim() || 'Роль без названия'])]);
  }

  function normalizeTest(raw) {
    return { id: token(raw?.id), name: text(raw?.name, 150), expected: token(raw?.expected),
      answers: list(raw?.answers, maxTestSteps).map(answer => ({
        node: token(answer?.node), selected: list(answer?.selected).map(token)
      })) };
  }

  function normalizeMaterial(item) {
    const type = choose(materials, item?.type, 'note');
    const url = type === 'defense' ? text(item?.url, 2000) : '';
    return { type, title: text(item?.title, 180), value: text(item?.value), ...(url ? { url } : {}) };
  }

  function normalizeNode(raw) {
    const node = raw && typeof raw === 'object' ? raw : {};
    return {
      id: token(node.id), type: choose(kinds, node.type, 'action'),
      title: text(node.title, 180), instructions: text(node.instructions),
      role: token(node.role) || 'l1',
      criteria: text(node.criteria), waypoint: text(node.waypoint, 1000),
      outcome: choose(disposition, node.outcome, 'other'), severity: choose(severity, node.severity, 'info'),
      x: coordinate(node.x), y: coordinate(node.y), attack: attacks(node.attack),
      items: list(node.items).map(item => ({ id: token(item?.id), label: text(item?.label, 500), required: item?.required === true })),
      materials: list(node.materials).map(normalizeMaterial),
      edges: list(node.edges, maxLinks).map(normalizeEdge),
      ...(node.type === 'wait' ? { waitFor: [...new Set(list(node.waitFor, maxNodes).map(token).filter(Boolean))],
        waitMode: choose(waitModes, node.waitMode, 'all') } : {}),
      fields: list(node.fields, maxFields).map(item => ({
        id: token(item?.id), label: text(item?.label, 180), type: choose(fieldTypes, item?.type, 'text'),
        required: item?.required === true, choices: list(item?.choices).map(value => text(value, 180))
      }))
    };
  }

  function read(raw) {
    if (raw?.format !== format || !token(raw.id) || !Array.isArray(raw.nodes)) {
      throw new Error('Выберите исходный JSON Playnarium версии 1.');
    }
    if (raw.nodes.length > maxNodes || raw.nodes.some(node => node?.items?.length > maxItems || node?.materials?.length > maxItems || node?.edges?.length > maxLinks || node?.fields?.length > maxFields)) {
      throw new Error('Файл превышает лимиты редактора: 250 блоков, 40 пунктов или материалов, 24 заполняемых поля и 80 переходов на блок.');
    }
    if (raw.tests?.length > maxTests || (Array.isArray(raw.tests) && raw.tests.some(test => test?.answers?.length > maxTestSteps)) || raw.customRoles?.length > maxItems) {
      throw new Error('Превышен предел числа тестов, ответов или ролей в проекте.');
    }
    const nodes = raw.nodes.map(normalizeNode);
    if (new Set(nodes.map(node => node.id)).size !== nodes.length || nodes.some(node => !node.id)) {
      throw new Error('У блоков должны быть уникальные идентификаторы.');
    }
    return {
      format, id: raw.id, title: text(raw.title, 180), summary: text(raw.summary),
      start: token(raw.start), attack: attacks(raw.attack),
      sources: list(raw.sources).map(item => ({ title: text(item?.title, 250), url: text(item?.url, 2000) })),
      nodes, customRoles: list(raw.customRoles).map(normalizeRole), tests: list(raw.tests, maxTests).map(normalizeTest)
    };
  }

  function newNode(type = 'action', title = '', x = 0, y = 0) {
    return normalizeNode({ id: id(), type, title, x, y });
  }

  function fresh(title = 'Новый плейбук') {
    return read({ format, id: id(), title, nodes: [] });
  }

  const key = items => [...items].sort().join(',');
  const isQuestion = node => node.type === 'single' || node.type === 'multiple';
  const isParallel = edge => edge.kind === 'parallel';
  const routeEdges = node => node.edges.filter(edge => !isParallel(edge));
  const launches = node => node.edges.filter(isParallel);
  const waitsSatisfied = (node, finished) => node.waitFor.length > 0 &&
    (node.waitMode === 'any' ? node.waitFor.some(id => finished.has(id)) : node.waitFor.every(id => finished.has(id)));
  function shareTarget(edges) {
    const target = edges[0]?.target;
    return Boolean(target && edges.every(edge => edge?.target === target));
  }

  function matchingTransitions(node, answers) {
    const edges = routeEdges(node);
    if (!isQuestion(node)) return edges.slice(0, 1);
    if (!answers.length) return [];
    const signature = key(answers);
    const exact = edges.find(edge => !edge.fallback && key(edge.when) === signature)
      || edges.find(edge => edge.fallback);
    if (exact) return [exact];
    if (node.type !== 'multiple' || answers.length < 2) return [];

    const singles = answers.map(answer => edges.find(edge => !edge.fallback && edge.when.length === 1 && edge.when[0] === answer));
    return shareTarget(singles) ? singles : [];
  }

  const transition = (node, answers) => matchingTransitions(node, answers)[0];

  function validateQuestion(node, choices, add) {
    const edges = routeEdges(node);
    const fallback = edges.filter(edge => edge.fallback);
    if (fallback.length > 1) add('Допускается только один переход «Иначе».');
    const rules = new Map();
    for (const edge of edges) {
      if (edge.fallback) continue;
      if (!edge.when.length || edge.when.some(item => !item || !choices.has(item)) || new Set(edge.when).size !== edge.when.length
        || (node.type === 'single' && edge.when.length !== 1)) {
        add('Проверьте ответы, указанные в условии перехода.');
        continue;
      }
      const condition = key(edge.when);
      if (rules.has(condition)) add('Два перехода имеют одинаковое условие.');
      else rules.set(condition, edge);
    }

    const expected = node.type === 'single' ? choices.size : 2 ** choices.size - 1;
    if (fallback.length) {
      if (rules.size === expected) add('Ветка «Иначе» недостижима: все варианты обработаны явно.');
      if (node.type === 'single' && !rules.size) add('Все ответы ведут по одной ветке.', 'warning');
      return;
    }

    const titles = new Map(node.items.map(item => [item.id, item.label]));
    const missing = [...choices].filter(id => !rules.has(id));
    if (missing.length) {
      const names = missing.slice(0, 5).map(id => '«' + (titles.get(id) || 'Без подписи') + '»').join(', ');
      const remaining = missing.length > 5 ? ' и ещё ' + (missing.length - 5) : '';
      add('Нет перехода для отдельных ответов ' + names + remaining + '. Укажите их в условиях или добавьте «Иначе».');
    }
    if (node.type === 'single') return;

    const byTarget = new Map();
    for (const edge of rules.values()) {
      if (edge.when.length === 1 && edge.target) byTarget.set(edge.target, (byTarget.get(edge.target) || 0) + 1);
    }
    // The nonempty subsets of answers sharing a destination are disjoint by target.
    // Explicit rules contribute only combinations outside those subsets.
    let covered = [...byTarget.values()].reduce((sum, count) => sum + 2 ** count - 1, 0);
    for (const edge of rules.values()) {
      if (!shareTarget(edge.when.map(id => rules.get(id)))) covered++;
    }
    const combinations = expected - covered - missing.length;
    if (combinations > 0) add('Сочетания нескольких ответов без маршрута (' + combinations
      + '). Задайте условия для этих сочетаний или добавьте «Иначе».');
  }

  function walk(start, neighbors) {
    const visited = new Set();
    const pending = [...start];
    while (pending.length) {
      const item = pending.pop();
      if (visited.has(item)) continue;
      visited.add(item);
      pending.push(...neighbors(item));
    }
    return visited;
  }

  function taskLaunchers(playbook) {
    const roots = new Map();
    for (const node of playbook.nodes) {
      for (const edge of launches(node)) {
        if (!roots.has(edge.target)) roots.set(edge.target, new Set());
        roots.get(edge.target).add(node.id);
      }
    }
    return roots;
  }

  function validateParallel(p, nodes, forward, reverse, main, roots, issue) {
    const owners = new Map([...main].map(id => [id, '']));
    for (const [root, sources] of roots) {
      for (const source of sources) {
        if (!main.has(source)) issue('Параллельную задачу запускают из основного потока.', source, 'error', 'edges');
      }
      if (!nodes.has(root)) continue;
      for (const id of walk([root], forward)) {
        if (owners.has(id) && owners.get(id) !== root) {
          issue('Основной маршрут и внешние задачи не должны использовать общий блок.', id, 'error', 'edges');
        } else owners.set(id, root);
      }
    }
    for (const node of p.nodes.filter(item => item.type === 'wait')) {
      const add = message => issue(message, node.id, 'error', 'edges');
      if (!main.has(node.id)) add('Блок ожидания задач должен находиться в основном потоке.');
      if (!node.waitFor.length) add('Выберите задачи, завершения которых нужно дождаться.');
      const before = walk([p.start], id => id === node.id ? [] : forward(id));
      const arrives = walk([node.id], id => reverse.get(id));
      const groups = node.waitFor.map(id => {
        const candidates = [...(roots.get(id) || [])].filter(source => source !== node.id && before.has(source) && arrives.has(source));
        if (!nodes.has(id) || !candidates.length) {
          add('До этого блока невозможно запустить задачу «' + (nodes.get(id)?.title || 'удалённый блок') + '».');
        }
        return candidates;
      });
      const required = node.waitMode === 'any' ? [groups.flat()] : groups;
      for (const triggers of required) {
        if (!triggers.length) continue;
        const blocked = new Set(triggers);
        if (walk([p.start], id => blocked.has(id) ? [] : forward(id)).has(node.id)) {
          add('Есть маршрут к блоку ожидания без запуска нужной задачи. Проверьте условия и переходы.');
          break;
        }
      }
    }
  }

  function validate(input, catalog) {
    const p = read(input);
    const nodes = new Map(p.nodes.map(node => [node.id, node]));
    const reverse = new Map(p.nodes.map(node => [node.id, []]));
    const problems = [];
    const issue = (message, node = '', level = 'error', section = '') =>
      problems.push({ node, level, message, ...(section ? { section } : {}) });
    const catalogEntries = catalog ? new Map(catalog.entries.map(entry => [entry.id, entry])) : null;
    function checkAttack(ids, node) {
      if (!catalogEntries) return;
      for (const id of ids) {
        const entry = catalogEntries.get(id);
        if (entry?.status === 'active') continue;
        const reason = !entry ? 'отсутствует в этой версии' : entry.status === 'revoked' ? 'отозван' : 'устарел';
        issue(id + ' · ' + reason + (entry?.replacedBy ? '. Замена: ' + entry.replacedBy : ''), node, 'warning');
      }
    }
    if (!p.title.trim()) issue('Укажите название плейбука.');
    if (!nodes.has(p.start)) issue('Назначьте начальный блок.');
    const knownRoles = rolesFor(p);
    const customRoleIds = new Set();
    for (const role of p.customRoles) {
      if (!role.id || !role.label.trim() || Object.hasOwn(roles, role.id) || customRoleIds.has(role.id)) {
        issue('В свойствах плейбука укажите уникальные роли с непустыми названиями.');
      }
      customRoleIds.add(role.id);
    }
    checkAttack(p.attack, '');
    p.sources.forEach(source => {
      if (!source.title.trim() || !safeUrl(source.url)) issue('Укажите название и корректную HTTPS-ссылку для каждого источника.');
    });

    for (const node of p.nodes) {
      const add = (message, level) => issue(message, node.id, level);
      if (!node.title.trim()) add('Укажите название блока.');
      if (!Object.hasOwn(knownRoles, node.role)) add('Назначьте этапу существующую роль.');
      const fieldIds = new Set();
      for (const item of node.fields) {
        if (!item.id || !item.label.trim() || fieldIds.has(item.id)) add('Заполняемые поля должны иметь уникальные ключи и названия.');
        fieldIds.add(item.id);
        if (item.type === 'select' && (!item.choices.length || item.choices.some(value => !value.trim())
          || new Set(item.choices).size !== item.choices.length)) {
          add('У поля «' + item.label + '» должны быть непустые, неповторяющиеся варианты.');
        }
      }
      if (node.type !== 'task' && !node.instructions.trim()) add('Добавьте инструкции или опишите результат.', 'warning');
      checkAttack(node.attack, node.id);
      for (const material of node.materials) {
        if (!material.value.trim()) add('Заполните содержимое материала «' + (material.title || materials[material.type]) + '».');
        if (material.type === 'link' && !safeUrl(material.value)) add('В материалах разрешены только корректные HTTPS-ссылки.');
        if (material.url && !safeUrl(material.url)) add('В материалах разрешены только корректные HTTPS-ссылки.');
      }
      const choices = new Set(node.items.map(item => item.id));
      if (node.type === 'checklist' || isQuestion(node)) {
        const minimum = isQuestion(node) ? 2 : 1;
        if (node.items.length < minimum) add('Добавьте ' + (minimum === 2 ? 'хотя бы два варианта ответа.' : 'пункты проверок.'));
        if (choices.size !== node.items.length || node.items.some(item => !item.id || !item.label.trim())) add('У пунктов должны быть уникальные ключи и непустые подписи.');
      }
      const addTransition = (message, level) => issue(message, node.id, level, 'edges');
      if (node.type === 'end' && node.edges.length) addTransition('У итогового блока не должно быть переходов.');
      if (node.type === 'task' && node.edges.length) addTransition('Внешняя задача не имеет исходящих переходов. Выберите её в блоке ожидания.');
      if (!isQuestion(node) && !['end', 'task'].includes(node.type) && routeEdges(node).length !== 1) addTransition('У этого блока должен быть ровно один переход.');
      if (isQuestion(node)) validateQuestion(node, choices, addTransition);
      const taskTargets = new Set();
      for (const edge of node.edges) {
        if (!nodes.has(edge.target)) addTransition('Не указана цель перехода или целевой блок удалён.');
        else if (!isParallel(edge)) reverse.get(edge.target).push(node.id);
        if (isParallel(edge)) {
          if (taskTargets.has(edge.target)) addTransition('Эта параллельная задача уже запускается из блока.');
          taskTargets.add(edge.target);
        }
      }
    }

    const forward = (id, skipAllowed = false) => (nodes.has(id) ? routeEdges(nodes.get(id)) : [])
      .filter(edge => nodes.has(edge.target) && (!skipAllowed || !edge.loopReason.trim())).map(edge => edge.target);
    const main = walk(nodes.has(p.start) ? [p.start] : [], id => forward(id));
    const roots = taskLaunchers(p);
    const reachable = walk(main, id => [...forward(id), ...launches(nodes.get(id)).map(edge => edge.target).filter(target => nodes.has(target))]);
    validateParallel(p, nodes, forward, reverse, main, roots, issue);
    const canFinish = walk(p.nodes.filter(node => node.type === 'end').map(node => node.id), id => reverse.get(id));
    const cycleNodes = new Set();
    const colors = new Map();
    const stack = [];
    function visit(id) {
      if (colors.get(id) === 2) return;
      if (colors.get(id) === 1) {
        for (const member of stack.slice(stack.indexOf(id))) cycleNodes.add(member);
        return;
      }
      colors.set(id, 1);
      stack.push(id);
      forward(id, true).forEach(visit);
      stack.pop();
      colors.set(id, 2);
    }
    p.nodes.forEach(node => visit(node.id));

    for (const node of p.nodes) {
      if (!reachable.has(node.id)) issue('Блок недостижим из начального этапа.', node.id);
      if (node.type === 'task' && (!roots.has(node.id) || main.has(node.id))) {
        issue('Свяжите внешнюю задачу с этапом через «Запрос внешней задачи».', node.id, 'error', 'edges');
      }
      if (node.type !== 'task' && !canFinish.has(node.id)) issue('Из блока нет пути к итоговому результату.', node.id);
      if (cycleNodes.has(node.id)) issue('Обнаружен цикл без разрешённого обратного перехода.', node.id);
      for (const edge of routeEdges(node)) {
        if (edge.loopReason.trim() && nodes.has(edge.target) && !walk([edge.target], id => forward(id)).has(node.id)) {
          issue('Обоснование повтора задано на переходе, который не образует цикл.', node.id, 'warning');
        }
      }
    }
    return problems;
  }

  function readBlock(raw) {
    if (raw?.format !== blockFormat || !raw.node || !token(raw.node.id)) throw new Error('Выберите JSON типового блока Playnarium.');
    const node = normalizeNode(raw.node);
    const role = normalizeRole(raw.customRole);
    return { format: blockFormat, node: { ...node, edges: [], ...(node.type === 'wait' ? { waitFor: [] } : {}) },
      ...(role.id === node.role && role.label.trim() && !Object.hasOwn(roles, role.id) ? { customRole: role } : {}) };
  }

  const api = { format, blockFormat, kinds, roles, severity, disposition, materials, fieldTypes, maxNodes, maxItems, maxLinks, maxFields, maxTests, maxTestSteps, maxFieldValue,
    text, id, safeUrl, coordinate, routeOffset, normalizeNode, normalizeTest, rolesFor, read, readBlock, newNode, fresh, key, isQuestion, matchingTransitions, transition,
    walk, validate, isParallel, routeEdges, launches, taskLaunchers, waitModes, waitsSatisfied };
  if (typeof module !== 'undefined') module.exports = api;
  else globalThis.Model = api;
}());
