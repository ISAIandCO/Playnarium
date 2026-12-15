// IndexedDB serializes overlapping read/write transactions across tabs.
// Keep the small index separate so panning and listing never copy the graph.
(function () {
  'use strict';
  const name = 'playnarium-editor';
  const tabKey = name + ':active';
  const rescue = name + ':pending:';
  const stores = ['index', 'projects'];
  let db;

  function result(request) {
    return new Promise((resolve, reject) => {
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    });
  }

  async function connect() {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => stores.forEach(store => request.result.createObjectStore(store));
    db = await result(request);
    db.onversionchange = () => db.close();
  }

  async function list() {
    const rows = await result(db.transaction('index').objectStore('index').getAll());
    return rows.sort((a, b) => b.updated - a.updated);
  }

  async function read(key) {
    const tx = db.transaction(stores);
    const [meta, snapshot] = await Promise.all(stores.map(store => result(tx.objectStore(store).get(key))));
    if (!meta) throw new Error('Черновик удалён в другой вкладке.');
    const raw = JSON.parse(snapshot);
    const project = Model.read(raw);
    // Private author notes are intentionally outside the JSON/HTML schema.
    project.nodes.forEach((node, i) => {
      if (raw.nodes[i].editorComment) node.editorComment = Model.text(raw.nodes[i].editorComment);
    });
    return { meta, project };
  }

  function remember(key) {
    try {
      if (sessionStorage.getItem(tabKey) !== key) sessionStorage.setItem(tabKey, key);
    } catch {}
  }

  function write(base, state, snapshot, revision) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(stores, 'readwrite');
      const index = tx.objectStore('index');
      const request = index.get(base.key);
      let saved;
      tx.onabort = () => reject(tx.error);
      tx.oncomplete = () => resolve(saved);
      request.onsuccess = () => {
        const current = request.result;
        if (current && current.revision === revision) {
          saved = current;
          return;
        }
        const sameWriter = current && current.revision === base.inFlight;
        const conflict = current?.revision !== base.revision && !sameWriter;
        if (conflict && !snapshot) return;
        const key = conflict ? Model.id() : base.key;
        saved = { ...state, key, revision: snapshot ? revision : base.revision,
          copy: conflict || base.copy, updated: snapshot || base.activate ? Date.now() : current.updated };
        if (snapshot) tx.objectStore('projects').put(snapshot, key);
        index.put(saved, key);
        tx.commit?.();
      };
    });
  }

  function remove(meta) {
    return new Promise((resolve, reject) => {
      const tx = db.transaction(stores, 'readwrite');
      tx.oncomplete = resolve;
      tx.onabort = () => reject(new Error('Черновик изменился. Откройте список заново.'));
      const request = tx.objectStore('index').get(meta.key);
      request.onsuccess = () => {
        if (request.result?.revision !== meta.revision) return tx.abort();
        stores.forEach(store => tx.objectStore(store).delete(meta.key));
      };
    });
  }

  // A tab can disappear before an asynchronous transaction finishes. Only
  // journal outstanding edits on hide. Never replay over a newer revision.
  async function restore(warn) {
    await connect();
    let rows = await list();
    let preferred;
    let keys = [];
    try {
      if (performance.getEntriesByType('navigation')[0]?.type === 'reload') preferred = sessionStorage.getItem(tabKey);
      keys = Object.keys(localStorage).filter(key => key.startsWith(rescue));
    } catch {}
    for (const key of keys) {
      try {
        const raw = localStorage.getItem(key);
        if (!raw) continue;
        const { base, state, snapshot, revision } = JSON.parse(raw);
        if (!rows.some(row => row.revision === revision)) {
          const project = Model.read(JSON.parse(snapshot));
          await write(base || { key: revision, copy: true }, { ...state, title: project.title }, snapshot, revision);
          rows = await list();
        }
        if (localStorage.getItem(key) === raw) localStorage.removeItem(key);
      } catch {
        warn('Не удалось прочитать аварийную копию. Она оставлена в браузере.', true);
      }
    }
    const meta = rows.find(row => row.key === preferred || row.revision === preferred) || rows[0];
    if (meta) return read(meta.key);
  }

  globalThis.Drafts = { restore, list, read, write, remember, remove, rescue };
}());
