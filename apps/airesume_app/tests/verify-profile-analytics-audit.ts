import assert from 'node:assert/strict';
import { auditCvForJob } from '../src/lib/cv-tailoring/tailoringAudit';

const innerCvData = {
  basics: {
    name: 'Amloh Test',
    email: 'test@buildairesume.com',
  },
  work: [
    {
      name: 'Acme Corp',
      position: 'Senior Data Analyst',
      startDate: '2022-01',
      highlights: ['Reduced reporting turnaround by 40% across 12 teams.'],
    },
  ],
  education: [
    {
      institution: 'State University',
      area: 'Computer Science',
    },
  ],
  skills: [{ name: 'SQL' }, { name: 'Python' }],
};

const wrappedDoc = {
  _id: 'cv_123',
  cvType: 'master',
  title: 'Master CV',
  cvData: innerCvData,
};

const directReport = auditCvForJob(innerCvData, null);
const wrappedReport = auditCvForJob(wrappedDoc, null);

assert.equal(directReport.hasBlockers, false);
assert.equal(wrappedReport.hasBlockers, false);
assert.equal(wrappedReport.issues.length, directReport.issues.length);
assert.equal(wrappedReport.score, directReport.score);

console.log('verify-profile-analytics-audit: all checks passed');
