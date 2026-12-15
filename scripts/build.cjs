'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
const { gunzipSync } = require('node:zlib');
const project = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(project, file), 'utf8');
const concat = files => files.map(read).join('\n');
const escapeScript = value => value.replace(/<\/script/gi, '<\\/script');
const core = ['src/attack.js', 'src/defense.js', 'src/model.js', 'src/dom.js', 'src/graph-routes.js', 'src/graph.js'];
const sharedStyles = ['src/graph.css', 'src/mitre.css', 'src/theme.css'];
const icon = 'data:image/png;base64,' + fs.readFileSync(path.join(project, 'src/favicon.png')).toString('base64');
const theme = read('src/theme.js');
const runner = { icon, theme, css: concat(['src/run.css', ...sharedStyles]),
  script: concat([...core, 'src/session.js', 'src/run-graph.js', 'src/runner.js']) };
const dataset = name => JSON.parse(gunzipSync(fs.readFileSync(path.join(project, 'data', name + '.json.gz'))));
const attack = dataset('enterprise-attack');
const d3fend = dataset('d3fend');
const { entries: translations } = dataset('mitre-ru');
for (const entry of [...attack.entries, ...attack.mitigations, ...d3fend.entries]) {
  const translation = translations[entry.id];
  if (!translation) continue;
  const [digest, name, description] = translation;
  const original = createHash('sha256').update(entry.name + '\0' + entry.description).digest('hex');
  if (original === digest) entry.ru = { name, description };
}
const app = [concat([...core, 'src/export.js', 'src/history.js', 'src/drafts.js', 'src/test-cases.js', 'src/editor-tests.js']),
  'globalThis.ATTACK_BUILTIN = ' + JSON.stringify(attack) + ';',
  'globalThis.D3FEND_BUILTIN = ' + JSON.stringify(d3fend) + ';',
  concat(['data/templates.js', 'src/editor.js'])].join('\n');
const substitutions = {
  STYLE: concat(['src/editor.css', ...sharedStyles]),
  ICON: icon,
  THEME: escapeScript(theme),
  RUNNER: JSON.stringify(runner).replace(/</g, '\\u003c'),
  APP: escapeScript(app)
};
const html = read('src/editor.html').replace(/<!-- (STYLE|ICON|THEME|RUNNER|APP) -->/g, (_, key) => substitutions[key]);
const dist = path.join(project, 'dist');
fs.mkdirSync(dist, { recursive: true });
fs.writeFileSync(path.join(dist, 'Playnarium.html'), html);
console.log('dist/Playnarium.html · ' + Buffer.byteLength(html) + ' байт');
