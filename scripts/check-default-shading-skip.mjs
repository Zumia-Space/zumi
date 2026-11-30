#!/usr/bin/env node
// check:default-shading-skip (GATE-BH11-REPIN 26-11, should-fix SF-1): check-default-pair skips its round-9 outfit shading assert for any
// DEFAULT_MODELS entry with `shadingPass: false`, and only look5 ("Bộ thử 5", 3ed377d7, CoS fadbfe3adaa8 B) was granted that skip. This locks the
// skip to that one file: another outfit setting the flag turns this red. A new file, so check-default-pair.mjs keeps its pinned blob (BH-11e).
// The control row runs the same rule on a copy with a second flagged entry and must see it refused (the detector bites).
//   node scripts/check-default-shading-skip.mjs
import { createRequire } from 'node:module';

const { DEFAULT_MODELS } = createRequire(import.meta.url)('../src/main/default-model.js');
// The 26-11 restore adds the original 0910 outfit (d1183bcf, the file anh chose on 09-10, before the 16-11 pass), by the owner's word:
// "hix khôi phục áo ban đầu như model gốc cho anh càng làm càng dị thế này" (CoS GO on RESTORE-OPTIONS option a).
const GRANTED = [
  { file: 'zumi-default-look5.vrm', sha256: '3ed377d7f3861481ddcdeb74136d29f493687e76e9be9c04a2de84244b1895fd' },
  { file: 'zumi-default-0910.vrm', sha256: 'd1183bcf27bac3a587de7e383bcd8f6f4e0068e0a7c56653fa3e731e1460c372' },
];

/** The entries that skip the shading assert but were never granted it (an empty list is a pass). */
const ungranted = (models) => models.filter((m) => m.shadingPass === false && !GRANTED.some((g) => g.file === m.file && g.sha256 === m.sha256)).map((m) => m.file);

let fail = 0;
const ok = (c, name, d = '') => { console.log(`${c ? 'PASS' : 'FAIL'} ${name}${c ? '' : ` ${JSON.stringify(d)}`}`); if (!c) fail++; };
const bad = ungranted(DEFAULT_MODELS);
ok(bad.length === 0, 'only look5 (3ed377d7) and the original 0910 (d1183bcf) skip the round-9 shading assert in check-default-pair (shadingPass: false)', bad);
const mutant = [...DEFAULT_MODELS.filter((m) => m.shadingPass === false), { ...DEFAULT_MODELS.find((m) => m.id === 'zumi-look4'), shadingPass: false }];
ok(ungranted(mutant).length === 1, 'control: a second outfit with shadingPass: false is refused', ungranted(mutant));
console.log(`\ncheck:default-shading-skip ${fail ? 'FAILED' : 'passed'}`);
process.exit(fail ? 1 : 0);
