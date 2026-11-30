(function () {
  'use strict';
  function el(tag, options = {}, ...contents) {
    const element = document.createElement(tag);
    for (const [key, value] of Object.entries(options)) {
      if (value == null || value === false) continue;
      if (key.startsWith('on') && typeof value === 'function') element.addEventListener(key.slice(2).toLowerCase(), value);
      else if (key === 'class') element.className = value;
      else if (key === 'checked' || key === 'selected' || key === 'disabled' || key === 'value') element[key] = value;
      else element.setAttribute(key, value === true ? '' : value);
    }
    element.append(...contents.flat(Infinity).filter(value => value != null && value !== false));
    return element;
  }

  const button = (text, action, options = {}) => el('button', { type: 'button', onclick: action, ...options }, text);
  const field = (label, input, hint) => el('label', { class: 'field' }, el('span', {}, label), input, hint && el('small', {}, hint));
  const link = (text, url) => {
    const safe = Model.safeUrl(url);
    return safe ? el('a', { href: safe, target: '_blank', rel: 'noopener noreferrer' }, text) : el('span', {}, text);
  };

  function download(name, data, type) {
    const url = URL.createObjectURL(new Blob([data], { type }));
    const anchor = el('a', { href: url, download: name });
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    setTimeout(() => URL.revokeObjectURL(url), 16000);
  }
  const json = (name, data) => download(name, JSON.stringify(data, null, 2), 'application/json;charset=utf-8');

  function pick(accept, maxBytes) {
    return new Promise((resolve, reject) => {
      const input = el('input', { type: 'file', accept });
      input.addEventListener('cancel', () => resolve(null), { once: true });
      input.addEventListener('change', async () => {
        const file = input.files[0];
        if (!file) return resolve(null);
        if (file.size > maxBytes) return reject(new Error('Файл превышает допустимый размер.'));
        try { resolve(await file.text()); } catch (error) { reject(error); }
      }, { once: true });
      input.click();
    });
  }

  const attackState = entry => !entry ? 'Нет в используемой базе' : { active: '', deprecated: 'Устарела', revoked: 'Отозвана' }[entry.status];
  function attackEntry(id, entries) {
    const entry = entries.get(id);
    const warning = attackState(entry);
    return el('details', { class: 'attack-entry' }, el('summary', {}, el('code', {}, id), entry ? ' · ' + entry.name : '', warning && el('span', { class: 'tag amber' }, warning)),
      entry && el('p', { class: 'prose' }, entry.description),
      entry?.replacedBy && el('p', {}, 'Замена согласно MITRE: ', el('code', {}, entry.replacedBy)),
      entry?.tactics?.length > 0 && el('p', {}, 'Тактики: ', entry.tactics.join(', ')),
      entry && link('Открыть на MITRE ATT&CK ↗', entry.url));
  }

  globalThis.UI = { el, button, field, link, download, json, pick, attackState, attackEntry };
}());
