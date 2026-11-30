(function () {
  'use strict';
  const choices = { auto: 'Системная', light: 'Светлая', dark: 'Тёмная' };
  const key = 'playnarium:theme@1';
  const root = document.documentElement;
  let mode = root.dataset.theme || 'auto';
  try {
    const saved = localStorage.getItem(key);
    if (Object.hasOwn(choices, saved)) mode = saved;
  } catch {}
  root.dataset.theme = mode;

  function control() {
    const { el } = UI;
    return el('label', { class: 'theme-control' }, el('span', {}, 'Тема'),
      el('select', { 'aria-label': 'Тема', onchange: event => {
        mode = event.target.value;
        root.dataset.theme = mode;
        try { localStorage.setItem(key, mode); } catch {}
      } }, Object.entries(choices).map(([id, label]) => el('option', { value: id, selected: id === mode }, label))));
  }

  globalThis.Theme = { control };
}());
