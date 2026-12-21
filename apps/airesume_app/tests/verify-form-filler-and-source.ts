import assert from 'node:assert/strict';
import {
  formatUserJobSource,
  isExtensionJobSource,
} from '../src/lib/utils/job-source-display';

async function main() {
  const sourceCases: Array<[string | null | undefined, string | null | undefined, 'ATS' | 'Extension']> = [
    ['feashliaa', 'greenhouse', 'ATS'],
    ['workable', 'workable', 'ATS'],
    ['lever', 'lever', 'ATS'],
    ['ashby', 'ashby', 'ATS'],
    ['adzuna', 'unknown', 'ATS'],
    ['jobspy', null, 'ATS'],
    ['extension', null, 'Extension'],
    ['chrome_extension', 'greenhouse', 'Extension'],
    [null, null, 'ATS'],
  ];
  for (const [src, ats, expected] of sourceCases) {
    assert.equal(formatUserJobSource(src, ats), expected, `formatUserJobSource(${src}, ${ats})`);
  }
  assert.equal(isExtensionJobSource('extension'), true);
  assert.equal(isExtensionJobSource('feashliaa', 'greenhouse'), false);

  console.log('ALL_SOURCE_DISPLAY_CHECKS_PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
