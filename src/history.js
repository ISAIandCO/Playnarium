(function () {
  'use strict';
  const limit = 60;
  const budget = 12 * 1024 * 1024;

  function create(initial) {
    const past = [];
    const future = [];
    let bytes = 0;
    let current = JSON.stringify(initial);
    let previousGroup = null;

    function record(next, group = null) {
      const snapshot = JSON.stringify(next);
      if (snapshot === current) return;
      if (!group || group !== previousGroup) {
        past.push(current);
        bytes += current.length;
      }
      future.length = 0;
      current = snapshot;
      previousGroup = group;
      while (past.length > 1 && (past.length > limit || bytes > budget)) bytes -= past.shift().length;
      return true;
    }

    function undo() {
      if (!past.length) return;
      future.push(current);
      current = past.pop();
      bytes -= current.length;
      previousGroup = null;
      return JSON.parse(current);
    }

    function redo() {
      if (!future.length) return;
      past.push(current);
      bytes += current.length;
      current = future.pop();
      previousGroup = null;
      return JSON.parse(current);
    }

    return { record, undo, redo, get snapshot() { return current; }, endGroup: () => { previousGroup = null; },
      get canUndo() { return past.length > 0; }, get canRedo() { return future.length > 0; } };
  }

  const api = { create };
  if (typeof module !== 'undefined') module.exports = api;
  else globalThis.EditorHistory = api;
}());
