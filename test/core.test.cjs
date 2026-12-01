'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { gunzipSync } = require('node:zlib');
const path = require('node:path');
const Model = require('../src/model.js');
const Attack = require('../src/attack.js');
const Defense = require('../src/defense.js');
const Session = require('../src/session.js');
const Export = require('../src/export.js');
const History = require('../src/history.js');
const Cases = require('../src/test-cases.js');
const Templates = require('../data/templates.js');
const catalog = Attack.normalize(JSON.parse(gunzipSync(fs.readFileSync(path.join(__dirname, '../data/enterprise-attack.json.gz')))));
const d3fend = JSON.parse(gunzipSync(fs.readFileSync(path.join(__dirname, '../data/d3fend.json.gz'))));

function graph() {
  const p = Model.fresh('Проверка');
  const question = Model.newNode('multiple', 'Проверить признаки');
  const normal = Model.newNode('end', 'Завершение');
  const exception = Model.newNode('end', 'Эскалация');
  p.start = question.id;
  question.instructions = 'Выберите признаки';
  normal.instructions = 'Обычное завершение';
  exception.instructions = 'Передать L2';
  question.items = [{ id: 'one', label: 'Признак 1' }, { id: 'two', label: 'Признак 2' }];
  question.edges = [{ target: normal.id, fallback: true }, { target: exception.id, when: ['one', 'two'] }];
  p.nodes.push(question, normal, exception);
  return Model.read(p);
}

test('официальная база и все 15 шаблонов корректны', () => {
  assert.match(catalog.version, /^\d+\.\d+$/);
  assert.ok(catalog.entries.length > 800);
  assert.equal(Templates.list.length, 15);
  assert.ok(Attack.search(catalog, 'PowerShell').some(item => item.id === 'T1059.001'));
  assert.ok(catalog.entries.some(item => item.status === 'revoked' && item.replacedBy));
  assert.ok(catalog.entries.some(item => item.status === 'deprecated'));
  for (const template of Templates.list) {
    const p = Templates.open(template.id);
    assert.deepEqual(Model.validate(p, catalog), [], template.title);
    assert.ok(p.sources.length >= 5, template.title);
    assert.equal(p.nodes.filter(node => node.type === 'end').length, 3, template.title);
  }
});

test('точное сочетание ответов, ветка «Иначе» и независимость от порядка выбора', () => {
  const p = graph();
  const [question, normal, exception] = p.nodes;
  assert.deepEqual(Model.validate(p, catalog), []);
  assert.equal(Model.transition(question, []), undefined);
  assert.equal(Model.transition(question, ['one']).target, normal.id);
  assert.equal(Model.transition(question, ['two', 'one']).target, exception.id);
  question.edges.shift();
  assert.ok(Model.validate(p).some(item => item.message.includes('Нет перехода для отдельных ответов')));
});

test('недостижимость, отсутствующие переходы, тупики и циклы', () => {
  const p = graph();
  const [question, normal] = p.nodes;
  question.edges[0].target = question.id;
  assert.ok(Model.validate(p).some(item => item.message.includes('Обнаружен цикл')));
  question.edges[0].loopReason = 'Повтор после запроса данных.';
  assert.equal(Model.validate(p).some(item => item.message.includes('Обнаружен цикл')), false);
  assert.ok(Model.validate(p).some(item => item.node === normal.id && item.message.includes('недостижим')));
  question.edges[1].target = 'missing';
  const problems = Model.validate(p);
  assert.ok(problems.some(item => item.message.includes('удалён')));
  assert.ok(problems.some(item => item.message.includes('нет пути')));
});

test('переходы и состояние возвращаются только для той же редакции', () => {
  const p = graph();
  const state = Session.start(p, 'version-hash');
  assert.throws(() => Session.advance(state, p), /Выберите ответ/);
  state.stages[0].answers = ['one', 'two'];
  Session.advance(state, p);
  const digest = JSON.parse(JSON.stringify(state));
  assert.deepEqual(Session.restore(digest, p, 'version-hash'), digest);
  assert.throws(() => Session.restore(digest, p, 'new-hash'), /другой редакции/);
  assert.throws(() => Session.restore({ ...digest, stages: [{ ...digest.stages[0], answers: ['incorrect'] }, digest.stages[1]] }, p, 'version-hash'), /неизвестный/);
  Session.back(state, 0);
  assert.deepEqual(state.stages[0].answers, ['one', 'two']);
  assert.equal(state.stages[0].finishedAt, '');
  state.stages[0].answers = ['one'];
  Session.advance(state, p);
  Session.advance(state, p);
  assert.equal(Session.report(state, p, '20.1').outcome.recorded, true);
});

test('редактируемый HTML сохраняет исходный граф и экранирует текст', async () => {
  const p = graph();
  const payload = '</script><img src=https://example.org onerror=alert(1)>';
  p.title = payload;
  p.nodes[0].instructions = payload;
  p.nodes[0].x = 229;
  p.attack = ['T1059.001'];
  const html = await Export.make(p, catalog, { css: '', script: '' });
  assert.equal(html.includes(payload), false);
  assert.deepEqual(Export.importProject(html), p);
  assert.throws(() => Export.importProject('<html></html>'), /отсутствуют данные/);
  assert.equal(Model.safeUrl('javascript:alert(1)'), '');
  assert.equal(Model.safeUrl('https://user:pass@example.org'), '');
});

test('импорт STIX сохраняет отзыв, замену и только действующие защитные меры', () => {
  const reference = id => [{ source_name: 'mitre-attack', external_id: id }];
  const stix = {
    type: 'bundle',
    objects: [
      { type: 'x-mitre-collection', name: 'Enterprise ATT&CK', spec_version: '2.1', x_mitre_version: '21.0' },
      { type: 'x-mitre-tactic', id: 'TA', name: 'Execution', x_mitre_shortname: 'execution', external_references: reference('TA0002') },
      { type: 'attack-pattern', id: 'A', name: 'PowerShell', external_references: reference('T1059.001'), revoked: true },
      { type: 'attack-pattern', id: 'B', name: 'Other shell', external_references: reference('T1059.002'), kill_chain_phases: [{ kill_chain_name: 'mitre-attack', phase_name: 'execution' }] },
      { type: 'course-of-action', id: 'C', name: 'Measure', external_references: reference('M1042') },
      { type: 'course-of-action', id: 'D', name: 'Deprecated measure', external_references: reference('M1044'), x_mitre_deprecated: true },
      { type: 'relationship', relationship_type: 'revoked-by', source_ref: 'A', target_ref: 'B' },
      { type: 'relationship', relationship_type: 'mitigates', source_ref: 'C', target_ref: 'A' },
      { type: 'relationship', relationship_type: 'mitigates', source_ref: 'C', target_ref: 'B' },
      { type: 'relationship', relationship_type: 'mitigates', source_ref: 'D', target_ref: 'B' }
    ]
  };
  const next = Attack.fromStix(stix);
  assert.equal(next.version, '21.0');
  assert.equal(next.entries.find(entry => entry.id === 'T1059.001').replacedBy, 'T1059.002');
  assert.deepEqual(Attack.search(next, 'T1059.002')[0].tactics, ['TA0002']);
  assert.equal(Attack.search(next, 'T1059.001').length, 0);
  assert.equal(Attack.search(next, 'T1059.001', '', true).length, 1);
  assert.deepEqual(next.mitigations.map(item => item.id), ['M1042']);
  assert.deepEqual(Attack.search(next, 'T1059.002')[0].mitigations, ['M1042']);
  assert.deepEqual(Attack.search(next, 'T1059.001', '', true)[0].mitigations, []);
});

test('меры фильтруются по действующей технике, весь справочник доступен отдельно', () => {
  const recommendations = Defense.candidates(catalog, d3fend, ['T1110.001']);
  assert.ok(recommendations.some(item => item.id === 'M1032' && item.kind === 'ATT&CK Mitigations'));
  assert.ok(recommendations.some(item => item.id === 'D3-MFA' && item.kind === 'D3FEND'));
  assert.deepEqual(Defense.candidates(catalog, d3fend, ['TA0002']), []);
  assert.ok(Defense.candidates(catalog, d3fend).length > recommendations.length);
});

test('история объединяет ввод и отменяет структурное изменение целиком', () => {
  const p = graph();
  const before = structuredClone(p);
  const history = History.create(p);
  const field = {};
  p.title = 'Провер';
  history.record(p, field);
  p.title = 'Проверка условий';
  history.record(p, field);
  history.endGroup();
  const deleted = p.nodes.pop();
  p.nodes[0].edges = p.nodes[0].edges.filter(edge => edge.target !== deleted.id);
  history.record(p);
  const restored = history.undo();
  assert.equal(restored.title, 'Проверка условий');
  assert.deepEqual(restored.nodes, before.nodes);
  assert.deepEqual(history.undo(), before);
  assert.equal(history.redo().title, 'Проверка условий');
  history.record({ ...before, title: 'Другая версия' });
  assert.equal(history.canRedo, false);
});

test('тесты маршрута сравнивают итог и показывают покрытие ветвей', () => {
  const p = graph();
  const [node, normal, exception] = p.nodes;
  const first = { id: 'unexpected', name: 'Эскалация', expected: exception.id, answers: [{ node: node.id, selected: ['one', 'two'] }] };
  const second = { id: 'fallback', name: 'Завершение', expected: normal.id, answers: [{ node: node.id, selected: ['one'] }] };
  p.tests.push(first, second);
  const result = Cases.suite(p);
  assert.deepEqual(result.results.map(item => item.passed), [true, true]);
  assert.equal(result.covered, 2);
  assert.equal(result.total, 2);
  node.edges[1].target = normal.id;
  assert.equal(Cases.suite(p).results[0].passed, false);
  assert.equal(Cases.run(p, { answers: [] }).kind, 'pending');
  assert.match(Cases.run(p, { answers: [{ node: node.id, selected: ['removed'] }] }).message, /не соответствует/);
});

test('поля проверяются, сохраняются в сессии и переносятся в отчёт с ролью', () => {
  const p = graph();
  const node = p.nodes[0];
  p.customRoles.push({ id: 'forensics', label: 'Дежурный криминалист' });
  node.role = 'forensics';
  node.fields.push({ id: 'count', label: 'Число событий', type: 'number', required: true, choices: [] });
  node.fields.push({ id: 'day', label: 'Дата', type: 'date', required: true, choices: [] });
  const session = Session.start(p, 'fields-sha');
  session.stages[0].answers = ['one'];
  assert.throws(() => Session.advance(session, p), /Число событий/);
  session.stages[0].fields = { count: '1e2', day: '2026-02-31' };
  assert.throws(() => Session.advance(session, p), /Дата/);
  session.stages[0].fields.day = '2026-03-01';
  Session.advance(session, p);
  const restored = Session.restore(JSON.parse(JSON.stringify(session)), p, 'fields-sha');
  assert.deepEqual(restored, session);
  const report = Session.report(restored, p, '20.1');
  assert.equal(report.steps[0].role, 'Дежурный криминалист');
  assert.deepEqual(report.steps[0].fields.map(item => item.value), ['1e2', '2026-03-01']);
  const legacy = JSON.parse(JSON.stringify(Session.start(graph(), 'legacy')));
  delete legacy.stages[0].fields;
  const legacyGraph = graph();
  legacy.stages[0].node = legacyGraph.start;
  assert.deepEqual(Session.restore(legacy, legacyGraph, 'legacy').stages[0].fields, {});
});

test('описания тестов сохраняются в HTML, а идентификатор сценария остаётся прежним', async () => {
  const p = graph();
  const assets = { css: '', script: '' };
  const data = html => JSON.parse(html.match(/id="playnarium-data">([^<]+)<\/script>/)[1]);
  const legacy = JSON.parse(JSON.stringify(p));
  delete legacy.customRoles;
  delete legacy.tests;
  legacy.nodes.forEach(node => { delete node.fields; });
  const identity = { ...legacy, nodes: legacy.nodes.map(({ x, y, ...node }) => node) };
  const expected = Buffer.from(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(identity)))).toString('hex');
  assert.equal(data(await Export.make(legacy, catalog, assets)).fingerprint, expected);
  p.tests.push({ id: 'test1', name: 'Проверка', expected: p.nodes[1].id, answers: [] });
  const html = await Export.make(p, catalog, assets);
  assert.equal(data(html).fingerprint, expected);
  assert.deepEqual(Export.importProject(html), p);
});

test('пять одиночных переходов в один блок покрывают все 31 сочетание', () => {
  const p = graph();
  const [question, finish, alternate] = p.nodes;
  p.nodes.pop();
  question.items = Array.from({ length: 5 }, (_, i) => ({ id: 'item' + i, label: 'Ответ ' + (i + 1) }));
  question.edges = question.items.map(({ id }) => ({ target: finish.id, when: [id], fallback: false, loopReason: '' }));
  const ids = question.items.map(item => item.id);
  assert.deepEqual(Model.validate(p), []);
  for (let mask = 1; mask < 32; mask++) {
    const answers = ids.filter((_, i) => mask & (1 << i));
    const matched = Model.matchingTransitions(question, answers);
    assert.equal(matched.length, answers.length);
    assert.ok(matched.every(edge => edge.target === finish.id));
  }

  const state = Session.start(p, 'combined');
  state.stages[0].answers = ids;
  Session.advance(state, p);
  assert.equal(state.stages[1].node, finish.id);
  assert.deepEqual(Session.restore(state, p, 'combined'), state);
  p.tests.push({ id: 'combined', name: 'Проверка пяти ответов', expected: finish.id, answers: [{ node: question.id, selected: ids }] });
  const suite = Cases.suite(p);
  assert.equal(suite.results[0].passed, true);
  assert.equal(suite.covered, 5);

  p.nodes.push(alternate);
  question.edges[4].target = alternate.id;
  assert.equal(Model.transition(question, [ids[0], ids[4]]), undefined);
  assert.ok(Model.validate(p).some(issue => issue.section === 'edges' && issue.message.includes('без маршрута (15).')));
  const explicit = { target: alternate.id, when: [ids[0], ids[1]], fallback: false, loopReason: '' };
  question.edges.push(explicit);
  assert.deepEqual(Model.matchingTransitions(question, [ids[1], ids[0]]), [explicit]);
  const fallback = { target: alternate.id, when: [], fallback: true, loopReason: '' };
  question.edges.push(fallback);
  assert.deepEqual(Model.matchingTransitions(question, [ids[2], ids[0]]), [fallback]);
  assert.deepEqual(Model.matchingTransitions(question, [ids[1], ids[0]]), [explicit]);
  assert.deepEqual(Model.validate(p), []);
});

test('проверка называет ответ без условия, даже если число стрелок совпадает', () => {
  const p = graph();
  const [question, finish, alternate] = p.nodes;
  question.type = 'single';
  question.edges = [finish, alternate].map(node => ({ target: node.id, when: ['one'], fallback: false, loopReason: '' }));
  const problems = Model.validate(p).filter(issue => issue.section === 'edges');
  assert.ok(problems.some(issue => issue.message.includes('одинаковое условие')));
  assert.ok(problems.some(issue => issue.message.includes('«Признак 2»')));
});

test('смещение стрелки входит в схему и не меняет идентификатор прохождения', async () => {
  const p = graph();
  const assets = { css: '', script: '' };
  const fingerprint = html => html.match(/"fingerprint":"([0-9a-f]+)"/)[1];
  const automatic = await Export.make(p, catalog, assets);
  p.nodes[0].edges[1].routeOffset = { x: -40, y: 63 };
  const adjusted = await Export.make(p, catalog, assets);
  assert.equal(fingerprint(adjusted), fingerprint(automatic));
  assert.deepEqual(Export.importProject(adjusted), p);
  assert.deepEqual(Model.routeOffset({ x: -21000, y: 4.8 }), { x: -12000, y: 5 });
  assert.equal(Model.routeOffset({ x: Infinity, y: 0 }), undefined);
});

test('аналитик подтверждает внешние задачи только в связанных блоках ожидания', () => {
  const p = Model.fresh('Параллельные задачи');
  const start = Model.newNode('action', 'Отправить запросы');
  const review = Model.newNode('action', 'Триаж');
  const firstGate = Model.newNode('wait', 'Дождаться журналов');
  const gate = Model.newNode('wait', 'Дождаться всех работ');
  const end = Model.newNode('end', 'Закрыть инцидент');
  const collect = Model.newNode('task', 'Собрать данные');
  const network = Model.newNode('task', 'Сетевая мера');
  const edge = (target, kind) => ({ target: target.id, when: [], ...(kind ? { kind } : {}) });
  p.start = start.id;
  p.nodes = [start, review, firstGate, gate, end, collect, network];
  p.nodes.forEach(node => { node.instructions = 'Укажите результат.'; });
  start.edges = [edge(collect, 'parallel'), edge(review)];
  review.edges = [edge(firstGate), edge(network, 'parallel')];
  firstGate.waitFor = [collect.id];
  firstGate.edges = [edge(gate)];
  gate.waitFor = [collect.id, network.id];
  gate.edges = [edge(end)];
  assert.deepEqual(Model.validate(p), []);
  const session = Session.start(p, 'parallel');
  Session.advance(session, p);
  assert.equal(session.stages.at(-1).node, review.id);
  assert.deepEqual([...Session.taskStatus(p, session.stages).launched], [collect.id]);
  assert.throws(() => Session.confirmTask(session, p, collect.id, true), /нельзя изменить/);
  Session.advance(session, p);
  assert.equal(session.stages.at(-1).node, firstGate.id);
  assert.throws(() => Session.confirmTask(session, p, network.id, true), /нельзя изменить/);
  assert.throws(() => Session.advance(session, p), /Подтвердите/);
  Session.confirmTask(session, p, collect.id, true);
  Session.advance(session, p);
  assert.equal(session.stages.at(-1).node, gate.id);
  assert.throws(() => Session.advance(session, p), /Подтвердите/);
  assert.deepEqual(Session.restore(JSON.parse(JSON.stringify(session)), p, 'parallel'), session);
  gate.waitMode = 'any';
  assert.doesNotThrow(() => Session.advance(structuredClone(session), p));
  gate.waitMode = 'all';
  Session.confirmTask(session, p, network.id, true);
  Session.advance(session, p);
  assert.equal(session.stages.at(-1).node, end.id);
  const tampered = structuredClone(session);
  delete tampered.stages[3].confirmedTasks;
  assert.throws(() => Session.restore(tampered, p, 'parallel'), /без подтверждения/);
  const report = Session.report(session, p, '20.1');
  assert.deepEqual(report.steps[2].confirmedTasks, [{ id: collect.id, title: collect.title }]);
  assert.ok(report.tasks.every(task => task.completed));
  Session.back(session, 2);
  assert.deepEqual([...Session.taskStatus(p, session.stages).confirmed], [collect.id]);
  Session.confirmTask(session, p, collect.id, false);
  assert.throws(() => Session.advance(session, p), /Подтвердите/);
});

test('условие ожидания должно учитывать альтернативные маршруты запуска', () => {
  const p = Model.fresh('Ветки запуска');
  const start = Model.newNode('single', 'Выбрать ветку');
  const first = Model.newNode('action', 'Запустить первую');
  const second = Model.newNode('action', 'Запустить вторую');
  const gate = Model.newNode('wait', 'Ожидание');
  const a = Model.newNode('end', 'Задача A');
  const b = Model.newNode('end', 'Задача B');
  const end = Model.newNode('end', 'Итог');
  p.start = start.id;
  p.nodes = [start, first, second, gate, a, b, end];
  p.nodes.forEach(node => { node.instructions = 'Зафиксируйте результат.'; });
  start.items = [{ id: 'first', label: 'Первая' }, { id: 'second', label: 'Вторая' }];
  start.edges = [{ target: first.id, when: ['first'] }, { target: second.id, when: ['second'] }];
  first.edges = [{ target: a.id, kind: 'parallel' }, { target: gate.id }];
  second.edges = [{ target: b.id, kind: 'parallel' }, { target: gate.id }];
  gate.edges = [{ target: end.id }];
  gate.waitFor = [a.id, b.id];
  assert.ok(Model.validate(p).some(issue => issue.node === gate.id && issue.message.includes('без запуска')));
  gate.waitMode = 'any';
  assert.deepEqual(Model.validate(p), []);
  const session = Session.start(p, 'alternative');
  session.stages[0].answers = ['first'];
  Session.advance(session, p);
  Session.advance(session, p);
  assert.throws(() => Session.confirmTask(session, p, b.id, true), /нельзя изменить/);
  Session.confirmTask(session, p, a.id, true);
  Session.advance(session, p);
  assert.deepEqual(Session.restore(session, p, 'alternative'), session);
  second.edges.shift();
  gate.waitFor = [a.id];
  assert.ok(Model.validate(p).some(issue => issue.node === gate.id && issue.message.includes('без запуска')));
  first.edges[0].target = end.id;
  assert.ok(Model.validate(p).some(issue => issue.message.includes('общий блок')));
});
