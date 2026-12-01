(function () {
  'use strict';
  const M = typeof module !== 'undefined' ? require('./model.js') : globalThis.Model;
  const edgeKey = (node, index) => node + ':' + index;

  function run(playbook, test) {
    const nodes = new Map(playbook.nodes.map(node => [node.id, node]));
    const path = [];
    const usedEdges = [];
    const seen = new Set();
    const tasks = new Set();
    let id = playbook.start;
    let index = 0;
    const result = (kind, message = '', actual = '') => ({ kind, message, actual, path, usedEdges, index, node: nodes.get(id) });

    for (let step = 0; step < M.maxTestSteps; step++) {
      const node = nodes.get(id);
      if (!node) return result('error', 'Начальный или следующий блок отсутствует.');
      path.push(id);
      if (node.type === 'end') {
        if (index < test.answers.length) return result('error', 'Маршрут завершился раньше, чем были использованы все ответы.', id);
        return result('complete', '', id);
      }

      const key = edgeKey(id, index);
      if (seen.has(key)) return result('error', 'Обнаружен цикл без нового ответа.');
      seen.add(key);
      if (node.type === 'wait' && !M.waitsSatisfied(node, tasks)) {
        return result('error', 'Маршрут ожидает подтверждения задачи, которую ещё не запросили.');
      }

      let selected = [];
      if (M.isQuestion(node)) {
        const answer = test.answers[index];
        if (!answer) return result('pending', 'Выберите ответ на вопрос.');
        const known = new Set(node.items.map(item => item.id));
        if (answer.node !== id || !answer.selected.length || (node.type === 'single' && answer.selected.length !== 1)
          || new Set(answer.selected).size !== answer.selected.length || answer.selected.some(value => !known.has(value))) {
          return result('error', 'Ответ №' + (index + 1) + ' больше не соответствует этому вопросу.');
        }
        selected = answer.selected;
        index++;
      }

      const edges = M.matchingTransitions(node, selected);
      const edge = edges[0];
      if (!edge?.target || !nodes.has(edge.target)) return result('error', 'Нет перехода из блока «' + node.title + '».');
      usedEdges.push(...edges.map(item => edgeKey(node.id, node.edges.indexOf(item))));
      for (const launch of M.launches(node)) {
        tasks.add(launch.target);
        usedEdges.push(edgeKey(node.id, node.edges.indexOf(launch)));
      }
      id = edge.target;
    }
    return result('error', 'Достигнут предел в ' + M.maxTestSteps + ' посещений.');
  }

  function suite(playbook) {
    const results = playbook.tests.map(test => {
      const outcome = run(playbook, test);
      return { test, outcome, passed: outcome.kind === 'complete' && outcome.actual === test.expected };
    });
    const targets = new Set(playbook.nodes.map(node => node.id));
    const main = M.walk([playbook.start], id => {
      const node = playbook.nodes.find(item => item.id === id);
      return node ? M.routeEdges(node).map(edge => edge.target) : [];
    });
    const edges = playbook.nodes.filter(node => main.has(node.id)).flatMap(node => node.edges.flatMap((edge, index) =>
      targets.has(edge.target) ? [edgeKey(node.id, index)] : []));
    const covered = new Set(results.flatMap(item => item.outcome.usedEdges));
    return { results, covered: edges.filter(key => covered.has(key)).length, total: edges.length };
  }

  const api = { run, suite };
  if (typeof module !== 'undefined') module.exports = api;
  else globalThis.TestCases = api;
}());
