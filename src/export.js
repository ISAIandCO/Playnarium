(function () {
  'use strict';
  const M = typeof module !== 'undefined' ? require('./model.js') : globalThis.Model;
  const A = typeof module !== 'undefined' ? require('./attack.js') : globalThis.Attack;
  const dataMarker = '<script type="application/json" id="playnarium-data">';
  const dataEnd = '</' + 'script>';
  const toJson = value => JSON.stringify(value).replace(/[<>&\u2028\u2029]/g, character => '\\u' + character.charCodeAt(0).toString(16).padStart(4, '0'));
  const escapeHtml = value => value.replace(/[&<>"]/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' })[character]);
  const safeName = title => title.replace(/[\\/:*?"<>|\x00-\x1f]/g, '').trim().replace(/[. ]+$/, '').slice(0, 100) || 'playbook';

  function importProject(content) {
    const trimmed = content.trim();
    if (trimmed.startsWith('{')) return M.read(JSON.parse(trimmed));
    const start = content.indexOf(dataMarker);
    const end = content.indexOf(dataEnd, start + dataMarker.length);
    if (start < 0 || end < 0) throw new Error('В HTML отсутствуют данные экспорта Playnarium.');
    const json = content.slice(start + dataMarker.length, end);
    const data = JSON.parse(json);
    if (data?.format !== 'playnarium-html@1') throw new Error('Версия HTML-экспорта не поддерживается.');
    return M.read(data.playbook);
  }

  async function make(input, catalog, assets, d3fend, previewTheme) {
    const playbook = M.read(input);
    const errors = M.validate(playbook, catalog).filter(issue => issue.level === 'error');
    if (errors.length) throw new Error('Исправьте ошибки в сценарии перед экспортом.');
    const { tests, customRoles, ...definition } = playbook;
    const nodes = definition.nodes.map(({ x, y, fields, ...node }) => ({
      ...node, edges: node.edges.map(({ routeOffset, ...edge }) => edge), ...(fields.length ? { fields } : {})
    }));
    const graph = { ...definition, nodes, ...(customRoles.length ? { customRoles } : {}),
      ...(M.taskLaunchers(playbook).size ? { taskCompletion: 'analyst-confirmation' } : {}) };
    const hash = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(graph)));
    const fingerprint = Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, '0')).join('');
    const ids = new Set([ ...playbook.attack, ...playbook.nodes.flatMap(node => node.attack) ]);
    const entries = catalog.entries.filter(entry => ids.has(entry.id) || [...ids].some(id => id.startsWith(entry.id + '.')));
    const urls = new Set(playbook.nodes.flatMap(node => node.materials.filter(item => item.type === 'defense').map(item => item.url)));
    const defenses = [...(catalog.mitigations || []), ...(d3fend?.entries || [])].filter(entry => urls.has(entry.url));
    const payload = { format: 'playnarium-html@1', playbook, fingerprint, catalog: { version: catalog.version, entries, defenses } };
    const script = assets.script.replace(/<\/script/gi, '<\\/script');
    const policy = "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; img-src data:; base-uri 'none'; form-action 'none'";
    const theme = previewTheme === 'light' || previewTheme === 'dark' ? ' data-theme="' + previewTheme + '"' : '';
    return '<!doctype html><html lang="ru"' + theme + '><head><meta charset="utf-8">'
      + '<meta name="viewport" content="width=device-width, initial-scale=1">'
      + '<meta http-equiv="Content-Security-Policy" content="' + policy + '"><meta name="referrer" content="no-referrer">'
      + (assets.icon ? '<link rel="icon" type="image/png" href="' + escapeHtml(assets.icon) + '">' : '')
      + (assets.theme ? '<script>' + assets.theme.replace(/<\/script/gi, '<\\/script') + dataEnd : '')
      + '<title>' + escapeHtml(playbook.title || 'Playnarium') + '</title><style>' + assets.css + '</style></head>'
      + '<body class="runner"><main id="run-root"></main><noscript>Для прохождения плейбука включите JavaScript в браузере.</noscript>'
      + dataMarker + toJson(payload) + dataEnd + '<script>' + script + dataEnd + '</body></html>';
  }

  const api = { importProject, make, safeName, escapeHtml };
  if (typeof module !== 'undefined') module.exports = api;
  else globalThis.ExportPlaybook = api;
}());
