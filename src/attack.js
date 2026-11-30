(function () {
  'use strict';
  const format = 'playnarium-attack@1';
  const idPattern = /^(?:TA\d{4}|T\d{4}(?:\.\d{3})?)$/;
  const mitigationId = /^M\d{4}$/;
  const source = 'https://github.com/mitre-attack/attack-stix-data/blob/master/index.md';
  const copyright = '© 2026 The MITRE Corporation. This work is reproduced and distributed with the permission of The MITRE Corporation.';
  const license = "The MITRE Corporation (MITRE) hereby grants you a non-exclusive, royalty-free license to use ATT&CK® for research, development, and commercial purposes. Any copy you make for such purposes is authorized provided that you reproduce MITRE's copyright designation and this license in any such copy.";
  const terms = 'https://attack.mitre.org/resources/terms-of-use/';
  const translation = value => typeof value?.name === 'string' && typeof value.description === 'string'
    ? { ru: { name: value.name.slice(0, 300), description: value.description.slice(0, 28000) } } : {};
  const normalize = raw => {
    if (raw?.format !== format || !/^\d+\.\d+$/.test(raw.version) || !Array.isArray(raw.entries)) {
      throw new Error('Ожидается справочник Enterprise ATT&CK или официальный пакет STIX 2.1.');
    }
    const seen = new Set();
    const mitigations = [];
    const measures = new Set();
    for (const item of Array.isArray(raw.mitigations) ? raw.mitigations : []) {
      if (!mitigationId.test(item?.id) || measures.has(item.id) || typeof item.name !== 'string' || !item.name.trim()) continue;
      measures.add(item.id);
      mitigations.push({
        id: item.id, name: item.name.slice(0, 300),
        description: typeof item.description === 'string' ? item.description.slice(0, 16000) : '', ...translation(item.ru),
        url: 'https://attack.mitre.org/mitigations/' + item.id + '/'
      });
    }
    const entries = raw.entries.map(entry => {
      if (!entry || !idPattern.test(entry.id) || seen.has(entry.id) || typeof entry.name !== 'string' || !entry.name.trim()) {
        throw new Error('В справочнике есть отсутствующий или повторяющийся идентификатор.');
      }
      seen.add(entry.id);
      const [parent, sub] = entry.id.split('.');
      const kind = sub ? 'subtechnique' : parent.startsWith('TA') ? 'tactic' : 'technique';
      const path = kind === 'tactic' ? 'tactics/' + parent : 'techniques/' + parent + (sub ? '/' + sub : '');
      return {
        id: entry.id, name: entry.name.slice(0, 300), kind,
        description: typeof entry.description === 'string' ? entry.description.slice(0, 25000) : '', ...translation(entry.ru),
        status: ['revoked', 'deprecated'].includes(entry.status) ? entry.status : 'active',
        replacedBy: idPattern.test(entry.replacedBy) ? entry.replacedBy : '',
        tactics: Array.isArray(entry.tactics) ? entry.tactics.filter(id => /^TA\d{4}$/.test(id)) : [],
        mitigations: Array.isArray(entry.mitigations) ? [...new Set(entry.mitigations.filter(id => measures.has(id)))].sort() : [],
        url: 'https://attack.mitre.org/' + path + '/'
      };
    });
    if (!entries.some(entry => entry.kind === 'tactic') || !entries.some(entry => entry.kind === 'subtechnique')) {
      throw new Error('Справочник не содержит тактики или подтехники.');
    }
    return { format, version: raw.version, entries: entries.sort((a, b) => a.id.localeCompare(b.id)), mitigations };
  };

  function fromStix(bundle) {
    if (bundle?.type !== 'bundle' || !Array.isArray(bundle.objects)) throw new Error('Ожидается пакет STIX 2.1.');
    const collection = bundle.objects.find(object => object?.type === 'x-mitre-collection' && object.name === 'Enterprise ATT&CK');
    if (!collection || collection.spec_version !== '2.1') throw new Error('Выберите официальный STIX 2.1 для домена Enterprise ATT&CK.');
    const objects = new Map();
    const tactics = new Map();
    const mitigations = new Map();
    for (const object of bundle.objects) {
      if (object?.type === 'course-of-action' && !object.revoked && !object.x_mitre_deprecated) {
        const id = object.external_references?.find(item => item.source_name === 'mitre-attack' && mitigationId.test(item.external_id))?.external_id;
        if (id) mitigations.set(object.id, { id, name: object.name, description: object.description });
      }
      if (!['attack-pattern', 'x-mitre-tactic'].includes(object?.type)) continue;
      const reference = object.external_references?.find(item => item.source_name === 'mitre-attack' && idPattern.test(item.external_id));
      if (!reference) continue;
      const entry = {
        id: reference.external_id, name: object.name, description: object.description,
        status: object.revoked ? 'revoked' : object.x_mitre_deprecated ? 'deprecated' : 'active', mitigations: [],
        phases: object.kill_chain_phases?.filter(phase => phase.kill_chain_name === 'mitre-attack').map(phase => phase.phase_name) || []
      };
      objects.set(object.id, entry);
      if (object.type === 'x-mitre-tactic') tactics.set(object.x_mitre_shortname, entry.id);
    }
    for (const object of bundle.objects) {
      if (object?.type !== 'relationship' || object.revoked || object.x_mitre_deprecated) continue;
      const to = objects.get(object.target_ref);
      if (object.relationship_type === 'revoked-by') {
        const from = objects.get(object.source_ref);
        if (from && to && from.id !== to.id) from.replacedBy = to.id;
      }
      if (object.relationship_type === 'mitigates' && to?.status === 'active') {
        const measure = mitigations.get(object.source_ref);
        if (measure) to.mitigations.push(measure.id);
      }
    }
    const entries = [...objects.values()].map(({ phases, ...entry }) => ({
      ...entry, tactics: phases.map(phase => tactics.get(phase)).filter(Boolean)
    }));
    return normalize({ format, version: collection.x_mitre_version, entries, mitigations: [...mitigations.values()] });
  }

  const search = (catalog, query, kind = '', includeInactive = false) => {
    const terms = query.trim().toLowerCase().split(/\s+/);
    return catalog.entries.filter(entry => (!kind || entry.kind === kind) && (includeInactive || entry.status === 'active')
      && terms.every(term => (entry.id + ' ' + entry.name + ' ' + (entry.ru?.name || '')).toLowerCase().includes(term)));
  };

  function compareVersions(first, second) {
    const [major, minor] = first.split('.').map(Number);
    const [otherMajor, otherMinor] = second.split('.').map(Number);
    return major - otherMajor || minor - otherMinor;
  }

  const api = { format, normalize, fromStix, search, compareVersions, idPattern, source, copyright, license, terms };
  if (typeof module !== 'undefined') module.exports = api;
  else globalThis.Attack = api;
}());
