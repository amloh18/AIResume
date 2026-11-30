'use client';

/**
 * TEMPORARY local verification page — removed after the PDF check.
 * Renders the real canvas snapshot with a mock CV and links to the real
 * PDFService export (dev-only route).
 */
import CVSnapshotDocument from '@/components/cv-builder-pro/CVSnapshotDocument';
import { mockCv, mockTemplate } from '@/app/api/dev-cv-mock/mock-data';

export default function DevCvMockPage() {
  return (
    <main style={{ minHeight: '100vh', background: '#e5e7eb', padding: 24 }}>
      <div data-dev-toolbar style={{ maxWidth: 900, margin: '0 auto 16px', display: 'flex', gap: 12, alignItems: 'center' }}>
        <a
          href="/api/dev-cv-mock"
          style={{
            background: '#0f766e',
            color: '#fff',
            padding: '10px 16px',
            borderRadius: 8,
            fontFamily: 'Inter, sans-serif',
            fontSize: 14,
            fontWeight: 600,
            textDecoration: 'none',
          }}
        >
          Download PDF
        </a>
        <span style={{ fontFamily: 'Inter, sans-serif', fontSize: 13, color: '#374151' }}>
          Mock CV · canvas snapshot · 13.5px Inter 500 · new ink scale
        </span>
      </div>
      <div style={{ width: 794, margin: '0 auto', boxShadow: '0 8px 30px rgba(0,0,0,.15)' }}>
        <CVSnapshotDocument cvData={mockCv} template={mockTemplate} />
      </div>
    </main>
  );
}
