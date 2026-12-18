'use client';

import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useRouter } from 'next/navigation';
import CardNav from '@/components/landing/CardNav';
import Footer from '@/components/landing/Footer';
import { heroTopPaddingClass } from '@/components/landing/announcementBannerConfig';
import { navLinks } from '@/data/navigation';
import CVBuilderProAdapter from '@/components/cv-builder-pro/CVBuilderProAdapter';
import UtilityPanelRail, { type UtilityPanelId } from '@/components/resume-enhancer/components/UtilityPanelRail';
import { TemplateLibraryGrid } from '@/components/cv-builder-pro/components/TemplateLibraryGrid';
import { EditableField, CanvasContext } from '@/components/cv-builder-pro/components/CoreUI';
import { CANVAS_TEMPLATES, SNIPPETS, TEMPLATE_CATEGORIES, TITLE_STYLES } from '@/components/cv-builder-pro/registry';
import { initialData } from '@/lib/templates/canvas-initial-data';
import { UnifiedCVDataStructure } from '@/types/unified-cv-schema';
import {
  Sparkles,
  LayoutTemplate,
  Shuffle,
  Layers,
  ZoomIn,
  ZoomOut,
  RotateCcw,
  Sliders,
  User,
  Briefcase,
  GraduationCap,
  Award,
  Globe,
  Code2,
  FileText,
  ShieldCheck,
  ChevronRight,
  Play,
  Pause,
  ArrowRight,
  MousePointerClick,
  Palette,
  Check
} from 'lucide-react';

/* -------------------------------------------------------------------------- */
/* ReadOnlyWrapper for Step 3 TemplateLibraryGrid thumbnails                  */
/* -------------------------------------------------------------------------- */
const ReadOnlyWrapper = (props: any) => <EditableField {...props} readOnly={true} />;

/* -------------------------------------------------------------------------- */
/* Mock Persona Profiles for Sandbox                                          */
/* -------------------------------------------------------------------------- */
const MOCK_PERSONAS: Record<string, { label: string; role: string; icon: string; data: any }> = {
  tech: {
    label: 'Software & AI Architect',
    role: 'Alex Morgan — Senior Full Stack & AI Architect',
    icon: '⚡',
    data: {
      ...initialData,
      basics: {
        ...initialData.basics,
        name: 'Alex Morgan',
        title: 'Senior Full Stack & AI Architect',
        summary: 'Forward-thinking Software Architect with 7+ years designing high-throughput distributed microservices, LLM application pipelines, and real-time data platforms in TypeScript, Go, and Python. Reduced latency by 45% for 10M+ daily active users.',
      },
      skills: [
        {
          id: 'sk-t1',
          category: 'Languages & Core',
          skillsText: 'TypeScript, JavaScript, Python, Go, Rust, SQL, GraphQL',
          skills: ['TypeScript', 'JavaScript', 'Python', 'Go', 'Rust', 'SQL', 'GraphQL'],
          levels: [5, 5, 5, 4, 4, 5, 4]
        },
        {
          id: 'sk-t2',
          category: 'Frameworks & Systems',
          skillsText: 'React, Next.js, Node.js, Express, FastAPI, PyTorch, LangChain',
          skills: ['React', 'Next.js', 'Node.js', 'Express', 'FastAPI', 'PyTorch', 'LangChain'],
          levels: [5, 5, 5, 4, 4, 4, 4]
        },
        {
          id: 'sk-t3',
          category: 'Cloud, Data & DevOps',
          skillsText: 'AWS, Kubernetes, Docker, PostgreSQL, Redis, Kafka, CI/CD',
          skills: ['AWS', 'Kubernetes', 'Docker', 'PostgreSQL', 'Redis', 'Kafka', 'CI/CD'],
          levels: [4, 4, 5, 5, 4, 4, 4]
        }
      ]
    }
  },
  design: {
    label: 'Product Designer (UX/UI)',
    role: 'Elena Rostova — Lead Product & UX Designer',
    icon: '🎨',
    data: {
      ...initialData,
      basics: {
        ...initialData.basics,
        name: 'Elena Rostova',
        title: 'Lead Product & UX Designer',
        email: 'elena.design@example.com',
        location: 'London, UK / Remote',
        summary: 'Award-winning Product Designer with 6+ years driving product discovery, design systems, and mobile/web UX across fintech and SaaS platforms. Increased user activation by 38% through iterative user testing and zero-friction interaction architecture.',
      },
      experience: [
        {
          id: 'exp-d1',
          company: 'FinFlow Global',
          role: 'Lead UX Designer',
          date: '2022 - Present',
          description: '<ul><li>Spearheaded redesign of cross-border payments flow resulting in $14M ARR pipeline increase.</li><li>Created unified design system across iOS, Android, and Web reducing sprint design cycles by 35%.</li><li>Conducted 100+ usability tests and synthesized behavioural telemetry with product management.</li></ul>'
        },
        {
          id: 'exp-d2',
          company: 'Aura Studio',
          role: 'Senior UI/UX Specialist',
          date: '2019 - 2022',
          description: '<ul><li>Built end-to-end user onboarding journeys for high-growth e-commerce and creator platforms.</li><li>Authored accessibility (a11y) standards achieving WCAG 2.1 AAA compliance company-wide.</li></ul>'
        }
      ],
      skills: [
        {
          id: 'sk-d1',
          category: 'Design & Prototyping',
          skillsText: 'Figma, Design Systems, Wireframing, User Flow, Motion Design, Prototyping',
          skills: ['Figma', 'Design Systems', 'Wireframing', 'User Flow', 'Motion Design', 'Prototyping'],
          levels: [5, 5, 5, 5, 4, 5]
        },
        {
          id: 'sk-d2',
          category: 'User Research & Testing',
          skillsText: 'UX Research, Usability Testing, A/B Testing, Persona Mapping, Telemetry',
          skills: ['UX Research', 'Usability Testing', 'A/B Testing', 'Persona Mapping', 'Telemetry'],
          levels: [5, 5, 4, 5, 4]
        },
        {
          id: 'sk-d3',
          category: 'Frontend & Collaboration',
          skillsText: 'Design Tokens, HTML/CSS, Tailwind CSS, Accessibility (WCAG), Agile/Scrum',
          skills: ['Design Tokens', 'HTML/CSS', 'Tailwind CSS', 'Accessibility (WCAG)', 'Agile/Scrum'],
          levels: [4, 4, 4, 5, 5]
        }
      ]
    }
  },
  exec: {
    label: 'VP / Executive Leader',
    role: 'Marcus Vance — VP of Engineering & Operations',
    icon: '👔',
    data: {
      ...initialData,
      basics: {
        ...initialData.basics,
        name: 'Marcus Vance',
        title: 'VP of Engineering & Technology Strategy',
        email: 'm.vance@example.com',
        location: 'New York, NY',
        summary: 'Transformational Engineering Executive with 12+ years building and leading global engineering teams of 80+ engineers across 4 continents. Scaled enterprise B2B SaaS from Series A ($4M ARR) to Series D ($65M ARR) while improving system uptime to 99.99%.',
      },
      experience: [
        {
          id: 'exp-e1',
          company: 'Nexus Cloud Enterprise',
          role: 'VP of Engineering',
          date: '2021 - Present',
          description: '<ul><li>Manage $18M engineering budget, headcount planning, and multi-region infrastructure strategy.</li><li>Decreased team attrition to <4% while expanding engineering org by 140% across Americas and EMEA.</li><li>Led enterprise SOC2 Type II, ISO27001, and HIPAA compliance governance.</li></ul>'
        },
        {
          id: 'exp-e2',
          company: 'Apex Core Networks',
          role: 'Director of Software Engineering',
          date: '2017 - 2021',
          description: '<ul><li>Managed 5 core engineering tribes building real-time cloud data fabric products.</li><li>Delivered $22M enterprise renewal contract through reliable microservice platform stabilization.</li></ul>'
        }
      ],
      skills: [
        {
          id: 'sk-e1',
          category: 'Executive Leadership',
          skillsText: 'Strategic Planning, Engineering Org Design, Global Team Leadership, Headcount Planning',
          skills: ['Strategic Planning', 'Engineering Org Design', 'Global Team Leadership', 'Headcount Planning'],
          levels: [5, 5, 5, 5]
        },
        {
          id: 'sk-e2',
          category: 'Business & Operations',
          skillsText: 'P&L Management, Budgeting ($18M+), Vendor Negotiation, M&A Due Diligence',
          skills: ['P&L Management', 'Budgeting ($18M+)', 'Vendor Negotiation', 'M&A Due Diligence'],
          levels: [5, 5, 4, 4]
        },
        {
          id: 'sk-e3',
          category: 'Governance & Tech Strategy',
          skillsText: 'Enterprise Security, SOC2 / ISO27001, Cloud Architecture, DevOps & SRE Strategy',
          skills: ['Enterprise Security', 'SOC2 / ISO27001', 'Cloud Architecture', 'DevOps & SRE Strategy'],
          levels: [5, 5, 4, 4]
        }
      ]
    }
  }
};

/* -------------------------------------------------------------------------- */
/* Color Accent Presets                                                       */
/* -------------------------------------------------------------------------- */
const ACCENT_COLORS = [
  { id: 'lime', name: 'Forest Lime', color: '#013f2e', bg: 'bg-[#013f2e]' },
  { id: 'emerald', name: 'Emerald', color: '#10b981', bg: 'bg-[#10b981]' },
  { id: 'sapphire', name: 'Sapphire Blue', color: '#2563eb', bg: 'bg-[#2563eb]' },
  { id: 'violet', name: 'Royal Violet', color: '#8b5cf6', bg: 'bg-[#8b5cf6]' },
  { id: 'rose', name: 'Rose Crimson', color: '#f43f5e', bg: 'bg-[#f43f5e]' },
  { id: 'amber', name: 'Sunset Amber', color: '#f59e0b', bg: 'bg-[#f59e0b]' },
  { id: 'dark', name: 'Obsidian Black', color: '#18181b', bg: 'bg-[#18181b]' },
];

/* -------------------------------------------------------------------------- */
/* Snippet Categories                                                         */
/* -------------------------------------------------------------------------- */
const SNIPPET_GROUPS = [
  { id: 'Header', label: 'Headers', icon: User },
  { id: 'Summary', label: 'Summaries', icon: FileText },
  { id: 'Experience', label: 'Experience', icon: Briefcase },
  { id: 'Skills', label: 'Skills', icon: Code2 },
  { id: 'Education', label: 'Education', icon: GraduationCap },
  { id: 'Projects', label: 'Projects', icon: Layers },
  { id: 'Certifications', label: 'Certs', icon: Award },
  { id: 'Languages', label: 'Languages', icon: Globe },
];

/* -------------------------------------------------------------------------- */
/* Auto-Demo Tour Sequence Steps                                              */
/* -------------------------------------------------------------------------- */
const AUTO_TOUR_STEPS = [
  { tplIndex: 0, personaKey: 'tech', color: '#013f2e', desc: 'Minimalist Single Column (ATS Optimized)' },
  { tplIndex: 1, personaKey: 'tech', color: '#013f2e', desc: 'Modern Split 2-Column Layout' },
  { tplIndex: 2, personaKey: 'design', color: '#10b981', desc: 'Professional Sidebar Left Panel' },
  { tplIndex: 4, personaKey: 'tech', color: '#2563eb', desc: 'Two Column 50/50 Architecture' },
  { tplIndex: 5, personaKey: 'exec', color: '#013f2e', desc: 'Harvard Executive Academic Format' },
  { tplIndex: 6, personaKey: 'design', color: '#8b5cf6', desc: 'Designer Portfolio Timeline Style' },
  { tplIndex: 9, personaKey: 'exec', color: '#10b981', desc: 'Header & Right Sidebar Hybrid' },
  { tplIndex: 12, personaKey: 'tech', color: '#013f2e', desc: 'Dense One-Pager Hybrid Layout' },
];

export default function ExploreStudioClient() {
  const router = useRouter();

  // Studio Active States
  const [activeUtilityPanel, setActiveUtilityPanel] = useState<UtilityPanelId | null>(null);
  const [activeDoc, setActiveDoc] = useState<'cv' | 'cover-letter'>('cv');
  const [activePersonaKey, setActivePersonaKey] = useState<string>('tech');
  const [selectedSnippetCategory, setSelectedSnippetCategory] = useState<string>('Header');
  const [accentColor, setAccentColor] = useState<string>('#013f2e');
  const [zoomLevel, setZoomLevel] = useState<number>(0.92);
  const [canvasTheme, setCanvasTheme] = useState<'light' | 'dark'>('light');

  // Auto / Manual Demo State
  const [isAutoDemo, setIsAutoDemo] = useState<boolean>(true);
  const [tourIndex, setTourIndex] = useState<number>(0);
  const [userIntervened, setUserIntervened] = useState<boolean>(false);
  const idleTimerRef = useRef<NodeJS.Timeout | null>(null);

  // Active CV Data & Template
  const [cvData, setCvData] = useState<UnifiedCVDataStructure>(MOCK_PERSONAS.tech.data);
  const [activeTemplate, setActiveTemplate] = useState<any>(() => {
    const raw = CANVAS_TEMPLATES[0] as any;
    return {
      ...raw,
      id: raw.id,
      _id: raw.id,
      name: raw.name,
      type: raw.type,
      zones: JSON.parse(JSON.stringify(raw.zones)),
      titleStyle: raw.titleStyle,
      sidebarTitleStyle: raw.sidebarTitleStyle || 'sidebar-default',
      globalStyles: {
        primaryColor: raw.preferredAccentColor || '#013f2e',
        fontFamily: raw.preferredFont || 'Inter',
      },
    };
  });

  // Canvas-normalized data for CanvasContext (used by EditableField in thumbnails).
  // MOCK_PERSONAS data is already in canvas format (has .experience[], .basics.title, etc.)
  // so we use it directly — calling normalizeCvDataForCanvas would corrupt canvas-format fields.
  const canvasData = useMemo(() => cvData as any, [cvData]);

  // Handle User Manual Intervention (Pauses auto demo)
  const handleUserIntervention = useCallback(() => {
    setUserIntervened(true);
    setIsAutoDemo(false);

    // Clear any existing idle timeout
    if (idleTimerRef.current) {
      clearTimeout(idleTimerRef.current);
    }

    // Auto-resume after 7 seconds of inactivity
    idleTimerRef.current = setTimeout(() => {
      setUserIntervened(false);
      setIsAutoDemo(true);
    }, 7000);
  }, []);

  // When mouse leaves the studio container -> resume auto demo faster (3s)
  const handleMouseLeaveStudio = useCallback(() => {
    if (idleTimerRef.current) {
      clearTimeout(idleTimerRef.current);
    }
    idleTimerRef.current = setTimeout(() => {
      setUserIntervened(false);
      setIsAutoDemo(true);
    }, 3000);
  }, []);

  // Auto-Tour Cycling Effect
  useEffect(() => {
    if (!isAutoDemo) return;

    const interval = setInterval(() => {
      setTourIndex((prev) => {
        const next = (prev + 1) % AUTO_TOUR_STEPS.length;
        const step = AUTO_TOUR_STEPS[next];
        const tplDef = CANVAS_TEMPLATES[step.tplIndex] || CANVAS_TEMPLATES[0];

        // Apply tour state
        setActivePersonaKey(step.personaKey);
        setCvData(MOCK_PERSONAS[step.personaKey].data);
        setAccentColor(step.color);
        setActiveTemplate({
          ...(tplDef as any),
          id: tplDef.id,
          _id: tplDef.id,
          name: tplDef.name,
          type: tplDef.type,
          zones: JSON.parse(JSON.stringify(tplDef.zones)),
          titleStyle: tplDef.titleStyle,
          sidebarTitleStyle: (tplDef as any).sidebarTitleStyle || 'sidebar-default',
          globalStyles: {
            primaryColor: step.color,
            fontFamily: (tplDef as any).preferredFont || 'Inter',
          }
        });

        return next;
      });
    }, 4500);

    return () => clearInterval(interval);
  }, [isAutoDemo]);

  // Handle Template Select (Manual)
  const handleSelectTemplate = (templateDef: any) => {
    handleUserIntervention();
    // Strip stale canvas metadata so the showcase canvas mounts the newly selected
    // template's exact column/sidebar zone structure instead of keeping previous zones.
    setCvData((prev: any) => {
      if (!prev?.metadata) return prev;
      const { metadata: _ignored, ...rest } = prev;
      return rest;
    });
    setActiveTemplate({
      ...templateDef,
      id: templateDef.id,
      _id: templateDef.id,
      name: templateDef.name,
      type: templateDef.type,
      zones: JSON.parse(JSON.stringify(templateDef.zones)),
      titleStyle: templateDef.titleStyle,
      sidebarTitleStyle: templateDef.sidebarTitleStyle || 'sidebar-default',
      globalStyles: {
        primaryColor: templateDef.preferredAccentColor || accentColor,
        fontFamily: templateDef.preferredFont || 'Inter',
      }
    });
  };

  // Handle Snippet Swap (Manual)
  const handleSwapSnippet = (snippetId: string, category: string) => {
    handleUserIntervention();
    if (!activeTemplate || !activeTemplate.zones) return;

    const newZones = JSON.parse(JSON.stringify(activeTemplate.zones));
    let swapped = false;

    Object.keys(newZones).forEach((zoneId) => {
      const list = newZones[zoneId] || [];
      for (let i = 0; i < list.length; i++) {
        const existingId = list[i];
        const existingDef = SNIPPETS[existingId];
        if (existingDef && existingDef.category === category) {
          list[i] = snippetId;
          swapped = true;
          break;
        }
      }
    });

    if (!swapped) {
      const targetZone = newZones.main ? 'main' : Object.keys(newZones)[0];
      if (targetZone) {
        newZones[targetZone] = newZones[targetZone] || [];
        newZones[targetZone].push(snippetId);
      }
    }

    setActiveTemplate({
      ...activeTemplate,
      zones: newZones
    });
  };

  // Snippets in currently selected category
  const snippetsInCategory = useMemo(() => {
    return Object.values(SNIPPETS).filter((s) => s.category === selectedSnippetCategory);
  }, [selectedSnippetCategory]);

  // Wire UtilityPanelRail window events to the studio drawer
  useEffect(() => {
    const onOpenTemplates = () => {
      handleUserIntervention();
      setActiveUtilityPanel('layout');
    };
    const onOpenAnalysis = () => {
      handleUserIntervention();
      setActiveUtilityPanel('analysis');
    };
    const onOpenMori = () => {
      handleUserIntervention();
      setActiveUtilityPanel('mori');
    };
    const onSetSidebar = (e: Event) => {
      handleUserIntervention();
      const detail = (e as CustomEvent<string>).detail;
      if (detail === 'sections') setActiveUtilityPanel('sections');
      else if (detail === 'data') setActiveUtilityPanel('json');
      else setActiveUtilityPanel('design');
    };
    const onClosePanel = () => {
      setActiveUtilityPanel(null);
    };
    const onNextStep = () => {
      router.push(`/welcome?template=${activeTemplate.id || activeTemplate._id}`);
    };

    window.addEventListener('open-templates', onOpenTemplates);
    window.addEventListener('open-analysis-panel', onOpenAnalysis);
    window.addEventListener('open-mori-panel', onOpenMori);
    window.addEventListener('set-builder-sidebar', onSetSidebar);
    window.addEventListener('close-utility-panel', onClosePanel);
    window.addEventListener('editor-next-step', onNextStep);
    return () => {
      window.removeEventListener('open-templates', onOpenTemplates);
      window.removeEventListener('open-analysis-panel', onOpenAnalysis);
      window.removeEventListener('open-mori-panel', onOpenMori);
      window.removeEventListener('set-builder-sidebar', onSetSidebar);
      window.removeEventListener('close-utility-panel', onClosePanel);
      window.removeEventListener('editor-next-step', onNextStep);
    };
  }, [activeTemplate, router, handleUserIntervention]);

  return (
    <div className="min-h-screen bg-[#0f140c] text-white selection:bg-[#013f2e] selection:text-black">
      {/* Main Landing Navbar */}
      <CardNav
        logo="AIResume"
        links={navLinks}
        withBanner={false}
        onCtaClick={() => router.push('/sign-in')}
      />

      {/* Hero Header */}
      <section className={`${heroTopPaddingClass(false)} pb-8 px-4 sm:px-6 max-w-[1700px] mx-auto text-left transition-[padding] duration-300`}>
        <div className="mb-5 flex justify-start">
          <svg width="48" height="24" viewBox="0 0 48 24" fill="none" className="text-[#36D39B]">
            <path
              d="M2 12C8 4 12 20 18 12C24 4 28 20 34 12C40 4 46 12 46 12"
              stroke="currentColor"
              strokeWidth="3"
              strokeLinecap="round"
            />
          </svg>
        </div>

        <h1 className="tablet:!text-[2.5rem] desktop:!text-[3rem] font-extrabold text-[#F5F7F7] tracking-tighter max-w-5xl mb-4 text-left text-4xl! tracking-normal!">
          Visual Editor{' '}
          <span className="text-transparent bg-clip-text bg-gradient-to-r from-[#36D39B] via-[#4DDCB0] to-[#86E8D1]">
            Studio &amp; Templates.
          </span>
        </h1>

        <p className="text-base sm:text-lg text-gray-300 font-normal max-w-3xl leading-relaxed text-left">
          Explore our live canvas architecture with real section toolbars, hover handles, modular snippet gravity, and live layout thumbnails.
        </p>
      </section>

      {/* Main Studio Container with Step 3 Editor Layout */}
      <section
        onMouseEnter={handleUserIntervention}
        onMouseMove={handleUserIntervention}
        onMouseLeave={handleMouseLeaveStudio}
        className="px-3 sm:px-6 pb-20 max-w-[1700px] mx-auto"
      >
        <div className="dark bg-[#141810] border border-white/15 rounded-3xl overflow-hidden shadow-2xl flex flex-col md:flex-row h-[820px]">
          {/* LEFT: Live CV / Cover Letter Preview (Dashboard Editor style, filled with mock details) */}
          <div className="flex-1 min-w-0 min-h-0 h-full flex flex-col bg-[#141810] overflow-hidden">
            {activeDoc === 'cv' ? (
              <div className="flex-1 min-h-0 w-full h-full overflow-auto">
                <CVBuilderProAdapter
                  key={activeTemplate.id || activeTemplate._id}
                  cvData={cvData}
                  template={activeTemplate}
                  theme={canvasTheme}
                  readOnly={false}
                  onDataChange={(updated) => {
                    handleUserIntervention();
                    setCvData(updated);
                  }}
                  onTemplateChange={(updatedTpl) => {
                    handleUserIntervention();
                    setActiveTemplate(updatedTpl);
                  }}
                />
              </div>
            ) : (
              <div className="flex-1 min-h-0 w-full h-full overflow-auto flex items-start justify-center p-6 sm:p-10 bg-[#141810]">
                <div className="w-full max-w-[680px] bg-white text-gray-900 rounded-xl shadow-2xl p-8 sm:p-12 space-y-5 text-sm leading-relaxed">
                  <div className="flex items-start justify-between border-b border-gray-200 pb-4">
                    <div>
                      <h2 className="text-xl font-extrabold text-gray-900">
                        {cvData.basics?.name || 'Alex Morgan'}
                      </h2>
                      <p className="text-xs font-semibold text-[#013f2e] mt-0.5">
                        {cvData.basics?.label || 'Senior Full Stack & AI Architect'}
                      </p>
                    </div>
                    <div className="text-right text-xs text-gray-500">
                      <p>{cvData.basics?.email || 'alex.morgan@example.com'}</p>
                      <p>{cvData.basics?.location?.city || 'San Francisco, CA'}</p>
                    </div>
                  </div>
                  <p className="text-gray-700">Dear Hiring Manager,</p>
                  <p className="text-gray-700">
                    I am excited to apply for the Senior Full Stack &amp; AI Architect position. With over 7 years of experience architecting high-throughput distributed microservices, LLM pipelines, and real-time Next.js platforms, I have consistently reduced latency by up to 45% and scaled products to millions of active users.
                  </p>
                  <p className="text-gray-700">
                    At TechNova Solutions, I designed modular Kafka data pipelines and led cross-functional engineering teams to deliver 25% higher operational efficiency. I would welcome the opportunity to bring this same product rigor and technical depth to your team.
                  </p>
                  <p className="text-gray-700 pt-2">
                    Best regards,
                    <br />
                    <strong className="text-gray-900">{cvData.basics?.name || 'Alex Morgan'}</strong>
                  </p>
                </div>
              </div>
            )}
          </div>

          {/* RIGHT: Collapsible Utility Panel + Side Tiles Rail (matching Dashboard Editor) */}
          <div className="flex flex-col-reverse md:flex-row items-stretch shrink-0 p-2 md:p-3 gap-2 bg-[#141810] border-t md:border-t-0 md:border-l border-white/[0.06]">
            {activeUtilityPanel && (
              <div className="w-full md:w-[340px] h-[340px] md:h-full rounded-2xl border border-white/10 bg-[#10150d] flex flex-col overflow-hidden">
                <div className="flex-1 p-4 overflow-y-auto custom-scrollbar space-y-4">
                  {activeUtilityPanel === 'layout' && (
                    <div className="space-y-3">
                      <div className="flex items-center justify-between pb-1 border-b border-white/10">
                        <span className="text-xs font-extrabold uppercase tracking-wider text-gray-300 flex items-center gap-1.5">
                          <LayoutTemplate className="w-3.5 h-3.5 text-emerald-400" />
                          Live Template Thumbnails
                        </span>
                        <span className="text-[10px] text-gray-500 font-mono">
                          {CANVAS_TEMPLATES.length} Layouts
                        </span>
                      </div>
                      <CanvasContext.Provider value={{ cvData: canvasData }}>
                        <TemplateLibraryGrid
                          compact
                          useSampleData
                          activeTemplateId={activeTemplate.id || activeTemplate._id}
                          onSelect={handleSelectTemplate}
                          cvData={canvasData}
                          ReadOnlyWrapper={ReadOnlyWrapper}
                          design={{ accentColor, font: 'Inter' }}
                        />
                      </CanvasContext.Provider>
                    </div>
                  )}

                  {activeUtilityPanel === 'sections' && (
                    <div className="space-y-4">
                      <div>
                        <h3 className="text-xs font-extrabold uppercase tracking-wider text-white flex items-center gap-1.5 mb-1">
                          <Layers className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Modular Section Snippets</span>
                        </h3>
                        <p className="text-[11px] text-gray-400">
                          Click any snippet to swap that block style into the live resume.
                        </p>
                      </div>
                      <div className="grid grid-cols-4 gap-1.5">
                        {SNIPPET_GROUPS.map((grp) => {
                          const Icon = grp.icon;
                          const active = selectedSnippetCategory === grp.id;
                          return (
                            <button
                              key={grp.id}
                              onClick={() => {
                                handleUserIntervention();
                                setSelectedSnippetCategory(grp.id);
                              }}
                              className={`p-2 rounded-xl text-[11px] font-bold flex flex-col items-center gap-1 transition-all cursor-pointer ${
                                active
                                  ? 'bg-[#013f2e] text-white font-extrabold shadow-sm'
                                  : 'bg-white/5 text-gray-300 border border-white/10 hover:bg-white/10'
                              }`}
                            >
                              <Icon className="w-3.5 h-3.5" />
                              <span className="truncate">{grp.id}</span>
                            </button>
                          );
                        })}
                      </div>
                      <div className="space-y-2 pt-2">
                        <div className="text-xs font-bold text-gray-300 flex items-center justify-between">
                          <span>{selectedSnippetCategory} Variations:</span>
                          <span className="text-[10px] text-emerald-400 font-bold">{snippetsInCategory.length} styles</span>
                        </div>
                        <div className="space-y-2">
                          {snippetsInCategory.map((snip) => (
                            <div
                              key={snip.id}
                              className="p-3 rounded-2xl border border-white/10 bg-white/[0.02] hover:bg-white/[0.05] transition-all flex items-center justify-between gap-3"
                            >
                              <div>
                                <div className="text-xs font-bold text-white">{snip.name}</div>
                                <div className="text-[10px] text-gray-400 font-mono">ID: {snip.id}</div>
                              </div>
                              <button
                                onClick={() => handleSwapSnippet(snip.id, snip.category)}
                                className="px-3 py-1.5 rounded-xl bg-white/10 hover:bg-[#013f2e] text-white text-xs font-bold transition-all shrink-0 flex items-center gap-1 cursor-pointer"
                              >
                                <span>Swap</span>
                                <ArrowRight className="w-3 h-3" />
                              </button>
                            </div>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}

                  {activeUtilityPanel === 'design' && (
                    <div className="space-y-5">
                      <div className="flex items-center justify-between">
                        <span className="text-xs font-bold text-gray-300">Canvas Theme</span>
                        <button
                          onClick={() => setCanvasTheme((t) => (t === 'light' ? 'dark' : 'light'))}
                          className="px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-gray-200 text-xs font-semibold cursor-pointer"
                        >
                          {canvasTheme === 'light' ? '☀️ Paper' : '🌙 Dark'}
                        </button>
                      </div>
                      <div className="space-y-2">
                        <label className="text-xs font-bold text-gray-300 block">
                          Accent Color Theme:
                        </label>
                        <div className="grid grid-cols-4 gap-2">
                          {ACCENT_COLORS.map((col) => (
                            <button
                              key={col.id}
                              onClick={() => {
                                handleUserIntervention();
                                setAccentColor(col.color);
                                setActiveTemplate({
                                  ...activeTemplate,
                                  globalStyles: {
                                    ...activeTemplate.globalStyles,
                                    primaryColor: col.color,
                                  },
                                });
                              }}
                              className={`p-2 rounded-xl border flex flex-col items-center gap-1.5 transition-all cursor-pointer ${
                                accentColor === col.color
                                  ? 'border-emerald-400 bg-white/10 shadow-sm'
                                  : 'border-white/10 bg-white/[0.02] hover:border-white/20'
                              }`}
                            >
                              <div className={`w-5 h-5 rounded-full ${col.bg} border border-white/20`} />
                              <span className="text-[10px] text-gray-300 font-medium truncate w-full text-center">
                                {col.name}
                              </span>
                            </button>
                          ))}
                        </div>
                      </div>
                      <div className="space-y-2 pt-2 border-t border-white/10">
                        <label className="text-xs font-bold text-gray-300 block">
                          Section Heading Typography:
                        </label>
                        <div className="grid grid-cols-2 gap-2">
                          {[
                            { id: 'minimal', label: 'Minimalist Clean' },
                            { id: 'standard', label: 'Standard Line' },
                            { id: 'accent', label: 'Accent Border' },
                            { id: 'lines', label: 'Double Lines' },
                            { id: 'designer', label: 'Designer Modern' },
                            { id: 'harvard', label: 'Harvard Academic' },
                          ].map((st) => (
                            <button
                              key={st.id}
                              onClick={() => {
                                handleUserIntervention();
                                setActiveTemplate({
                                  ...activeTemplate,
                                  titleStyle: st.id,
                                });
                              }}
                              className={`p-2.5 rounded-xl border text-xs font-semibold text-left transition-all cursor-pointer ${
                                activeTemplate.titleStyle === st.id
                                  ? 'border-emerald-400 bg-emerald-500/10 text-emerald-300'
                                  : 'border-white/10 bg-white/[0.02] text-gray-300 hover:bg-white/[0.05]'
                              }`}
                            >
                              {st.label}
                            </button>
                          ))}
                        </div>
                      </div>
                    </div>
                  )}

                  {activeUtilityPanel === 'analysis' && (
                    <div className="space-y-4">
                      <div className="p-4 rounded-2xl bg-[#013f2e]/25 border border-emerald-500/30 text-center space-y-2">
                        <div className="w-11 h-11 rounded-full bg-emerald-500/20 text-emerald-300 font-black text-sm flex items-center justify-center mx-auto">
                          96%
                        </div>
                        <div className="text-xs font-bold text-white">ATS Compatibility Verified</div>
                        <p className="text-[11px] text-gray-300 leading-snug">
                          Greenhouse, Workday &amp; Lever validated semantic tokens.
                        </p>
                      </div>
                      <div className="space-y-2">
                        <label className="text-xs font-bold text-gray-300 block">
                          Switch Demo Persona:
                        </label>
                        {Object.entries(MOCK_PERSONAS).map(([key, p]) => (
                          <button
                            key={key}
                            onClick={() => {
                              handleUserIntervention();
                              setActivePersonaKey(key);
                              setCvData(p.data);
                            }}
                            className={`w-full p-3 rounded-2xl border text-left flex items-center justify-between transition-all cursor-pointer ${
                              activePersonaKey === key
                                ? 'border-emerald-400 bg-emerald-500/10 text-white'
                                : 'border-white/10 bg-white/[0.02] hover:bg-white/[0.05] text-gray-300'
                            }`}
                          >
                            <div className="flex items-center gap-2.5">
                              <span className="text-lg">{p.icon}</span>
                              <div>
                                <div className="text-xs font-bold">{p.label}</div>
                                <div className="text-[10px] text-gray-400">{p.role}</div>
                              </div>
                            </div>
                            {activePersonaKey === key && (
                              <Check className="w-4 h-4 text-emerald-400" />
                            )}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {activeUtilityPanel === 'mori' && (
                    <div className="space-y-3">
                      <div className="flex items-center gap-2 text-xs font-extrabold uppercase tracking-wider text-white">
                        <Sparkles className="w-3.5 h-3.5 text-lime-400" />
                        <span>Mori AI Co-Pilot</span>
                      </div>
                      <p className="text-[11px] text-gray-400">
                        In the full editor, Mori rewrites bullets, injects ATS keywords, and tailors your CV to any job description in one click.
                      </p>
                      <button
                        onClick={() => router.push(`/welcome?template=${activeTemplate.id || activeTemplate._id}`)}
                        className="w-full py-2.5 px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold transition-colors cursor-pointer"
                      >
                        Try Mori AI in Full Editor →
                      </button>
                    </div>
                  )}

                  {activeUtilityPanel === 'json' && (
                    <div className="space-y-2">
                      <div className="text-xs font-extrabold uppercase tracking-wider text-gray-300">
                        Live Unified CV JSON
                      </div>
                      <pre className="text-[10px] font-mono text-emerald-300 bg-black/50 border border-white/10 rounded-xl p-3 overflow-x-auto max-h-[600px]">
                        {JSON.stringify(cvData, null, 2)}
                      </pre>
                    </div>
                  )}
                </div>

                <div className="p-3 border-t border-white/10 bg-black/40">
                  <button
                    onClick={() => router.push(`/welcome?template=${activeTemplate.id || activeTemplate._id}`)}
                    className="w-full py-2.5 rounded-xl bg-[#013f2e] hover:bg-[#02523c] text-white font-extrabold text-xs uppercase tracking-wider transition-all flex items-center justify-center gap-2 cursor-pointer"
                  >
                    <span>Build Resume With This Template</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            <UtilityPanelRail
              activePanel={activeUtilityPanel}
              activeDocument={activeDoc}
              onActiveDocumentChange={setActiveDoc}
              documentSwitchEnabled={true}
              hasCoverLetter={true}
              disabledPanels={activeDoc === 'cover-letter' ? ['json'] : undefined}
              hideStepTiles={true}
            />
          </div>
        </div>
      </section>

      {/* Footer from Landing Page */}
      <Footer />
    </div>
  );
}
