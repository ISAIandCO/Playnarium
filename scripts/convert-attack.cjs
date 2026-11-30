'use strict';
const fs = require('node:fs');
const path = require('node:path');
const { gzipSync } = require('node:zlib');
const { fromStix } = require('../src/attack.js');

const input = process.argv[2];
if (!input) {
  console.error('Использование: npm run attack:convert -- путь-к-enterprise-attack.json');
  process.exit(1);
}
const catalog = fromStix(JSON.parse(fs.readFileSync(input, 'utf8')));
const target = path.join(__dirname, '../data/enterprise-attack.json.gz');
fs.writeFileSync(target, gzipSync(JSON.stringify(catalog), { level: 9 }));
console.log('Enterprise ATT&CK ' + catalog.version + ' · ' + catalog.entries.length + ' записей');
