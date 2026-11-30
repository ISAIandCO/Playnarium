(function () {
  'use strict';
  const Attack = typeof module !== 'undefined' ? require('./attack.js') : globalThis.Attack;
  const format = 'playnarium@1';
  const blockFormat = 'playnarium-block@1';
  const kinds = { action: 'Действие', checklist: 'Чек-лист', single: 'Один ответ', multiple: 'Несколько ответов', end: 'Итог' };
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
  const materials = { note: 'Пояснение', warning: 'Предупреждение', command: 'Команда', query: 'Запрос', link: 'Ссылка' };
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
      materials: list(node.materials).map(item => ({
        type: choose(materials, item?.type, 'note'), title: text(item?.title, 180), value: text(item?.value)
      })),
      edges: list(node.edges, maxLinks).map(edge => ({
        target: token(edge?.target), label: text(edge?.label, 180), fallback: edge?.fallback === true,
        when: list(edge?.when).map(token), loopReason: text(edge?.loopReason, 1000)
      })),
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
  function transition(node, answers) {
    if (!isQuestion(node)) return node.edges[0];
    if (!answers.length) return;
    return node.edges.find(edge => !edge.fallback && key(edge.when) === key(answers))
      || node.edges.find(edge => edge.fallback);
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

  function validate(input, catalog) {
    const p = read(input);
    const nodes = new Map(p.nodes.map(node => [node.id, node]));
    const reverse = new Map(p.nodes.map(node => [node.id, []]));
    const problems = [];
    const issue = (message, node = '', level = 'error') => problems.push({ node, level, message });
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
      if (!node.instructions.trim()) add('Добавьте инструкции или опишите результат.', 'warning');
      checkAttack(node.attack, node.id);
      for (const material of node.materials) {
        if (!material.value.trim()) add('Заполните содержимое материала «' + (material.title || materials[material.type]) + '».');
        if (material.type === 'link' && !safeUrl(material.value)) add('В материалах разрешены только корректные HTTPS-ссылки.');
      }
      const choices = new Set(node.items.map(item => item.id));
      if (node.type === 'checklist' || isQuestion(node)) {
        const minimum = isQuestion(node) ? 2 : 1;
        if (node.items.length < minimum) add('Добавьте ' + (minimum === 2 ? 'хотя бы два варианта ответа.' : 'пункты проверок.'));
        if (choices.size !== node.items.length || node.items.some(item => !item.id || !item.label.trim())) add('У пунктов должны быть уникальные ключи и непустые подписи.');
      }
      if (node.type === 'end' && node.edges.length) add('У итогового блока не должно быть переходов.');
      if (!isQuestion(node) && node.type !== 'end' && node.edges.length !== 1) add('У этого блока должен быть ровно один переход.');
      if (isQuestion(node)) {
        const fallback = node.edges.filter(edge => edge.fallback);
        if (fallback.length > 1) add('Допускается только один переход «Иначе».');
        const rules = new Set();
        for (const edge of node.edges) {
          if (edge.fallback) continue;
          if (!edge.when.length || edge.when.some(item => !choices.has(item)) || new Set(edge.when).size !== edge.when.length
              || (node.type === 'single' && edge.when.length !== 1)) add('Проверьте ответы, указанные в условии перехода.');
          const condition = key(edge.when);
          if (rules.has(condition)) add('Два перехода имеют одинаковое условие.');
          rules.add(condition);
        }
        const expected = node.type === 'single' ? choices.size : 2 ** choices.size - 1;
        if (!fallback.length && rules.size !== expected) add('Часть ответов не ведёт к следующему этапу. Добавьте переходы или ветку «Иначе».');
        if (fallback.length && rules.size === expected) add('Ветка «Иначе» недостижима: все ответы обработаны явно.');
        if (node.type === 'single' && !rules.size && fallback.length) add('Все ответы ведут по одной ветке.', 'warning');
      }
      for (const edge of node.edges) {
        if (!nodes.has(edge.target)) add('Не указана цель перехода или целевой блок удалён.');
        else reverse.get(edge.target).push(node.id);
      }
    }

    const forward = (id, skipAllowed = false) => (nodes.get(id)?.edges || [])
      .filter(edge => nodes.has(edge.target) && (!skipAllowed || !edge.loopReason.trim())).map(edge => edge.target);
    const reachable = walk(nodes.has(p.start) ? [p.start] : [], id => forward(id));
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
      if (!canFinish.has(node.id)) issue('Из блока нет пути к итоговому результату.', node.id);
      if (cycleNodes.has(node.id)) issue('Обнаружен цикл без разрешённого обратного перехода.', node.id);
      for (const edge of node.edges) {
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
    return { format: blockFormat, node: { ...node, edges: [] },
      ...(role.id === node.role && role.label.trim() && !Object.hasOwn(roles, role.id) ? { customRole: role } : {}) };
  }

  const api = { format, blockFormat, kinds, roles, severity, disposition, materials, fieldTypes, maxNodes, maxItems, maxLinks, maxFields, maxTests, maxTestSteps, maxFieldValue,
    text, id, safeUrl, normalizeNode, normalizeTest, rolesFor, read, readBlock, newNode, fresh, key, isQuestion, transition, walk, validate };
  if (typeof module !== 'undefined') module.exports = api;
  else globalThis.Model = api;
}());
