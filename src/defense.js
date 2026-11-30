(function () {
  'use strict';
  const source = 'https://d3fend.mitre.org/resources/ontology/';
  const terms = 'https://d3fend.mitre.org/tou/';
  const copyright = '© 2025 The MITRE Corporation.';
  const license = "The MITRE Corporation (MITRE) hereby grants you a non-exclusive, royalty-free license to use D3FEND for research, development, and commercial purposes. Any copy you make for such purposes is authorized provided that you reproduce MITRE's copyright designation and this license in any such copy.";

  function candidates(catalog, d3fend, techniques) {
    const byAttack = new Map(catalog.entries.map(entry => [entry.id, entry]));
    const mitigations = new Set();
    const countermeasures = new Set();
    for (const id of techniques || []) {
      const entry = byAttack.get(id);
      if (!entry || entry.status !== 'active' || entry.kind === 'tactic') continue;
      for (const measure of entry.mitigations) mitigations.add(measure);
      for (const measure of d3fend.mappings[id] || []) countermeasures.add(measure);
    }
    return [
      ...catalog.mitigations.filter(item => !techniques || mitigations.has(item.id))
        .map(item => ({ ...item, kind: 'ATT&CK Mitigations' })),
      ...d3fend.entries.filter(item => !techniques || countermeasures.has(item.id))
        .map(item => ({ ...item, kind: 'D3FEND' }))
    ];
  }

  const api = { candidates, source, terms, copyright, license };
  if (typeof module !== 'undefined') module.exports = api;
  else globalThis.Defense = api;
}());
