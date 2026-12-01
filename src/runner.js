(function () {
  'use strict';
  const { el, button, field, link, download, json, pick, attackEntry, mitreLanguage, mitreText, severityBadge, severityField } = UI;
  const root = document.querySelector('#run-root');
  const payload = JSON.parse(document.querySelector('#playnarium-data').textContent);
  const p = Model.read(payload.playbook);
  const roles = Model.rolesFor(p);
  const nodes = new Map(p.nodes.map(node => [node.id, node]));
  const entries = new Map(payload.catalog.entries.map(entry => [entry.id, entry]));
  const defenses = new Map((payload.catalog.defenses || []).map(entry => [entry.url, entry]));
  const key = 'playnarium-run:' + payload.fingerprint;
  const taskRoots = Model.taskLaunchers(p);
  let session = Session.start(p, payload.fingerprint);
  let activeTask = '';
  let autosave = false;
  let message = '';
  let error = '';
  const fileStem = p.title.replace(/[\\/:*?"<>|\x00-\x1f]/g, '').trim().replace(/[. ]+$/, '').slice(0, 100) || 'playbook';

  try {
    const previous = localStorage.getItem(key);
    if (previous) {
      session = Session.restore(JSON.parse(previous), p, payload.fingerprint);
      autosave = true;
      message = 'Восстановлено состояние из этого браузера.';
    }
  } catch {
    message = 'История в браузере недоступна. Можно открыть отдельный файл состояния.';
  }

  function persist() {
    if (!autosave) return;
    try { localStorage.setItem(key, JSON.stringify(session)); }
    catch {
      autosave = false;
      error = 'Браузер недоступен для автосохранения. Используйте «Сохранить состояние».';
    }
  }

  function saveReport(kind) {
    const report = Session.report(session, p, payload.catalog.version);
    if (kind === 'json') return json(fileStem + '.report.json', report);
    const lines = [p.title, 'Инцидент: ' + (report.incident || '—'), 'Аналитик: ' + (report.analyst || '—'), 'Оценка аналитика: ' + (report.severity || '—'),
      'Начало (UTC): ' + report.startedAt, 'ATT&CK: ' + report.attackVersion, 'Привязки сценария: ' + (report.attack.join(', ') || '—'), ''];
    if (report.outcome) lines.push('Итог: ' + report.outcome.title, report.outcome.disposition + ' · ' + report.outcome.severity + (report.outcome.recorded ? '' : ' · ещё не зафиксирован'), '');
    const appendSteps = steps => steps.forEach((step, i) => {
      lines.push((i + 1) + '. ' + step.title + ' · ' + step.role, step.enteredAt + ' → ' + (step.finishedAt || 'в работе'));
      if (step.answers.length) lines.push('Ответы: ' + step.answers.join('; '));
      if (step.waypoint && step.finishedAt) lines.push('Промежуточный результат: ' + step.waypoint);
      if (step.attack.length) lines.push('ATT&CK: ' + step.attack.join(', '));
      step.checklist.forEach(item => lines.push((item.checked ? '[x] ' : '[ ] ') + item.label));
      step.fields?.forEach(item => lines.push(item.label + ': ' + (item.value || '—')));
      if (step.note) lines.push('Наблюдения: ' + step.note);
      lines.push('');
    });
    appendSteps(report.steps);
    for (const task of report.tasks || []) {
      lines.push('Параллельная задача: ' + task.title, task.completed ? 'Завершена' : 'В работе', '');
      appendSteps(task.steps);
    }
    download(fileStem + '.report.txt', lines.join('\n'), 'text/plain;charset=utf-8');
  }

  async function load() {
    try {
      const content = await pick('.json,application/json', 24 * 1024 * 1024);
      if (content === null) return;
      const restored = Session.restore(JSON.parse(content), p, payload.fingerprint);
      session = restored;
      activeTask = '';
      message = 'Состояние загружено.';
      error = '';
      persist();
    } catch (reason) {
      error = reason.message;
    }
    render();
  }

  function changeStage(index) {
    const stages = Session.route(session, activeTask);
    const remaining = !activeTask && session.tasks?.length ? Session.taskStarts(p, stages.slice(0, index)) : null;
    const removesTasks = remaining && session.tasks.some(task => !remaining.has(task.root));
    const removesNotes = stages.slice(index + 1).some(step => step.note || step.answers.length || step.checks.length || Object.values(step.fields).some(Boolean));
    if ((removesTasks || removesNotes) && !confirm(removesTasks
      ? 'При возврате будут сброшены следующие этапы и задачи, запуск которых отменён. Продолжить?'
      : 'При возврате ответы и наблюдения следующих этапов будут удалены. Продолжить?')) return;
    Session.back(session, index, p, activeTask);
    message = '';
    error = '';
    persist();
    render(true);
  }

  function showFlow(root) {
    activeTask = root;
    message = '';
    error = '';
    render(true);
  }

  function flowStatus(id, completed, active) {
    return completed.has(id) ? 'Завершена' : active.has(id) ? 'В работе' : 'Не запущена';
  }

  function defenseMaterial(material) {
    const entry = defenses.get(material.url);
    const originalTitle = entry && entry.id + ' · ' + entry.name;
    const title = material.title === originalTitle && entry.ru?.name
      ? mitreText(material.title, entry.id + ' · ' + entry.ru.name) : material.title || Model.materials.defense;
    const originalBody = entry && (entry.description || entry.name);
    const body = material.value === originalBody
      ? mitreText(material.value, entry.ru?.description || entry.ru?.name, true) : el('p', { class: 'prose' }, material.value);
    return el('details', { class: 'attack-entry defense-entry' }, el('summary', {}, title), body,
      material.url && link('Источник ↗', material.url));
  }

  function render(focusHeading = false) {
    const stages = Session.route(session, activeTask);
    const current = stages.at(-1);
    const node = nodes.get(current.node);
    const finished = () => node.type === 'end' && Boolean(current.finishedAt);
    const locked = Boolean(activeTask && finished());
    const tasks = session.tasks || [];
    const active = new Set(tasks.map(task => task.root));
    const completed = Session.completedTasks(session);
    const waiting = node.type === 'wait' && !Model.waitsSatisfied(node, completed);
    const openTask = id => button(nodes.get(id).title, () => showFlow(id), {
      class: 'history-button', 'aria-pressed': activeTask === id ? 'true' : 'false'
    });
    const status = el('div', { class: 'run-feedback', role: 'status', 'aria-live': 'polite' });
    const nextText = el('small', { class: 'muted' });
    const heading = el('h2', { id: 'stage-title', tabindex: '-1' }, node.title);
    const metadata = el('section', { class: 'run-meta', 'aria-label': 'Карточка прохождения' },
      field('Инцидент / тикет', el('input', { maxlength: 300, value: session.incident, oninput: event => { session.incident = event.target.value; persist(); } })),
      field('Аналитик', el('input', { maxlength: 300, value: session.analyst, oninput: event => { session.analyst = event.target.value; persist(); } })),
      severityField('Критичность по оценке аналитика', session.severity, value => { session.severity = value; persist(); }, true));
    const progress = el('aside', { class: 'run-history', 'aria-label': 'Ход прохождения' },
      taskRoots.size > 0 && el('nav', { class: 'run-flow-list', 'aria-label': 'Потоки плейбука' },
        button('Основной поток', () => showFlow(''), { class: 'history-button', 'aria-pressed': activeTask ? 'false' : 'true' }),
        el('h2', {}, 'Параллельные задачи'),
        tasks.length ? el('ul', {}, tasks.map(task => el('li', {}, openTask(task.root), el('small', {}, flowStatus(task.root, completed, active)))))
          : el('p', { class: 'muted' }, 'Задачи появятся после запуска.')),
      el('h2', {}, 'Маршрут'), el('p', { class: 'muted' }, 'Выполнено этапов: ' + stages.filter(step => step.finishedAt).length),
      el('ol', {}, stages.map((step, i) => {
        const last = i === stages.length - 1;
        const target = nodes.get(step.node);
        return el('li', { class: last ? 'current' : '' },
          last ? el('strong', { 'aria-current': 'step' }, target.title) : locked ? target.title : button(target.title, () => changeStage(i), { class: 'history-button' }),
          target.waypoint && step.finishedAt && el('small', {}, target.waypoint));
      })));
    const choices = node.type === 'checklist' || Model.isQuestion(node) ? el('fieldset', { class: 'run-choices' },
      el('legend', {}, node.type === 'checklist' ? 'Проверки' : node.type === 'single' ? 'Выберите один вариант' : 'Выберите один или несколько вариантов'),
      node.items.map(item => {
        const checklist = node.type === 'checklist';
        return el('label', { class: 'choice' }, el('input', {
          type: node.type === 'single' ? 'radio' : 'checkbox', name: 'choice',
          checked: (checklist ? current.checks : current.answers).includes(item.id),
          onchange: event => {
            const value = checklist ? 'checks' : 'answers';
            const selected = current[value];
            current[value] = node.type === 'single' ? [item.id]
              : event.target.checked ? [...selected, item.id] : selected.filter(id => id !== item.id);
            error = '';
            persist();
            feedback();
          }
        }), el('span', {}, item.label, checklist && item.required && el('small', { class: 'required' }, 'Обязательный пункт')));
      })) : null;

    const nextButton = button('', () => {
      try {
        Session.advance(session, p, activeTask);
        error = '';
        message = '';
        persist();
        render(true);
      } catch (reason) { error = reason.message; feedback(); }
    }, { class: 'primary' });
    const actions = el('div', { class: 'run-actions' },
      button('Назад', () => changeStage(stages.length - 2), { disabled: locked || stages.length < 2 }), nextButton);

    const fields = node.fields.length > 0 && el('fieldset', { class: 'run-choices stage-fields' },
      el('legend', {}, 'Данные проверки'), node.fields.map(item => {
        const value = Session.fieldValue(current.fields, item.id);
        const options = { value, 'aria-label': item.label, required: item.required, disabled: locked, oninput: event => {
          current.fields = { ...current.fields, [item.id]: event.target.value };
          if (finished() && Session.fieldIssue(node, current.fields)) current.finishedAt = '';
          error = '';
          persist();
          feedback();
        } };
        const control = item.type === 'multiline'
          ? el('textarea', { ...options, rows: 3, maxlength: Model.maxFieldValue })
          : item.type === 'select'
            ? el('select', options, ['', ...item.choices].map(choice => el('option', { value: choice, selected: choice === value }, choice || 'Выберите значение')))
            : el('input', { ...options, type: item.type, maxlength: Model.maxFieldValue, step: item.type === 'number' ? 'any' : null });
        return field(item.label, control, item.required ? 'Обязательное поле' : '');
      }));
    const measures = node.materials.filter(material => material.type === 'defense');
    const gate = node.type === 'wait' && el('section', { class: 'run-wait', 'aria-label': 'Условие продолжения' },
      el('h3', {}, 'Дождаться завершения'),
      el('p', {}, Model.waitModes[node.waitMode]),
      el('ul', {}, node.waitFor.map(id => el('li', {}, active.has(id) ? openTask(id) : nodes.get(id).title,
        el('small', { class: 'muted' }, flowStatus(id, completed, active))))));
    const card = el('article', { class: 'run-card', 'aria-labelledby': 'stage-title' },
      el('div', { class: 'run-stage-meta' }, el('span', {}, 'Этап ' + stages.length),
        el('span', { class: 'tag ' + (node.role === 'approval' ? 'amber' : '') }, roles[node.role])),
      heading,
      node.type === 'end' && el('p', { class: 'run-outcome' }, Model.disposition[node.outcome], severityBadge(node.severity)),
      el('p', { class: 'prose' }, node.instructions),
      node.criteria && el('section', { class: 'criteria' }, el('h3', {}, 'Критерии решения'), el('p', { class: 'prose' }, node.criteria)),
      node.materials.filter(material => material.type !== 'defense').map(material => el('section', { class: 'material ' + material.type },
        el('h3', {}, material.title || Model.materials[material.type]),
        material.type === 'link' ? link('Открыть ссылку ↗', material.value)
          : ['command', 'query'].includes(material.type) ? el('pre', {}, material.value) : el('p', { class: 'prose' }, material.value),
        material.url && link('Источник ↗', material.url))),
      measures.length > 0 && el('details', { class: 'run-details defense-list' },
        el('summary', {}, 'Защитные меры · ' + measures.length), measures.map(defenseMaterial)),
      gate, choices, fields,
      Model.launches(node).length > 0 && el('p', { class: 'muted' }, 'При продолжении запустятся задачи: ' +
        Model.launches(node).map(edge => nodes.get(edge.target).title).join(', ')),
      node.attack.length > 0 && el('details', { class: 'run-details' }, el('summary', {}, 'Связанные техники ATT&CK'),
        node.attack.map(id => attackEntry(id, entries))),
      node.waypoint && el('p', { class: 'muted' }, 'Результат этапа: ' + node.waypoint),
      field('Наблюдения и комментарии', el('textarea', {
        rows: 4, maxlength: 16000, value: current.note, readonly: locked, placeholder: 'Краткий вывод, ID доказательств, основания решения',
        oninput: event => { current.note = event.target.value; persist(); feedback(); }
      })),
      nextText, status, actions);
    function feedback() {
      nextButton.textContent = activeTask && node.type === 'end' ? (finished() ? 'Задача завершена' : 'Завершить задачу')
        : node.type === 'end' ? (finished() ? 'Итог зафиксирован' : 'Зафиксировать итог') : 'Продолжить';
      nextButton.disabled = finished() || waiting;
      const edge = Model.transition(node, current.answers);
      nextText.textContent = waiting ? 'Основной поток ожидает завершения задач.' : node.type === 'end' ? ''
        : edge ? 'Далее: ' + (nodes.get(edge.target)?.title || '—') : 'Следующий этап зависит от ответа.';
      status.textContent = error || message;
      status.classList.toggle('bad', Boolean(error));
    }

    const tools = el('details', { class: 'run-details' }, el('summary', {}, 'Состояние и отчёт'),
      el('div', { class: 'run-file-actions' },
        button('Сохранить состояние', () => json(fileStem + '.session.json', session)),
        button('Загрузить состояние', load),
        button('Отчёт TXT', () => saveReport('txt')),
        button('Отчёт JSON', () => saveReport('json')),
        button('Начать заново', () => {
          if (!confirm('Очистить текущее прохождение? Сохранённые файлы останутся на диске.')) return;
          session = Session.start(p, payload.fingerprint);
          activeTask = '';
          message = '';
          error = '';
          persist();
          render(true);
        })),
      el('label', { class: 'choice' }, el('input', { type: 'checkbox', checked: autosave, onchange: event => {
        autosave = event.target.checked;
        error = '';
        if (autosave) persist();
        else {
          try { localStorage.removeItem(key); } catch { error = 'Не удалось очистить локальную копию. Проверьте настройки браузера.'; }
        }
        event.target.checked = autosave;
        feedback();
      } }), el('span', {}, 'Хранить состояние в этом браузере')),
      el('p', { class: 'muted' }, 'Файлы состояния и отчётов содержат введённый текст. Храните их в утверждённом месте.'));
    const passPanel = el('section', { id: 'pass-panel', role: 'tabpanel', 'aria-labelledby': 'pass-tab' },
      metadata, tools, el('div', { class: 'run-layout' }, progress, card));
    const graphPanel = el('section', { id: 'graph-panel', role: 'tabpanel', 'aria-labelledby': 'graph-tab', hidden: true });
    const passTab = button('Прохождение', () => switchTab(false), { id: 'pass-tab', role: 'tab', 'aria-controls': 'pass-panel', 'aria-selected': 'true' });
    const graphTab = button('Схема', () => switchTab(true), { id: 'graph-tab', role: 'tab', 'aria-controls': 'graph-panel', 'aria-selected': 'false', tabindex: '-1' });
    const tabs = el('div', { class: 'run-tabs', role: 'tablist', 'aria-label': 'Вид плейбука', onkeydown: event => {
      if (!['ArrowLeft', 'ArrowRight', 'Home', 'End'].includes(event.key)) return;
      event.preventDefault();
      const showGraph = event.key === 'End' || (event.key !== 'Home' && event.target === passTab);
      switchTab(showGraph);
      (showGraph ? graphTab : passTab).focus();
    } }, passTab, graphTab);

    let graph;
    function switchTab(showGraph) {
      passTab.setAttribute('aria-selected', String(!showGraph));
      graphTab.setAttribute('aria-selected', String(showGraph));
      passTab.tabIndex = showGraph ? -1 : 0;
      graphTab.tabIndex = showGraph ? 0 : -1;
      passPanel.hidden = showGraph;
      graphPanel.hidden = !showGraph;
      if (showGraph && !graph) {
        graph = RunGraph.create(p, nodes, session, activeTask);
        graphPanel.append(graph.element);
        graph.show();
      }
    }

    root.replaceChildren(
      el('header', { class: 'run-header' }, el('div', { class: 'run-brand-row' },
        el('p', { class: 'brand' }, 'Playnarium'), el('div', { class: 'run-preferences' }, mitreLanguage(), Theme.control())),
      el('h1', {}, p.title), p.summary && el('p', { class: 'prose muted' }, p.summary)),
      tabs, passPanel, graphPanel,
      el('details', { class: 'run-details' }, el('summary', {}, 'Источники и Enterprise ATT&CK ' + payload.catalog.version),
        p.attack.map(id => attackEntry(id, entries)),
        el('ul', {}, p.sources.map(source => el('li', {}, link(source.title, source.url)))),
        el('p', { class: 'muted' }, 'Материалы MITRE переведены в Playnarium с редакторской вычиткой и машинным переводом. Через US доступен оригинал.'),
        el('p', { class: 'muted' }, Attack.copyright), el('p', { class: 'muted' }, Attack.license), link('Условия использования ATT&CK ↗', Attack.terms),
        p.nodes.some(node => node.materials.some(material => material.type === 'defense')) && el('div', {},
          el('p', { class: 'muted' }, Defense.copyright), el('p', { class: 'muted' }, Defense.license), link('Условия использования D3FEND ↗', Defense.terms))));
    feedback();
    if (focusHeading) heading.focus();
  }
  render();
}());
