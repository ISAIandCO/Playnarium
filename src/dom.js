(function () {
  'use strict';
  const children = contents => contents.flat(Infinity).filter(value => value != null && typeof value !== 'boolean');
  const replace = (element, ...contents) => element.replaceChildren(...children(contents));

  function el(tag, options = {}, ...contents) {
    const element = document.createElement(tag);
    for (const [key, value] of Object.entries(options)) {
      if (value == null || value === false) continue;
      if (key.startsWith('on') && typeof value === 'function') element.addEventListener(key.slice(2).toLowerCase(), value);
      else if (key === 'class') element.className = value;
      else if (key === 'checked' || key === 'selected' || key === 'disabled' || key === 'value') element[key] = value;
      else element.setAttribute(key, value === true ? '' : value);
    }
    element.append(...children(contents));
    return element;
  }

  const button = (text, action, options = {}) => el('button', { type: 'button', onclick: action, ...options }, text);
  const field = (label, input, hint) => el('label', { class: 'field' }, el('span', {}, label), input, hint && el('small', {}, hint));

  const severityBadge = level => el('span', { class: 'severity-badge', 'data-severity': level }, Model.severity[level]);
  function severityField(label, level, update, optional = false) {
    const choices = optional ? { '': 'Не определена', ...Model.severity } : Model.severity;
    return field(label, el('select', { class: 'severity-select', 'aria-label': label, 'data-severity': level, onchange: event => {
      const { value } = event.target;
      event.target.dataset.severity = value;
      update(value);
    } }, Object.entries(choices).map(([id, title]) => el('option', { value: id, selected: id === level }, title))));
  }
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

  function mitreLanguage() {
    const group = el('div', { class: 'mitre-language', role: 'group', 'aria-label': 'Язык материалов MITRE' }, el('span', {}, 'MITRE'));
    const choices = { ru: 'Русский перевод материалов MITRE', us: 'Английский оригинал материалов MITRE' };
    function setLanguage(language) {
      document.documentElement.dataset.mitreLang = language;
      for (const control of group.querySelectorAll('button')) {
        control.setAttribute('aria-pressed', String(control.textContent.toLowerCase() === language));
      }
    }
    for (const [id, label] of Object.entries(choices)) group.append(button(id.toUpperCase(), () => setLanguage(id), { title: label }));
    setLanguage(document.documentElement.dataset.mitreLang || 'ru');
    return group;
  }

  const entities = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ' };
  const decode = value => value.replace(/&(#x[\da-f]+|#\d+|amp|lt|gt|quot|apos|nbsp);/gi, (entity, key) => {
    if (key[0] !== '#') return entities[key.toLowerCase()];
    const code = key[1].toLowerCase() === 'x' ? parseInt(key.slice(2), 16) : Number(key.slice(1));
    return code > 0 && code <= 0x10ffff ? String.fromCodePoint(code) : entity;
  });

  function mitreMarkup(text, language) {
    const inline = /<code(?:\s[^<>]*)?>(?<code>[\s\S]*?)<\/code>|\x60(?<tick>[^\x60\n]+)\x60|<a\s+href=["'](?<href>[^"'<>]+)["'][^<>]*>(?<anchor>[^<>]*)<\/a>|(?<image>!)?\[(?<label>[^\]\n]+)\]\((?<url>[^\s)]+)\)|\(Citation:\s*(?<citation>[^\n]*?)\)(?=\s|[().,;:]|$)|(?<br><br\s*\/?>)|(?:\*\*|<strong>|<b>)(?<bold>[^*\n<>]+)(?:\*\*|<\/strong>|<\/b>)|<\/?(?<tag>p|b|i|em|strong|ul|ol|li|div|span|code|a|img|iframe|script|style|pre|h[1-6])(?:\s[^<>]*)?\/?>/gi;
    const contents = [];
    let end = 0;
    for (const match of text.matchAll(inline)) {
      contents.push(decode(text.slice(end, match.index)));
      const { code, tick, href, anchor, image, label, url, citation, br, bold, tag } = match.groups;
      if (code !== undefined || tick) contents.push(el('code', {}, decode(code ?? tick)));
      else if (href || url) contents.push(image ? decode(label) : link(decode(anchor ?? label), decode(href || url)));
      else if (citation) contents.push(el('small', { class: 'mitre-citation' }, (language === 'ru' ? ' (Источник: ' : ' (Source: ') + decode(citation) + ')'));
      else if (bold) contents.push(el('strong', {}, decode(bold)));
      else if (br || /^(?:p|li|div|pre|h[1-6])$/i.test(tag)) contents.push('\n');
      end = match.index + match[0].length;
    }
    contents.push(decode(text.slice(end)));
    return contents;
  }

  function mitreText(original, russian, prose = false) {
    const variant = (value, lang, className) => el(prose ? 'p' : 'span', {
      lang, class: [prose ? 'prose mitre-prose' : '', className].filter(Boolean).join(' ')
    }, prose ? mitreMarkup(value, lang) : value);
    return !russian || russian === original ? variant(original, 'en-US')
      : [variant(russian, 'ru', 'mitre-ru'), variant(original, 'en-US', 'mitre-us')];
  }

  function attackEntry(id, entries) {
    const entry = entries.get(id);
    const warning = attackState(entry);
    return el('details', { class: 'attack-entry' }, el('summary', {}, el('code', {}, id),
      entry && [' · ', mitreText(entry.name, entry.ru?.name)], warning && el('span', { class: 'tag amber' }, warning)),
      entry && mitreText(entry.description, entry.ru?.description, true),
      entry?.replacedBy && el('p', {}, 'Замена согласно MITRE: ', el('code', {}, entry.replacedBy)),
      entry?.tactics?.length > 0 && el('p', {}, 'Тактики: ', entry.tactics.join(', ')),
      entry && link('Открыть на MITRE ATT&CK ↗', entry.url));
  }

  globalThis.UI = { el, replace, button, field, link, download, json, pick, attackState, attackEntry, mitreLanguage, mitreText, severityBadge, severityField };
}());
