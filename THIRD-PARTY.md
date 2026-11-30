# Enterprise ATT&CK®

The checked-in file `data/enterprise-attack.json.gz` contains tactics, techniques, sub-techniques and active mitigations from Enterprise ATT&CK STIX 2.1 release **20.1** of 5 November 2026. It preserves descriptions, identifiers, statuses, and tactic and mitigation mappings. This data is a separate work governed by MITRE's terms.

- [Official Enterprise STIX bundle](https://raw.githubusercontent.com/mitre-attack/attack-stix-data/master/enterprise-attack/enterprise-attack-20.1.json)
- Upstream bundle SHA-256 `539a843a7b53ed9749740b2123dddae3726b1a4831841c32aca740b011b910b5`
- Release builds refresh both catalogs using `npm run mitre:refresh`. The script resolves Enterprise ATT&CK through the [official collection index](https://github.com/mitre-attack/attack-stix-data/blob/master/index.json).

© 2026 The MITRE Corporation. This work is reproduced and distributed with the permission of The MITRE Corporation.

The MITRE Corporation (MITRE) hereby grants you a non-exclusive, royalty-free license to use ATT&CK® for research, development, and commercial purposes. Any copy you make for such purposes is authorized provided that you reproduce MITRE's copyright designation and this license in any such copy.

[MITRE ATT&CK Terms of Use and disclaimers](https://attack.mitre.org/resources/terms-of-use/)

## MITRE D3FEND™

The checked-in file `data/d3fend.json.gz` contains identifiers, definitions and links for defensive techniques from D3FEND **1.6.0** and its published inferred mappings to Enterprise ATT&CK. The mappings reflect relationships between artifacts. The editor uses the matching versioned mappings when refreshing the ontology.

© 2025 The MITRE Corporation.

The MITRE Corporation (MITRE) hereby grants you a non-exclusive, royalty-free license to use D3FEND for research, development, and commercial purposes. Any copy you make for such purposes is authorized provided that you reproduce MITRE's copyright designation and this license in any such copy.

[MITRE D3FEND ontology and mappings](https://d3fend.mitre.org/resources/ontology/) · [MITRE D3FEND Terms of Use](https://d3fend.mitre.org/tou/)

## Russian reference text

`data/mitre-ru.json.gz` contains the unofficial Russian localization of the MITRE reference text. The editorial glossary and reviewed descriptions are in `data/mitre-ru-reviewed.json`. The offline translation script uses the Argos English→Russian model (package 1.9), with checks that preserve names, identifiers, links and commands. The model is used at build time. Source hashes bind reviewed descriptions and cached translations to the exact English records. MITRE copyright and licensing terms also accompany localized material. [Argos model index](https://github.com/argosopentech/argospm-index)
