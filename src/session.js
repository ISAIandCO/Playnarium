(function () {
  'use strict';
  const M = typeof module !== 'undefined' ? require('./model.js') : globalThis.Model;
  const format = 'playnarium-session@1';
  const maxStages = 1000;
  const date = value => typeof value === 'string' && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) ? value : '';
  const now = () => new Date().toISOString();

  function stage(node) {
    return { node, answers: [], checks: [], note: '', enteredAt: now(), finishedAt: '' };
  }

  function start(playbook, fingerprint) {
    return { format, fingerprint, incident: '', analyst: '', severity: '', startedAt: now(), stages: [stage(playbook.start)] };
  }

  function completion(node, value) {
    if (node.type === 'end') return '';
    if (node.type === 'checklist' && node.items.some(item => item.required && !value.checks.includes(item.id))) {
      return 'Отметьте обязательные проверки.';
    }
    if (M.isQuestion(node) && !value.answers.length) return 'Выберите ответ.';
    if (!M.transition(node, value.answers)?.target) return 'Для выбранного ответа отсутствует переход.';
    return '';
  }

  function advance(session, playbook) {
    const current = session.stages.at(-1);
    const node = playbook.nodes.find(item => item.id === current.node);
    const error = completion(node, current);
    if (error) throw new Error(error);
    if (node.type === 'end') {
      current.finishedAt ||= now();
      return;
    }
    if (session.stages.length >= maxStages) throw new Error('Достигнут предел в 1000 посещений. Сохраните результаты для передачи в SOC.');
    current.finishedAt = now();
    session.stages.push(stage(M.transition(node, current.answers).target));
  }

  function back(session, index) {
    if (!Number.isInteger(index) || index < 0 || index >= session.stages.length - 1) return;
    session.stages.splice(index + 1);
    session.stages.at(-1).finishedAt = '';
  }

  function restore(raw, playbook, fingerprint) {
    if (raw?.format !== format || raw.fingerprint !== fingerprint) throw new Error('Файл состояния относится к другой редакции плейбука.');
    if (!Array.isArray(raw.stages) || !raw.stages.length || raw.stages.length > maxStages || !date(raw.startedAt)) {
      throw new Error('Повреждена история прохождения.');
    }
    const nodes = new Map(playbook.nodes.map(node => [node.id, node]));
    let expected = playbook.start;
    const stages = raw.stages.map((saved, index) => {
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
      const stage = { node: node.id, answers, checks, note: M.text(saved.note), enteredAt: saved.enteredAt, finishedAt: date(saved.finishedAt) };
      if (index < raw.stages.length - 1) {
        if (!stage.finishedAt || completion(node, stage) || node.type === 'end') throw new Error('В истории есть незавершённый этап.');
        expected = M.transition(node, answers).target;
      } else if (node.type !== 'end') {
        stage.finishedAt = '';
      }
      return stage;
    });
    return { format, fingerprint, incident: M.text(raw.incident, 300), analyst: M.text(raw.analyst, 300),
      severity: typeof raw.severity === 'string' && Object.hasOwn(M.severity, raw.severity) ? raw.severity : '', startedAt: raw.startedAt, stages };
  }

  function report(session, playbook, attackVersion) {
    const nodes = new Map(playbook.nodes.map(node => [node.id, node]));
    const steps = session.stages.map(step => {
      const node = nodes.get(step.node);
      return {
        id: node.id, title: node.title, role: M.roles[node.role], waypoint: node.waypoint,
        enteredAt: step.enteredAt, finishedAt: step.finishedAt,
        answers: node.items.filter(item => step.answers.includes(item.id)).map(item => item.label),
        checklist: node.type === 'checklist' ? node.items.map(item => ({ label: item.label, checked: step.checks.includes(item.id) })) : [],
        note: step.note, attack: node.attack
      };
    });
    const last = nodes.get(session.stages.at(-1).node);
    const outcome = last.type === 'end' ? { title: last.title, disposition: M.disposition[last.outcome], severity: M.severity[last.severity], recorded: Boolean(session.stages.at(-1).finishedAt) } : null;
    return { format: 'playnarium-report@1', playbook: playbook.title, fingerprint: session.fingerprint, incident: session.incident,
      analyst: session.analyst, severity: M.severity[session.severity] || '', startedAt: session.startedAt, exportedAt: now(), attackVersion, attack: playbook.attack, outcome, steps };
  }

  const api = { start, completion, advance, back, restore, report };
  if (typeof module !== 'undefined') module.exports = api;
  else globalThis.Session = api;
}());
