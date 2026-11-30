/**
 * TEMPORARY dev fixture — removed after the local PDF verification.
 * A representative one-page CV used to exercise the real canvas + PDF pipeline.
 */
import { CANVAS_TEMPLATES } from '@/components/cv-builder-pro/registry';

export const mockTemplate = CANVAS_TEMPLATES.find((t) => t.id === 'tpl-8') || CANVAS_TEMPLATES[0];

export const mockCv: any = {
  basics: {
    name: 'Naveen Almadhi',
    label: 'Commercial & Hospitality Operations Leader',
    email: 'almadhinaveen9@gmail.com',
    phone: '+44 7778 883993',
    url: '',
    summary:
      'Commercial and hospitality operations leader with an MSc in Strategic Marketing and MBA in Marketing & Finance, experienced across restaurant, hotel, and banking operations in the UK and India. Proven track record in driving revenue and customer satisfaction, managing stock and cost efficiency, leading and training teams, overseeing financial reconciliations and reporting, and maintaining health, safety, and regulatory compliance.',
    location: { address: '', postalCode: '', city: 'Dorchester', region: 'Dorset', countryCode: 'UK' },
    profiles: [{ network: 'LinkedIn', username: 'naveen-almadhi', url: 'https://www.linkedin.com/in/naveen-almadhi' }],
  },
  work: [
    {
      id: 'w1',
      name: 'Sanremo The Italian Restaurant',
      position: 'Restaurant Manager',
      startDate: '2025-08',
      endDate: 'Present',
      summary: '',
      highlights: [
        'Led daily restaurant operations and commercial service standards, driving guest satisfaction, quality consistency, and repeat business.',
        'Recruited, trained, supervised, and developed front-of-house staff to elevate service speed, sales execution, and guest experience.',
        'Planned staff schedules and allocated shift duties across peak periods and events to maintain strong operational coverage and cost control.',
        'Managed stock levels, purchasing, and supplier relationships to reduce waste, control costs, and maintain reliable supply.',
        'Enforced health, safety, and food hygiene compliance in line with legal standards, licensing rules, and organisational policies.',
      ],
    },
    {
      id: 'w2',
      name: 'Premier Inn',
      position: 'Duty Manager',
      startDate: '2022-04',
      endDate: '2025-08',
      summary: '',
      highlights: [
        'Oversaw front desk, housekeeping, and guest services operations, improving workflow efficiency by 15% and strengthening guest satisfaction.',
        'Handled guest enquiries and escalations efficiently, achieving a 95% satisfaction rate while reducing average response time by 20%.',
        'Managed Food & Beverage stock and inventory levels, cutting waste by 15% and improving stock turnover.',
        'Executed bank reconciliations, group bookings, and customer invoicing with 100% accuracy, reducing reconciliation errors by 25%.',
      ],
    },
  ],
  education: [
    {
      id: 'e1',
      institution: 'University of Bath',
      studyType: 'MSc',
      area: 'Strategic Marketing',
      startDate: '2017',
      endDate: '2018',
      score: '',
      courses: [],
    },
  ],
  skills: [
    { id: 's1', name: 'Operations', keywords: ['Team leadership', 'Stock control', 'Health & safety'] },
    { id: 's2', name: 'Commercial', keywords: ['Revenue growth', 'Cost control'] },
  ],
  projects: [],
  certificates: [],
  languages: [{ id: 'l1', language: 'English', fluency: 'native' }],
  awards: [],
  publications: [],
  volunteer: [],
  interests: [],
  references: [],
  metadata: {
    canvasTemplate: mockTemplate,
    canvasDesign: {
      font: 'Inter',
      fontSize: 13.5,
      spacing: 1,
      accentColor: '#0f766e',
      pageMargin: 36,
      sectionGap: 16,
      itemGap: 10,
      showContactIcons: true,
      showHeaderIcons: true,
      headerLinks: {},
      sidebarBgColor: '#f8fafc',
      pageSize: 'A4',
      dateFormat: 'MMM YYYY',
    },
    canvasZones: {
      main: [
        { id: 'z1', type: 'header-split' },
        { id: 'z2', type: 'summary-clean' },
        { id: 'z3', type: 'experience-split' },
        { id: 'z4', type: 'education-split' },
        { id: 'z5', type: 'skills-dots' },
      ],
    },
  },
};
