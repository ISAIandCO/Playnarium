(function () {
  'use strict';
  const M = typeof module !== 'undefined' ? require('./model.js') : globalThis.Model;
  const format = 'playnarium-session@1';
  const maxStages = 1000;
  const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) ? value : '';
  const now = () => new Date().toISOString();

  function stage(node) {
    return { node, answers: [], checks: [], fields: {}, note: '', enteredAt: now(), finishedAt: '' };
  }

  function start(playbook, fingerprint) {
    return { format, fingerprint, incident: '', analyst: '', severity: '', startedAt: now(), stages: [stage(playbook.start)] };
  }

  const fieldValue = (values, id) => values && Object.hasOwn(values, id) ? values[id] : '';

  function validField(field, value) {
    if (typeof value !== 'string' || value.length > M.maxFieldValue) return false;
    if (!value.trim()) return !field.required;
    if (field.type === 'select') return field.choices.includes(value);
    if (field.type === 'number') return /^-?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value) && Number.isFinite(Number(value));
    if (field.type === 'date') {
      const parsed = new Date(value + 'T00:00:00Z');
      return /^\d{4}-\d{2}-\d{2}$/.test(value) && Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === value;
    }
    return true;
  }

  function fieldIssue(node, values) {
    const field = node.fields.find(item => !validField(item, fieldValue(values, item.id)));
    return field ? 'Заполните поле «' + field.label + '» корректным значением.' : '';
  }

  function completion(node, value) {
    const fieldError = fieldIssue(node, value.fields);
    if (fieldError || node.type === 'end') return fieldError;
    if (node.type === 'checklist' && node.items.some(item => item.required && !value.checks.includes(item.id))) {
      return 'Отметьте обязательные проверки.';
    }
    if (M.isQuestion(node) && !value.answers.length) return 'Выберите ответ.';
    if (!M.transition(node, value.answers)?.target) return 'Для выбранного ответа отсутствует переход.';
    return '';
  }

  const taskDone = task => Boolean(task.stages.at(-1).finishedAt);
  const completedTasks = session => new Set((session.tasks || []).filter(taskDone).map(task => task.root));
  const route = (session, root) => root ? session.tasks?.find(task => task.root === root)?.stages : session.stages;

  function taskStarts(playbook, stages) {
    const nodes = new Map(playbook.nodes.map(node => [node.id, node]));
    return new Set(stages.filter(step => step.finishedAt).flatMap(step => M.launches(nodes.get(step.node)).map(edge => edge.target)));
  }

  function syncTasks(session, playbook) {
    const active = taskStarts(playbook, session.stages);
    if (!active.size) {
      delete session.tasks;
      return;
    }
    const previous = new Map((session.tasks || []).map(task => [task.root, task]));
    session.tasks = [...active].map(root => previous.get(root) || { root, stages: [stage(root)] });
  }

  function advance(session, playbook, root = '') {
    const stages = route(session, root);
    if (!stages) throw new Error('Параллельная задача ещё не запущена.');
    const current = stages.at(-1);
    const node = playbook.nodes.find(item => item.id === current.node);
    const error = completion(node, current);
    if (error) throw new Error(error);
    if (node.type === 'wait' && !M.waitsSatisfied(node, completedTasks(session))) {
      throw new Error('Дождитесь завершения нужных параллельных задач.');
    }
    if (node.type === 'end') {
      current.finishedAt ||= now();
      return;
    }
    const tasks = session.tasks || [];
    const launches = new Set(M.launches(node).map(edge => edge.target));
    const newTasks = [...launches].filter(id => !tasks.some(task => task.root === id)).length;
    const visits = tasks.reduce((count, task) => count + task.stages.length, session.stages.length);
    if (visits + 1 + newTasks > maxStages) throw new Error('Достигнут предел в 1000 посещений. Сохраните результаты для передачи в SOC.');
    current.finishedAt = now();
    stages.push(stage(M.transition(node, current.answers).target));
    if (!root && M.launches(node).length) syncTasks(session, playbook);
  }

  function back(session, index, playbook, root = '') {
    const stages = route(session, root);
    if (!stages || (root && stages.at(-1).finishedAt) || !Number.isInteger(index) || index < 0 || index >= stages.length - 1) return;
    stages.splice(index + 1);
    stages.at(-1).finishedAt = '';
    if (!root && session.tasks) syncTasks(session, playbook);
  }

  function restoreRoute(raw, nodes, expected) {
    if (!Array.isArray(raw) || !raw.length || raw.length > maxStages) {
      throw new Error('Повреждена история прохождения.');
    }
    return raw.map((saved, index) => {
      const node = nodes.get(expected);
      if (!node || saved?.node !== expected || !date(saved.enteredAt)) throw new Error('История переходов не соответствует сценарию.');
      const known = new Set(node.items.map(item => item.id));
      const clean = value => {
        if (!Array.isArray(value) || value.length > known.size || value.some(id => !known.has(id)) || new Set(value).size !== value.length) {
          throw new Error('В истории есть неизвестный или повторяющийся ответ.');
        }
        return [...value];
      };
      const answers = clean(saved.answers);
      const checks = clean(saved.checks);
      if ((!M.isQuestion(node) && answers.length) || (node.type === 'single' && answers.length > 1) || (node.type !== 'checklist' && checks.length)) {
        throw new Error('Ответы не соответствуют типу этапа.');
      }
      const savedFields = saved.fields ?? {};
      const fieldsById = new Map(node.fields.map(field => [field.id, field]));
      if (!savedFields || typeof savedFields !== 'object' || Array.isArray(savedFields)
        || Object.entries(savedFields).some(([id, value]) => !fieldsById.has(id) || typeof value !== 'string' || value.length > M.maxFieldValue)) {
        throw new Error('В истории содержатся неизвестные поля или недопустимые значения.');
      }
      const stage = { node: node.id, answers, checks, fields: { ...savedFields },
        note: M.text(saved.note), enteredAt: saved.enteredAt, finishedAt: date(saved.finishedAt) };
      if (index < raw.length - 1) {
        if (!stage.finishedAt || completion(node, stage) || node.type === 'end') throw new Error('В истории есть незавершённый этап.');
        expected = M.transition(node, answers).target;
      } else if (node.type !== 'end' || fieldIssue(node, stage.fields)) {
        stage.finishedAt = '';
      }
      return stage;
    });
  }

  function restore(raw, playbook, fingerprint) {
    if (raw?.format !== format || raw.fingerprint !== fingerprint) throw new Error('Файл состояния относится к другой редакции плейбука.');
    if (!date(raw.startedAt)) throw new Error('Повреждена история прохождения.');
    const nodes = new Map(playbook.nodes.map(node => [node.id, node]));
    const stages = restoreRoute(raw.stages, nodes, playbook.start);
    const launched = taskStarts(playbook, stages);
    const savedTasks = raw.tasks ?? [];
    if (!Array.isArray(savedTasks) || savedTasks.length !== launched.size
      || new Set(savedTasks.map(task => task?.root)).size !== launched.size
      || savedTasks.some(task => !launched.has(task?.root))) {
      throw new Error('Список параллельных задач не соответствует основному маршруту.');
    }
    if (savedTasks.reduce((count, task) => count + (task.stages?.length || 0), stages.length) > maxStages) {
      throw new Error('Суммарная история потоков превышает предел в 1000 посещений.');
    }
    const tasks = savedTasks.map(task => ({ root: task.root, stages: restoreRoute(task.stages, nodes, task.root) }));
    const completed = completedTasks({ tasks });
    if (stages.some(step => step.finishedAt && nodes.get(step.node).type === 'wait' && !M.waitsSatisfied(nodes.get(step.node), completed))) {
      throw new Error('В истории основной поток продолжен без завершения необходимых параллельных задач.');
    }
    return { format, fingerprint, incident: M.text(raw.incident, 300), analyst: M.text(raw.analyst, 300),
      severity: typeof raw.severity === 'string' && Object.hasOwn(M.severity, raw.severity) ? raw.severity : '', startedAt: raw.startedAt, stages,
      ...(tasks.length ? { tasks } : {}) };
  }

  function report(session, playbook, attackVersion) {
    const nodes = new Map(playbook.nodes.map(node => [node.id, node]));
    const roles = M.rolesFor(playbook);
    const stepsFor = stages => stages.map(step => {
      const node = nodes.get(step.node);
      return {
        id: node.id, title: node.title, role: roles[node.role], waypoint: node.waypoint,
        enteredAt: step.enteredAt, finishedAt: step.finishedAt,
        answers: node.items.filter(item => step.answers.includes(item.id)).map(item => item.label),
        checklist: node.type === 'checklist' ? node.items.map(item => ({ label: item.label, checked: step.checks.includes(item.id) })) : [],
        ...(node.fields.length ? { fields: node.fields.map(field => ({ id: field.id, label: field.label, type: field.type, value: fieldValue(step.fields, field.id) })) } : {}),
        note: step.note, attack: node.attack
      };
    });
    const outcomeFor = stages => {
      const step = stages.at(-1);
      const last = nodes.get(step.node);
      return last.type === 'end' ? { title: last.title, disposition: M.disposition[last.outcome], severity: M.severity[last.severity], recorded: Boolean(step.finishedAt) } : null;
    };
    const tasks = (session.tasks || []).map(task => ({
      root: task.root, title: nodes.get(task.root).title, completed: taskDone(task), outcome: outcomeFor(task.stages), steps: stepsFor(task.stages)
    }));
    return { format: 'playnarium-report@1', playbook: playbook.title, fingerprint: session.fingerprint, incident: session.incident,
      analyst: session.analyst, severity: M.severity[session.severity] || '', startedAt: session.startedAt, exportedAt: now(),
      attackVersion, attack: playbook.attack, outcome: outcomeFor(session.stages), steps: stepsFor(session.stages), ...(tasks.length ? { tasks } : {}) };
  }

  const api = { start, fieldValue, fieldIssue, completion, advance, back, restore, report, route, taskStarts, taskDone, completedTasks };
  if (typeof module !== 'undefined') module.exports = api;
  else globalThis.Session = api;
}());
