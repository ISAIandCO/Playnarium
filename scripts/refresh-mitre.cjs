'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { gzipSync } = require('node:zlib');
const Attack = require('../src/attack.js');

const enterpriseBase = 'https://raw.githubusercontent.com/mitre-attack/attack-stix-data/master/';
const d3fendBase = 'https://d3fend.mitre.org/ontologies/';
const ontologyPrefix = 'http://d3fend.mitre.org/ontologies/d3fend.owl#';
const snapshot = path.join(__dirname, '../data');

async function readJson(url) {
  const response = await fetch(url, { signal: AbortSignal.timeout(90000) });
  if (!response.ok) throw new Error(url + ' · HTTP ' + response.status);
  return response.json();
}

async function enterprise() {
  const index = await readJson(enterpriseBase + 'index.json');
  const versions = index.collections.find(collection => collection.name === 'Enterprise ATT&CK')?.versions || [];
  const stable = versions.filter(item => /^\d+\.\d+$/.test(item.version))
    .sort((a, b) => Attack.compareVersions(b.version, a.version))[0];
  if (!stable) throw new Error('В официальном индексе нет стабильной версии Enterprise ATT&CK.');
  const catalog = Attack.fromStix(await readJson(enterpriseBase + 'enterprise-attack/enterprise-attack-' + stable.version + '.json'));
  if (catalog.version !== stable.version || !catalog.mitigations.length || !catalog.entries.some(entry => entry.mitigations.length)) {
    throw new Error('Пакет ATT&CK не соответствует индексу или не содержит связей mitigates.');
  }
  return catalog;
}

async function d3fend() {
  const graph = (await readJson(d3fendBase + 'd3fend.json'))['@graph'];
  const version = graph.find(item => item['@id'] === 'http://d3fend.mitre.org/ontologies/d3fend.owl')?.['owl:versionInfo'];
  if (!/^\d+\.\d+\.\d+$/.test(version)) throw new Error('Не найдена стабильная версия D3FEND.');
  const data = await readJson(d3fendBase + 'd3fend/' + version + '/d3fend-full-mappings.json');
  const codes = new Map();
  const entries = [];
  for (const item of graph) {
    const id = item['d3f:d3fend-id'];
    const name = item['rdfs:label'];
    const iri = /^d3f:([a-z\d_-]+)$/i.exec(item['@id']);
    if (item['owl:deprecated'] || !/^D3-[A-Z0-9]+(?:-[A-Z0-9]+)*$/.test(id) || typeof name !== 'string' || !iri) continue;
    const description = item['d3f:definition'];
    codes.set(ontologyPrefix + iri[1], id);
    entries.push({ id, name, description: typeof description === 'string' ? description : '',
      url: 'https://d3fend.mitre.org/technique/' + iri[0] + '/' });
  }
  const links = new Map();
  for (const row of data.results.bindings) {
    if (row.framework_root_iri?.value !== ontologyPrefix + 'ATTACKEnterpriseTechnique') continue;
    const attack = row.off_tech_id?.value;
    const defense = codes.get(row.def_tech?.value);
    if (!/^T\d{4}(?:\.\d{3})?$/.test(attack) || !defense) continue;
    if (!links.has(attack)) links.set(attack, new Set());
    links.get(attack).add(defense);
  }
  if (!entries.length || !links.size) throw new Error('Пакет D3FEND не содержит защитных техник или сопоставлений.');
  const mappings = Object.fromEntries([...links].sort().map(([id, measures]) => [id, [...measures].sort()]));
  return { version, entries: entries.sort((a, b) => a.id.localeCompare(b.id)), mappings };
}

async function main() {
  const [attack, defense] = await Promise.all([enterprise(), d3fend()]);
  for (const [file, data] of [['enterprise-attack', attack], ['d3fend', defense]]) {
    fs.writeFileSync(path.join(snapshot, file + '.json.gz'), gzipSync(JSON.stringify(data), { level: 9 }));
  }
  console.log('Enterprise ATT&CK ' + attack.version + ' · ' + attack.mitigations.length + ' мер');
  console.log('D3FEND ' + defense.version + ' · ' + defense.entries.length + ' защитных техник');
}

main().catch(error => { console.error(error.message); process.exitCode = 1; });
