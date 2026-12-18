import assert from 'node:assert/strict';
import http from 'node:http';
import {
  answerFormFieldsWithAgy,
  matchOptionText,
} from '../src/lib/services/aiFormFillerService';
import {
  formatUserJobSource,
  isExtensionJobSource,
} from '../src/lib/utils/job-source-display';

async function main() {
  // 1. User-facing job source masking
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

  // 2. matchOptionText helper
  const opts = ['Select...', 'Yes, 3+ years production experience', 'No experience'];
  assert.equal(matchOptionText(opts, 'yes, 3+ years production experience'), 'Yes, 3+ years production experience');
  assert.equal(matchOptionText(opts, '3+ years'), 'Yes, 3+ years production experience');

  // 3. answerFormFieldsWithAgy against local OpenAI-compatible mock server (mirrors agy_bridge wire protocol)
  let capturedBody: any = null;
  const server = http.createServer((req, res) => {
    if (req.method === 'POST' && req.url === '/v1/chat/completions') {
      let data = '';
      req.on('data', (chunk) => {
        data += chunk;
      });
      req.on('end', () => {
        capturedBody = JSON.parse(data);
        res.writeHead(200, { 'Content-Type': 'application/json' });
        res.end(
          JSON.stringify({
            id: 'chatcmpl-test',
            object: 'chat.completion',
            choices: [
              {
                index: 0,
                message: {
                  role: 'assistant',
                  content: '```json\n{"#why_company": "I bring 5 years building Node.js payment pipelines that align directly with Stripe.", "#postgres": "yes, 3+ years", "#consent": "true"}\n```',
                },
              },
            ],
          })
        );
      });
      return;
    }
    res.writeHead(404);
    res.end();
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const address = server.address() as { port: number };
  const prevUrl = process.env.OPENAI_BASE_URL;
  const prevKey = process.env.OPENAI_API_KEY;

  try {
    process.env.OPENAI_BASE_URL = `http://127.0.0.1:${address.port}/v1`;
    process.env.OPENAI_API_KEY = 'antigravity';

    const answers = await answerFormFieldsWithAgy(
      [
        { key: '#why_company', label: 'Why Stripe?', type: 'textarea', required: true, maxLength: 140 },
        { key: '#postgres', label: 'PostgreSQL experience?', type: 'select', required: true, options: opts },
        { key: '#consent', label: 'Privacy consent', type: 'checkbox', required: true },
      ],
      {
        fullName: 'Amar Loh',
        email: 'amar@morigrid.com',
        yearsOfExperience: 5,
        skills: ['Node.js', 'PostgreSQL', 'TypeScript'],
        targetCompany: 'Stripe',
        targetJobTitle: 'Backend Engineer',
      },
      5000
    );

    assert.ok(capturedBody, 'Expected POST to /v1/chat/completions');
    assert.equal(capturedBody.model, 'gemini-4-hydrogen-low');
    assert.equal(answers['#postgres'], 'Yes, 3+ years production experience');
    assert.equal(answers['#consent'], 'true');
    assert.ok(answers['#why_company'].includes('Stripe'));
    assert.ok(answers['#why_company'].length <= 140);
  } finally {
    process.env.OPENAI_BASE_URL = prevUrl;
    process.env.OPENAI_API_KEY = prevKey;
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }

  console.log('ALL_FORM_FILLER_AND_SOURCE_CHECKS_PASSED');
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
