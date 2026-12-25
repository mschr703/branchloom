import { expect, it } from 'vitest';
import { runWords } from '../../src/main/run-words';

it.each([
  ['Done.\r\r\nHandoff\r\nNew: A\r\nUse: B\r\nChecked: C\r\nOpen: D\r\n[JARVIS_STEP_DONE]', 'Done. · A · B · C · D'],
  ['**Handoff**\n- **New:** Two bridges\n- **Open:** Railings', 'Two bridges · Railings'],
  ['…runs through. [JARVIS_STEP…', '…runs through. …'],
  ['…STEP_DONE] Finished. The display…', '… Finished. The display…'],
  ['Looks right. [BRANCHLOOM_REVIEW_PASS]', 'Looks right.'],
  ['\x1b[32mAgent\x1b[0m checked:\n\topen questions stay', 'Agent checked: open questions stay'],
  ['Done.\n\nProof\n1 | shown | file a.ts | const a = 1;\n2 | open | no phone\n\nHandoff\nNew: A', 'Done. · A'],
  ['ls | grep a | wc', 'ls | grep a | wc'],
  ['The new handoff works. [x] done', 'The new handoff works. [x] done'],
  ['', ''],
])('reads %j', (output, words) => { expect(runWords(output)).toBe(words); });
