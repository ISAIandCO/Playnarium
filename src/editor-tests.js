(function () {
  'use strict';
  const { el, replace, button, field } = UI;

  function open(playbook, modal, changed) {
    const nodes = new Map(playbook.nodes.map(node => [node.id, node]));
    const main = Model.walk([playbook.start], id => nodes.has(id) ? Model.routeEdges(nodes.get(id)).map(edge => edge.target) : []);
    const outcomes = playbook.nodes.filter(node => node.type === 'end' && main.has(node.id));
    const titleOf = id => nodes.get(id)?.title || 'Удалённый блок';
    const box = el('div', { class: 'dialog-content test-panel' });
    const tests = playbook.tests;
    let results;

    function list() {
      replace(box,
        el('p', { class: 'muted' }, 'Тест проверяет маршрут по заданным ответам и имитирует подтверждение запрошенных задач. Ручное подтверждение можно проверить в предпросмотре.'),
        el('div', { class: 'toolbar' },
          button('Новый тест', () => edit(), { class: 'primary', disabled: tests.length >= Model.maxTests || !outcomes.length }),
          button('Запустить все тесты', () => { results = TestCases.suite(playbook); list(); }, { disabled: !tests.length })),
        results && el('p', { role: 'status' }, 'Пройдено ' + results.results.filter(item => item.passed).length + ' из ' + tests.length
          + ' · Покрыто переходов ' + results.covered + ' из ' + results.total),
        tests.map((test, index) => {
          const result = results?.results[index];
          const actual = result?.outcome.kind === 'complete' ? titleOf(result.outcome.actual) : result?.outcome.message;
          return el('div', { class: 'repeat-row test-row' }, el('strong', {}, test.name),
            el('span', { class: 'muted' }, 'Ожидается · ' + titleOf(test.expected)),
            result && el('span', { class: result.passed ? 'good' : 'bad' }, (result.passed ? 'Пройден' : 'Ошибка') + ' · ' + actual),
            result?.outcome.path.length > 0 && el('details', {}, el('summary', {}, 'Маршрут'),
              el('ol', {}, result.outcome.path.map(id => el('li', {}, titleOf(id))))),
            el('div', { class: 'toolbar' }, button('Редактировать ' + test.name, () => edit(index), { class: 'plain' }),
              button('Удалить ' + test.name, () => {
                tests.splice(index, 1);
                results = undefined;
                changed();
                list();
              }, { class: 'plain danger' })));
        }));
    }

    function edit(index) {
      const draft = Model.normalizeTest(tests[index] || { id: Model.id(), name: 'Новый тест' });
      function render() {
        const result = TestCases.run(playbook, draft);
        const message = result.kind === 'complete' ? 'Фактический итог · ' + titleOf(result.actual) : result.message;
        replace(box,
          field('Название теста', el('input', { value: draft.name, maxlength: 150, oninput: event => {
            draft.name = event.target.value;
            updateSave();
          } })),
          field('Ожидаемый итог', el('select', { onchange: event => { draft.expected = event.target.value; updateSave(); } },
            el('option', { value: '', selected: !outcomes.some(node => node.id === draft.expected) }, 'Выберите итоговый блок'),
            outcomes.map(node => el('option', { value: node.id, selected: node.id === draft.expected }, node.title)))),
          draft.answers.length > 0 && el('ol', { class: 'test-answers', 'aria-label': 'Ответы теста' },
            draft.answers.map((answer, i) => {
              const node = nodes.get(answer.node);
              const answers = node?.items.filter(item => answer.selected.includes(item.id)).map(item => item.label).join(', ');
              return el('li', {}, button(titleOf(answer.node) + ' · ' + (answers || 'Удалённый ответ'), () => {
                draft.answers.splice(i);
                render();
              }, { class: 'plain', title: 'Заменить этот и последующие ответы' }));
            })),
          el('p', { class: result.kind === 'error' ? 'bad' : 'muted', role: 'status' }, message));

        if (result.kind === 'pending') {
          const node = result.node;
          const answers = el('fieldset', {}, el('legend', {}, node.title),
            node.items.map(item => el('label', { class: 'choice' }, el('input', {
              type: node.type === 'single' ? 'radio' : 'checkbox', name: 'test-answer', value: item.id
            }), item.label)));
          box.append(answers, button('Записать ответ', () => {
            const selected = [...answers.querySelectorAll('input:checked')].map(item => item.value);
            if (!selected.length) {
              answers.querySelector('input')?.focus();
              return;
            }
            draft.answers.push({ node: node.id, selected });
            render();
          }));
        }

        const save = button('Сохранить тест', () => {
          const value = Model.normalizeTest(draft);
          if (index === undefined) tests.push(value);
          else tests[index] = value;
          results = undefined;
          changed();
          list();
        }, { class: 'primary' });
        box.append(el('div', { class: 'toolbar' }, button('К списку тестов', list), save));
        updateSave();

        function updateSave() {
          save.disabled = !draft.name.trim() || result.kind !== 'complete' || !outcomes.some(node => node.id === draft.expected);
        }
      }
      render();
    }

    list();
    modal('Тестовые прохождения', box);
  }

  globalThis.EditorTests = { open };
}());
