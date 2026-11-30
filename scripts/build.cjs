'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { gunzipSync } = require('node:zlib');
const project = path.resolve(__dirname, '..');
const read = file => fs.readFileSync(path.join(project, file), 'utf8');
const concat = files => files.map(read).join('\n');
const escapeScript = value => value.replace(/<\/script/gi, '<\\/script');
const core = ['src/attack.js', 'src/defense.js', 'src/model.js', 'src/dom.js', 'src/graph-routes.js', 'src/graph.js'];
const runner = { css: concat(['src/run.css', 'src/graph.css']), script: concat([...core, 'src/session.js', 'src/run-graph.js', 'src/runner.js']) };
const dataset = name => gunzipSync(fs.readFileSync(path.join(project, 'data', name + '.json.gz'))).toString('utf8');
const app = [concat([...core, 'src/export.js', 'src/history.js', 'src/test-cases.js', 'src/editor-tests.js']),
  'globalThis.ATTACK_BUILTIN = ' + dataset('enterprise-attack') + ';',
  'globalThis.D3FEND_BUILTIN = ' + dataset('d3fend') + ';',
  concat(['data/templates.js', 'src/editor.js'])].join('\n');
const substitutions = {
  STYLE: concat(['src/editor.css', 'src/graph.css']),
  RUNNER: JSON.stringify(runner).replace(/</g, '\\u003c'),
  APP: escapeScript(app)
};
const html = read('src/editor.html').replace(/<!-- (STYLE|RUNNER|APP) -->/g, (_, key) => substitutions[key]);
const dist = path.join(project, 'dist');
fs.mkdirSync(dist, { recursive: true });
fs.writeFileSync(path.join(dist, 'Playnarium.html'), html);
console.log('dist/Playnarium.html · ' + Buffer.byteLength(html) + ' байт');
