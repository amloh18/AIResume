'use client';


import React, { useState, useEffect, useImperativeHandle, forwardRef, useMemo, useCallback, useRef } from 'react';
import { createPortal } from 'react-dom';
import { GripVertical, Download, Plus, LayoutTemplate, Save, RefreshCw, Layers, Check, Search, Filter, Briefcase, PlusCircle, Trash2, ChevronUp, ChevronDown, ImageIcon, ArrowRight, Loader2, PlayCircle, Eye, MousePointer2, Wand2, Quote, FileText, Palette, FileJson, X, Sparkles, Copy, CopyCheck, AlertCircle, Undo, Redo, Bug } from 'lucide-react';
import { CANVAS_TEMPLATES, SNIPPETS, TITLE_STYLES, SNIPPET_FAMILIES, ATS_SNIPPETS } from './registry';
import { EditableField, CanvasSnippet, CanvasZone, StaticLayoutRenderer, FloatingToolbar, CanvasToolRail, CanvasContext } from './components/CoreUI';
import { AnalysisHighlightOverlay } from './components/AnalysisHighlightOverlay';
import { TemplateLibraryGrid } from './components/TemplateLibraryGrid';
import { JSONSidebarViewer } from './components/JSONSidebarViewer';
import { SnippetPreviewFrame } from './components/SnippetPreviewFrame';
import { SectionTemplateCarouselOverlay } from './components/SectionTemplateCarouselOverlay';
import ListEntry from './components/ListEntry';
import { generateId, setNestedValue, getNestedValue, escapeRegExp } from './helpers';
import {
  MOVE_ANIM_MS,
  MOVE_ANIM_EASING,
  PAGE_KEYFRAMES,
  SECTION_KEYFRAMES,
  snapshotCanvasMove,
  playCanvasMove,
  type CanvasMoveSnapshot,
} from './canvas-move-animation';
import { usePaymentModal } from '@/contexts/PaymentModalContext';
import { analyzeText } from '@/lib/grammar/engine';
import { computeCanvasLayoutMetrics, workspacePaddingYFor } from './layout-utils';
import { buildHybridBands, legacyHybridOrders, moveToEndOfHybridFlow, nextHybridOrder, type HybridBand } from './hybrid-flow';
import { selectionAfterSnippetRemoval } from './canvas-selection';
import { getPageDimensions } from '@/lib/templates/page-dimensions';
import { DOCUMENT_MIN_BASE_FONT_SIZE, DOCUMENT_TYPOGRAPHY_CSS } from '@/lib/templates/document-typography';
import { LayoutDebugOverlay, type DebugBlock, type LayoutDebugInfo } from './LayoutDebugOverlay';
import { DEFAULT_UNIFIED_CV_DATA } from '@/types/unified-cv-schema';
import { getSnippetStylePreviewData } from '@/lib/templates/canvas-initial-data';
import { useUserData } from '@/lib/hooks/useUserData';
import { useCanvasFit, ZOOM_STEP, ZOOM_WHEEL_SENSITIVITY } from '@/hooks/useCanvasFit';
import { useCanvasPinchZoom } from '@/hooks/useCanvasPinchZoom';
import toast from '@/lib/hot-toast';
import { useResumeEnhancerSafe } from '@/contexts/ResumeEnhancerContext';
import { fluencyToLevel, ensureCanvasListShapes, coerceLanguagesForEdit, coerceInterestsForEdit, coerceSkillsForEdit } from '@/lib/utils/cv-snippet-data';
import {
  TOP_SANS_SERIF_FONTS,
  TOP_SERIF_FONTS,
  ALL_DOCUMENT_FONTS,
  getDocumentFontStack,
  DOCUMENT_GOOGLE_FONTS_URL,
} from '@/lib/templates/document-fonts';
const ReadOnlyWrapper = (props: any) => <EditableField {...props} readOnly={true} />;
const EditableWrapper = EditableField;

const LIST_SNIPPET_CATEGORIES = ['Experience', 'Education', 'Projects', 'Certifications', 'Awards', 'Publications', 'Volunteer', 'References'];
const SEEDABLE_LIST_CATEGORIES = [...LIST_SNIPPET_CATEGORIES, 'Languages', 'Interests', 'Skills'];

const getCollectionNameForCategory = (category?: string) => {
  const key = (category || '').toLowerCase();
  const collectionMap: Record<string, string> = {
    experience: 'experience',
    education: 'education',
    projects: 'projects',
    certifications: 'certifications',
    awards: 'awards',
    publications: 'publications',
    volunteer: 'volunteer',
    references: 'references',
    languages: 'languages',
    interests: 'interests',
    skills: 'skills',
  };

  return collectionMap[key] || key;
};

const createDefaultListEntry = (category?: string) => {
  const key = getCollectionNameForCategory(category);
  if (key === 'experience') return { id: generateId(), company: 'New Company', role: 'Job Title', date: 'Date', description: '<ul><li>Describe your responsibilities and achievements here.</li></ul>' };
  if (key === 'education') return { id: generateId(), institution: 'Institution Name', degree: 'Degree', date: 'Date', description: 'Additional details.' };
  if (key === 'projects') return { id: generateId(), name: 'Project Name', role: 'Role', date: 'Date', description: '<ul><li>Project details.</li></ul>' };
  if (key === 'certifications') return { id: generateId(), name: 'Certification Name', issuer: 'Issuer', date: 'Date' };
  if (key === 'awards') return { id: generateId(), name: 'Award Name', issuer: 'Issuer', date: 'Date' };
  if (key === 'publications') return { id: generateId(), title: 'Publication Title', publisher: 'Publisher', date: 'Date', description: 'Brief summary.' };
  if (key === 'volunteer') return { id: generateId(), organization: 'Org Name', role: 'Role', date: 'Date', description: '<ul><li>Duties here.</li></ul>' };
  if (key === 'references') return { id: generateId(), name: 'Ref Name', role: 'Role', contact: 'Contact Info' };
  if (key === 'languages') return { id: generateId(), language: 'Language', fluency: 'Fluent', level: 4 };
  if (key === 'interests') return { id: generateId(), name: 'Interest', keywords: [] };
  if (key === 'skills') return { id: generateId(), category: 'Skills', skills: ['New Skill'], skillsText: 'New Skill', levels: [3] };
  return null;
};

const collectionAsArray = (data: any, collection: string) => {
  const raw = data?.[collection];
  if (collection === 'languages') return coerceLanguagesForEdit(raw);
  if (collection === 'interests') return coerceInterestsForEdit(raw);
  if (collection === 'skills') return Array.isArray(raw) ? [...raw] : [];
  return Array.isArray(raw) ? [...raw] : [];
};

// PROPS AND REF INTERFACE
// ==========================================
export interface CVCanvasBuilderProps {
  cvData: any;
  onDataChange: (data: any) => void;
  theme?: 'dark' | 'light';
  template?: any;
  onTemplateChange?: (template: any) => void;
  readOnly?: boolean;
  cvId?: string | null;
  jobId?: string | null;
  role?: string | null;
  moriChatMode?: boolean;
  isGuestMode?: boolean;
  /**
   * When true and the document has 2+ pages, the canvas lays pages out two per
   * row (a "spread") instead of a single centered column. The editor uses this
   * for its wide, panel-closed state.
   */
  spread?: boolean;
  /**
   * Reports the canvas' natural content height (pages + canvas padding + the
   * strip the zoom/page tools occupy). The editor shell uses it to shrink the
   * canvas frame to the page instead of leaving a tall empty region below it.
   */
  onCanvasContentHeightChange?: (height: number) => void;
}

export interface CVCanvasBuilderRef {
  openTemplateSelector: () => void;
  openAddSection: () => void;
}

// ==========================================

// MAIN CANVAS BUILDER COMPONENT
// ==========================================
const FloatingAICard = ({ pointSuggestion, setPointSuggestion, handleFetchSuggestion, cvData, handleDataChange }: any) => {
  const [pos, setPos] = useState({ top: -1000, left: 0 });
  const [activeTab, setActiveTab] = useState<'improvement' | 'original'>('improvement');
  const [copied, setCopied] = useState(false);
  const { openPaymentModal } = usePaymentModal();

  useEffect(() => {
    const updatePos = () => {
      if (pointSuggestion?.node) {
        const nodeRect = pointSuggestion.node.getBoundingClientRect();
        const wrapper = document.querySelector('.cv-document-wrapper');
        const wrapperRect = wrapper?.getBoundingClientRect();
        
        let top = nodeRect.top;
        let left = wrapperRect ? wrapperRect.right + 20 : nodeRect.right + 20;
        
        if (left + 420 > window.innerWidth - 20) {
          left = window.innerWidth - 440;
        }
        if (top + 400 > window.innerHeight - 20) {
          top = window.innerHeight - 420;
        }
        
        setPos({ top, left });
      }
    };
    
    updatePos();
    const scrollContainers = document.querySelectorAll('.overflow-auto');
    const handleScroll = () => updatePos();
    scrollContainers.forEach(c => c.addEventListener('scroll', handleScroll, { passive: true }));
    window.addEventListener('resize', handleScroll);
    
    return () => {
      scrollContainers.forEach(c => c.removeEventListener('scroll', handleScroll));
      window.removeEventListener('resize', handleScroll);
    };
  }, [pointSuggestion?.node]);

  const handleCopy = async () => {
    if (!pointSuggestion?.text) return;
    try {
      await navigator.clipboard.writeText(pointSuggestion.text.replace(/<\/?[^>]+(>|$)/g, ""));
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } catch {
      toast.error("Couldn't copy to clipboard");
    }
  };

  if (!pointSuggestion) return null;

  return (
    <div className={`fixed z-[110] border border-emerald-500/40 shadow-[0_20px_50px_rgba(0,0,0,0.5)] rounded-2xl p-0 w-[440px] bg-[#0f0f0f] transition-all duration-75 overflow-hidden font-sans`} style={{ top: pos.top, left: pos.left }}>
      {/* Header */}
      <div className="flex items-center justify-between px-5 py-4 border-b border-white/10 bg-white/5">
        <div className="flex items-center gap-2.5">
          <div className="p-1.5 bg-emerald-500/20 rounded-lg">
            <Wand2 size={18} className={pointSuggestion.loading ? 'animate-spin' : 'text-emerald-400'} />
          </div>
          <div>
            <h4 className="text-sm font-bold text-white uppercase tracking-wider">ThinkHard AI</h4>
            <p className="text-[10px] text-emerald-400/70 font-medium uppercase tracking-widest">{pointSuggestion.loading ? 'Processing...' : 'Contextual Suggestion'}</p>
          </div>
        </div>
        <button onClick={() => setPointSuggestion(null)} className="p-1.5 hover:bg-white/10 rounded-full text-gray-400 hover:text-white transition-colors"><X size={18}/></button>
      </div>

      {/* Tabs */}
      {!pointSuggestion.loading && !pointSuggestion.error && (
        <div className="flex px-5 pt-4 gap-4 border-b border-white/5">
          <button 
            onClick={() => setActiveTab('improvement')}
            className={`pb-3 text-small font-bold tracking-wide transition-all relative ${activeTab === 'improvement' ? 'text-emerald-400' : 'text-gray-500 hover:text-gray-300'}`}
          >
            IMPROVEMENT
            {activeTab === 'improvement' && <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-emerald-400 rounded-full" />}
          </button>
          <button 
            onClick={() => setActiveTab('original')}
            className={`pb-3 text-small font-bold tracking-wide transition-all relative ${activeTab === 'original' ? 'text-emerald-400' : 'text-gray-500 hover:text-gray-300'}`}
          >
            ORIGINAL
            {activeTab === 'original' && <div className="absolute bottom-0 left-0 right-0 h-0.5 bg-emerald-400 rounded-full" />}
          </button>
        </div>
      )}
      
      {/* Content Area */}
      <div className="p-5 min-h-[120px]">
        {pointSuggestion.loading ? (
          <div className="space-y-3 py-2">
            <div className="h-3.5 bg-white/5 rounded-full animate-pulse w-full"></div>
            <div className="h-3.5 bg-white/5 rounded-full animate-pulse w-[90%]"></div>
            <div className="h-3.5 bg-white/5 rounded-full animate-pulse w-[75%]"></div>
            <div className="h-3.5 bg-white/5 rounded-full animate-pulse w-[40%]"></div>
          </div>
        ) : pointSuggestion.error === 'usage_limit_reached' ? (
          <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-4 flex gap-3">
            <AlertCircle className="text-red-400 shrink-0" size={20} />
            <div className="text-small text-red-100 leading-relaxed">
              <span className="font-bold block mb-1">Limit Reached</span>
              Upgrade to Focused for unlimited AI-powered contextual suggestions and career coaching.
              <button
                type="button"
                onClick={() =>
                  openPaymentModal({
                    preselectedPlanKey: 'focused_monthly',
                    triggerContext: 'ai-contextual-suggestion-limit',
                    returnUrl: window.location.href
                  })
                }
                className="block mt-2 font-bold text-red-400 hover:text-red-300 underline underline-offset-4"
              >
                Upgrade Plan
              </button>
            </div>
          </div>
        ) : pointSuggestion.error ? (
          <div className="bg-red-500/10 border border-red-500/20 rounded-xl p-4 text-small text-red-400 flex items-center gap-2">
            <AlertCircle size={16} /> {pointSuggestion.error}
          </div>
        ) : (
          <div className="relative group">
            <div className={`text-md leading-relaxed transition-all duration-300 ${activeTab === 'original' ? 'text-gray-400 italic' : 'text-gray-100'}`}>
              {activeTab === 'improvement' ? pointSuggestion.text : pointSuggestion.originalText}
            </div>
            {activeTab === 'improvement' && (
              <button 
                onClick={handleCopy}
                className="absolute -right-2 -top-2 p-1.5 bg-white/5 hover:bg-white/10 rounded-lg text-gray-400 hover:text-white transition-all opacity-0 group-hover:opacity-100 shadow-xl"
                title="Copy to clipboard"
              >
                {copied ? <CopyCheck size={14} className="text-emerald-400" /> : <Copy size={14} />}
              </button>
            )}
          </div>
        )}
      </div>
      
      {/* Quick Actions & Footer */}
      {!pointSuggestion.loading && !pointSuggestion.error && (
        <div className="px-5 pb-5 space-y-4">
          <div className="flex flex-col gap-2">
            <p className="text-[10px] font-bold text-gray-500 uppercase tracking-widest">Targeted Refinement</p>
            <div className="flex flex-wrap gap-2">
              <button onClick={() => handleFetchSuggestion('star')} className="flex items-center gap-1.5 px-2.5 py-1.5 bg-blue-500/10 hover:bg-blue-500/20 text-blue-400 rounded-lg text-small font-bold transition-all border border-blue-500/20"><Sparkles size={12}/> STAR Method</button>
              <button onClick={() => handleFetchSuggestion('quantify')} className="flex items-center gap-1.5 px-2.5 py-1.5 bg-purple-500/10 hover:bg-purple-500/20 text-purple-400 rounded-lg text-small font-bold transition-all border border-purple-500/20"># Quantify</button>
              <button onClick={() => handleFetchSuggestion('concise')} className="flex items-center gap-1.5 px-2.5 py-1.5 bg-orange-500/10 hover:bg-orange-500/20 text-orange-400 rounded-lg text-small font-bold transition-all border border-orange-500/20">✂️ Concise</button>
              <button onClick={() => handleFetchSuggestion('action_verbs')} className="flex items-center gap-1.5 px-2.5 py-1.5 bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 rounded-lg text-small font-bold transition-all border border-emerald-500/20">🚀 Power Verbs</button>
              
              <div className="relative inline-block">
                <select 
                  onChange={(e) => handleFetchSuggestion('tone', e.target.value)} 
                  className="bg-white/5 hover:bg-white/10 text-small text-gray-300 border border-white/10 rounded-lg px-2.5 py-1.5 outline-none focus:border-emerald-500/50 appearance-none cursor-pointer pr-7 font-bold transition-all"
                >
                  <option value="">🎭 Tone...</option>
                  <option value="Professional">Professional</option>
                  <option value="Confident">Confident</option>
                  <option value="Creative">Creative</option>
                  <option value="Action-oriented">Action-oriented</option>
                </select>
                <ChevronDown size={12} className="absolute right-2.5 top-1/2 -translate-y-1/2 text-gray-500 pointer-events-none" />
              </div>
            </div>
          </div>

          <div className="flex gap-3 pt-4 border-t border-white/5">
            <button onClick={() => setPointSuggestion(null)} className="flex-1 px-4 py-2.5 text-small font-bold rounded-xl bg-white/5 text-gray-400 hover:bg-white/10 hover:text-white transition-all">Cancel</button>
            <button 
              onClick={() => { 
                const currentHtml = getNestedValue(cvData, pointSuggestion.path) || ''; 
                let newHtml = currentHtml; 
                if (newHtml.includes('</ul>')) { 
                  newHtml = newHtml.replace('</ul>', `<li>${pointSuggestion.text}</li></ul>`); 
                } else { 
                  newHtml += `<ul><li>${pointSuggestion.text}</li></ul>`; 
                } 
                handleDataChange(pointSuggestion.path, newHtml); 
                setPointSuggestion(null); 
              }} 
              className="flex-[1.5] px-4 py-2.5 text-small font-bold rounded-xl shadow-[0_4px_20px_rgba(126,231,135,0.2)] bg-emerald-400 text-[#0a0a0a] hover:bg-emerald-300 active:scale-[0.98] transition-all"
            >
              Accept & Add Bullet
            </button>
          </div>
        </div>
      )}
    </div>
  );
};

const normalizeSkillValue = (skill: string) => skill.trim().replace(/\s+/g, ' ').toLowerCase();

const coerceSkillGroups = (value: any) => {
  if (Array.isArray(value)) {
    return value
      .map((group: any, index: number) => {
        if (typeof group === 'string') {
          return { id: `skills-${index}`, category: `Skills ${index + 1}`, skills: group.split(',').map((item) => item.trim()).filter(Boolean) };
        }

        const rawSkills = Array.isArray(group?.skills)
          ? group.skills
          : typeof group?.skillsText === 'string'
            ? group.skillsText.split(/[,\n]/)
            : [];

        return {
          ...group,
          id: group?.id || `skills-${index}`,
          category: group?.category || group?.name || `Skills ${index + 1}`,
          skills: rawSkills.map((item: string) => item.trim()).filter(Boolean),
        };
      })
      .filter((group) => group.category || group.skills.length > 0);
  }

  if (value && typeof value === 'object') {
    return Object.entries(value).map(([category, skills], index) => ({
      id: `skills-${index}`,
      category,
      skills: String(skills || '').split(/[,\n]/).map((item) => item.trim()).filter(Boolean),
    })).filter((group) => group.skills.length > 0);
  }

  if (typeof value === 'string' && value.trim()) {
    return [{ id: 'skills-0', category: 'Core Skills', skills: value.split(/[,\n]/).map((item) => item.trim()).filter(Boolean) }];
  }

  return [];
};

const mergeSkillSuggestionsIntoCV = (sourceCvData: any, categories: Array<{ category: string; skills: string[] }>) => {
  const mergedGroups = coerceSkillGroups(sourceCvData?.skills);
  const existingByCategory = new Map(
    mergedGroups.map((group: any) => [group.category.trim().toLowerCase(), group])
  );

  categories.forEach((category, index) => {
    const normalizedCategory = category.category.trim().toLowerCase();
    const incomingSkills = category.skills.map((skill) => skill.trim()).filter(Boolean);
    if (incomingSkills.length === 0) return;

    const existingGroup = existingByCategory.get(normalizedCategory);
    if (existingGroup) {
      const seen = new Set(existingGroup.skills.map((skill: string) => normalizeSkillValue(skill)));
      incomingSkills.forEach((skill) => {
        if (!seen.has(normalizeSkillValue(skill))) {
          existingGroup.skills.push(skill);
          seen.add(normalizeSkillValue(skill));
        }
      });
      return;
    }

    const nextGroup = {
      id: `skills-suggested-${Date.now()}-${index}`,
      category: category.category,
      skills: incomingSkills,
    };
    mergedGroups.push(nextGroup);
    existingByCategory.set(normalizedCategory, nextGroup);
  });

  return {
    ...sourceCvData,
    skills: mergedGroups.map((group: any) => ({
      ...(group.id ? { id: group.id } : {}),
      category: group.category,
      skills: group.skills,
      skillsText: group.skills.join(', '),
    })),
  };
};

const templateLayoutFlows: Record<string, { global: string[]; columns: string[][] }> = {
  '1-col': { global: ['main'], columns: [] },
  '2-col': { global: ['header'], columns: [['left'], ['right']] },
  'sidebar-left': { global: [], columns: [['sidebar'], ['main']] },
  'sidebar-left-dark': { global: [], columns: [['sidebar'], ['main']] },
  'sidebar-right': { global: [], columns: [['main'], ['sidebar']] },
  'top-sidebar-left': { global: ['header'], columns: [['sidebar'], ['main']] },
  'top-sidebar-right': { global: ['header'], columns: [['main'], ['sidebar']] },
  'hybrid-split': { global: ['header', 'main'], columns: [['left'], ['right']] },
};

/**
 * Resolve any stored/prop template to a real canvas template whose `type` the
 * layout switch understands.
 *
 * `cvData.metadata.canvasTemplate` can hold a legacy or malformed object (e.g.
 * `{ id: 'modern' }` with no `type`), and the render switch falls through to
 * "Layout not found" whenever `type` isn't one of the known layouts. That made
 * the editor fail to render only for *some* saved documents — depending on what
 * was in metadata. Normalising here means the canvas always has a renderable
 * layout, and a missing/unknown template degrades to the default one instead of
 * a blank page.
 */
const resolveCanvasTemplate = (candidate: any, fallback?: any) => {
  const known = (candidate?: any) =>
    !!candidate && typeof candidate.type === 'string' && !!templateLayoutFlows[candidate.type];

  if (known(candidate)) return candidate;

  const id = candidate?.id || candidate?._id;
  const byId = id ? CANVAS_TEMPLATES.find((item) => item.id === id || (item as any)._id === id) : undefined;
  if (byId) return byId;

  if (known(fallback)) return fallback;
  return CANVAS_TEMPLATES.find((item) => item.type === '1-col') || CANVAS_TEMPLATES[0];
};

const bareCanvasZoneId = (zoneId?: string) => (zoneId || 'main').replace(/_page_\d+$/, '');

const cloneZoneMap = (zones: Record<string, any[]>): Record<string, any[]> => {
  const next: Record<string, any[]> = {};
  Object.keys(zones || {}).forEach((key) => {
    if (/_page_\d+$/.test(key)) return;
    const seen = new Set<string>();
    next[key] = (zones[key] || []).filter((block: any) => {
      if (!block?.id || seen.has(block.id)) return false;
      seen.add(block.id);
      return true;
    });
  });
  return next;
};

const pickAddTargetZone = (zones: Record<string, any[]>, templateType?: string) => {
  const keys = Object.keys(zones || {});
  if (templateType === '2-col' && keys.includes('left')) return 'left';
  if (keys.includes('main')) return 'main';
  return keys.find((key) => key !== 'header') || keys[0] || 'main';
};

const CVCanvasEngine = forwardRef<CVCanvasBuilderRef, CVCanvasBuilderProps>(({ cvData, onDataChange, theme = 'dark', template, onTemplateChange, readOnly = false, cvId, jobId, role, moriChatMode = false, isGuestMode = false, spread = false, onCanvasContentHeightChange }, ref) => {
  // Page count and viewport are tracked before the fit hook below so auto-fit
  // can account for the doubled document width when pages are laid out side by
  // side.
  const [totalPagesCount, setTotalPagesCount] = useState(1);
  const [pageAssignments, setPageAssignments] = useState<Record<string, number>>({});
  const [viewport, setViewport] = useState(() => ({
    width: typeof window === 'undefined' ? 1440 : window.innerWidth,
    height: typeof window === 'undefined' ? 1080 : window.innerHeight,
    devicePixelRatio: typeof window === 'undefined' ? 1 : window.devicePixelRatio || 1,
  }));
  const isInternalLayoutChange = React.useRef(false);
  const layoutWriteLock = React.useRef(false);
  const zonesRef = React.useRef<Record<string, any[]>>({});
  /* The design/template/zone write-back to `cvData.metadata` is debounced, and
   * during that window the metadata prop still holds the PREVIOUS design. This
   * records the exact value being superseded so the external-sync effect below
   * can tell a stale echo apart from a genuine external change (undo, load,
   * another panel) and not revert the pending edit. */
  const pendingDesignWriteRef = React.useRef<{ from: string; to: string; at: number } | null>(null);
  const designRef = React.useRef<any>(null);
  const activeTemplateRef = React.useRef<any>(null);
  const latestCvDataRef = React.useRef<any>(null);
  const onDataChangeRef = React.useRef(onDataChange);
  const { userData } = useUserData();

  const [activeTemplate, setActiveTemplate] = useState(() =>
    resolveCanvasTemplate(template || cvData?.metadata?.canvasTemplate)
  );
  // Keep the very latest candidate so the normaliser can fall back to it when a
  // previously stored template turns out to be legacy/malformed.
  const requestedTemplateRef = React.useRef<any>(template || cvData?.metadata?.canvasTemplate);
  requestedTemplateRef.current = template || cvData?.metadata?.canvasTemplate;
  const [focusedNode, setFocusedNode] = useState<HTMLElement | null>(null);
  const [focusedJsonPath, setFocusedJsonPath] = useState<string | null>(null);
  // The section the user clicked. While set, that section gets the solid lime
  // "spotlight" frame and every other section on the sheet is blurred/dimmed
  // (see the `cv-has-selection` rules in the style block). Cleared by Escape or
  const [selectedBlockId, setSelectedBlockId] = useState<string | null>(null);
  const selectedBlockIdRef = useRef<string | null>(selectedBlockId);
  selectedBlockIdRef.current = selectedBlockId;
  const [zones, setZones] = useState<Record<string, any[]>>(() => {
    const raw: Record<string, any[]> = cvData?.metadata?.canvasZones || {};
    // Deduplicate blocks within each zone to prevent React duplicate-key warnings
    const deduped: Record<string, any[]> = {};
    Object.keys(raw).forEach(zoneId => {
      const seen = new Set<string>();
      deduped[zoneId] = (raw[zoneId] || []).filter((block: any) => {
        if (!block?.id || seen.has(block.id)) return false;
        seen.add(block.id);
        return true;
      });
    });
    // Legacy CVs have no per-section `order`; backfilling it reproduces today's
    // hybrid layout exactly (full-width first, then rows) while making an
    // arbitrary single → 2-col → single sequence expressible from now on.
    return legacyHybridOrders(deduped);
  });
  const [templateAnimKey, setTemplateAnimKey] = useState(0);
  const [design, setDesign] = useState(cvData?.metadata?.canvasDesign || { 
    font: 'Inter', 
    fontSize: DOCUMENT_MIN_BASE_FONT_SIZE, 
    spacing: 1.0, 
    accentColor: '#22c55e', 
    pageMargin: 40, 
    showContactIcons: true, 
    showHeaderIcons: true, 
    headerLinks: {} as Record<string, boolean>, 
    sidebarBgColor: '#f8fafc', 
    sectionGap: 10, 
    itemGap: 5, // Gap between items/child containers
    pageSize: 'A4' as 'A4' | 'Letter', 
    dateFormat: 'MMM YYYY',
    splitContactInSidebar: false
  });
  const [activeSidebar, setActiveSidebar] = useState<string | null>(null);
  const [isTemplateModalOpen, setIsTemplateModalOpen] = useState(false);
  const [replacingSnippet, setReplacingSnippet] = useState<any>(null);
  zonesRef.current = zones;
  designRef.current = design;
  activeTemplateRef.current = activeTemplate;
  latestCvDataRef.current = cvData;
  onDataChangeRef.current = onDataChange;

  /* The utility column is owned by the editor shell (`Step3CV`), not by this
   * engine — the Design / Template / JSON panel bodies are portalled into
   * `#builder-utility-panel-portal`.
   *
   * ⚠️ Resolve it in an EFFECT, never with a one-shot `getElementById` during
   * render. This engine is UNMOUNTED while the cover letter is open, so on the
   * render where it re-mounts after a cover-letter → CV switch the target node
   * is not in the DOM yet (a render-phase `getElementById` reads the PREVIOUS
   * commit). The panel then rendered `null`, and because nothing had changed
   * there was no state update to try again — the TEMPLATE tile stayed blank
   * until some unrelated re-render. An effect runs after commit, so by then the
   * shell has published the node; storing it in state re-renders the panel. */
  const [utilityPortal, setUtilityPortal] = useState<HTMLElement | null>(null);
  useEffect(() => {
    const el = document.getElementById('builder-utility-panel-portal');
    if (el) setUtilityPortal(el);
  }, [activeSidebar, isTemplateModalOpen, replacingSnippet]);

  // ─── Move animation — representation only ────────────────────────────────
  // `moveSnippet` reorders a zone array and that is the entire model change.
  // Everything here exists only to decide how the reorder LOOKS, and it never
  // writes back to `zones`. See canvas-move-animation.ts for the rule and for
  // why there is deliberately no scroll correction.
  //
  // `moveSnippet` fills this ref and bumps the tick in the SAME batch as
  // `setZones`, so the layout effect below runs in the commit that reorders the
  // DOM — before the browser paints it. Anything later would show one frame of
  // the finished layout, which is exactly the jump being removed.
  const pendingMoveRef = React.useRef<{ snapshot: CanvasMoveSnapshot; anchorId: string } | null>(null);
  const [moveAnimTick, setMoveAnimTick] = React.useState(0);

  const [dragState, setDragState] = useState<any>({ isDragging: false, sourceZoneId: null, sourceIndex: null, overZoneId: null, overIndex: null });
  const [dragPreview, setDragPreview] = useState<any>(null);
  const dragDroppedRef = React.useRef(false); // track if a valid drop occurred
  const dragPreviewRef = React.useRef<any>(null); // stable ref to dragPreview for closure access
  const [scanning, setScanning] = useState(false);
  // Safe variant: falls back to a no-op when rendered outside ResumeEnhancerProvider
  // (e.g. readOnly CV previews in the dashboard sidebar / global search).
  const { state: enhancerState, dispatch: enhancerDispatch } = useResumeEnhancerSafe();

  // Keep dragPreviewRef in sync with dragPreview state for closure access
  useEffect(() => {
    dragPreviewRef.current = dragPreview;
  }, [dragPreview]);

  // Use the new smart auto-scaling hook.
  // documentPixelWidth now follows the user's page size (A4 ↔ Letter) so
  // a Letter document stops being auto-fit against the fixed A4 width.
  const activePageWidthPx = getPageDimensions(design.pageSize).widthPx;
  const activePageHeightPx = getPageDimensions(design.pageSize).heightPx;
  // Mirrors the responsive `--cv-page-gap` produced by computeCanvasLayoutMetrics
  // so the auto-fit width matches the rendered spread exactly.
  const spreadGapPx = viewport.width < 768 ? 24 : viewport.width < 1280 ? 32 : 40;

  /* ─── Two-up needs ROOM, not just a closed panel ────────────────────────
   * `spread` arrives from the editor shell as `!activeUtilityPanel`, i.e. it
   * says "the panel is closed, so the canvas is wide". That is a statement about
   * the EDITOR layout, not about the screen. On a ~1000px viewport the workspace
   * is roughly 1000px wide while two A4 pages plus their gutter need ~1630px, so
   * the spread was laid out into a box that could never hold it: the auto-fit
   * fell to its 50% floor and both pages rendered too small to read.
   *
   * So gate it on a MEASUREMENT. `spreadHasRoom` is set by the ResizeObserver
   * below from the same expression the fit uses for the spread width, plus the
   * fit's own horizontal padding — so "it fits" here means exactly "the auto-fit
   * will not have to scale the spread down to place it".
   *
   * Starts FALSE on purpose: the first paint is single-column and the observer
   * promotes it a frame later. Starting optimistic would flash a two-up layout
   * into a container that cannot hold it, which is the bug being fixed. */
  const [spreadHasRoom, setSpreadHasRoom] = useState(false);
  const isStyleSelectorMode = Boolean(!readOnly && replacingSnippet && !replacingSnippet.isAdd);
  const activeStyleBlockId: string | undefined = isStyleSelectorMode
    ? zones?.[replacingSnippet.zoneId]?.[replacingSnippet.index]?.id
    : undefined;
  const styleSelectorPageIdx = React.useMemo(() => {
    if (!isStyleSelectorMode || !activeStyleBlockId) return 0;
    if (typeof pageAssignments[activeStyleBlockId] === 'number') {
      return pageAssignments[activeStyleBlockId];
    }
    const headerKey = `${activeStyleBlockId}_header`;
    if (typeof pageAssignments[headerKey] === 'number') {
      return pageAssignments[headerKey];
    }
    const entryPrefix = `${activeStyleBlockId}_entry_`;
    const matchedEntryKey = Object.keys(pageAssignments).find((k) => k.startsWith(entryPrefix));
    if (matchedEntryKey && typeof pageAssignments[matchedEntryKey] === 'number') {
      return pageAssignments[matchedEntryKey];
    }
    return 0;
  }, [isStyleSelectorMode, activeStyleBlockId, pageAssignments]);

  const isSpread = spread && totalPagesCount === 2 && spreadHasRoom && !isStyleSelectorMode;
  const documentFitWidthPx = isSpread ? activePageWidthPx * 2 + spreadGapPx : activePageWidthPx;
  // Space reserved under the sheet for the zoom / page-size / undo tools, which
  // are pinned to the bottom of the workspace. Without it they would overlap the
  // page once the canvas shrinks to hug the content. Declared up here (rather
  // than next to the tool strip) because the auto-fit budget below has to
  // subtract it.
  const CANVAS_TOOL_STRIP_PX = 64;
  /* The auto-fit's horizontal padding (32px per side). Named because the spread
   * gate below has to add the SAME number: if the two ever disagree, the gate
   * would call a layout "fits" that the fit then scales down anyway. */
  const FIT_PADDING_X_PX = 64;

  // The auto-fit vertical budget equals the symmetrical padding the workspace
  // actually renders with: `workspacePaddingY` on top AND `workspacePaddingY`
  // underneath. Symmetrical padding guarantees the page has identical gaps on both ends.
  const fitPaddingY =
    workspacePaddingYFor(viewport.width, viewport.height, viewport.devicePixelRatio) * 2;
  const { containerRef: workspaceRef, zoom, setZoom, isAutoFit, hasFitted, triggerAutoFit } = useCanvasFit({
    documentPixelWidth: documentFitWidthPx,
    documentPixelHeight: activePageHeightPx,
    paddingPx: FIT_PADDING_X_PX,
    paddingYPx: fitPaddingY,
    maxScale: 2.0,
    minScale: 0.5
  });

  const [workspaceHeight, setWorkspaceHeight] = useState(0);

  /* Keeps `spreadHasRoom` honest — see the note where it is declared.
   *
   * Observed on the WORKSPACE, not the window: the workspace is the element the
   * auto-fit measures, and it is what changes when the utility panel opens. */
  useEffect(() => {
    const el = workspaceRef.current;
    if (!el) return undefined;
    const measure = () => {
      const needed = activePageWidthPx * 2 + spreadGapPx + FIT_PADDING_X_PX;
      setSpreadHasRoom(el.clientWidth >= needed);
      setWorkspaceHeight(el.clientHeight);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [activePageWidthPx, spreadGapPx]);

  // Element whose measured height is the canvas' natural content height.
  const canvasContentRef = useRef<HTMLDivElement | null>(null);

  const [contentNaturalHeight, setContentNaturalHeight] = useState(0);
  useEffect(() => {
    const el = canvasContentRef.current;
    if (!el) return undefined;
    const measure = () => {
      const natural = el.offsetHeight;
      if (Number.isFinite(natural) && natural > 0) {
        setContentNaturalHeight(natural);
      }
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [totalPagesCount, isSpread, activePageHeightPx]);

  useEffect(() => {
    if (!isStyleSelectorMode) return;
    const raf = window.requestAnimationFrame(() => {
      if (workspaceRef.current) {
        workspaceRef.current.scrollTop = 0;
      }
    });
    return () => window.cancelAnimationFrame(raf);
  }, [isStyleSelectorMode, styleSelectorPageIdx, workspaceRef]);

  const visiblePagesCount = isStyleSelectorMode ? 1 : totalPagesCount;
  const rows = isSpread ? Math.ceil(visiblePagesCount / 2) : visiblePagesCount;
  const estimatedUnscaledHeight = rows * activePageHeightPx + Math.max(0, rows - 1) * spreadGapPx;
  const unscaledHeight = contentNaturalHeight > 0 ? contentNaturalHeight : estimatedUnscaledHeight;
  const scaledHeight = Math.round(unscaledHeight * (zoom / 100));
  // CSS transform: scale() paints the element smaller/larger but leaves its DOM
  // layout box unscaled. Compensating with negative/positive margin-bottom aligns the
  // DOM flow with the visual painted bounds so bottom gap matches top gap at any zoom.
  const scaleDiffY = Math.round(unscaledHeight * (1 - zoom / 100));
  const marginBottomPx = -scaleDiffY;
  // ⚠️ `fitsVertically` is deliberately NOT declared here, even though it belongs
  // with the rest of this measurement block. It reads `layoutMetrics`, whose
  // `const` does not initialise until the layout-metrics `useMemo` ~380 lines
  // below — and a `const` read before its own declaration is a temporal dead
  // zone ReferenceError, not `undefined`. It used to sit here and crashed the
  // whole CV Builder the first time `workspaceHeight` went non-zero, because
  // `workspaceHeight > 0 &&` short-circuits on the initial 0 and hid the fault
  // until the ResizeObserver's second render. It is declared next to
  // `layoutMetrics` instead.

  // Zoom is eased with a CSS transition instead of a JS animation loop: the
  // transform is GPU-composited, so the glide stays on the compositor and the
  // canvas does not re-render React on every frame (which the shell's height
  // reporting would otherwise turn into per-frame layout churn).
  //
  // Armed only once the auto-fit has actually landed, plus a beat — NOT on a
  // mount timer. Arming too early would animate the very first 100% → fit
  // settle, which reads as the canvas flying in on every page load.
  const [zoomEased, setZoomEased] = useState(false);
  useEffect(() => {
    if (!hasFitted) return undefined;
    const t = setTimeout(() => setZoomEased(true), 250);
    return () => clearTimeout(t);
  }, [hasFitted]);

  // Play the section-move transition. Layout effect, not a passive effect: it has
  // to land in the same frame as the reordered DOM, before paint. `moveAnimTick`
  // is the trigger rather than an input — the pass measures everything it needs
  // off the DOM itself, so nothing else belongs in the dependency list. A stray
  // run with no pending move is a no-op, which also covers StrictMode's double
  // invocation.
  React.useLayoutEffect(() => {
    const pending = pendingMoveRef.current;
    if (!pending) return;
    pendingMoveRef.current = null;
    playCanvasMove(
      pending.snapshot,
      workspaceRef.current,
      canvasContentRef.current,
      pending.anchorId,
    );
    window.dispatchEvent(new CustomEvent('cv-canvas-reordered'));
    const t = window.setTimeout(() => {
      window.dispatchEvent(new CustomEvent('cv-canvas-reordered'));
    }, 280);
    return () => window.clearTimeout(t);
  }, [moveAnimTick]);

  // Handle Ctrl/Cmd + Wheel to zoom the canvas area specifically, not the window
  useEffect(() => {
    const workspace = workspaceRef.current;
    if (!workspace) return;

    const handleWheel = (e: WheelEvent) => {
      // If Ctrl or Cmd is held during wheel scroll, it's a zoom gesture/shortcut
      if (!e.ctrlKey && !e.metaKey) return;
      e.preventDefault();

      // Normalise the delta to PIXELS before using it. Firefox and some mice
      // report wheel deltas in LINES (`deltaMode === 1`) or PAGES (`2`), so a raw
      // deltaY of 3 would otherwise be ~30x weaker than the same gesture in
      // Chrome — the zoom would appear not to work at all.
      const unit = e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? workspace.clientHeight : 1;
      const deltaPx = e.deltaY * unit;

      setZoom((prev: number) => {
        // PROPORTIONAL, not stepped. This used to accumulate deltaY until it
        // crossed a 50px threshold and then jump a whole ZOOM_STEP (5%), so a
        // trackpad pinch moved the canvas in visible 5% lurches and the fine
        // control a pinch is supposed to give you simply was not there.
        // Scaling the CURRENT zoom by an exponential of the delta makes every
        // notch the same *proportional* change and turns a stream of small
        // trackpad deltas into a continuous glide.
        const next = prev * Math.exp(-deltaPx * ZOOM_WHEEL_SENSITIVITY);
        return Math.min(200, Math.max(50, next));
      });
    };

    // Use { passive: false } to allow e.preventDefault()
    workspace.addEventListener('wheel', handleWheel, { passive: false });
    return () => {
      workspace.removeEventListener('wheel', handleWheel);
    };
  }, [setZoom]);

  const [debugMode, setDebugMode] = useState(false);
  const [debugInfo, setDebugInfo] = useState<LayoutDebugInfo | null>(null);

  // Check if user is admin/superadmin for debug access
  const isAdmin = userData?.role === 'admin' || userData?.role === 'superadmin';

  // Detect ?debug=layout URL param (admin only)
  useEffect(() => {
    if (typeof window !== 'undefined' && isAdmin) {
      const params = new URLSearchParams(window.location.search);
      if (params.get('debug') === 'layout') {
        setDebugMode(true);
      }
    }
  }, [isAdmin]);

  // Sync local state with cvData prop changes (external updates like "Fix Now" or "Mori Chat")
  useEffect(() => {
    if (!cvData) return;

    // 1. Sync zones if metadata changed externally (including undo/redo)
    if (cvData.metadata?.canvasZones) {
      const raw = cvData.metadata.canvasZones;
      const incoming = JSON.stringify(raw);
      const current = JSON.stringify(zones);
      const pendingWrite = JSON.stringify(zonesRef.current);
      const isEchoOfLocalWrite = incoming === pendingWrite || incoming === current;

      if (!isEchoOfLocalWrite) {
        setZones(legacyHybridOrders(cloneZoneMap(raw)));
      }
    }

    // 2. Sync design if metadata changed externally
    if (cvData.metadata?.canvasDesign) {
      const currentDesignStr = JSON.stringify(designRef.current);
      const nextDesignStr = JSON.stringify(cvData.metadata.canvasDesign);
      /* A design edit that has not been written back yet leaves the prop holding
       * the previous design. Adopting it here would undo the edit the user just
       * made (and cancel its pending write), which is why design changes could
       * look like they were never saved. Only the exact superseded value is
       * ignored — a genuine external design still applies. The record is kept
       * until the write is echoed back, because a content edit can re-emit
       * metadata with the old design while the write is still in flight. */
      const pending = pendingDesignWriteRef.current;
      if (pending && (nextDesignStr === pending.to || Date.now() - pending.at > 10000)) {
        pendingDesignWriteRef.current = null;
      }
      const currentPending = pendingDesignWriteRef.current;
      const isSupersededLocalValue =
        !!currentPending && nextDesignStr === currentPending.from && currentDesignStr === currentPending.to;
      if (currentDesignStr !== nextDesignStr && !isSupersededLocalValue) {
        setDesign(cvData.metadata.canvasDesign);
      }
    }

    // 3. Sync active template if metadata changed externally
    if (cvData.metadata?.canvasTemplate && cvData.metadata.canvasTemplate.id !== activeTemplate.id) {
      setActiveTemplate(resolveCanvasTemplate(cvData.metadata.canvasTemplate, requestedTemplateRef.current));
    }
  }, [cvData.metadata]);

  /* Focus mode must not outlive the section it belongs to.
   *
   * `selectedBlockId` drives the spotlight: while it is set, every section that
   * is not `[data-selected="true"]` is blurred and dimmed. When the selected
   * section is deleted — from its rail, from the AI menu, or by an external
   * `canvasZones` update — the id pointed at a block that no longer existed, so
   * NO wrapper was selected and the whole sheet stayed blurred. The editor then
   * looked like it was stuck in focus mode with nothing to unfocus, recoverable
   * only with Escape or a click on empty paper.
   *
   * `removeSnippet` clears the selection for its own path; this effect is the
   * backstop that covers every OTHER path (including data replaced from above).
   * It runs on the zones model, so it fires however the section went away. */
  useEffect(() => {
    const activeId = selectedBlockIdRef.current;
    if (!activeId) return;
    const stillExists = Object.values(zonesRef.current || {}).some(
      (list) => Array.isArray(list) && list.some((block: any) => block?.id === activeId)
    );
    if (stillExists) return;
    setSelectedBlockId(null);
    setFocusedNode(null);
    setFocusedJsonPath(null);
    window.dispatchEvent(new CustomEvent('mori-close-menus'));
  }, [zones]);

  useEffect(() => {
    // Template prop takes priority ONLY when it genuinely switches to a different
    // template id/type — never trigger loadTemplate on reload when DB template
    // summary carries `_id` without `.id`/`.type`, which would clobber saved
    // canvasDesign & canvasZones.
    if (!template) return;
    const incomingId = template.id || (template as any)._id;
    const idDiffers = Boolean(incomingId && incomingId !== activeTemplate.id);
    const typeDiffers = Boolean(
      typeof template.type === 'string' &&
      templateLayoutFlows[template.type] &&
      template.type !== activeTemplate.type
    );
    if (idDiffers || typeDiffers) {
      loadTemplate(template);
      return;
    }
    if (
      (template.titleStyle && template.titleStyle !== activeTemplate.titleStyle) ||
      (template.sidebarTitleStyle && template.sidebarTitleStyle !== activeTemplate.sidebarTitleStyle)
    ) {
      setActiveTemplate((prev: any) => ({
        ...prev,
        ...(template.titleStyle ? { titleStyle: template.titleStyle } : {}),
        ...(template.sidebarTitleStyle ? { sidebarTitleStyle: template.sidebarTitleStyle } : {}),
      }));
    }
    // Only apply template primaryColor as accent fallback if user hasn't saved a custom accentColor
    const savedAccent = latestCvDataRef.current?.metadata?.canvasDesign?.accentColor;
    const incomingPrimaryColor = (template as any)?.globalStyles?.primaryColor;
    if (
      !savedAccent &&
      incomingPrimaryColor &&
      incomingPrimaryColor !== designRef.current?.accentColor
    ) {
      setDesign((prev: any) => ({ ...prev, accentColor: incomingPrimaryColor }));
    }
  }, [template]);

  /* Design, template and zone changes live in this component's state and must be
   * written back into `cvData.metadata`; that is what the editor's autosave
   * persists. The write is debounced because dragging a slider or a section
   * fires far more often than a save should.
   *
   * Two things used to make the write vanish:
   *  - `isInternalLayoutChange` (a drag is in flight or just landed) made it
   *    return without ever retrying, dropping design changes for good;
   *  - a content edit inside the debounce window re-emitted metadata that still
   *    held the old design, and the sync effect above adopted it.
   * It now retries until the layout window closes and records the superseded
   * value so it cannot be reverted. */
  useEffect(() => {
    // Only trigger save if not readOnly
    if (readOnly) return;

    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;

    const commit = (force = false) => {
      if (cancelled) return;
      if (isInternalLayoutChange.current && !force) {
        timer = setTimeout(() => commit(), 200);
        return;
      }

      // Read the latest values rather than this render's closure: a content
      // keystroke or template switch may have landed while the timer ran.
      const current = latestCvDataRef.current;
      const currentDesign = designRef.current;
      const currentTemplate = activeTemplateRef.current;
      const currentZones = zonesRef.current;

      const updatedMetadata = {
        ...current?.metadata,
        canvasDesign: currentDesign,
        canvasTemplate: currentTemplate,
        canvasZones: currentZones
      };

      if (
        JSON.stringify(current?.metadata?.canvasDesign) !== JSON.stringify(currentDesign) ||
        JSON.stringify(current?.metadata?.canvasTemplate?.id) !== JSON.stringify(currentTemplate?.id) ||
        JSON.stringify(current?.metadata?.canvasZones) !== JSON.stringify(currentZones)
      ) {
        onDataChangeRef.current?.({ ...current, metadata: updatedMetadata });
        // `pendingDesignWriteRef` stays set until this write is echoed back by
        // the prop (see the sync effect); clearing it here reopened the window
        // in which a stale metadata emit could revert the design.
      } else {
        pendingDesignWriteRef.current = null;
      }
    };

    const currentDesignStr = JSON.stringify(design);
    const persistedDesignStr = JSON.stringify(latestCvDataRef.current?.metadata?.canvasDesign);
    if (currentDesignStr !== persistedDesignStr) {
      pendingDesignWriteRef.current = { from: persistedDesignStr, to: currentDesignStr, at: Date.now() };
    } else {
      pendingDesignWriteRef.current = null;
    }

    /* A save can start while a design/layout change is still inside the 400ms
     * debounce window (the user tweaks a font, then immediately presses Save or
     * exits). The save read `cvData` before this write landed, so the change was
     * persisted nowhere. The editor shell dispatches this event before it builds
     * a save payload, which commits the pending metadata synchronously. */
    const flushPendingWrite = () => {
      if (timer) clearTimeout(timer);
      commit(true);
    };
    window.addEventListener('cv-flush-pending-writes', flushPendingWrite);

    timer = setTimeout(() => commit(), 400);

    return () => {
      cancelled = true;
      if (timer) clearTimeout(timer);
      window.removeEventListener('cv-flush-pending-writes', flushPendingWrite);
    };
  }, [design, activeTemplate, zones, readOnly]);

  /* Flush a design change that is still inside the debounce window when the
   * canvas goes away (step change, document switch). Without this the change
   * never reached `cvData` and the exit save could not persist it. */
  useEffect(() => () => {
    if (!pendingDesignWriteRef.current) return;
    pendingDesignWriteRef.current = null;
    const current = latestCvDataRef.current;
    if (!current) return;
    const latestDesign = designRef.current;
    const latestTemplate = activeTemplateRef.current;
    const latestZones = zonesRef.current;
    const alreadyPersisted =
      JSON.stringify(current.metadata?.canvasDesign) === JSON.stringify(latestDesign) &&
      JSON.stringify(current.metadata?.canvasTemplate?.id) === JSON.stringify(latestTemplate?.id) &&
      JSON.stringify(current.metadata?.canvasZones) === JSON.stringify(latestZones);
    if (alreadyPersisted) return;
    onDataChangeRef.current?.({
      ...current,
      metadata: {
        ...current.metadata,
        canvasDesign: latestDesign,
        canvasTemplate: latestTemplate,
        canvasZones: latestZones,
      },
    });
  }, []);

  /* Undo/redo replaces `cvData.metadata` with a history snapshot.
   *
   * The metadata sync above deliberately ignores an incoming design that equals
   * the value we just superseded, so a stale content emit cannot revert a fresh
   * design change. Without this hook that same guard swallowed a legitimate
   * undo of a design/layout edit made inside the 400ms write window: the canvas
   * kept the new design and the pending timer wrote it back. Dropping the guard
   * lets the sync adopt the restored snapshot (and cancels the pending write). */
  useEffect(() => {
    const handleHistoryRestored = () => {
      pendingDesignWriteRef.current = null;
    };
    window.addEventListener('cv-history-restored', handleHistoryRestored);
    return () => window.removeEventListener('cv-history-restored', handleHistoryRestored);
  }, []);

  useEffect(() => {
    if (readOnly) return;
    // The tile rail owns open/close decisions and dispatches `close-utility-panel`
    // for closing, so these handlers always *open* — toggling here would fight
    // the rail's active state.
    const handleSetSidebar = (e: Event) => {
      const detail = (e as CustomEvent).detail;
      if (detail === 'sections') {
        setActiveSidebar('sections');
        setReplacingSnippet((prev: any) => (prev?.isAdd ? prev : { zoneId: pickAddTargetZone(zonesRef.current || {}, activeTemplate?.type), isAdd: true }));
      } else {
        setActiveSidebar(detail);
        setReplacingSnippet(null);
      }
      setIsTemplateModalOpen(false);
    };
    const handleOpenTemplates = () => {
      setIsTemplateModalOpen(true);
      setActiveSidebar(null);
      setReplacingSnippet(null);
    };
    const handleCloseUtility = (e: Event) => {
      const keepReplacing = Boolean((e as CustomEvent)?.detail?.keepReplacing);
      setActiveSidebar(null);
      setIsTemplateModalOpen(false);
      if (!keepReplacing) setReplacingSnippet(null);
    };
    const handleOpenMori = () => {
      setActiveSidebar(null);
      setIsTemplateModalOpen(false);
      setReplacingSnippet(null);
    };
    const handleZoomIn = () => setZoom((z: number) => Math.min(200, z + ZOOM_STEP));
    const handleZoomOut = () => setZoom((z: number) => Math.max(50, z - ZOOM_STEP));
    const handleTogglePageSize = () => {
      setDesign((d: any) => {
        const next = d?.pageSize === 'Letter' ? 'A4' : 'Letter';
        window.dispatchEvent(new CustomEvent('cv-paper-size-changed', { detail: next }));
        return { ...d, pageSize: next };
      });
    };

    window.addEventListener('set-builder-sidebar', handleSetSidebar);
    window.addEventListener('open-templates', handleOpenTemplates);
    window.addEventListener('close-utility-panel', handleCloseUtility);
    window.addEventListener('open-mori-chat', handleOpenMori);
    window.addEventListener('open-analysis-panel', handleOpenMori);
    window.addEventListener('canvas-zoom-in', handleZoomIn);
    window.addEventListener('canvas-zoom-out', handleZoomOut);
    window.addEventListener('canvas-toggle-page-size', handleTogglePageSize);
    return () => {
      window.removeEventListener('set-builder-sidebar', handleSetSidebar);
      window.removeEventListener('open-templates', handleOpenTemplates);
      window.removeEventListener('close-utility-panel', handleCloseUtility);
      window.removeEventListener('open-mori-chat', handleOpenMori);
      window.removeEventListener('open-analysis-panel', handleOpenMori);
      window.removeEventListener('canvas-zoom-in', handleZoomIn);
      window.removeEventListener('canvas-zoom-out', handleZoomOut);
      window.removeEventListener('canvas-toggle-page-size', handleTogglePageSize);
    };
  }, [readOnly]);

  // Click-outside / Escape handling for the section "spotlight".
  //
  // A click that lands INSIDE a section is that section's own business — its
  // onClick selects it. A click that lands on the paper (or the workspace around
  // it) but not on a section clears the selection AND opens the whole-CV AI menu,
  // which is the only route to document-level AI actions. A click on editor
  // chrome — the rails, the AI menu itself, the formatting toolbar, a dialog —
  // only clears the selection, so operating a control can never fire the menu.
  useEffect(() => {
    if (readOnly) return undefined;

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as HTMLElement | null;
      if (!target) return;
      if (target.closest('.no-print, [data-mori-selection-bar], [data-mori-ask-bar], [role="dialog"], [data-radix-popper-content-wrapper], [data-canvas-toolrail], [data-section-rail], [data-section-carousel-overlay], .entry-controls')) return;

      const activeId = selectedBlockIdRef.current;
      if (activeId) {
        const inSelectedBlock = Boolean(target.closest(`[data-block-id="${CSS.escape(activeId)}"]`));
        if (!inSelectedBlock) {
          // When in focused section, clicking outside (including on another section)
          // closes the focus from the section rather than activating it on the other section.
          //
          // …with ONE exception: a click that lands on an editable field must be
          // allowed to put the caret in it. preventDefault() here blocked the
          // native focus, so typing in a field belonging to a DIFFERENT section
          // than the focused one took two clicks — the first only dismissed the
          // other section's focus. That read as "this text is not editable",
          // most visibly on section headings (rename "Work Experience" →
          // "Experience"), which are ordinary editable fields. The click is left
          // to bubble so the clicked section can also become the selected one.
          if (!target.closest('[contenteditable="true"]')) {
            e.stopPropagation();
            e.preventDefault();
          }
          setSelectedBlockId(null);
          window.dispatchEvent(new CustomEvent('mori-close-menus'));
          return;
        }
        return;
      }

      if (target.closest('[data-block-id]')) return;

      setSelectedBlockId(null);

      if (target.closest('.cv-page, .cv-document-wrapper, [data-cv-workspace]')) {
        window.dispatchEvent(new CustomEvent('mori-open-document-menu'));
      } else {
        window.dispatchEvent(new CustomEvent('mori-close-menus'));
      }
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      setSelectedBlockId(null);
      window.dispatchEvent(new CustomEvent('mori-close-menus'));
    };

    document.addEventListener('pointerdown', onPointerDown, true);
    window.addEventListener('keydown', onKeyDown);
    return () => {
      document.removeEventListener('pointerdown', onPointerDown, true);
      window.removeEventListener('keydown', onKeyDown);
    };
  }, [readOnly]);

  useEffect(() => {
    if (readOnly) return;
    if (selectedBlockId) {
      window.dispatchEvent(
        new CustomEvent('mori-open-section-menu', { detail: { blockId: selectedBlockId } })
      );
    }
  }, [selectedBlockId, readOnly]);

  const [aiIssues, setAiIssues] = useState<any[]>([]);
  const [grammarIssues, setGrammarIssues] = useState<any[]>([]);
  const [activeIssueId, setActiveIssueId] = useState<string | null>(null);
  const [cvScore, setCvScore] = useState(100);
  const [pointSuggestion, setPointSuggestion] = useState<{ path: string, text: string, node?: HTMLElement, loading?: boolean, originalText?: string, error?: string } | null>(null);
  const [skillsSuggestionState, setSkillsSuggestionState] = useState<{
    open: boolean;
    loading: boolean;
    applying: boolean;
    error: string | null;
    categories: Array<{ category: string; skills: string[] }>;
    meta: { role?: string } | null;
  }>({
    open: false,
    loading: false,
    applying: false,
    error: null,
    categories: [],
    meta: null,
  });

  const isDarkUI = theme === 'dark';

  const bgApp = isDarkUI ? 'bg-[#0a0a0a]' : 'bg-gray-100';
  const bgNav = isDarkUI ? 'bg-[#141414]/95 border-white/10 shadow-black/50' : 'bg-white/95 border-gray-200/80 shadow-black/15';
  const bgPanel = isDarkUI ? 'bg-[#141414] border-[#2a2a2a]' : 'bg-white border-gray-200';
  const bgWorkspace = isDarkUI ? 'bg-[#1a1a1a]' : 'bg-[#f3f2ee]';
  const textPrimary = isDarkUI ? 'text-gray-100' : 'text-gray-900';
  const textMuted = isDarkUI ? 'text-gray-400' : 'text-gray-500';
  const brandGreen = isDarkUI ? 'text-[#7EE787]' : 'text-emerald-600';
  const brandGreenBg = isDarkUI ? 'bg-[#013f2e] text-white' : 'bg-emerald-600 text-white';
  const btnSecondary = isDarkUI ? 'bg-[#222] text-gray-300 hover:bg-[#333] border-[#333]' : 'bg-white text-gray-700 hover:bg-gray-50 border-gray-200';

  // Copy the JSON template (DEFAULT_UNIFIED_CV_DATA) to the user's clipboard
  const handleCopyJsonTemplate = async () => {
    const templateWithInstructions = `# BuildAIResume CV Data Template
# ==================================
# This is the UnifiedCVDataStructure format used by BuildAIResume.com
# Paste this JSON into the Raw JSON Editor to populate your CV.
#
# FIELD REFERENCE (for AI agents parsing this data):
# ─────────────────────────────────────────────────
# basics.name          → Full name (string)
# basics.label         → Professional title/headline (string, e.g. "Senior Software Engineer")
# basics.email         → Email address (string)
# basics.phone         → Phone number (string)
# basics.url           → Portfolio/website URL (string)
# basics.summary       → Professional summary paragraph (string)
# basics.location      → { city, region, countryCode, address, postalCode }
# basics.profiles      → Array of { network, username, url } (e.g. LinkedIn)
#
# work[]               → Work experience array
#   .name              → Company name (string) — NOT "company"
#   .position          → Job title/role (string) — NOT "role" or "title"
#   .summary           → Job description/summary (string) — NOT "description"
#   .highlights[]      → Array of achievement bullet points (string[])
#   .startDate         → "YYYY-MM-DD" format
#   .endDate           → "YYYY-MM-DD" or "" if current
#   .url               → Company URL (string)
#
# education[]          → Education array
#   .institution       → School/university name (string)
#   .studyType         → Degree type (string, e.g. "Bachelor of Science")
#   .area              → Field of study (string, e.g. "Computer Science")
#   .score             → GPA or grade (string)
#   .courses[]         → Relevant courses (string[])
#   .startDate/.endDate → "YYYY-MM-DD"
#
# skills[]             → Skills grouped by category
#   .category          → Skill group name (string, e.g. "Programming Languages")
#   .skills[]          → Individual skill names (string[])
#   .rating            → Proficiency level 1-5 (number, optional)
#
# projects[]           → Notable projects
#   .name              → Project name (string)
#   .description       → What it does (string)
#   .highlights[]      → Key achievements (string[])
#   .keywords[]        → Technologies used (string[])
#   .url               → Live/demo URL (string)
#   .startDate/.endDate → "YYYY-MM-DD"
#
# certificates[]       → Professional certifications
#   .name              → Certification name (string)
#   .issuer            → Issuing organization (string)
#   .date              → Date earned (string)
#   .url               → Verification URL (string)
#
# languages[]          → Language proficiencies
#   .language          → Language name (string)
#   .fluency           → Proficiency level (string: "Native", "Fluent", "Advanced", "Intermediate", "Basic")
#
# awards[]             → Awards and recognition
#   .title             → Award name (string)
#   .awarder           → Who gave the award (string)
#   .date              → Date received (string)
#
# publications[]       → Published works
#   .name              → Publication title (string)
#   .publisher         → Publisher name (string)
#   .releaseDate       → Publication date (string)
#
# volunteer[]          → Volunteer experience
#   .organization      → Organization name (string)
#   .position          → Role (string)
#   .summary           → Description (string)
#   .highlights[]      → Achievements (string[])
#
# interests[]          → Personal interests
#   .name              → Interest name (string)
#   .keywords[]        → Related keywords (string[])
#
# references[]         → Professional references
#   .name              → Referee name (string)
#   .reference         → Reference text or contact (string)
#
# IMPORTANT RULES:
# - Use "work" (NOT "experience") for work history
# - Use "skills[].category" (NOT "skills[].name") for skill group names
# - Use "skills[].skills[]" (NOT "skills[].keywords") for individual skills
# - Use "certificates" (NOT "certifications")
# - Use "basics.location.region" (NOT "basics.location.state")
# - Use "work.position" (NOT "work.role" or "work.title")
# - Use "work.name" for company name (NOT "work.company")
# - Dates should be "YYYY-MM-DD" format
# - Empty arrays [] are valid — include only sections you have data for

${JSON.stringify(DEFAULT_UNIFIED_CV_DATA, null, 2)}`;

    try {
      await navigator.clipboard.writeText(templateWithInstructions);
    } catch {
      const textarea = document.createElement('textarea');
      textarea.value = templateWithInstructions;
      document.body.appendChild(textarea);
      textarea.select();
      document.execCommand('copy');
      document.body.removeChild(textarea);
    }
  };
  const layoutMetrics = useMemo(() => computeCanvasLayoutMetrics({
    pageSize: design.pageSize,
    pageMargin: design.pageMargin,
    sectionGap: design.sectionGap,
    // `?? 12`, not `|| 12`: 0 is a legal item gap (the panel slider goes to 0),
    // and `||` turned a deliberate 0 into 12px.
    itemGap: design.itemGap ?? 5,
    viewportWidth: viewport.width,
    viewportHeight: viewport.height,
    devicePixelRatio: viewport.devicePixelRatio,
  }), [design.pageMargin, design.pageSize, design.sectionGap, design.itemGap, viewport.devicePixelRatio, viewport.height, viewport.width]);

  /**
   * Whether the whole document already fits the canvas height at the current
   * zoom. Drives `items-center` vs `items-start` on the workspace, so a document
   * shorter than the canvas is centred rather than pinned to the top.
   *
   * Declared HERE, immediately after `layoutMetrics`, and not up with the other
   * measurements it belongs to. See the note there: reading a `const` before its
   * own declaration is a ReferenceError, and this line took the whole CV Builder
   * down the first time the canvas reported a non-zero height.
   */
  const fitsVertically = workspaceHeight > 0 && (scaledHeight + layoutMetrics.workspacePaddingY * 2) <= workspaceHeight;

  // Report the canvas' natural height so the editor shell can shrink its frame to
  // the sheet instead of leaving a tall empty region below the page. The wrapper
  // carries the zoom transform, so its *rendered* height is the scaled one.
  useEffect(() => {
    if (!onCanvasContentHeightChange) return undefined;
    const el = canvasContentRef.current;
    if (!el) return undefined;

    const report = () => {
      // `offsetHeight` is a LAYOUT metric, so unlike `getBoundingClientRect()`
      // it is immune to the zoom transform — including a transform that is still
      // mid-transition. Measuring the rect instead reported the animated height,
      // which made the shell's frame grow/shrink on every frame of the glide.
      const natural = el.offsetHeight;
      if (!Number.isFinite(natural) || natural <= 0) return;
      // No term for the merged rail: it floats over the canvas (see
      // fitPaddingY) and therefore takes no layout height on either side of the
      // loop. Both sides still have to agree — they now simply agree on zero.
      const total = natural * (readOnly ? 1 : zoom / 100)
        + layoutMetrics.workspacePaddingY * 2;
      onCanvasContentHeightChange(Math.ceil(total));
    };

    report();
    // ResizeObserver covers content/page-count changes; a zoom change only swaps
    // the transform, which does not resize the element, so the deps re-run it.
    const observer = new ResizeObserver(report);
    observer.observe(el);
    window.addEventListener('resize', report);
    return () => {
      observer.disconnect();
      window.removeEventListener('resize', report);
    };
  }, [onCanvasContentHeightChange, layoutMetrics.workspacePaddingY, readOnly, zoom, totalPagesCount, isSpread]);

  const canvasStyleVars = useMemo(() => ({
    width: 'var(--cv-page-width)',
    '--cv-font': getDocumentFontStack(design.font),
    '--cv-base-size': `${design.fontSize}px`,
    '--cv-spacing': design.spacing,
    '--cv-accent': design.accentColor,
    '--cv-page-margin': `${layoutMetrics.pageMarginPx}px`,
    '--cv-page-gap': `${layoutMetrics.pageGapPx}px`,
    '--cv-page-width': layoutMetrics.pageWidthCss,
    '--cv-page-height': layoutMetrics.pageHeightCss,
    '--cv-sidebar-bg': design.sidebarBgColor,
    '--cv-section-gap': `${layoutMetrics.sectionGapPx}px`,
    '--cv-item-gap': `${layoutMetrics.itemGapPx}px`,
    '--cv-column-gap': `${Math.max(8, layoutMetrics.sectionGapPx + 8)}px`,
    '--cv-workspace-bg': isDarkUI ? '#1a1a1a' : '#f3f2ee',
  } as React.CSSProperties), [design.accentColor, design.font, design.fontSize, design.itemGap, design.sidebarBgColor, design.spacing, isDarkUI, layoutMetrics.itemGapPx, layoutMetrics.pageGapPx, layoutMetrics.pageHeightCss, layoutMetrics.pageMarginPx, layoutMetrics.pageWidthCss, layoutMetrics.sectionGapPx]);

  useEffect(() => {
    const handleResize = () => {
      setViewport({
        width: window.innerWidth,
        height: window.innerHeight,
        devicePixelRatio: window.devicePixelRatio || 1,
      });
    };

    handleResize();
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);


  useEffect(() => {
    if (!cvData?.metadata?.canvasTemplate) {
      loadTemplate(template || CANVAS_TEMPLATES[0]);
    }
    const handleDragStart = (e: any) => {
      dragDroppedRef.current = false;
      setDragState((prev: any) => ({ ...prev, isDragging: true, sourceZoneId: e.detail.zoneId, sourceIndex: e.detail.index }));
      setDragPreview({
        markup: e.detail.previewMarkup,
        width: Math.min(e.detail.width || 360, 520),
        height: e.detail.height || 0,
        label: e.detail.label || 'Section',
        x: e.detail.pointer?.x || 0,
        y: e.detail.pointer?.y || 0,
        sourceZoneId: e.detail.zoneId,
        sourceIndex: e.detail.index,
        sourceInstance: e.detail.instance,
      });
    };
    const handleDragOver = (e: any) => setDragState((prev: any) => ({ ...prev, overZoneId: e.detail.zoneId, overIndex: e.detail.index }));
    const handleDragEnd = () => {
      // If no valid drop happened, restore to original position (abandon)
      if (!dragDroppedRef.current && dragPreviewRef.current) {
        const { sourceZoneId, sourceIndex, sourceInstance } = dragPreviewRef.current;
        if (sourceZoneId && sourceIndex !== null && sourceInstance) {
          setZones(prev => {
            const newZones = { ...prev };
            const list = [...(newZones[sourceZoneId] || [])];
            // Only restore if the item is missing (was removed during drag display)
            const exists = list.some(b => b.id === sourceInstance.id);
            if (!exists) {
              list.splice(sourceIndex, 0, sourceInstance);
              newZones[sourceZoneId] = list;
            }
            return newZones;
          });
        }
      }
      setDragState({ isDragging: false, sourceZoneId: null, sourceIndex: null, overZoneId: null, overIndex: null });
      setDragPreview(null);
      dragDroppedRef.current = false;
    };
    const handleWindowDragOver = (event: DragEvent) => {
      setDragPreview((prev: any) => prev ? { ...prev, x: event.clientX, y: event.clientY } : prev);
    };
    // Touch drag support
    const handleTouchDragOver = (event: TouchEvent) => {
      if (!dragPreviewRef.current) return;
      const touch = event.touches[0];
      setDragPreview((prev: any) => prev ? { ...prev, x: touch.clientX, y: touch.clientY } : prev);
      // Find which canvas zone is under finger
      const el = document.elementFromPoint(touch.clientX, touch.clientY);
      if (el) {
        const zoneEl = el.closest('[data-zone-id]') as HTMLElement | null;
        if (zoneEl) {
          const zoneId = zoneEl.getAttribute('data-zone-id');
          const blocks = zoneEl.querySelectorAll('[data-block-id]');
          let overIndex = blocks.length;
          blocks.forEach((block, i) => {
            const rect = block.getBoundingClientRect();
            const mid = rect.top + rect.height / 2;
            if (touch.clientY < mid && overIndex === blocks.length) overIndex = i;
          });
          if (zoneId) document.dispatchEvent(new CustomEvent('snippet-drag-over', { detail: { zoneId, index: overIndex } }));
        }
      }
    };
    const handleTouchDragEnd = (event: TouchEvent) => {
      const touch = event.changedTouches[0];
      const el = document.elementFromPoint(touch.clientX, touch.clientY);
      if (el) {
        const zoneEl = el.closest('[data-zone-id]') as HTMLElement | null;
        if (zoneEl && dragPreviewRef.current) {
          const zoneId = zoneEl.getAttribute('data-zone-id')!;
          const { sourceZoneId, sourceIndex, sourceInstance } = dragPreviewRef.current;
          if (sourceZoneId && sourceInstance) {
            dragDroppedRef.current = true;
            document.dispatchEvent(new CustomEvent('snippet-touch-drop', {
              detail: { zoneId, sourceZoneId, sourceIndex, sourceInstance }
            }));
          }
        }
      }
      document.dispatchEvent(new CustomEvent('snippet-drag-end'));
    };
    const handleTouchDrop = (e: any) => {
      const { zoneId: targetZoneId, sourceZoneId, sourceIndex, sourceInstance } = e.detail;
      const dropIdx = dragState?.overIndex ?? undefined;
      handleZoneDrop(targetZoneId, { source: 'canvas', zoneId: sourceZoneId, index: sourceIndex, instance: sourceInstance }, dropIdx ?? 9999);
    };
    document.addEventListener('snippet-drag-start', handleDragStart);
    document.addEventListener('snippet-drag-over', handleDragOver);
    document.addEventListener('snippet-drag-end', handleDragEnd);
    document.addEventListener('snippet-touch-drop', handleTouchDrop);
    window.addEventListener('dragover', handleWindowDragOver);
    window.addEventListener('touchmove', handleTouchDragOver, { passive: true });
    window.addEventListener('touchend', handleTouchDragEnd, { passive: true });
    return () => {
      document.removeEventListener('snippet-drag-start', handleDragStart);
      document.removeEventListener('snippet-drag-over', handleDragOver);
      document.removeEventListener('snippet-drag-end', handleDragEnd);
      document.removeEventListener('snippet-touch-drop', handleTouchDrop);
      window.removeEventListener('dragover', handleWindowDragOver);
      window.removeEventListener('touchmove', handleTouchDragOver);
      window.removeEventListener('touchend', handleTouchDragEnd);
    };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  useImperativeHandle(ref, () => ({
    openTemplateSelector: () => setIsTemplateModalOpen(true),
    openAddSection: () => {
      setReplacingSnippet({ zoneId: pickAddTargetZone(zonesRef.current || {}, activeTemplate?.type), isAdd: true });
      window.dispatchEvent(new CustomEvent('set-builder-sidebar', { detail: 'sections' }));
    },
  }));

  /**
   * Keep the document's SECTIONS when the template changes.
   *
   * Selecting a template is a change of visual language, not of content, so it
   * must not reset the section list to the template's own suggestion. It used to
   * do exactly that: picking a template rebuilt `zones` from
   * `template.zones`, so a CV with Education → Skills → Languages came back with
   * whatever the template shipped (and lost any section the template did not
   * list). A template's section set is only a SEED — used when the document has
   * no sections yet, i.e. when a template is chosen while creating a CV.
   *
   * What does change is the LAYOUT: the new template may have different zones
   * (main ↔ left/right, a sidebar, no header row). Blocks are therefore re-homed
   * into the nearest valid zone for the new layout, preserving their relative
   * order, and nothing is dropped or duplicated.
   */
  const remapZonesForTemplate = useCallback((incoming: Record<string, any[]>, nextTemplate: any) => {
    const flow = templateLayoutFlows[nextTemplate?.type] || templateLayoutFlows['1-col'];
    const allowed = new Set<string>([...(flow.global || []), ...((flow.columns || []).flat())]);
    if (allowed.size === 0) allowed.add('main');

    const primaryZone = allowed.has('main')
      ? 'main'
      : (flow.columns?.[0]?.[0] || flow.global?.[0] || 'main');
    const headerZone = allowed.has('header') ? 'header' : primaryZone;

    // Build a category -> target zone map from the target template's declared zones
    // so switching from 1-col (or another geometry) into split / sidebar / hybrid
    // layouts routes sections into the right column or sidebar instead of dumping
    // everything into a single column and leaving the other blank.
    const categoryToTargetZone: Record<string, string> = {};
    Object.entries(nextTemplate?.zones || {}).forEach(([zoneId, snippetIds]) => {
      if (!allowed.has(zoneId) || !Array.isArray(snippetIds)) return;
      snippetIds.forEach((snippetId) => {
        const category = SNIPPETS[snippetId]?.category;
        if (category && !categoryToTargetZone[category]) {
          categoryToTargetZone[category] = zoneId;
        }
      });
    });

    const secondaryCategoryZones: Record<string, string> = {};
    if (allowed.has('sidebar')) {
      for (const cat of ['Contact', 'Skills', 'Languages', 'Interests', 'Certifications', 'Awards']) {
        secondaryCategoryZones[cat] = 'sidebar';
      }
    } else if (allowed.has('left') && allowed.has('right')) {
      for (const cat of ['Summary', 'Skills', 'Languages', 'Interests', 'Certifications', 'Awards']) {
        secondaryCategoryZones[cat] = 'right';
      }
    }

    const targetFor = (zoneKey: string, block: any) => {
      const category = SNIPPETS[block?.type]?.category;
      if (category === 'Header') {
        return categoryToTargetZone['Header'] || headerZone;
      }
      if (zoneKey === 'header') return headerZone;
      if (category && categoryToTargetZone[category]) {
        return categoryToTargetZone[category];
      }
      if (category && secondaryCategoryZones[category]) {
        return secondaryCategoryZones[category];
      }
      if (allowed.has(zoneKey)) return zoneKey;
      return primaryZone;
    };

    const remapped: Record<string, any[]> = {};
    allowed.forEach((zoneId) => {
      remapped[zoneId] = [];
    });
    const push = (zoneKey: string, block: any) => {
      if (!remapped[zoneKey]) remapped[zoneKey] = [];
      remapped[zoneKey].push(block);
    };

    // Header first so it stays at the top of the flow, then everything else in
    // its previous order.
    const zoneKeys = Object.keys(incoming || {}).sort((a, b) => {
      if (a === 'header') return -1;
      if (b === 'header') return 1;
      return 0;
    });

    zoneKeys.forEach((zoneKey) => {
      (incoming[zoneKey] || []).forEach((block) => {
        if (!block?.type) return;
        push(targetFor(zoneKey, block), block);
      });
    });

    // Balance fallback: if a 2-col or sidebar layout ended up with an empty secondary
    // column while the primary column has multiple blocks, move trailing non-header
    // blocks so split/sidebar templates never render with a blank column.
    if (allowed.has('right') && (remapped.right || []).length === 0) {
      const donorKey = allowed.has('left') && (remapped.left || []).length > 1
        ? 'left'
        : (remapped[primaryZone] || []).length > 1
          ? primaryZone
          : null;
      if (donorKey) {
        const donor = remapped[donorKey];
        const moveCount = Math.max(1, Math.floor(donor.length / 2));
        remapped.right = donor.splice(donor.length - moveCount, moveCount);
      }
    }
    if (allowed.has('sidebar') && (remapped.sidebar || []).length === 0 && (remapped.main || []).length > 1) {
      const mainBlocks = remapped.main;
      const moveCount = Math.max(1, Math.floor(mainBlocks.length / 3));
      remapped.sidebar = mainBlocks.splice(mainBlocks.length - moveCount, moveCount);
    }

    return nextTemplate?.type === 'hybrid-split' ? legacyHybridOrders(remapped) : remapped;
  }, []);

  const loadTemplate = (template: any) => {
    if (!template) return;
    // Normalise before storing so the layout switch always has a known `type`
    // (a legacy `{ id }`-only template would otherwise render "Layout not found").
    const resolved = resolveCanvasTemplate(template);
    template = resolved;
    setActiveTemplate(resolved);

    const existing = cloneZoneMap(zonesRef.current || {});
    const hasSections = Object.values(existing).some((list) => Array.isArray(list) && list.length > 0);

    const initialZones: Record<string, any[]> = hasSections
      ? remapZonesForTemplate(existing, resolved)
      : Object.keys(template?.zones || {}).reduce((acc: Record<string, any[]>, zoneId: string) => {
          acc[zoneId] = (template.zones[zoneId] || []).map((type: string) => ({ id: generateId(), type }));
          return acc;
        }, {});
    setZones(initialZones);
    zonesRef.current = initialZones;
    const isDarkSidebarTpl =
      template.type === 'sidebar-left-dark' || template.type === 'sidebar-right-dark';
    const isLightSidebarTpl =
      template.type === 'sidebar-left' ||
      template.type === 'sidebar-right' ||
      template.type === 'top-sidebar-left' ||
      template.type === 'top-sidebar-right';
    const resolvedSidebarBg =
      template.preferredSidebarBgColor ??
      (isDarkSidebarTpl ? '#1e293b' : isLightSidebarTpl ? '#f8fafc' : undefined);

    setDesign((prev: any) => ({
      ...prev,
      sectionGap: template.preferredSectionGap ?? prev.sectionGap,
      itemGap: template.preferredItemGap ?? prev.itemGap,
      ...(template.preferredSpacing != null ? { spacing: template.preferredSpacing } : {}),
      ...(template.preferredFontSize != null ? { fontSize: template.preferredFontSize } : {}),
      ...(template.preferredPageMargin != null ? { pageMargin: template.preferredPageMargin } : {}),
      // Typography and accent are part of a template's identity too, not just
      // its geometry — Minimalist Single is Playfair on black. A template that
      // declares none of these leaves the previous values alone, so switching
      // between the other 14 is unchanged.
      // (Templates deliberately no longer carry a preferred description layout:
      // an entry's description is ONE combined view of paragraphs and bullets.)
      ...(template.preferredFont != null ? { font: template.preferredFont } : {}),
      ...(template.preferredAccentColor != null ? { accentColor: template.preferredAccentColor } : {}),
      ...(resolvedSidebarBg != null ? { sidebarBgColor: resolvedSidebarBg } : {}),
    }));
    const portalTarget = typeof document !== 'undefined' && document.getElementById('builder-utility-panel-portal');
    if (!portalTarget) {
      setIsTemplateModalOpen(false);
    }
    setTemplateAnimKey(prev => prev + 1);
    if (onTemplateChange) onTemplateChange(template);
  };

  const handleDataChange = (path: string, value: any) => {
    let updated = setNestedValue(ensureCanvasListShapes(cvData), path, value);
    const fluencyMatch = path.match(/^(languages\.\d+)\.fluency$/);
    if (fluencyMatch) {
      updated = setNestedValue(updated, `${fluencyMatch[1]}.level`, fluencyToLevel(value));
    }
    const skillsTextMatch = path.match(/^skills\.(\d+)\.skillsText$/);
    if (skillsTextMatch) {
      const gIdx = parseInt(skillsTextMatch[1], 10);
      const parsed = typeof value === 'string' ? value.split(',').map((s: string) => s.trim()).filter(Boolean) : [];
      updated = setNestedValue(updated, `skills.${gIdx}.skills`, parsed);
    }
    onDataChange(updated);
  };

  // Dynamically sync user avatar from settings only on unsaved/new CVs so revisiting
  // an existing saved CV does not mark it dirty on mount.
  useEffect(() => {
    if (
      !readOnly &&
      !cvId &&
      userData?.avatar &&
      !cvData?.basics?.avatar &&
      cvData?.basics?.avatarRemoved !== true &&
      cvData?.basics?.showAvatar !== false
    ) {
      let updated = setNestedValue(cvData, 'basics.avatar', userData.avatar);
      updated = setNestedValue(updated, 'basics.showAvatar', true);
      onDataChange(updated);
    }
  }, [cvId, userData?.avatar, cvData?.basics?.avatar, cvData?.basics?.avatarRemoved, cvData?.basics?.showAvatar, onDataChange, readOnly, cvData]);

  useEffect(() => {
    if (readOnly) return;
    const needsShape =
      typeof cvData?.languages === 'string' ||
      typeof cvData?.interests === 'string' ||
      (cvData?.skills != null && !Array.isArray(cvData.skills));
    if (!needsShape) return;
    onDataChange(ensureCanvasListShapes(cvData));
  }, [cvData, onDataChange, readOnly]);

  const getFocusedPath = useCallback(() => {
    if (!focusedNode) return null;
    let path = focusedNode.getAttribute('data-path');
    if (!path) {
      const parentWithPath = focusedNode.closest('[data-path]');
      if (parentWithPath) path = parentWithPath.getAttribute('data-path');
    }
    return path || null;
  }, [focusedNode]);

  /**
   * The SECTION that owns the focused field, as the AI layer wants it.
   *
   * AI targeting is section- or page-level by product rule — never field- or
   * entry-level — so anything that hands the chat a target must resolve it here
   * rather than passing the focused field's `data-path` (e.g.
   * `experience[0].description`). The field path stays available for write-back;
   * only the *selection context* is coarsened.
   */
  const getFocusedSection = useCallback((): { path: string; text: string } | null => {
    const section = focusedNode?.closest('[data-block-id]') as HTMLElement | null;
    if (!section) return null;
    return {
      path: section.getAttribute('data-json-section') || 'cv',
      text: (section.innerText || '').replace(/\s+/g, ' ').trim().slice(0, 600),
    };
  }, [focusedNode]);

  const openSkillsSuggestions = useCallback(async () => {
    setSkillsSuggestionState({
      open: true,
      loading: true,
      applying: false,
      error: null,
      categories: [],
      meta: null,
    });

    try {
      const response = await fetch('/api/ai/skills-suggestions', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          cvId,
          cvData,
          jobId,
          role,
        }),
      });

      const result = await response.json().catch(() => ({}));
      if (!response.ok) {
        throw new Error(result?.error || 'Failed to load skill suggestions');
      }

      setSkillsSuggestionState({
        open: true,
        loading: false,
        applying: false,
        error: null,
        categories: Array.isArray(result?.data?.categories) ? result.data.categories : [],
        meta: result?.data?.meta || null,
      });
    } catch (error: any) {
      setSkillsSuggestionState({
        open: true,
        loading: false,
        applying: false,
        error: error?.message || 'Failed to load skill suggestions',
        categories: [],
        meta: null,
      });
    }
  }, [cvData, cvId, jobId, role]);

  const applySkillSuggestions = useCallback((categories: Array<{ category: string; skills: string[] }>) => {
    if (!categories.length) return;
    setSkillsSuggestionState((prev) => ({ ...prev, applying: true }));
    const updatedCv = mergeSkillSuggestionsIntoCV(cvData, categories);
    onDataChange(updatedCv);
    setSkillsSuggestionState({
      open: false,
      loading: false,
      applying: false,
      error: null,
      categories: [],
      meta: null,
    });
  }, [cvData, onDataChange]);

  // Only the "improve this text" path remains: the `'skills'` mode existed
  // solely for the rail's two skills buttons, which were duplicates of each
  // other and are gone. Skill recommendations are still opened from the snippet
  // dialog (see the "AI Skill Recommendations" action below).
  const handleSuggestPoint = () => {
    const path = getFocusedPath();
    if (!path || (!path.includes('description') && !path.includes('summary'))) return;
    const originalText = focusedNode?.innerText || '';
    
    // Ensure legacy floating card is closed
    setPointSuggestion(null);

    const sectionName = path.includes('summary') ? 'Summary' : 'Experience/Project Description';
    
    // Cache section details and open Mori Assistant
    localStorage.setItem('mori_cv_context', JSON.stringify({
      path,
      text: originalText,
      sectionName
    }));
    localStorage.setItem('mori_assistant_active', 'true');
    window.dispatchEvent(new CustomEvent('mori-assistant-toggle', { 
      detail: {
        active: true,
        cvContext: { path, text: originalText, sectionName }
      }
    }));
    window.dispatchEvent(new CustomEvent('mori-cv-selection', {
      // Section-level, not the focused field's path — see getFocusedSection.
      // Falls back to the field path only if the field somehow has no section
      // ancestor, so the chat still gets *some* context rather than none.
      detail: getFocusedSection() ?? { path, text: `(${sectionName}): ${originalText}` }
    }));
    window.dispatchEvent(new CustomEvent('open-mori-chat'));
  };

  useEffect(() => {
    const handleApply = (e: Event) => {
      const customEvent = e as CustomEvent;
      const { path, text } = customEvent.detail || {};
      if (path && text) {
        handleDataChange(path, text);
        setPointSuggestion(null);
      }
    };
    window.addEventListener('mori-apply-suggestion', handleApply);
    return () => window.removeEventListener('mori-apply-suggestion', handleApply);
  }, [handleDataChange]);

  useEffect(() => {
    if (!focusedNode) return;
    const path = getFocusedPath();
    if (!path) return;

    const timer = setTimeout(() => {
      const rawValue = getNestedValue(cvData, path) || '';
      const temp = document.createElement('div');
      temp.innerHTML = typeof rawValue === 'string' ? rawValue : String(rawValue || '');
      const text = temp.textContent || '';
      if (!text.trim()) {
        setGrammarIssues([]);
        return;
      }
      const issues = analyzeText(text, { locale: 'us' }).map((issue: any) => ({
        id: `grammar:${path}:${issue.startIndex}:${issue.endIndex}:${issue.type}`,
        category: 'grammar',
        type: issue.type,
        path,
        targetText: issue.text,
        suggestion: issue.suggestion,
        message: issue.message
      }));
      setGrammarIssues(issues);
    }, 600);

    return () => clearTimeout(timer);
  }, [cvData, focusedNode, getFocusedPath]);

  const handleFetchSuggestion = async (type: 'star' | 'tone' | 'quantify' | 'concise' | 'action_verbs', tone?: string) => {
    if (!pointSuggestion) return;
    setPointSuggestion(prev => prev ? { ...prev, loading: true, error: undefined } : null);
    try {
      const isSummary = pointSuggestion.path.includes('summary');
      const response = await fetch('/api/ai/fix-and-improve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ 
          content: pointSuggestion.originalText, 
          type: isSummary ? 'summary' : 'experience', 
          promptType: type,
          tone: tone 
        })
      });
      const result = await response.json();
      if (!response.ok) {
        if (response.status === 402) {
          setPointSuggestion(prev => prev ? { ...prev, loading: false, error: 'usage_limit_reached' } : null);
        } else {
          throw new Error(result.error || 'Failed to fetch suggestion');
        }
      } else {
        setPointSuggestion(prev => prev ? { ...prev, loading: false, text: result.content || result.improvedContent || result.text || 'No suggestion returned.' } : null);
      }
    } catch (error: any) {
      console.error(error);
      setPointSuggestion(prev => prev ? { ...prev, loading: false, error: error.message } : null);
    }
  };

  const runAIScan = () => {
    setScanning(true);
    setTimeout(() => {
      setAiIssues([
        { id: 'ai1', type: 'Impact', path: 'experience.0.description', targetText: 'enhancing front-end data presentation capabilities', suggestion: 'Weak impact statement. Highlight specific performance improvements or business value created by this pipeline.', points: 15 },
        { id: 'ai2', type: 'Formatting', path: 'skills.languages', targetText: 'HTML/CSS', suggestion: 'Group HTML/CSS under Frontend tools rather than core analytical languages to better match Data Analyst roles.', points: 5 }
      ]);
      setCvScore(80); setScanning(false);
    }, 1500);
  };

  const applyAIFix = (issue: any) => {
    const currentValue = getNestedValue(cvData, issue.path);
    let fixedValue = currentValue;
    if (issue.id === 'ai1') fixedValue = currentValue.replace(issue.targetText, 'enhancing front-end data presentation capabilities and reducing load times by 40%');
    if (issue.id === 'ai2') fixedValue = currentValue.replace(issue.targetText, '');
    handleDataChange(issue.path, fixedValue); setAiIssues(prev => prev.filter((i: any) => i.id !== issue.id)); setCvScore(prev => prev + issue.points); if (activeIssueId === issue.id) setActiveIssueId(null);
  };

    const isSnippetDropAllowed = useCallback((targetZoneId: string, dragData: any) => {
    if (!dragData?.instance?.type) return false;
    const snippetCategory = SNIPPETS[dragData.instance.type]?.category;
    const zone = bareCanvasZoneId(targetZoneId);
    const isSidebarZone = ['sidebar', 'left', 'right'].includes(zone);

    if (snippetCategory === 'Header') {
      return zone === 'header';
    }

    if (zone === 'header') {
      return false;
    }

    if (snippetCategory === 'Sidebar') {
      return isSidebarZone;
    }

    return true;
  }, []);

  const handleZoneDrop = (targetZoneId: string, dragData: any, targetIndex: number) => {
    dragDroppedRef.current = true;
    const destZone = bareCanvasZoneId(targetZoneId);
    const sourceZone = bareCanvasZoneId(dragData?.zoneId);
    setZones(prev => {
      if (!isSnippetDropAllowed(destZone, dragData)) {
        return prev;
      }
      const newZones = cloneZoneMap(prev);
      if (!newZones[destZone]) newZones[destZone] = [];
      const insertIndex = targetIndex !== undefined && targetIndex !== null ? targetIndex : newZones[destZone].length;
      if (dragData.source === 'canvas') {
        const { index: sourceIndex, instance } = dragData;
        if (!newZones[sourceZone] || !newZones[sourceZone][sourceIndex]) return prev;

        const sourceList = [...newZones[sourceZone]];
        sourceList.splice(sourceIndex, 1);
        newZones[sourceZone] = sourceList;

        let finalInsertIndex = insertIndex;
        if (sourceZone === destZone && sourceIndex < insertIndex) finalInsertIndex -= 1;

        const targetList = sourceZone === destZone ? sourceList : [...(newZones[destZone] || [])];
        targetList.splice(Math.max(0, Math.min(finalInsertIndex, targetList.length)), 0, instance);
        newZones[destZone] = targetList;
      }
      isInternalLayoutChange.current = true;
      window.setTimeout(() => { isInternalLayoutChange.current = false; }, 800);
      if (activeTemplate?.type === 'hybrid-split' && dragData?.source === 'canvas' && sourceZone !== destZone) {
        // Moving a section across zones (e.g. main → left, or the "Convert to
        // Full Width" button) puts it at the end of the hybrid flow so it can't
        // silently jump above a 2-column row it was previously below.
        return moveToEndOfHybridFlow(newZones, dragData.instance?.id);
      }
      return newZones;
    });
  };

  const moveSnippet = (zoneId: string, index: number, dir: number) => {
    const destZone = bareCanvasZoneId(zoneId);
    const list = zonesRef.current[destZone] || [];
    const moved = list[index];
    const neighbour = list[index + dir];
    // Checked here as well as in the updater so that an out-of-range press does
    // not leave a snapshot behind for the layout effect to play. Without this the
    // animation pass would run against a zone that did not change and scroll the
    // workspace for a move that never happened.
    if (!moved || !neighbour) return;

    // Everything about the move animation that has to happen BEFORE the reorder:
    // where the section and its neighbours currently sit on screen. This is the
    // only line in `moveSnippet` that exists for the animation — the reorder
    // below is unchanged, and nothing here feeds back into the zone model.
    const snapshot = snapshotCanvasMove(workspaceRef.current, canvasContentRef.current, moved.id);
    if (snapshot) {
      pendingMoveRef.current = { snapshot, anchorId: moved.id };
      setMoveAnimTick(t => t + 1);
    }

    setZones(prev => {
      const newZones = cloneZoneMap(prev);
      const list = [...(newZones[destZone] || [])];
      if (list.length === 0 || index + dir < 0 || index + dir >= list.length) return prev;
      const item = list[index];
      list.splice(index, 1);
      list.splice(index + dir, 0, item);
      newZones[destZone] = list;
      return newZones;
    });
  };

  const removeSnippet = (zoneId: string, index: number) => {
    const destZone = bareCanvasZoneId(zoneId);
    /* Which section is going away is needed BEFORE the splice: the block carries
     * the snippet type, and that is what says which records belong to it. */
    const removedBlock = (zones[destZone] || [])[index];
    /* A deleted section never comes back, so the selection must not outlive it.
     *
     * `selectedBlockId` drives the spotlight (`.cv-has-selection` blurs and dims
     * every `.cv-section-wrapper` that is not `[data-selected="true"]`). When the
     * id pointed at a block that no longer exists, NO wrapper was selected, so
     * the whole sheet stayed blurred/dimmed and the editor read as "the whole CV
     * is in focus mode" with no section to un-focus — the only ways out were
     * Escape or a click on empty paper. See `canvas-selection.ts`.
     *
     * The id is read BEFORE the splice: after it, the block is gone from the
     * list and there is nothing left to compare against. */
    const { removedId, clearSelection } = selectionAfterSnippetRemoval({
      zones,
      destZone,
      index,
      selectedBlockId: selectedBlockIdRef.current,
    });
    const nextZones = cloneZoneMap(zones);
    if (!nextZones[destZone]) return;
    const nextList = [...nextZones[destZone]];
    if (!nextList[index]) return;
    nextList.splice(index, 1);
    nextZones[destZone] = nextList;

    /* Deleting a SECTION must delete its records, not merely stop rendering it.
     *
     * The old code removed the block from the layout and left the collection
     * untouched, so the entries stayed in `cvData` (and in the database)
     * forever: re-adding the section, exporting, or opening the raw JSON all
     * brought the "deleted" entries back. The records and the block are now
     * cleared in ONE write, so the editor's undo restores both together. */
    const removedCategory = removedBlock?.type ? SNIPPETS[removedBlock.type]?.category : undefined;
    const extraData: Record<string, any> = {};
    if (removedCategory && SEEDABLE_LIST_CATEGORIES.includes(removedCategory)) {
      const collection = getCollectionNameForCategory(removedCategory);
      const dataKey = collection === 'certifications' &&
        !Array.isArray(cvData.certifications) &&
        Array.isArray((cvData as any).certificates)
        ? 'certificates'
        : collection;
      extraData[dataKey] = [];
    }
    persistLayout(nextZones, extraData);
    if (!clearSelection) return;

    // Un-focus the section, and drop the caret's stale DOM reference with it —
    // the focused field lived inside the removed wrapper, so the rail and the
    // floating toolbar would otherwise keep holding a detached node. A field
    // focused in some OTHER section is left alone: React has not re-rendered yet,
    // so its wrapper is still in the DOM and `closest` can tell the two apart.
    const focusBlockId =
      focusedNode?.closest?.('[data-block-id]')?.getAttribute('data-block-id') ?? null;
    setSelectedBlockId(null);
    if (!focusedNode || !focusedNode.isConnected || focusBlockId === removedId) {
      setFocusedNode(null);
      setFocusedJsonPath(null);
    }
    // Same as Escape: close the section's Mori menu along with the spotlight.
    window.dispatchEvent(new CustomEvent('mori-close-menus'));
  };

  const moveEntry = (collection: string, index: number, dir: number) => {
    const arr = collectionAsArray(cvData, collection);
    if (index + dir < 0 || index + dir >= arr.length) return;
    const item = arr[index]; arr.splice(index, 1); arr.splice(index + dir, 0, item);
    onDataChange({ ...cvData, [collection]: arr });
  };

  const deleteEntry = (collection: string, index: number) => {
    const arr = collectionAsArray(cvData, collection);
    arr.splice(index, 1);
    onDataChange({ ...cvData, [collection]: arr });
  };

  const handleReplaceClick = (zoneId: string, index: number, currentType: string) => {
    const category = SNIPPETS[currentType]?.category;
    setActiveSidebar(null);
    setIsTemplateModalOpen(false);
    window.dispatchEvent(new CustomEvent('close-utility-panel', { detail: { keepReplacing: true } }));
    setReplacingSnippet({ zoneId: bareCanvasZoneId(zoneId), index, currentType, category, isAdd: false });
  };
  /**
   * Open the section catalogue, or add a KNOWN style immediately.
   *
   * `type` comes from the add-section panel's smart suggestions: picking one of
   * those is a decision about the section, so it should not then reopen a
   * catalogue to pick a style. Anything else (the "All sections" row, the old
   * pill) still opens the catalogue. */
  const handleAddClick = (zoneId: string, insertIndex?: number, type?: string) => {
    if (type && SNIPPETS[type]) {
      executeReplaceOrAdd(type, { zoneId: bareCanvasZoneId(zoneId), isAdd: true, insertIndex });
      return;
    }
    setReplacingSnippet({ zoneId: bareCanvasZoneId(zoneId), isAdd: true, insertIndex });
    window.dispatchEvent(new CustomEvent('set-builder-sidebar', { detail: 'sections' }));
  };

  /**
   * Append a GROUP (category) to the skills section.
   *
   * This is what the rail's "+" does for a Skills section. It used to call
   * `appendSkillRecord`, which pushed one more skill onto the LAST group — so the
   * button that reads "add entry" appeared to sprinkle skills into whatever
   * category happened to be last, with no way to create the category itself.
   * Adding a skill now belongs to the inline per-category control inside the
   * section (see `addSkillToGroup`), and "+" creates the thing its label says:
   * a new entry — here, a new category. */
  const addSkillCategory = useCallback(() => {
    const groups = coerceSkillsForEdit(cvData?.skills);
    const next = [
      ...groups,
      {
        id: generateId(),
        category: groups.length === 0 ? 'Skills' : 'New Category',
        skills: ['New skill'],
        skillsText: 'New skill',
        levels: [3],
      },
    ];
    onDataChange({ ...ensureCanvasListShapes(cvData), skills: next });
  }, [cvData, onDataChange]);

  /** Append one skill to the group at `groupIndex` (inline "add skill"). */
  const addSkillToGroup = useCallback((groupIndex: number) => {
    const groups = coerceSkillsForEdit(cvData?.skills);
    if (groups.length === 0) {
      onDataChange({
        ...ensureCanvasListShapes(cvData),
        skills: [{ id: generateId(), category: 'Skills', skills: ['New skill'], skillsText: 'New skill', levels: [3] }],
      });
      return;
    }
    const index = Math.max(0, Math.min(Number.isFinite(groupIndex) ? groupIndex : groups.length - 1, groups.length - 1));
    const target = groups[index];
    const skills = [...target.skills, 'New skill'];
    const levels = [...(target.levels || []), 3];
    const next = groups.map((group, i) => (
      i === index
        ? { ...group, skills, levels, skillsText: skills.join(', ') }
        : group
    ));
    onDataChange({ ...ensureCanvasListShapes(cvData), skills: next });
  }, [cvData, onDataChange]);

  /** Add one entry to a list collection (used by the per-entry hover affordance). */
  const addEntryForCollection = useCallback((collection: string) => {
    if (!collection) return;
    const shaped = ensureCanvasListShapes({ ...cvData });
    if (collection === 'skills') {
      addSkillCategory();
      return;
    }
    const entry = createDefaultListEntry(collection);
    if (!entry) return;
    const arr = collectionAsArray(shaped, collection);
    onDataChange({ ...shaped, [collection]: [...arr, entry] });
  }, [cvData, onDataChange, addSkillCategory]);

  const handleAddListEntry = (type: string) => {
    const collection = getCollectionNameForCategory(type);
    if (collection === 'skills') {
      addSkillCategory();
      return;
    }
    const entry = createDefaultListEntry(type);
    if (!collection || !entry) return;
    const updated = ensureCanvasListShapes({ ...cvData });
    updated[collection] = [...collectionAsArray(updated, collection), entry];
    onDataChange(updated);
  };

  const persistLayout = (nextZones: Record<string, any[]>, extraData: Record<string, any> = {}) => {
    isInternalLayoutChange.current = true;
    window.setTimeout(() => {
      isInternalLayoutChange.current = false;
      layoutWriteLock.current = false;
    }, 250);
    zonesRef.current = nextZones;
    setZones(nextZones);
    onDataChange({
      ...cvData,
      ...extraData,
      metadata: {
        ...cvData?.metadata,
        canvasDesign: design,
        canvasTemplate: activeTemplate,
        canvasZones: nextZones,
      },
    });
  };

  const executeReplaceOrAdd = (newType: string, customContext?: any) => {
    const addContext = customContext || replacingSnippet;
    if (!addContext) return;
    if (addContext.isAdd && layoutWriteLock.current) return;
    if (addContext.isAdd) layoutWriteLock.current = true;

    const snippetDef = SNIPPETS[newType];
    const targetZoneId = bareCanvasZoneId(addContext.zoneId);
    const newZones = legacyHybridOrders(cloneZoneMap(zonesRef.current));
    if (!newZones[targetZoneId]) newZones[targetZoneId] = [];

    const list = [...newZones[targetZoneId]];
    const existingBlock = !addContext.isAdd && typeof addContext.index === 'number' ? list[addContext.index] : null;
    // Preserve block id on in-place style replacement so selection & overlay anchoring stay stable
    const newBlock: any = { id: existingBlock?.id || generateId(), type: newType };

    // In the hybrid flow a new section always takes the next slot *after* the
    // last one, so adding a full-width section after a 2-column row keeps the
    // 2-column row above it (single → 2-col → single).
    if (activeTemplate?.type === 'hybrid-split') {
      newBlock.order = nextHybridOrder(newZones);
    }
    const allBlocks = Object.values(newZones).flat();

    if (addContext.isAdd) {
      const alreadyPresent = allBlocks.some((block) => block?.type === newType || SNIPPETS[block?.type]?.category === snippetDef?.category);
      if (alreadyPresent) {
        layoutWriteLock.current = false;
        return;
      }
      const insertAt = typeof addContext.insertIndex === 'number'
        ? Math.max(0, Math.min(addContext.insertIndex, list.length))
        : list.length;
      list.splice(insertAt, 0, newBlock);
      setReplacingSnippet(null);
    } else if (typeof addContext.index === 'number' && list[addContext.index]) {
      // Replacing a section in place keeps its slot, so a replaced section never
      // jumps position in the hybrid flow.
      if (activeTemplate?.type === 'hybrid-split') {
        newBlock.order = list[addContext.index].order;
      }
      list[addContext.index] = newBlock;
      setReplacingSnippet((prev: any) => (prev ? { ...prev, currentType: newType } : null));
    } else {
      layoutWriteLock.current = false;
      return;
    }

    newZones[targetZoneId] = list;

    const collectionName = snippetDef && SEEDABLE_LIST_CATEGORIES.includes(snippetDef.category)
      ? getCollectionNameForCategory(snippetDef.category)
      : null;
    const shaped = collectionName ? ensureCanvasListShapes(cvData) : cvData;
    const collection = collectionName ? shaped?.[collectionName] : null;
    const defaultEntry = collectionName && (!Array.isArray(collection) || collection.length === 0)
      ? createDefaultListEntry(snippetDef.category)
      : null;

    persistLayout(
      newZones,
      defaultEntry && collectionName
        ? { [collectionName]: [...(Array.isArray(collection) ? collection : []), defaultEntry] }
        : {}
    );
  };

  const photoInputRef = React.useRef<HTMLInputElement>(null);

  // Listen for avatar upload requests dispatched from AvatarEditable overlay
  React.useEffect(() => {
    const handler = () => photoInputRef.current?.click();
    window.addEventListener('cv-avatar-upload-request', handler);
    return () => window.removeEventListener('cv-avatar-upload-request', handler);
  }, []);

  const pageAssignmentsRef = React.useRef(pageAssignments);
  pageAssignmentsRef.current = pageAssignments;
  const recentAssignmentsRef = React.useRef<string[]>([]);
  /** Heights that accompanied each recent assignment — the other half of the
   *  oscillation test (see the guard in the pagination effect). */
  const recentHeightsRef = React.useRef<string[]>([]);
  const lastAppliedAssignmentsRef = React.useRef<string>('');
  const lastAppliedHeightsRef = React.useRef<string>('');
  const zoomRef = React.useRef(zoom);
  zoomRef.current = zoom;

  // Pinch-to-zoom inside the canvas workspace (mobile). Page-level pinch is
  // blocked by ZoomGuard on editor steps 2-5; the canvas re-enables zoom for
  // its own container via two-finger gestures feeding setZoom.
  useCanvasPinchZoom({
    containerRef: workspaceRef,
    zoomRef,
    setZoom,
    scaleFor: (distancePx) => (distancePx / 100) * 100,
    speedMultiplier: 1.5,
    minZoom: 50,
    maxZoom: 200,
  });

  // Dynamically calculate page partitioning assignments based on DOM snippet heights
  React.useEffect(() => {
    const docElement = document.querySelector('.cv-document');
    if (!docElement) return undefined;

    const measureAndPaginate = () => {
      // Derive the actually-applied zoom scale from the DOM instead of trusting
      // zoomRef, which can lag behind the current render (e.g. during wheel zoom
      // re-renders). offsetWidth is transform-independent; the rect width is scaled.
      const docHTMLEl = docElement as HTMLElement;
      const appliedScale = docHTMLEl.getBoundingClientRect().width / Math.max(1, docHTMLEl.offsetWidth);
      const scale = Number.isFinite(appliedScale) && appliedScale > 0 ? appliedScale : zoomRef.current / 100;
      const H = layoutMetrics.pageHeightPx;
      const M = layoutMetrics.pageMarginPx || 40;
      const usableHeight = Math.max(200, H - 2 * M - 16);

      // 1. Measure all rendered snippet/unit heights from the DOM
      const unitHeights: Record<string, number> = {};
      docElement.querySelectorAll('[data-block-id]').forEach(blockEl => {
        const blockId = blockEl.getAttribute('data-block-id');
        if (!blockId) return;

        const parentHeight = blockEl.getBoundingClientRect().height / scale;

        // Find all list entry children inside this block
        const entryElements = Array.from(blockEl.querySelectorAll('.cv-item.cv-page-breakable')) as HTMLElement[];
        const hasVisibleHeader = !!blockEl.querySelector('h3, .cv-heading');

        if (entryElements.length > 0) {
          let sumEntryGaps = 0;
          entryElements.forEach((entryEl, idx) => {
            const entryId = entryEl.getAttribute('data-entry-id');
            if (entryId) {
              const h = entryEl.getBoundingClientRect().height / scale;
              const unitId = `${blockId}_entry_${entryId}`;
              unitHeights[unitId] = h;
              
              if (idx > 0) {
                const prevEl = entryElements[idx - 1];
                const gap = (entryEl.getBoundingClientRect().top - prevEl.getBoundingClientRect().bottom) / scale;
                sumEntryGaps += Math.max(0, gap);
              }
            }
          });

          // Fold trailing container padding below the last entry so list sections
          // don't overflow the page bottom by a few pixels.
          const lastEntry = entryElements[entryElements.length - 1];
          const lastEntryId = lastEntry?.getAttribute('data-entry-id');
          if (lastEntry && lastEntryId) {
            const trailing = Math.max(0, (blockEl.getBoundingClientRect().bottom - lastEntry.getBoundingClientRect().bottom) / scale);
            if (trailing > 0 && trailing < 60) {
              const lastUnitId = `${blockId}_entry_${lastEntryId}`;
              unitHeights[lastUnitId] = (unitHeights[lastUnitId] || 0) + trailing;
            }
          }

          const headerUnitId = `${blockId}_header`;
          if (hasVisibleHeader) {
            const blockTop = blockEl.getBoundingClientRect().top;
            const firstEntryTop = entryElements[0].getBoundingClientRect().top;
            unitHeights[headerUnitId] = Math.max(0, (firstEntryTop - blockTop) / scale);
          } else if (unitHeights[headerUnitId] == null) {
            unitHeights[headerUnitId] = 0;
          }
          
          // Use measured gap if available, otherwise use design itemGap as fallback
          if (entryElements.length > 1) {
            unitHeights[`${blockId}_entryGap`] = Math.max(0, sumEntryGaps / (entryElements.length - 1));
          } else if (unitHeights[`${blockId}_entryGap`] == null) {
            unitHeights[`${blockId}_entryGap`] = design.itemGap ?? 5;
          }
        } else {
          unitHeights[blockId] = Math.max(unitHeights[blockId] || 0, parentHeight);
        }
      });

      // 2. Compute page assignments with coordinated global & column pagination flow
      const newAssignments: Record<string, number> = {};
      const safeZones = zones || {};
      let maxPageNum = 0;
      const sectionGap = layoutMetrics.sectionGapPx || 0;

      // Classify zones based on template flow
      const layoutType = activeTemplate?.type || '1-col';
      const flow = templateLayoutFlows[layoutType] || { global: [], columns: [] };
      const globalZones = flow.global || [];
      const columnZones = (flow.columns || []).flat();

      // ---- Hybrid One-Pager: unified single-width / split-row flow ----
      // Sections flow top-to-bottom on each page as whole units (respecting each
      // section's full height), in the order stored per section by
      // `hybrid-flow.ts`. Bands are either a full-width section or a 50/50 row
      // from two sections, so an arbitrary sequence such as
      // single → 2-column → single is supported. A section that doesn't fit the
      // remaining space moves to the next page whole, so a full-width section is
      // never shown split across two pages with a split-row in between, and
      // nothing overlaps.
      if (layoutType === 'hybrid-split') {
        const sectionInfo = (block: any): { isList: boolean; total: number; headerH: number; entryGap: number; entries: any[] } => {
          const snippetDef = SNIPPETS[block.type];
          const isList = !!(snippetDef && LIST_SNIPPET_CATEGORIES.includes(snippetDef.category));
          if (isList) {
            const collectionName = getCollectionNameForCategory(snippetDef.category);
            const entries = cvData[collectionName] || [];
            const headerH = unitHeights[`${block.id}_header`] || 32;
            const entryGap = unitHeights[`${block.id}_entryGap`] || (design.itemGap ?? 5);
            let total = headerH;
            entries.forEach((e: any, i: number) => {
              total += (i > 0 ? entryGap : 0) + (unitHeights[`${block.id}_entry_${e.id}`] || 64);
            });
            return { isList, total, headerH, entryGap, entries };
          }
          return { isList, total: unitHeights[block.id] || 64, headerH: 0, entryGap: 0, entries: [] };
        };

        const assignSectionWhole = (block: any, info: any, pageNum: number) => {
          if (info.isList) {
            newAssignments[`${block.id}_header`] = pageNum;
            info.entries.forEach((e: any) => {
              newAssignments[`${block.id}_entry_${e.id}`] = pageNum;
            });
          } else {
            newAssignments[block.id] = pageNum;
          }
        };

        const bands = buildHybridBands(safeZones);

        let page = 0;
        let used = 0;

        const placeFullWidth = (block: any) => {
          const info = sectionInfo(block);
          if (used > 0 && used + sectionGap + info.total > usableHeight) {
            page++;
            used = 0;
            if (page > maxPageNum) maxPageNum = page;
          }
          if (info.total > usableHeight) {
            // Section taller than a full page: paginate its entries across pages.
            if (info.isList) {
              newAssignments[`${block.id}_header`] = page;
              used = info.headerH;
              info.entries.forEach((e: any, i: number) => {
                const eh = unitHeights[`${block.id}_entry_${e.id}`] || 64;
                if (used > 0 && used + (i > 0 ? info.entryGap : 0) + eh > usableHeight) {
                  page++;
                  used = 0;
                  if (page > maxPageNum) maxPageNum = page;
                }
                newAssignments[`${block.id}_entry_${e.id}`] = page;
                used += (i > 0 ? info.entryGap : 0) + eh;
              });
            } else {
              newAssignments[block.id] = page;
            }
            return;
          }
          assignSectionWhole(block, info, page);
          used += (used > 0 ? sectionGap : 0) + info.total;
        };

        const placeRow = (left: any, right: any) => {
          const linfo = left ? sectionInfo(left) : null;
          const rinfo = right ? sectionInfo(right) : null;
          const rowH = Math.max(linfo ? linfo.total : 0, rinfo ? rinfo.total : 0, 1);
          if (used > 0 && used + sectionGap + rowH > usableHeight) {
            page++;
            used = 0;
            if (page > maxPageNum) maxPageNum = page;
          }
          if (rowH > usableHeight) {
            // Rare: a half-width section taller than a full page. Paginate each column
            // independently so nothing overflow; subsequent rows start on a fresh page.
            [left, right].forEach((b: any) => {
              if (!b) return;
              const info = sectionInfo(b);
              used = 0;
              if (info.isList) {
                newAssignments[`${b.id}_header`] = page;
                used = info.headerH;
                info.entries.forEach((e: any, i: number) => {
                  const eh = unitHeights[`${b.id}_entry_${e.id}`] || 64;
                  if (used > 0 && used + (i > 0 ? info.entryGap : 0) + eh > usableHeight) {
                    page++;
                    used = 0;
                    if (page > maxPageNum) maxPageNum = page;
                  }
                  newAssignments[`${b.id}_entry_${e.id}`] = page;
                  used += (i > 0 ? info.entryGap : 0) + eh;
                });
              } else {
                newAssignments[b.id] = page;
                if (page > maxPageNum) maxPageNum = page;
              }
            });
            used = 0;
            return;
          }
          if (left) assignSectionWhole(left, linfo!, page);
          if (right) assignSectionWhole(right, rinfo!, page);
          used += (used > 0 ? sectionGap : 0) + rowH;
        };

        bands.forEach((band) => {
          if (band.kind === 'full' && band.full) {
            placeFullWidth(band.full);
          } else {
            placeRow(band.left || null, band.right || null);
          }
        });
      } else {
      // 2a. First, paginate global stacked zones sequentially
      const globalHeightOnPage: Record<number, number> = {};
      let currentGlobalPage = 0;
      let currentGlobalHeight = 0;

      globalZones.forEach(zoneId => {
        const blocks = safeZones[zoneId] || [];
        blocks.forEach(block => {
          const gapBefore = () => (currentGlobalHeight > 0 ? sectionGap : 0);
          const snippetDef = SNIPPETS[block.type];
          const isList = snippetDef && LIST_SNIPPET_CATEGORIES.includes(snippetDef.category);

          if (isList) {
            const collectionName = getCollectionNameForCategory(snippetDef.category);
            const entries = cvData[collectionName] || [];

            const headerUnitId = `${block.id}_header`;
            const headerH = unitHeights[headerUnitId] || 32;
            const firstEntry = entries[0];
            const firstEntryH = firstEntry ? (unitHeights[`${block.id}_entry_${firstEntry.id}`] || 64) : 0;
            const entryGap = unitHeights[`${block.id}_entryGap`] || (design.itemGap ?? 5);

            if (currentGlobalHeight + gapBefore() + headerH + firstEntryH > usableHeight && currentGlobalHeight > 0) {
              globalHeightOnPage[currentGlobalPage] = currentGlobalHeight;
              currentGlobalPage++;
              currentGlobalHeight = 0;
            }
            newAssignments[headerUnitId] = currentGlobalPage;
            currentGlobalHeight += gapBefore() + headerH;
            if (currentGlobalPage > maxPageNum) maxPageNum = currentGlobalPage;

            entries.forEach((entry: any, entryIdx: number) => {
              const entryUnitId = `${block.id}_entry_${entry.id}`;
              const entryH = unitHeights[entryUnitId] || 64;

              if (entryIdx > 0) {
                if (currentGlobalHeight + entryGap + entryH > usableHeight && currentGlobalHeight > 0) {
                  globalHeightOnPage[currentGlobalPage] = currentGlobalHeight;
                  currentGlobalPage++;
                  currentGlobalHeight = 0;
                }
              }
              newAssignments[entryUnitId] = currentGlobalPage;
              currentGlobalHeight += (entryIdx > 0 ? entryGap : 0) + entryH;
              if (currentGlobalPage > maxPageNum) maxPageNum = currentGlobalPage;
            });
          } else {
            const h = unitHeights[block.id] || 64;
            if (currentGlobalHeight + gapBefore() + h > usableHeight && currentGlobalHeight > 0) {
              globalHeightOnPage[currentGlobalPage] = currentGlobalHeight;
              currentGlobalPage++;
              currentGlobalHeight = 0;
            }
            newAssignments[block.id] = currentGlobalPage;
            currentGlobalHeight += gapBefore() + h;
            if (currentGlobalPage > maxPageNum) maxPageNum = currentGlobalPage;
          }
        });
      });
      if (currentGlobalHeight > 0) {
        globalHeightOnPage[currentGlobalPage] = currentGlobalHeight;
      }

      // 2b. Next, paginate column zones independently, scaling maximum heights per page
      columnZones.forEach(zoneId => {
        const blocks = safeZones[zoneId] || [];
        let currentPage = 0;
        let currentHeight = 0;

        blocks.forEach(block => {
          const gapBefore = () => (currentHeight > 0 ? sectionGap : 0);
          const getUsableHeightForPage = (pageIdx: number) => {
            const consumedGlobal = globalHeightOnPage[pageIdx] || 0;
            const overhead = consumedGlobal > 0 ? consumedGlobal + sectionGap : 0;
            return Math.max(100, usableHeight - overhead);
          };

          const snippetDef = SNIPPETS[block.type];
          const isList = snippetDef && LIST_SNIPPET_CATEGORIES.includes(snippetDef.category);

          if (isList) {
            const collectionName = getCollectionNameForCategory(snippetDef.category);
            const entries = cvData[collectionName] || [];

            const headerUnitId = `${block.id}_header`;
            const headerH = unitHeights[headerUnitId] || 32;
            const firstEntry = entries[0];
            const firstEntryH = firstEntry ? (unitHeights[`${block.id}_entry_${firstEntry.id}`] || 64) : 0;
            const entryGap = unitHeights[`${block.id}_entryGap`] || (design.itemGap ?? 5);

            const neededH = gapBefore() + headerH + firstEntryH;
            let pUsable = getUsableHeightForPage(currentPage);

            if (currentHeight + neededH > pUsable && currentHeight > 0) {
              currentPage++;
              currentHeight = 0;
              pUsable = getUsableHeightForPage(currentPage);
            }
            newAssignments[headerUnitId] = currentPage;
            currentHeight += gapBefore() + headerH;
            if (currentPage > maxPageNum) maxPageNum = currentPage;

            entries.forEach((entry: any, entryIdx: number) => {
              const entryUnitId = `${block.id}_entry_${entry.id}`;
              const entryH = unitHeights[entryUnitId] || 64;

              if (entryIdx > 0) {
                const pUsableInner = getUsableHeightForPage(currentPage);
                if (currentHeight + entryGap + entryH > pUsableInner && currentHeight > 0) {
                  currentPage++;
                  currentHeight = 0;
                }
              }
              newAssignments[entryUnitId] = currentPage;
              currentHeight += (entryIdx > 0 ? entryGap : 0) + entryH;
              if (currentPage > maxPageNum) maxPageNum = currentPage;
            });
          } else {
            const h = unitHeights[block.id] || 64;
            let pUsable = getUsableHeightForPage(currentPage);
            if (currentHeight + gapBefore() + h > pUsable && currentHeight > 0) {
              currentPage++;
              currentHeight = 0;
              pUsable = getUsableHeightForPage(currentPage);
            }
            newAssignments[block.id] = currentPage;
            currentHeight += gapBefore() + h;
            if (currentPage > maxPageNum) maxPageNum = currentPage;
          }
        });
      });
      }

      // 3. Set total pages count state only if changed
      const nextTotalPages = maxPageNum + 1;
      setTotalPagesCount(prev => prev !== nextTotalPages ? nextTotalPages : prev);

      // 3a. Collect debug info if debug mode is active
      if (debugMode) {
        const debugBlocks: DebugBlock[] = [];
        Object.entries(newAssignments).forEach(([unitId, pageNum]) => {
          const height = unitHeights[unitId] || 0;
          debugBlocks.push({
            id: unitId,
            page: pageNum,
            height,
            reason: 'BLOCK_FIT',
          });
        });
        setDebugInfo({
          pageHeight: H,
          pageMargin: M,
          usableHeight,
          sectionGap,
          totalPages: nextTotalPages,
          blocks: debugBlocks,
        });
      }

      /* 4. Apply the new pagination — but only when it is really new.
       *
       * The old guard aborted ANY assignment set it had seen in the last five
       * passes. That is not oscillation detection, it is amnesia: a legitimate
       * A → B → A (add a bullet, then remove it; change the item gap back) had its
       * final state silently discarded, leaving pages laid out for the previous
       * content — the "long empty gap after a section that only fixes when you
       * touch the Design panel" bug.
       *
       * A cycle is only a cycle when the measurements have NOT changed since the
       * last time this same assignment was produced. So the guard compares the
       * measured heights too: new heights mean the layout genuinely differs and
       * the result must be applied. */
      const assignmentsStr = JSON.stringify(newAssignments);
      const heightsStr = JSON.stringify(unitHeights);

      if (
        assignmentsStr === lastAppliedAssignmentsRef.current &&
        heightsStr === lastAppliedHeightsRef.current
      ) {
        return; // Nothing new to apply
      }

      const oldAssignments = pageAssignmentsRef.current;
      const isChanged = Object.keys(newAssignments).some(id => newAssignments[id] !== oldAssignments[id]) ||
                        Object.keys(oldAssignments).some(id => newAssignments[id] !== oldAssignments[id]);
      if (!isChanged) {
        lastAppliedAssignmentsRef.current = assignmentsStr;
        lastAppliedHeightsRef.current = heightsStr;
        return;
      }

      const sameMeasurementsAsLastSeen = recentHeightsRef.current.includes(heightsStr);
      if (recentAssignmentsRef.current.includes(assignmentsStr) && sameMeasurementsAsLastSeen) {
        return; // Genuine oscillation: same layout, same heights, flipping pages
      }

      recentAssignmentsRef.current.push(assignmentsStr);
      if (recentAssignmentsRef.current.length > 5) recentAssignmentsRef.current.shift();
      recentHeightsRef.current.push(heightsStr);
      if (recentHeightsRef.current.length > 5) recentHeightsRef.current.shift();
      lastAppliedAssignmentsRef.current = assignmentsStr;
      lastAppliedHeightsRef.current = heightsStr;
      if (process.env.NODE_ENV !== 'production') {
        console.log('[cv-paginate] applied', { pages: nextTotalPages, changed: isChanged });
      }
      setPageAssignments(newAssignments);
    };

    // Run adjust layout loop on requestAnimationFrame
    const runMeasure = () => {
      measureAndPaginate();
    };

    // Initial measurement
    const rafId = requestAnimationFrame(runMeasure);

    // Watch for mutations (user typing or editing content)
    let debounceTimer: any;
    
    // Ensure fonts are loaded
    if (typeof document !== 'undefined' && (document as any).fonts) {
      (document as any).fonts.ready.then(() => {
        measureAndPaginate();
      });
    }

    const observer = new MutationObserver(() => {
      clearTimeout(debounceTimer);
      debounceTimer = setTimeout(() => {
        refreshObserved();
        measureAndPaginate();
      }, 30);
    });
    observer.observe(docElement, { childList: true, subtree: true, characterData: true });

    /* …and RESIZE, not just mutation.
     *
     * Heights change with NO DOM mutation at all: a webfont swaps in, an avatar
     * image finishes loading, the Design panel changes a gap, a CSS transition
     * settles, a `content-visibility` box becomes visible. The MutationObserver
     * above sees none of those, so the page assignment stayed at its previous
     * measurement — exactly the "huge blank gap under a section until you touch
     * a design control" symptom. Watching every section and entry means the
     * pagination follows the layout on its own.
     */
    const resizeObserver = typeof ResizeObserver !== 'undefined'
      ? new ResizeObserver(() => {
          clearTimeout(debounceTimer);
          debounceTimer = setTimeout(measureAndPaginate, 24);
        })
      : null;

    function refreshObserved() {
      if (!resizeObserver || !docElement) return;
      resizeObserver.observe(docElement);
      docElement.querySelectorAll('[data-block-id], .cv-item').forEach((node) => {
        resizeObserver.observe(node);
      });
    }
    refreshObserved();

    return () => {
      cancelAnimationFrame(rafId);
      clearTimeout(debounceTimer);
      observer.disconnect();
      resizeObserver?.disconnect();
    };
  }, [cvData, zones, design.pageSize, activeTemplate.id, layoutMetrics.pageMarginPx, layoutMetrics.pageHeightPx, layoutMetrics.sectionGapPx]);

  const handleTogglePhoto = () => {
    if (!cvData.basics?.showAvatar) {
      handleDataChange('basics.showAvatar', true);
      if (!cvData.basics?.avatar) {
        setTimeout(() => photoInputRef.current?.click(), 50);
      }
    } else {
      handleDataChange('basics.showAvatar', false);
    }
  };

  const handlePhotoFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    // Reset so the same file can be re-picked (e.g. after a size rejection)
    e.target.value = '';

    // Check if the file size is larger than 1MB (1,048,576 bytes)
    if (file.size > 1024 * 1024) {
      toast.error('Please choose an image smaller than 1 MB.');
      return;
    }

    const reader = new FileReader();
    reader.onload = (ev) => {
      const dataUrl = ev.target?.result as string;

      // Load image to crop it to 1:1 square ratio dynamically
      const img = new Image();
      img.onload = () => {
        const canvas = document.createElement('canvas');
        const ctx = canvas.getContext('2d');
        if (!ctx) return;

        // Force 1:1 square aspect ratio at 400x400 pixels
        const targetSize = 400;
        canvas.width = targetSize;
        canvas.height = targetSize;

        // Calculate center crop boundaries
        const sourceSize = Math.min(img.width, img.height);
        const sourceX = (img.width - sourceSize) / 2;
        const sourceY = (img.height - sourceSize) / 2;

        // Draw cropped and scaled image onto the canvas
        ctx.drawImage(img, sourceX, sourceY, sourceSize, sourceSize, 0, 0, targetSize, targetSize);

        // Convert back to base64 Data URL (JPEG format for optimal compression)
        const croppedDataUrl = canvas.toDataURL('image/jpeg', 0.85);

        handleDataChange('basics.avatar', croppedDataUrl);
        handleDataChange('basics.avatarRemoved', false);
        handleDataChange('basics.showAvatar', true);

        // Update settings database in real-time
        fetch('/api/user', {
          method: 'PUT',
          headers: {
            'Content-Type': 'application/json',
          },
          body: JSON.stringify({ avatar: croppedDataUrl }),
        }).then((res) => {
          if (res.ok) {
            // Dispatch event to sync with other hooks
            window.dispatchEvent(new CustomEvent('userProfileUpdated', {
              detail: { user: { avatar: croppedDataUrl } }
            }));
          }
        }).catch((err) => {
          console.error('Error updating user avatar in settings:', err);
        });
      };
      img.src = dataUrl;
    };
    reader.readAsDataURL(file);

    // Reset so the same file can be re-selected
    e.target.value = '';
  };

  const renderCanvasLayout = () => {
    const layoutType = activeTemplate.type;
    const safeZones = zones || {};
    // Rendered band list for the hybrid flow — built from the shared ordering
    // helper so pagination, the interactive canvas and the print renderer all
    // agree on section order.
    const hybridBands = layoutType === 'hybrid-split' ? buildHybridBands(safeZones) : [];

    const isColorDark = (hex: string) => {
      if (!hex || hex[0] !== '#') return false;
      const cleanHex = hex.replace('#', '');
      if (cleanHex.length === 3) {
        const r = parseInt(cleanHex[0] + cleanHex[0], 16);
        const g = parseInt(cleanHex[1] + cleanHex[1], 16);
        const b = parseInt(cleanHex[2] + cleanHex[2], 16);
        return (r * 299 + g * 587 + b * 114) / 1000 < 140;
      }
      const r = parseInt(cleanHex.substring(0, 2), 16);
      const g = parseInt(cleanHex.substring(2, 4), 16);
      const b = parseInt(cleanHex.substring(4, 6), 16);
      return (r * 299 + g * 587 + b * 114) / 1000 < 140;
    };
    const isDarkSidebar = isColorDark(design.sidebarBgColor || '#f8fafc');

    const getPageBlocks = (zoneId: string, pageIdx: number, onlyBlockIds?: string[]) => {
      const blocks = safeZones[zoneId] || [];
      return blocks.filter(block => {
        // The hybrid flow renders one band at a time, so it can request a single
        // section out of a zone that holds several.
        if (onlyBlockIds && !onlyBlockIds.includes(block.id)) return false;
        const snippetDef = SNIPPETS[block.type];
        const isList = snippetDef && LIST_SNIPPET_CATEGORIES.includes(snippetDef.category);

        if (isList) {
          const headerUnitId = `${block.id}_header`;
          if ((pageAssignments[headerUnitId] ?? 0) === pageIdx) {
            return true;
          }
          const collectionName = getCollectionNameForCategory(snippetDef.category);
          const entries = cvData[collectionName] || [];
          return entries.some((entry: any) => {
            const entryUnitId = `${block.id}_entry_${entry.id}`;
            return (pageAssignments[entryUnitId] ?? 0) === pageIdx;
          });
        } else {
          const assignedPage = pageAssignments[block.id] ?? 0;
          return assignedPage === pageIdx;
        }
      });
    };

    const renderPageZone = (zoneId: string, pageIdx: number, className: string, isDark = false, onlyBlockIds?: string[]) => {
      const pageBlocks = getPageBlocks(zoneId, pageIdx, onlyBlockIds);
      
      const getGlobalIndex = (pageSpecificIdx: number) => {
        const globalBlocks = safeZones[zoneId] || [];
        if (pageSpecificIdx >= 0 && pageSpecificIdx < pageBlocks.length) {
          const targetBlock = pageBlocks[pageSpecificIdx];
          return globalBlocks.findIndex(b => b.id === targetBlock.id);
        }
        return -1;
      };

      const getGlobalInsertIndex = (pageSpecificInsertIdx?: number) => {
        const globalBlocks = safeZones[zoneId] || [];
        if (typeof pageSpecificInsertIdx === 'number' && pageSpecificInsertIdx < pageBlocks.length) {
          const targetBlock = pageBlocks[pageSpecificInsertIdx];
          const targetIndex = globalBlocks.findIndex(b => b.id === targetBlock.id);
          return targetIndex === -1 ? globalBlocks.length : targetIndex;
        }

        if (pageBlocks.length > 0) {
          const lastBlock = pageBlocks[pageBlocks.length - 1];
          const lastIndex = globalBlocks.findIndex(b => b.id === lastBlock.id);
          return lastIndex === -1 ? globalBlocks.length : lastIndex + 1;
        }

        return globalBlocks.length;
      };

      return (
        <CanvasZone
          readOnly={readOnly}
          zoneId={`${zoneId}_page_${pageIdx}`}
          blocks={pageBlocks}
          cvData={cvData}
          EditableWrapper={readOnly ? ReadOnlyWrapper : EditableWrapper}
          handleDrop={(targetZoneId: string, dragData: any, dropIdx: number) => {
            const globalBlocks = safeZones[zoneId] || [];
            
            let insertIndex = 0;
            if (dropIdx !== undefined && dropIdx < pageBlocks.length) {
              const targetBlock = pageBlocks[dropIdx];
              insertIndex = globalBlocks.findIndex(b => b.id === targetBlock.id);
            } else {
              if (pageBlocks.length > 0) {
                const lastBlock = pageBlocks[pageBlocks.length - 1];
                insertIndex = globalBlocks.findIndex(b => b.id === lastBlock.id) + 1;
              } else {
                insertIndex = globalBlocks.length;
              }
            }
            handleZoneDrop(zoneId, dragData, insertIndex);
          }}
          moveSnippet={(targetZoneId: string, pageSpecificIdx: number, dir: number) => {
            const gIdx = getGlobalIndex(pageSpecificIdx);
            if (gIdx !== -1) {
              moveSnippet(zoneId, gIdx, dir);
            }
          }}
          removeSnippet={(targetZoneId: string, pageSpecificIdx: number) => {
            const gIdx = getGlobalIndex(pageSpecificIdx);
            if (gIdx !== -1) {
              removeSnippet(zoneId, gIdx);
            }
          }}
          onReplace={(targetZoneId: string, pageSpecificIdx: number, type: string) => {
            const gIdx = getGlobalIndex(pageSpecificIdx);
            if (gIdx !== -1) {
              handleReplaceClick(zoneId, gIdx, type);
            }
          }}
          onAddSnippet={(targetZoneId: string, pageSpecificInsertIdx?: number, type?: string) => {
            handleAddClick(zoneId, getGlobalInsertIndex(pageSpecificInsertIdx), type);
          }}
          onTogglePhoto={handleTogglePhoto}
          onAddListEntry={handleAddListEntry}
          moveEntry={moveEntry}
          deleteEntry={deleteEntry}
          dragState={dragState}
          activeTemplate={activeTemplate}
          layoutZones={safeZones}
          className={className}
          isDark={isDark}
          isDropAllowed={isSnippetDropAllowed}
          onMoveToZone={(pageSpecificIdx: number, targetZoneId: string) => {
            const gIdx = getGlobalIndex(pageSpecificIdx);
            if (gIdx === -1) return;
            const instance = (safeZones[zoneId] || [])[gIdx];
            if (!instance) return;
            handleZoneDrop(targetZoneId, { source: 'canvas', zoneId, index: gIdx, instance }, 9999);
            window.dispatchEvent(new CustomEvent('cv-canvas-reordered'));
            setTimeout(() => window.dispatchEvent(new CustomEvent('cv-canvas-reordered')), 160);
          }}
        />
      );
    };

    const maxPage = Object.values(pageAssignments).reduce((max, p) => Math.max(max, p), 0);
    const totalPages = maxPage + 1;
    const pages = Array.from({ length: totalPages }, (_, i) => i);

    return (
      <div
        id="cv-document-root"
        className={`cv-document ${
          isSpread
            ? 'grid grid-cols-2 items-start justify-items-center gap-[var(--cv-page-gap)]'
            : 'flex flex-col items-center gap-[var(--cv-page-gap)]'
        }`}
        style={{
          width: isSpread
            ? 'calc(var(--cv-page-width) * 2 + var(--cv-page-gap))'
            : 'var(--cv-page-width)',
        }}
      >
        {pages.map(pageIdx => {
          const renderLayout = () => {
            switch (layoutType) {
              case '1-col': 
                return (
                  <div className="h-full w-full" style={{ padding: 'var(--cv-page-margin)' }}>
                    {renderPageZone('main', pageIdx, 'w-full min-w-0')}
                  </div>
                );
              case '2-col': {
                const headerOnPage = getPageBlocks('header', pageIdx).length > 0;
                return (
                  <div className="h-full w-full flex flex-col">
                    {headerOnPage && (
                      <div className="w-full min-w-0" style={{ paddingTop: 'var(--cv-page-margin)', paddingLeft: 'var(--cv-page-margin)', paddingRight: 'var(--cv-page-margin)', paddingBottom: 0, marginBottom: 0 }}>
                        {renderPageZone('header', pageIdx, 'w-full min-w-0')}
                      </div>
                    )}
                    <div className="flex flex-1 items-start gap-[var(--cv-column-gap)]" style={{ paddingLeft: 'var(--cv-page-margin)', paddingRight: 'var(--cv-page-margin)', paddingBottom: 'var(--cv-page-margin)', paddingTop: headerOnPage ? 'var(--cv-section-gap, 16px)' : 'var(--cv-page-margin)' }}>
                      <div className="flex-1 min-w-0">{renderPageZone('left', pageIdx, 'h-max')}</div>
                      <div className="flex-1 min-w-0">{renderPageZone('right', pageIdx, 'h-max')}</div>
                    </div>
                  </div>
                );
              }
              case 'sidebar-left': 
                return (
                  <div className="h-full w-full flex relative" style={{ paddingLeft: 'var(--cv-page-margin)', paddingRight: 'var(--cv-page-margin)', paddingTop: 'var(--cv-page-margin)', paddingBottom: 'var(--cv-page-margin)' }}>
                    <div className="absolute left-0 top-0 bottom-0 z-0" style={{ backgroundColor: 'var(--cv-sidebar-bg)', width: 'calc(32% + 0.36 * var(--cv-page-margin))' }}></div>
                    <div className={`w-[32%] min-w-0 relative z-10 ${isDarkSidebar ? 'cv-dark-sidebar text-white' : ''}`} style={{ paddingRight: '5mm' }}>
                      {renderPageZone('sidebar', pageIdx, 'h-max', isDarkSidebar)}
                    </div>
                    <div className="w-[68%] min-w-0 relative z-10" style={{ paddingLeft: '5mm' }}>
                      {renderPageZone('main', pageIdx, 'h-max')}
                    </div>
                  </div>
                );
              case 'sidebar-left-dark': 
                return (
                  <div className="h-full w-full flex relative" style={{ paddingLeft: 'var(--cv-page-margin)', paddingRight: 'var(--cv-page-margin)', paddingTop: 'var(--cv-page-margin)', paddingBottom: 'var(--cv-page-margin)' }}>
                    <div className="absolute left-0 top-0 bottom-0 z-0" style={{ backgroundColor: 'var(--cv-sidebar-bg)', width: 'calc(32% + 0.36 * var(--cv-page-margin))' }}></div>
                    <div className={`w-[32%] min-w-0 relative z-10 ${isDarkSidebar ? 'cv-dark-sidebar text-white' : ''}`} style={{ paddingRight: '5mm' }}>
                      {renderPageZone('sidebar', pageIdx, 'h-max', isDarkSidebar)}
                    </div>
                    <div className="w-[68%] min-w-0 relative z-10" style={{ paddingLeft: '5mm' }}>
                      {renderPageZone('main', pageIdx, 'h-max')}
                    </div>
                  </div>
                );
              case 'sidebar-right': 
              case 'sidebar-right-dark': 
                return (
                  <div className="h-full w-full flex relative" style={{ paddingLeft: 'var(--cv-page-margin)', paddingRight: 'var(--cv-page-margin)', paddingTop: 'var(--cv-page-margin)', paddingBottom: 'var(--cv-page-margin)' }}>
                    <div className="absolute right-0 top-0 bottom-0 z-0" style={{ backgroundColor: 'var(--cv-sidebar-bg)', width: 'calc(32% + 0.36 * var(--cv-page-margin))' }}></div>
                    <div className="w-[68%] min-w-0 relative z-10" style={{ paddingRight: '5mm' }}>
                      {renderPageZone('main', pageIdx, 'h-max')}
                    </div>
                    <div className={`w-[32%] min-w-0 relative z-10 ${isDarkSidebar ? 'cv-dark-sidebar text-white' : ''}`} style={{ paddingLeft: '5mm' }}>
                      {renderPageZone('sidebar', pageIdx, 'h-max', isDarkSidebar)}
                    </div>
                  </div>
                );
              case 'top-sidebar-left': 
                return (
                  <div className="h-full w-full flex flex-col relative" style={{ minHeight: 'var(--cv-page-height)' }}>
                    {pageIdx === 0 && getPageBlocks('header', pageIdx).length > 0 && (
                      <div className="relative z-10" style={{ paddingTop: 'var(--cv-page-margin)', paddingLeft: 'var(--cv-page-margin)', paddingRight: 'var(--cv-page-margin)', paddingBottom: 0 }}>
                        {renderPageZone('header', pageIdx, 'w-full min-w-0')}
                      </div>
                    )}
                    <div className="flex flex-1 relative z-10 items-start gap-[var(--cv-column-gap)]" style={{ paddingLeft: 'var(--cv-page-margin)', paddingRight: 'var(--cv-page-margin)', paddingBottom: 'var(--cv-page-margin)', paddingTop: pageIdx === 0 && getPageBlocks('header', pageIdx).length > 0 ? 'var(--cv-section-gap, 16px)' : 'var(--cv-page-margin)' }}>
                      <div className="absolute left-[var(--cv-page-margin)] top-0 bottom-0 rounded-lg z-[-1]" style={{ backgroundColor: 'var(--cv-sidebar-bg)', width: 'calc(32% - 16px)' }}></div>
                      <div className={`w-[32%] min-w-0 ${isDarkSidebar ? 'cv-dark-sidebar text-white' : ''}`} style={{ paddingRight: '5mm' }}>
                        {renderPageZone('sidebar', pageIdx, 'h-max', isDarkSidebar)}
                      </div>
                      <div className="w-[68%] min-w-0">
                        {renderPageZone('main', pageIdx, 'h-max')}
                      </div>
                    </div>
                  </div>
                );
              case 'top-sidebar-right': 
                return (
                  <div className="h-full w-full flex flex-col relative" style={{ minHeight: 'var(--cv-page-height)' }}>
                    {pageIdx === 0 && getPageBlocks('header', pageIdx).length > 0 && (
                      <div className="relative z-10" style={{ paddingTop: 'var(--cv-page-margin)', paddingLeft: 'var(--cv-page-margin)', paddingRight: 'var(--cv-page-margin)', paddingBottom: 0 }}>
                        {renderPageZone('header', pageIdx, 'w-full min-w-0')}
                      </div>
                    )}
                    <div className="flex flex-1 relative z-10 items-start gap-[var(--cv-column-gap)]" style={{ paddingLeft: 'var(--cv-page-margin)', paddingRight: 'var(--cv-page-margin)', paddingBottom: 'var(--cv-page-margin)', paddingTop: pageIdx === 0 && getPageBlocks('header', pageIdx).length > 0 ? 'var(--cv-section-gap, 16px)' : 'var(--cv-page-margin)' }}>
                      <div className="w-[68%] min-w-0">
                        {renderPageZone('main', pageIdx, 'h-max')}
                      </div>
                      <div className="absolute right-[var(--cv-page-margin)] top-0 bottom-0 rounded-lg z-[-1]" style={{ backgroundColor: 'var(--cv-sidebar-bg)', width: 'calc(32% - 16px)' }}></div>
                      <div className={`w-[32%] min-w-0 ${isDarkSidebar ? 'cv-dark-sidebar text-white' : ''}`} style={{ paddingLeft: '5mm' }}>
                        {renderPageZone('sidebar', pageIdx, 'h-max', isDarkSidebar)}
                      </div>
                    </div>
                  </div>
                );
              case 'hybrid-split': {
                // Render the hybrid bands that actually have content on this page, in
                // the per-section order from `hybrid-flow.ts`. A band is either a
                // full-width section or a 50/50 row from two sections, so
                // single → 2-col → single renders correctly. Only bands with content
                // are mounted, which keeps the DOM spacing identical to the unified
                // pagination model (gaps only *between* bands, one page margin at the
                // top of the page).
                const bandHasContent = (band: HybridBand) => {
                  if (band.kind === 'full') {
                    return getPageBlocks(band.full!.zone || 'main', pageIdx).some((b: any) => b.id === band.full!.id);
                  }
                  return (
                    (band.left ? getPageBlocks('left', pageIdx).some((b: any) => b.id === band.left!.id) : false) ||
                    (band.left ? getPageBlocks('right', pageIdx).some((b: any) => b.id === band.left!.id) : false) ||
                    (band.right ? getPageBlocks('right', pageIdx).some((b: any) => b.id === band.right!.id) : false)
                  );
                };
                const bandsOnPage = hybridBands.filter(bandHasContent);

                return (
                  <div
                    className="h-full w-full flex flex-col"
                    style={{
                      minHeight: 'var(--cv-page-height)',
                      paddingTop: 'var(--cv-page-margin)',
                      paddingBottom: 'var(--cv-page-margin)',
                      paddingLeft: 'var(--cv-page-margin)',
                      paddingRight: 'var(--cv-page-margin)',
                      rowGap: 'var(--cv-section-gap, 16px)',
                    }}
                  >
                    {bandsOnPage.map((band, bandIdx) => {
                      if (band.kind === 'full') {
                        return (
                          <div key={`band-${bandIdx}`} className="w-full min-w-0">
                            {renderPageZone(band.full!.zone || 'main', pageIdx, 'w-full min-w-0', false, [band.full!.id])}
                          </div>
                        );
                      }
                      return (
                        <div key={`band-${bandIdx}`} className="flex items-start gap-[var(--cv-column-gap)]">
                          <div className="flex-1 min-w-0">{renderPageZone('left', pageIdx, 'h-max', false, band.left ? [band.left.id] : [])}</div>
                          <div className="flex-1 min-w-0">{renderPageZone('right', pageIdx, 'h-max', false, band.right ? [band.right.id] : [])}</div>
                        </div>
                      );
                    })}
                  </div>
                );
              }
              default: return <div>Layout not found</div>;
            }
          };

          const isHiddenPageInStyleMode = isStyleSelectorMode && pageIdx !== Math.min(styleSelectorPageIdx, Math.max(0, totalPages - 1));
          return (
            <div 
              key={pageIdx} 
              aria-hidden={isHiddenPageInStyleMode || undefined}
              className={`cv-page shadow-2xl relative bg-white flex flex-col ${readOnly ? 'overflow-hidden' : ''}`}
              style={{ 
                width: 'var(--cv-page-width)', 
                height: 'var(--cv-page-height)', 
                minHeight: 'var(--cv-page-height)',
                boxSizing: 'border-box',
                ...(isHiddenPageInStyleMode
                  ? {
                      position: 'absolute',
                      top: 0,
                      left: 0,
                      visibility: 'hidden',
                      pointerEvents: 'none',
                      zIndex: -1,
                    }
                  : {}),
              }}
            >
              {renderLayout()}
            </div>
          );
        })}
      </div>
    );
  };

  return (
    <CanvasContext.Provider
      value={{
        cvData,
        design,
        setDesign,
        handleDataChange,
        setFocusedNode,
        focusedNode,
        setFocusedJsonPath,
        focusedJsonPath,
        selectedBlockId,
        setSelectedBlockId,
        isSidebarOpen: Boolean(activeSidebar || replacingSnippet || isTemplateModalOpen),
        pageAssignments,
        /* The per-entry rail portals itself OUT of the page and into the canvas
         * workspace, which puts it beyond the reach of the `.cv-readonly
         * .entry-controls { display: none }` rule (a portal escapes its ancestor
         * chain). Read-only consumers therefore have to be told explicitly, or
         * the controls would reappear in CV previews. */
        readOnly,
        addSkillToGroup,
        addSkillCategory,
        addEntryForCollection,
        aiIssues: [...aiIssues, ...grammarIssues],
        activeIssueId,
        moriChatMode,
        onIssueClick: (id: string) => {
          const all = [...aiIssues, ...grammarIssues];
          const issue = all.find((i: any) => i.id === id);
          if (issue?.category === 'grammar' && issue.suggestion && issue.targetText && typeof issue.targetText === 'string' && issue.targetText.trim() !== '') {
            const escaped = escapeRegExp(issue.targetText);
            if (escaped) {
              const regex = new RegExp(escaped, 'g');
              if (!regex.test('')) {
                const currentValue = getNestedValue(cvData, issue.path);
                const fixedValue =
                  typeof currentValue === 'string'
                    ? currentValue.replace(regex, issue.suggestion)
                    : currentValue;
                handleDataChange(issue.path, fixedValue);
                setGrammarIssues(prev => prev.filter((i: any) => i.id !== issue.id));
                if (activeIssueId === issue.id) setActiveIssueId(null);
                return;
              }
            }
          }
          setActiveIssueId(id);
          setActiveSidebar('ai');
        }
      }}
    >
      <div className={`h-full w-full flex font-sans overflow-hidden transition-colors duration-300 ${readOnly ? 'cv-readonly' : bgApp}`}>
        {/* Hidden file input for avatar upload */}
        {!readOnly && (
          <input
            ref={photoInputRef}
            type="file"
            accept="image/*"
            className="hidden"
            onChange={handlePhotoFileChange}
          />
        )}
        {/* The focused field's formatting group portals itself into the rail's
            format slot, so it renders nothing of its own on the page. */}
        {!readOnly && <FloatingToolbar targetNode={focusedNode} anchorBlockId={selectedBlockId} onSuggestPoint={handleSuggestPoint} />}

        <div className="flex-1 flex overflow-hidden">
        <div className="flex-1 flex flex-col relative min-w-0">
          <div
            ref={workspaceRef}
            data-cv-workspace
            className={readOnly ? 'w-full @container' : `flex-1 overflow-auto relative flex justify-center custom-scrollbar transition-colors @container ${bgWorkspace} ${fitsVertically ? 'items-center' : 'items-start'}`}
            style={readOnly ? undefined : {
              paddingTop: layoutMetrics.workspacePaddingY,
              paddingBottom: layoutMetrics.workspacePaddingY,
              paddingLeft: layoutMetrics.workspacePaddingX,
              paddingRight: layoutMetrics.workspacePaddingX,
            }}
          >
          {readOnly ? (
            <div ref={canvasContentRef} className="cv-document-wrapper relative text-gray-900" style={canvasStyleVars}>
              {renderCanvasLayout()}
              {debugMode && debugInfo && (
                <LayoutDebugOverlay
                  debugInfo={debugInfo}
                  pageWidth={activePageWidthPx}
                  pageHeight={activePageHeightPx}
                />
              )}
            </div>
          ) : (
            /* KNOWN LIMITATION — the sheet's left overhang is unreachable at high
             * zoom, and no flex property can fix it.
             *
             * The canvas content is laid out at its UNSCALED width (`--cv-page-
             * width`, 794px) and only PAINTED at `zoom`× that, via the transform
             * below. Flexbox sizes and centres the 794px layout box — which fits
             * the workspace, so it is centred normally — while the paint is 1270px
             * wide at 160%. The overflow is therefore symmetric in PAINT and
             * invisible to layout: `scrollWidth` never covers the left half of it,
             * so `scrollLeft` bottoms out at 0 with the sheet's left edge at a
             * negative offset and there is no scroll position that reveals it.
             *
             * Measured, not theorised: replacing `justify-center` with `mx-auto`
             * on this element (the usual cure for a centred flex item's
             * unreachable overflow) resolved the auto margins to 111.4px each side
             * — i.e. it centred the 794px layout box, exactly as before, and the
             * sheet stayed at -92px. Only giving this element a layout width of
             * `pageWidth * zoom` AND `transform-origin: top left` would make layout
             * and paint agree, and that would break the eased zoom glide: the width
             * would snap while the transform eases.
             *
             * The entry rail is unaffected — it is portalled into the workspace and
             * clamped into the visible band, so it stays reachable either way (see
             * `computeEntryRailPosition` in CoreUI). */
            <div
              ref={canvasContentRef}
              key={templateAnimKey}
              data-cv-zoom-layer
              className={`transform origin-top h-max text-gray-900 ${selectedBlockId ? 'cv-has-selection' : ''} ${moriChatMode ? 'cv-chat-mode' : ''}`}
              style={{
                transform: `scale(${zoom / 100})`,
                marginBottom: `${marginBottomPx}px`,
                transition: zoomEased ? 'transform 200ms ease-out, margin-bottom 200ms ease-out' : undefined,
              }}
            >
              {/* cv-chat-mode publishes the Mori-targeting state to CSS. The
                  chat-mode focus ring lives on the field (moriHoverClass in
                  CoreUI) and is only painted while chat mode is on, so the rule
                  that suppresses it inside a selected section has to be able to
                  test for chat mode. Without the marker that suppression would
                  have to be unconditional and would also strip the ordinary
                  "this is editable" hover tint. */}
              <div
                className="cv-document-wrapper relative"
                style={
                  isSpread
                    ? { ...canvasStyleVars, width: 'calc(var(--cv-page-width) * 2 + var(--cv-page-gap))' }
                    : canvasStyleVars
                }
              >
                {renderCanvasLayout()}
                {debugMode && debugInfo && (
                  <LayoutDebugOverlay
                    debugInfo={debugInfo}
                    pageWidth={activePageWidthPx}
                    pageHeight={activePageHeightPx}
                  />
                )}
              </div>
            </div>
          )}

            {!readOnly && (
              /* The merged rail — the selected section's actions, the focused
                 field's formatting, and the AI entry point — FLOATS above the
                 section being edited instead of sitting in one spot above the
                 whole CV. It is absolutely positioned inside the workspace
                 because that is the scroll container the section lives in, which
                 is what makes it track the section while the canvas scrolls.
                 It takes no layout height, so the auto-fit budget above does not
                 reserve for it — see the note next to CANVAS_TOOL_STRIP_PX. */
              <>
                <AnalysisHighlightOverlay workspaceRef={workspaceRef} />
                <CanvasToolRail
                  selectedBlockId={selectedBlockId}
                  focusNode={focusedNode}
                  zoom={zoom}
                  isSidebarOpen={Boolean(activeSidebar || replacingSnippet || isTemplateModalOpen)}
                />
              </>
            )}
          </div>

          {!readOnly && replacingSnippet && !replacingSnippet.isAdd && (
            <SectionTemplateCarouselOverlay
              replacingSnippet={replacingSnippet}
              zones={zones}
              cvData={cvData}
              design={design}
              activeTemplate={activeTemplate}
              isDarkUI={isDarkUI}
              zoom={zoom}
              workspaceRef={workspaceRef}
              onSelectSnippet={(snippetId) => executeReplaceOrAdd(snippetId, replacingSnippet)}
              onClose={() => setReplacingSnippet(null)}
            />
          )}

          {!readOnly && (
            <div data-canvas-page-controls className="absolute bottom-4 left-3 right-3 md:bottom-6 md:left-auto md:right-6 z-[40] flex flex-wrap justify-end items-center gap-1.5 md:gap-2 pointer-events-none">
              {/* Page Count and Size Info */}
              <div className={`px-2 md:px-3 h-9 rounded-2xl border shadow-2xl backdrop-blur-md flex items-center gap-2 md:gap-3 text-[10px] font-bold uppercase tracking-wider ${bgNav} ${textPrimary} opacity-90 hover:opacity-100 transition-opacity pointer-events-auto`}>
                <div className="hidden md:flex items-center gap-1.5 border-r pr-3 border-gray-500/20">
                  <FileText size={12} className={brandGreen} />
                  <span>{totalPagesCount} {totalPagesCount === 1 ? 'Page' : 'Pages'}</span>
                </div>
                <button 
                  onClick={() => setDesign({ ...design, pageSize: design.pageSize === 'A4' ? 'Letter' : 'A4' })}
                  className={`flex items-center gap-1.5 px-1.5 py-0.5 rounded-md transition-all hover:bg-emerald-500/10 ${brandGreen}`}
                >
                  <LayoutTemplate size={10} />
                  {design.pageSize}
                </button>
              </div>

              {/* Zoom Controls */}
              <div className={`px-2 h-9 rounded-2xl border shadow-2xl backdrop-blur-md flex items-center gap-2 ${bgNav} ${textPrimary} opacity-90 hover:opacity-100 transition-opacity pointer-events-auto`}>                <div className="flex items-center gap-0.5">
                  <button 
                    onClick={() => setZoom(Math.max(50, zoom - ZOOM_STEP))}
                    title="Zoom out"
                    aria-label="Zoom out"
                    className={`p-1.5 rounded-lg hover:bg-emerald-500/20 transition-all ${zoom <= 50 ? 'opacity-30 cursor-not-allowed' : textMuted}`}
                  >
                    <Search size={14} className="rotate-90" />
                  </button>
                  <input 
                    type="range" 
                    min="50" 
                    max="200" 
                    step="5"
                    value={zoom} 
                    onChange={(e) => setZoom(parseInt(e.target.value))}
                    className="w-14 md:w-20 accent-emerald-500 h-1 bg-gray-700 rounded-lg appearance-none cursor-pointer"
                    aria-label="Zoom"
                  />
                  <button 
                    onClick={() => setZoom(Math.min(200, zoom + ZOOM_STEP))}
                    title="Zoom in"
                    aria-label="Zoom in"
                    className={`p-1.5 rounded-lg hover:bg-emerald-500/20 transition-all ${zoom >= 200 ? 'opacity-30 cursor-not-allowed' : textMuted}`}
                  >
                    <Search size={14} />
                  </button>
                </div>
                
                <button 
                  onClick={() => setZoom(100)}
                  className={`min-w-[42px] px-1.5 py-1 text-[9px] font-black rounded-md transition-all border ${zoom === 100 && !isAutoFit ? 'bg-emerald-500/20 border-emerald-500/50 ' + brandGreen : 'bg-transparent border-gray-500/20 hover:border-emerald-500/50 ' + textMuted}`}
                >
                  {/* Zoom is fractional (see setZoom) — the label rounds, so a
                      trackpad pinch does not print "87.31415%". */}
                  {Math.round(zoom)}%
                </button>
                <button 
                  onClick={triggerAutoFit}
                  className={`min-w-[42px] px-1.5 py-1 text-[9px] font-black rounded-md transition-all border ${isAutoFit ? 'bg-emerald-500/20 border-emerald-500/50 ' + brandGreen : 'bg-transparent border-gray-500/20 hover:border-emerald-500/50 ' + textMuted}`}
                >
                  FIT
                </button>
              </div>

              {/* Undo / Redo History Controls */}
              <div className={`px-2 h-9 rounded-2xl border shadow-2xl backdrop-blur-md flex items-center gap-1.5 ${bgNav} ${textPrimary} opacity-90 hover:opacity-100 transition-opacity pointer-events-auto`}>
                <button
                  onClick={() => {
                    window.dispatchEvent(new CustomEvent('cv-history-restored'));
                    enhancerDispatch({ type: 'UNDO' });
                  }}
                  disabled={enhancerState.undoStack.length === 0}
                  className={`p-1.5 transition-all flex items-center justify-center hover:scale-105 active:scale-95 rounded-lg ${
                    enhancerState.undoStack.length === 0 
                      ? 'opacity-30 cursor-not-allowed text-gray-500' 
                      : 'hover:bg-emerald-500/10 text-emerald-500 hover:text-emerald-400'
                  }`}
                  title="Undo (Cmd+Z / Ctrl+Z)"
                >
                  <Undo size={14} />
                </button>
                <button
                  onClick={() => {
                    window.dispatchEvent(new CustomEvent('cv-history-restored'));
                    enhancerDispatch({ type: 'REDO' });
                  }}
                  disabled={enhancerState.redoStack.length === 0}
                  className={`p-1.5 transition-all flex items-center justify-center hover:scale-105 active:scale-95 rounded-lg ${
                    enhancerState.redoStack.length === 0 
                      ? 'opacity-30 cursor-not-allowed text-gray-500' 
                      : 'hover:bg-emerald-500/10 text-emerald-500 hover:text-emerald-400'
                  }`}
                  title="Redo (Cmd+Shift+Z / Ctrl+Shift+Z)"
                >
                  <Redo size={14} />
                </button>
              </div>

              {/* Debug Toggle (admin/superadmin only) */}
              {isAdmin && (
                <div className={`px-2 h-9 rounded-2xl border shadow-2xl backdrop-blur-md flex items-center gap-1.5 ${bgNav} ${textPrimary} opacity-90 hover:opacity-100 transition-opacity pointer-events-auto`}>
                  <button
                    onClick={() => setDebugMode(!debugMode)}
                    className={`p-1.5 transition-all flex items-center justify-center hover:scale-105 active:scale-95 rounded-lg ${
                      debugMode
                        ? 'bg-amber-500/20 text-amber-400 hover:bg-amber-500/30'
                        : 'hover:bg-emerald-500/10 text-emerald-500 hover:text-emerald-400'
                    }`}
                    title="Toggle Layout Debug Overlay"
                  >
                    <Bug size={14} />
                  </button>
                </div>
              )}
            </div>
          )}
        </div>

        {!readOnly && activeSidebar === 'design' && (() => {
          const portalTarget = utilityPortal || (typeof document !== 'undefined' ? document.getElementById('builder-utility-panel-portal') : null);
          if (!portalTarget) return null;
          const panelContent = (
            <div className={`flex-grow flex flex-col h-full overflow-hidden ${bgWorkspace}`}>
              <div className={`shrink-0 ${bgWorkspace}`}>
                <div className={`md:hidden p-5 border-b border-black/10 dark:border-white/10 flex items-center justify-between ${bgWorkspace}`}>
                <h3 className={`font-bold flex items-center gap-2 ${textPrimary}`}><Palette size={18} className={brandGreen}/> Global Design</h3>
                <button onClick={() => {
                    setActiveSidebar(null);
                    window.dispatchEvent(new CustomEvent('close-utility-panel'));
                  }} className={textMuted}><X size={18}/></button>
                </div>
              </div>
              <div className="p-5 flex flex-col gap-6 overflow-y-auto custom-scrollbar flex-1">
                <div className="space-y-4">
                  <div>
                    <label className={`text-[10px] font-bold uppercase tracking-widest mb-2 block ${textMuted}`}>
                      Sans-Serif (Modern & Clean)
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {TOP_SANS_SERIF_FONTS.map(f => {
                        const isSelected = (design.font || 'Inter').toLowerCase() === f.id.toLowerCase();
                        return (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => setDesign({ ...design, font: f.id })}
                            title={f.description}
                            className={`p-2.5 text-left rounded-xl border transition-all flex flex-col justify-between ${
                              isSelected
                                ? 'bg-emerald-500/15 border-emerald-500 ring-1 ring-emerald-500/30 ' + brandGreen
                                : isDarkUI
                                ? 'bg-[#222] border-[#333] text-gray-300 hover:border-gray-600'
                                : 'bg-white border-gray-200 text-gray-700 hover:border-gray-300 shadow-sm'
                            }`}
                          >
                            <span className="text-sm font-semibold truncate" style={{ fontFamily: f.fontFamily }}>
                              {f.name}
                            </span>
                            <span className={`text-[9px] line-clamp-1 mt-0.5 ${isSelected ? 'text-emerald-600 dark:text-emerald-400' : textMuted}`}>
                              {f.name === 'Calibri' ? 'Corporate Standard' : f.name === 'Arial' ? 'Neutral & Readable' : f.name === 'Lato' ? 'Friendly & Modern' : 'Clean & Geometric'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>

                  <div>
                    <label className={`text-[10px] font-bold uppercase tracking-widest mb-2 block ${textMuted}`}>
                      Serif (Classic & Formal)
                    </label>
                    <div className="grid grid-cols-2 gap-2">
                      {TOP_SERIF_FONTS.map(f => {
                        const isSelected = (design.font || '').toLowerCase() === f.id.toLowerCase();
                        return (
                          <button
                            key={f.id}
                            type="button"
                            onClick={() => setDesign({ ...design, font: f.id })}
                            title={f.description}
                            className={`p-2.5 text-left rounded-xl border transition-all flex flex-col justify-between ${
                              isSelected
                                ? 'bg-emerald-500/15 border-emerald-500 ring-1 ring-emerald-500/30 ' + brandGreen
                                : isDarkUI
                                ? 'bg-[#222] border-[#333] text-gray-300 hover:border-gray-600'
                                : 'bg-white border-gray-200 text-gray-700 hover:border-gray-300 shadow-sm'
                            }`}
                          >
                            <span className="text-sm font-semibold truncate" style={{ fontFamily: f.fontFamily }}>
                              {f.name}
                            </span>
                            <span className={`text-[9px] line-clamp-1 mt-0.5 ${isSelected ? 'text-emerald-600 dark:text-emerald-400' : textMuted}`}>
                              {f.name === 'Garamond' ? 'Timeless & Elegant' : f.name === 'Cambria' ? 'Crisp & Clear' : 'Authoritative'}
                            </span>
                          </button>
                        );
                      })}
                    </div>
                  </div>
                </div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-5">
                  <div><label className={`text-small font-bold uppercase tracking-widest mb-2 flex justify-between ${textMuted}`}><span>Font Size</span><span className={brandGreen}>{design.fontSize}px</span></label><input type="range" min="10" max="16" step="0.5" value={design.fontSize} onChange={(e) => setDesign({...design, fontSize: parseFloat(e.target.value)})} className="w-full accent-emerald-500" /></div>
                  <div><label className={`text-small font-bold uppercase tracking-widest mb-2 flex justify-between ${textMuted}`}><span>Line Spacing</span><span className={brandGreen}>{design.spacing.toFixed(1)}x</span></label><input type="range" min="0.5" max="2" step="0.1" value={design.spacing} onChange={(e) => setDesign({...design, spacing: parseFloat(e.target.value)})} className="w-full accent-emerald-500" /></div>
                  <div><label className={`text-small font-bold uppercase tracking-widest mb-2 flex justify-between ${textMuted}`}><span>Page Margin</span><span className={brandGreen}>{design.pageMargin}px</span></label><input type="range" min="0" max="80" step="1" value={design.pageMargin} onChange={(e) => setDesign({...design, pageMargin: parseInt(e.target.value)})} className="w-full accent-emerald-500" /></div>
                  <div><label className={`text-small font-bold uppercase tracking-widest mb-2 flex justify-between ${textMuted}`}><span>Section Gap</span><span className={brandGreen}>{design.sectionGap}px</span></label><input type="range" min="0" max="60" step="1" value={design.sectionGap} onChange={(e) => setDesign({...design, sectionGap: parseInt(e.target.value)})} className="w-full accent-emerald-500" /></div>
                  <div><label className={`text-small font-bold uppercase tracking-widest mb-2 flex justify-between ${textMuted}`}><span>Item Gap</span><span className={brandGreen}>{design.itemGap ?? 5}px</span></label><input type="range" min="0" max="24" step="1" value={design.itemGap ?? 5} onChange={(e) => setDesign({...design, itemGap: parseInt(e.target.value)})} className="w-full accent-emerald-500" /></div>
                </div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-5">
                  <div><label className={`text-small font-bold uppercase tracking-widest mb-2 block ${textMuted}`}>Accent Color</label><div className="flex gap-2 flex-wrap">{['#7EE787', '#3b82f6', '#f59e0b', '#ef4444', '#8b5cf6', '#1f2937', '#000000', '#ffffff'].map(c => (<button key={c} onClick={() => setDesign({...design, accentColor: c})} className={`w-6 h-6 rounded-full border-2 transition-transform ${design.accentColor === c ? 'border-white scale-125 shadow-lg' : 'border-transparent hover:scale-110'}`} style={{ backgroundColor: c }} />))}</div></div>
                  <div><label className={`text-small font-bold uppercase tracking-widest mb-2 block ${textMuted}`}>Sidebar Background</label><div className="flex gap-2 flex-wrap">{['#ffffff', '#f8fafc', '#f3f4f6', '#fafaf9', '#f0fdf4', '#f0f9ff', '#fff1f2', '#1e293b', '#0f172a', '#111827', '#1a0f0f', '#0d233a', '#0c2511', '#2a1428'].map(c => (<button key={c} onClick={() => setDesign({...design, sidebarBgColor: c})} className={`w-6 h-6 rounded-full border-2 transition-transform ${design.sidebarBgColor === c ? 'border-emerald-500 scale-125 shadow-lg' : 'border-gray-300 dark:border-gray-600 hover:scale-110'}`} style={{ backgroundColor: c }} />))}</div></div>
                </div>
                <div className="grid grid-cols-2 gap-x-4">
                  <label className={`flex items-center justify-between cursor-pointer gap-2`}><span className={`text-small font-bold uppercase tracking-widest ${textMuted}`}>Header Icons</span><div className={`relative inline-flex items-center h-6 rounded-full w-11 shrink-0 transition-colors ${design.showHeaderIcons ? brandGreenBg : (isDarkUI ? 'bg-[#333]' : 'bg-gray-300')}`} onClick={() => setDesign({...design, showHeaderIcons: !design.showHeaderIcons})}><span className={`inline-block w-4 h-4 transform bg-white rounded-full transition-transform ${design.showHeaderIcons ? 'translate-x-6' : 'translate-x-1'}`} /></div></label>
                  <label className={`flex items-center justify-between cursor-pointer gap-2`}><span className={`text-small font-bold uppercase tracking-widest ${textMuted}`}>Contact Icons</span><div className={`relative inline-flex items-center h-6 rounded-full w-11 shrink-0 transition-colors ${design.showContactIcons ? brandGreenBg : (isDarkUI ? 'bg-[#333]' : 'bg-gray-300')}`} onClick={() => setDesign({...design, showContactIcons: !design.showContactIcons})}><span className={`inline-block w-4 h-4 transform bg-white rounded-full transition-transform ${design.showContactIcons ? 'translate-x-6' : 'translate-x-1'}`} /></div></label>
                </div>
                {['sidebar-left', 'sidebar-left-dark', 'sidebar-right', 'top-sidebar-left', 'top-sidebar-right'].includes(activeTemplate.type) && (
                  <div className="mt-4 border-t border-gray-200 dark:border-white/10 pt-4">
                    <label className={`flex items-center justify-between cursor-pointer`}>
                      <span className={`text-small font-bold uppercase tracking-widest ${textMuted}`}>Split Contact in Sidebar</span>
                      <div 
                        className={`relative inline-flex items-center h-6 rounded-full w-11 transition-colors ${design.splitContactInSidebar ? brandGreenBg : (isDarkUI ? 'bg-[#333]' : 'bg-gray-300')}`} 
                        onClick={() => setDesign({...design, splitContactInSidebar: !design.splitContactInSidebar})}
                      >
                        <span className={`inline-block w-4 h-4 transform bg-white rounded-full transition-transform ${design.splitContactInSidebar ? 'translate-x-6' : 'translate-x-1'}`} />
                      </div>
                    </label>
                    <p className="text-[10px] text-gray-500 mt-1 italic">Controls if contact info is separated from header in vertical layouts.</p>
                  </div>
                )}
                
                <div className="mt-6 border-t pt-5 border-gray-200 dark:border-[#333]">
                  <label className={`text-small font-bold uppercase tracking-widest mb-3 block ${textMuted}`}>Date Format</label>
                  <select value={design.dateFormat || 'MMM YYYY'} onChange={(e) => setDesign({...design, dateFormat: e.target.value})} className={`w-full p-2.5 rounded-lg border text-small appearance-none cursor-pointer focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500 outline-none transition-all ${isDarkUI ? 'bg-[#1e1e1e] border-gray-700 text-gray-200 hover:border-gray-600' : 'bg-white border-gray-200 text-gray-800 hover:border-gray-300 shadow-sm'}`}>
                    <option value="MMM YYYY">Short Text (Jan 2024)</option>
                    <option value="MMMM YYYY">Long Text (January 2024)</option>
                    <option value="MM/YYYY">US Numeric (01/2024)</option>
                    <option value="YYYY-MM">ISO Numeric (2024-01)</option>
                    <option value="YYYY">Year Only (2024)</option>
                  </select>
                </div>

                <div className="mt-6 border-t pt-5 border-gray-200 dark:border-[#333]">
                  <label className={`text-small font-bold uppercase tracking-widest mb-3 block ${textMuted}`}>Header Links</label>
                  <div className="flex flex-col gap-3">
                    {['location', 'phone', 'email', 'linkedin', 'website', ...(cvData?.basics?.profiles?.map((p: any) => p.network?.toLowerCase()) || [])]
                      .filter((v, i, a) => a.indexOf(v) === i && v)
                      .map(linkType => (
                      <label key={linkType} className="flex items-center justify-between cursor-pointer group">
                        <span className={`text-small capitalize font-medium transition-colors ${design.headerLinks?.[linkType] !== false ? textPrimary : textMuted}`}>{linkType}</span>
                        <div className={`relative inline-flex items-center h-5 rounded-full w-9 transition-colors ${design.headerLinks?.[linkType] !== false ? brandGreenBg : (isDarkUI ? 'bg-[#333]' : 'bg-gray-300')}`} onClick={() => setDesign({...design, headerLinks: {...(design.headerLinks || {}), [linkType]: design.headerLinks?.[linkType] === false}})}>
                          <span className={`inline-block w-3 h-3 transform bg-white rounded-full transition-transform ${design.headerLinks?.[linkType] !== false ? 'translate-x-5' : 'translate-x-1'}`} />
                        </div>
                      </label>
                    ))}
                  </div>
                </div>
              </div>
            </div>
          );
          return createPortal(panelContent, portalTarget);
        })()}

        {!readOnly && activeSidebar === 'data' && (() => {
          const portalTarget = utilityPortal || (typeof document !== 'undefined' ? document.getElementById('builder-utility-panel-portal') : null);
          if (!portalTarget) return null;
          const panelContent = (
            <div className={`flex-grow flex flex-col h-full overflow-hidden ${bgWorkspace}`}>
              <div className={`shrink-0 ${bgWorkspace}`}>
                <div className={`md:hidden p-5 border-b border-black/10 dark:border-white/10 flex items-center justify-between ${bgWorkspace}`}>
                <h3 className={`font-bold flex items-center gap-2 ${textPrimary}`}>
                  <FileJson size={18} className={brandGreen} /> Raw JSON
                </h3>
                <button onClick={() => {
                    setActiveSidebar(null);
                    window.dispatchEvent(new CustomEvent('close-utility-panel'));
                  }} className={textMuted}><X size={18} /></button>
                </div>
              </div>
              <div className="flex-1 overflow-hidden relative flex flex-col">
                <JSONSidebarViewer data={cvData} focusedPath={focusedJsonPath || (focusedNode ? focusedNode.getAttribute('data-path') : null)} onChange={(newData) => onDataChange(newData)} onCopyTemplate={handleCopyJsonTemplate} />
              </div>
            </div>
          );
          return createPortal(panelContent, portalTarget);
        })()}
      </div>

      {/* Drag preview thumbnail — 16:9 floating card that follows cursor/touch */}
      {!readOnly && dragPreview?.markup && (() => {
        const THUMB_W = 280;
        const THUMB_H = Math.round(THUMB_W * (9 / 16)); // 16:9 aspect ratio = 157.5px
        return (
          <div
            className="fixed z-[9999] pointer-events-none select-none"
            style={{
              left: dragPreview.x - THUMB_W / 2,
              top: dragPreview.y - THUMB_H / 2 - 20,
              width: THUMB_W,
              height: THUMB_H,
              filter: 'drop-shadow(0 20px 40px rgba(0,0,0,0.3))',
              transform: 'rotate(-1.5deg) scale(1.04)',
              transition: 'transform 0.1s ease',
            }}
          >
            {/* Label badge */}
            <div
              className="absolute -top-6 left-1/2 -translate-x-1/2 bg-emerald-500 text-white text-[9px] font-black uppercase tracking-widest px-2.5 py-1 rounded-full shadow-md whitespace-nowrap z-10"
            >
              ✦ {dragPreview.label}
            </div>
            {/* 16:9 card */}
            <div className="w-full h-full rounded-xl border-2 border-emerald-400/80 bg-white shadow-[0_12px_40px_rgba(0,0,0,0.25)] overflow-hidden relative">
              {/* Scaled content — scale from actual width to thumbnail width */}
              <div
                className="absolute top-0 left-0 origin-top-left pointer-events-none [&_.no-print]:hidden"
                style={{
                  width: dragPreview.width || 500,
                  transform: `scale(${THUMB_W / (dragPreview.width || 500)})`,
                }}
                dangerouslySetInnerHTML={{ __html: dragPreview.markup }}
              />
              {/* Frosted overlay to soften content edges */}
              <div className="absolute inset-0 bg-gradient-to-b from-transparent via-transparent to-white/60 pointer-events-none" />
            </div>
          </div>
        );
      })()}
      {!readOnly && skillsSuggestionState.open && (
        <div className="fixed inset-0 z-[125] bg-black/70 backdrop-blur-sm flex items-center justify-center p-4">
          <div className={`w-full max-w-3xl rounded-2xl border shadow-2xl overflow-hidden ${bgPanel}`}>
            <div className={`px-5 py-4 border-b flex items-center justify-between ${bgNav}`}>
              <div>
                <h3 className={`text-h3 font-bold ${textPrimary}`}>AI Skill Suggestions</h3>
                <p className={`text-small ${textMuted}`}>Personalized recommendations for {skillsSuggestionState.meta?.role || role || 'your target role'}.</p>
              </div>
              <button
                type="button"
                onClick={() => setSkillsSuggestionState({ open: false, loading: false, applying: false, error: null, categories: [], meta: null })}
                className={`p-2 rounded-full ${btnSecondary}`}
              >
                <X size={18} />
              </button>
            </div>
            <div className={`p-5 space-y-4 max-h-[70vh] overflow-y-auto custom-scrollbar ${isDarkUI ? 'bg-[#0a0a0a]' : 'bg-gray-50'}`}>
              <div className={`grid grid-cols-1 sm:grid-cols-3 gap-3`}>
                <div className={`rounded-xl border p-4 ${isDarkUI ? 'border-[#2a2a2a] bg-[#111111]' : 'border-gray-200 bg-white'}`}>
                  <div className={`text-[11px] uppercase tracking-[0.22em] ${textMuted}`}>Potential Adds</div>
                  <div className={`mt-2 text-h2 font-black ${textPrimary}`}>{skillsSuggestionState.categories.reduce((total, category) => total + category.skills.length, 0)}</div>
                </div>
                <div className={`rounded-xl border p-4 ${isDarkUI ? 'border-[#2a2a2a] bg-[#111111]' : 'border-gray-200 bg-white'}`}>
                  <div className={`text-[11px] uppercase tracking-[0.22em] ${textMuted}`}>Skill Groups</div>
                  <div className={`mt-2 text-h2 font-black ${textPrimary}`}>{skillsSuggestionState.categories.length}</div>
                </div>
                <div className={`rounded-xl border p-4 ${isDarkUI ? 'border-[#2a2a2a] bg-[#111111]' : 'border-gray-200 bg-white'}`}>
                  <div className={`text-[11px] uppercase tracking-[0.22em] ${textMuted}`}>Impact Preview</div>
                  <div className={`mt-2 text-small font-semibold ${textPrimary}`}>Adds targeted keywords with one click.</div>
                </div>
              </div>

              {skillsSuggestionState.loading && (
                <div className={`rounded-2xl border p-6 ${isDarkUI ? 'border-[#2a2a2a] bg-[#111111]' : 'border-gray-200 bg-white'}`}>
                  <div className="flex items-center gap-3 text-emerald-500 font-semibold">
                    <Loader2 size={18} className="animate-spin" />
                    Generating personalized skill suggestions...
                  </div>
                </div>
              )}

              {skillsSuggestionState.error && !skillsSuggestionState.loading && (
                <div className="rounded-2xl border border-red-200 bg-red-50 px-4 py-3 text-small text-red-700">
                  {skillsSuggestionState.error}
                </div>
              )}

              {!skillsSuggestionState.loading && !skillsSuggestionState.error && skillsSuggestionState.categories.length > 0 && (
                <div className="space-y-4">
                  {skillsSuggestionState.categories.map((category, index) => (
                    <div key={`${category.category}-${index}`} className={`rounded-2xl border p-4 ${isDarkUI ? 'border-[#2a2a2a] bg-[#111111]' : 'border-gray-200 bg-white'}`}>
                      <div className="flex items-start justify-between gap-4">
                        <div>
                          <div className={`text-body font-bold ${textPrimary}`}>{category.category}</div>
                          <div className={`mt-1 text-small ${textMuted}`}>Preview impact: +{category.skills.length} relevant skills</div>
                        </div>
                        <button
                          type="button"
                          onClick={() => applySkillSuggestions([category])}
                          className={`px-4 py-2 rounded-xl font-semibold transition-all ${brandGreenBg}`}
                        >
                          Add Group
                        </button>
                      </div>
                      <div className="mt-4 flex flex-wrap gap-2">
                        {category.skills.map((skill) => (
                          <span key={`${category.category}-${skill}`} className={`px-3 py-1.5 rounded-full text-small font-medium border ${isDarkUI ? 'border-emerald-900/60 bg-emerald-950/40 text-emerald-200' : 'border-emerald-200 bg-emerald-50 text-emerald-800'}`}>
                            {skill}
                          </span>
                        ))}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </div>
            <div className={`px-5 py-4 border-t flex items-center justify-between ${bgNav}`}>
              <p className={`text-small ${textMuted}`}>Review the recommendation preview, then add a category or apply everything at once.</p>
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setSkillsSuggestionState({ open: false, loading: false, applying: false, error: null, categories: [], meta: null })}
                  className={`px-4 py-2 rounded-xl ${btnSecondary}`}
                >
                  Cancel
                </button>
                <button
                  type="button"
                  disabled={skillsSuggestionState.loading || skillsSuggestionState.categories.length === 0 || skillsSuggestionState.applying}
                  onClick={() => applySkillSuggestions(skillsSuggestionState.categories)}
                  className={`px-4 py-2 rounded-xl font-semibold transition-all disabled:opacity-50 disabled:cursor-not-allowed ${brandGreenBg}`}
                >
                  {skillsSuggestionState.applying ? 'Applying...' : 'Add All Suggestions'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TEMPLATE PANEL (rendered as portal if target exists, otherwise fall back to modal) */}
      {isTemplateModalOpen && (() => {
        const portalTarget = utilityPortal || (typeof document !== 'undefined' ? document.getElementById('builder-utility-panel-portal') : null);
        if (!portalTarget) return null;
        const content = (
          <div className={`flex-grow flex flex-col h-full overflow-hidden ${bgWorkspace}`}>
            <div className={`shrink-0 ${bgWorkspace}`}>
              <div className={`md:hidden p-5 border-b border-black/10 dark:border-white/10 flex justify-between items-center ${bgWorkspace}`}>
              <div className="flex items-center gap-3">
                <LayoutTemplate size={18} className="text-emerald-500"/>
                <div>
                  <h3 className={`font-black text-xs uppercase tracking-wider ${textPrimary}`}>Template Library</h3>
                </div>
              </div>
              <button onClick={() => {
                  setIsTemplateModalOpen(false);
                  window.dispatchEvent(new CustomEvent('close-utility-panel'));
                }} className={`p-1.5 rounded-full ${btnSecondary}`}>
                  <X size={16}/>
                </button>
              </div>
            </div>
            <div className={`p-3 overflow-y-auto flex-1 custom-scrollbar ${bgWorkspace}`}>
              <TemplateLibraryGrid
                compact
                useSampleData
                activeTemplateId={activeTemplate.id}
                onSelect={loadTemplate}
                cvData={cvData}
                ReadOnlyWrapper={ReadOnlyWrapper}
                design={design}
              />
            </div>
          </div>
        );

        return createPortal(content, portalTarget);
      })()}

      {/* ADD SECTION PANEL (new sections stay in the sidebar; style changes use the preview overlay) */}
      {!readOnly && (activeSidebar === 'sections' || replacingSnippet?.isAdd) && (() => {
        const portalTarget = utilityPortal || (typeof document !== 'undefined' ? document.getElementById('builder-utility-panel-portal') : null);
        if (!portalTarget) return null;

        const currentZone = replacingSnippet?.zoneId || pickAddTargetZone(zonesRef.current || {}, activeTemplate?.type);
        const snippetContext = replacingSnippet || { zoneId: currentZone, isAdd: true };
        /*
          Section-STYLE previews, not a miniature of the whole CV.

          The old preview used the real data wholesale, so each card's height was decided by
          how much the candidate happened to have in that section (forty skills, a six-line
          summary) and the two columns never lined up. `getSnippetStylePreviewData` keeps the
          candidate's identity but caps every list and clips long prose, so every card shows
          the same amount of section — which is what makes the styles comparable.
        */
        const previewData = getSnippetStylePreviewData(cvData);
        const SNIPPET_PREVIEW_HEIGHT = 172;
        const currentCategories = Object.values(zonesRef.current || zones).flat().map((z: any) => SNIPPETS[z.type]?.category).filter(Boolean);

        // Calculate Recommended Family
        const getRecommendedFamily = () => {
          const allTypes = Object.values(zonesRef.current || zones).flat().map((z: any) => z.type);
          const familyCounts: Record<string, number> = {};
          
          allTypes.forEach(type => {
            const suffix = type.split('-').slice(1).join('-'); // e.g. 'timeline', 'split', 'standard'
            for (const [family, keywords] of Object.entries(SNIPPET_FAMILIES)) {
              if (keywords.some(k => type.includes(k) || suffix === k.replace('-', ''))) {
                familyCounts[family] = (familyCounts[family] || 0) + 1;
              }
            }
          });
          
          let dominantFamily = null;
          let maxCount = 0;
          for (const [family, count] of Object.entries(familyCounts)) {
            if (count > maxCount && count >= 2) { // Need at least 2 to establish a pattern
              maxCount = count;
              dominantFamily = family;
            }
          }
          return dominantFamily;
        };
        const recommendedFamily = getRecommendedFamily();

        // Filter and Sort Snippets
        const filteredSnippets = Object.values(SNIPPETS).filter(s => 
          snippetContext.isAdd 
            ? (!currentCategories.includes(s.category) && (!snippetContext.filterCategory || s.category === snippetContext.filterCategory)) 
            : s.category === snippetContext.category
        ).filter(Boolean);

        // Sort: Recommended first -> Current -> Others
        const sortedSnippets = [...filteredSnippets].sort((a, b) => {
          const isACurrent = a.id === snippetContext.currentType;
          const isBCurrent = b.id === snippetContext.currentType;
          if (isACurrent) return -1;
          if (isBCurrent) return 1;
          
          if (recommendedFamily) {
            const isARecommended = SNIPPET_FAMILIES[recommendedFamily].some(k => a.id.includes(k));
            const isBRecommended = SNIPPET_FAMILIES[recommendedFamily].some(k => b.id.includes(k));
            if (isARecommended && !isBRecommended) return -1;
            if (!isARecommended && isBRecommended) return 1;
          }
          return 0;
        });

        const SnippetPreviewReadOnly = (props: any) => (
          <EditableField {...props} data={props.data || previewData} readOnly={true} />
        );
        const previewContext = { cvData: previewData, design, readOnly: true };

        const panelContent = (
          <div className="flex-grow flex flex-col h-full overflow-hidden bg-[#f3f2ee] dark:bg-[#1a1a1a]">
            {snippetContext.isAdd && (
              <div className="px-3.5 py-2.5 flex flex-wrap gap-1.5 border-b border-black/5 dark:border-white/5 bg-[#eae8e1] dark:bg-[#141414]">
                {['All', 'Header', 'Summary', 'Experience', 'Education', 'Projects', 'Certifications', 'Awards', 'Skills', 'Languages', 'Interests', 'Publications', 'Volunteer', 'References', 'Sidebar']
                  .filter(cat => cat === 'All' || !currentCategories.includes(cat))
                  .map(cat => (
                  <button
                    key={cat}
                    onClick={() => setReplacingSnippet({...snippetContext, filterCategory: cat === 'All' ? null : cat})}
                    className={`px-2.5 py-1 text-[11px] font-bold rounded-full uppercase tracking-wider border transition-all ${
                      snippetContext.filterCategory === cat || (!snippetContext.filterCategory && cat === 'All')
                        ? 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300 border-emerald-500/40 shadow-xs'
                        : 'bg-white dark:bg-[#222] text-gray-600 dark:text-gray-300 border-black/10 dark:border-white/10 hover:bg-gray-50 dark:hover:bg-[#2a2a2a]'
                    }`}
                  >
                    {cat}
                  </button>
                ))}
                {(!snippetContext.filterCategory || snippetContext.filterCategory === 'Skills') && (
                  <button
                    type="button"
                    onClick={() => void openSkillsSuggestions()}
                    className="w-full mt-1.5 justify-center px-3 py-1.5 text-xs font-bold rounded-lg uppercase tracking-wider border border-emerald-500/30 bg-emerald-500/10 text-emerald-700 dark:text-emerald-400 flex items-center gap-1.5 hover:bg-emerald-500/15 transition-all shadow-xs"
                  >
                    <Sparkles size={12} />
                    AI Skill Recommendations
                  </button>
                )}
              </div>
            )}
            <div className="p-3.5 overflow-y-auto flex-1 custom-scrollbar bg-[#f3f2ee] dark:bg-[#1a1a1a]">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3.5 auto-rows-fr">
              {sortedSnippets.map(snippet => {
                const targetZoneId = snippetContext.zoneId;
                const isSidebar = ['sidebar', 'left', 'right'].includes(targetZoneId);
                const styleKey = isSidebar && activeTemplate.sidebarTitleStyle ? activeTemplate.sidebarTitleStyle : activeTemplate.titleStyle;
                const TitleRenderer = TITLE_STYLES[styleKey] || TITLE_STYLES['standard'];
                
                const isCurrent = snippet.id === snippetContext.currentType;
                const isRecommended = recommendedFamily && SNIPPET_FAMILIES[recommendedFamily].some(k => snippet.id.includes(k));
                const isATS = ATS_SNIPPETS.includes(snippet.id);
                
                const isHeader = snippet.category === 'Header';
                /* Big enough to actually judge the style by.
                 *
                 * These previews used to render at 36–40%, i.e. body text at
                 * ~4.5px, which is unreadable — the card showed a grey smudge and
                 * the choice came down to guessing from the name. At ~70% the text
                 * is legible and the layout is still recognisable, and because the
                 * frame scales the whole snippet uniformly the design itself is
                 * not distorted: the same proportions, just larger.
                 *
                 * One scale for every card: a header previewed smaller than a section
                 * preview made the two columns read as different documents. */
                const scale = 0.72;

                return (
                  <div
                    key={snippet.id}
                    onClick={(e) => {
                      e.stopPropagation();
                      executeReplaceOrAdd(snippet.id, snippetContext);
                      setReplacingSnippet(null);
                      setActiveSidebar(null);
                      window.dispatchEvent(new CustomEvent('close-utility-panel'));
                    }}
                    className={`group relative rounded-xl cursor-pointer transition-all overflow-hidden flex flex-col h-full hover:shadow-lg min-w-0 bg-white dark:bg-[#202020] ${
                      isCurrent
                        ? 'border border-emerald-500 ring-2 ring-emerald-500/20 shadow-xs'
                        : isRecommended
                        ? 'border border-emerald-500/60 dark:border-emerald-500/50 ring-1 ring-emerald-500/20 shadow-xs hover:border-emerald-500'
                        : 'border border-black/10 dark:border-white/10 hover:border-emerald-500/40 dark:hover:border-emerald-500/40'
                    }`}
                  >
                    <div className="p-2.5 flex flex-col gap-1 z-10 bg-white dark:bg-[#202020] border-b border-black/5 dark:border-white/5">
                      <div className="flex justify-between items-start gap-1">
                        <div className="min-w-0">
                          <div className={`font-bold text-xs truncate ${textPrimary}`}>{snippet.name}</div>
                          <div className={`text-[8px] mt-0.5 font-semibold uppercase tracking-wider ${textMuted}`}>{snippet.category}</div>
                        </div>
                        <div className="flex flex-col gap-1 items-end shrink-0">
                          {isCurrent && (
                            <span className="bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/30 text-[7px] px-1.5 py-0.5 rounded font-bold tracking-widest uppercase">
                              CURRENT
                            </span>
                          )}
                          {isRecommended && !isCurrent && (
                            <span className="bg-emerald-500/10 dark:bg-emerald-500/15 text-emerald-600 dark:text-emerald-400 border border-emerald-500/20 text-[7px] px-1.5 py-0.5 rounded font-bold tracking-widest uppercase flex items-center gap-0.5">
                              <Sparkles size={7}/> RECOMMEND
                            </span>
                          )}
                          {isATS && (
                            <span className="bg-blue-500/10 text-blue-600 dark:text-blue-400 border border-blue-500/20 text-[7px] px-1.5 py-0.5 rounded font-bold tracking-widest uppercase flex items-center gap-0.5">
                              <Check size={7}/> ATS
                            </span>
                          )}
                        </div>
                      </div>
                    </div>
                    
                    <CanvasContext.Provider value={previewContext}>
                      <SnippetPreviewFrame
                        scale={scale}
                        design={design}
                        height={SNIPPET_PREVIEW_HEIGHT}
                        align={isHeader ? 'center' : 'top'}
                      >
                        <snippet.render
                          data={previewData}
                          Editable={SnippetPreviewReadOnly}
                          zoneId={isSidebar ? 'sidebar' : 'main'}
                          isDark={false}
                          design={design}
                          showIcons={true}
                          layoutZones={zones}
                          Title={({ titleKey }: any) => {
                            const fallbackTitle = typeof titleKey === 'string' ? titleKey.charAt(0).toUpperCase() + titleKey.slice(1) : 'Section';
                            const titleVal = getNestedValue(previewData, `sectionTitles.${titleKey}`) || fallbackTitle;
                            return (
                              <TitleRenderer isDark={false} showIcons={design?.showHeaderIcons} titleKey={titleKey}>
                                <SnippetPreviewReadOnly path={`sectionTitles.${titleKey}`} overrideValue={titleVal} nowrap />
                              </TitleRenderer>
                            );
                          }}
                          moveEntry={() => {}}
                          deleteEntry={() => {}}
                          readOnly={true}
                        />
                      </SnippetPreviewFrame>
                    </CanvasContext.Provider>
                  </div>
                );
              })}
              </div>
            </div>
          </div>
        );

        return createPortal(panelContent, portalTarget);
      })()}


      {/* Global CSS Variables */}
      <style dangerouslySetInnerHTML={{__html: `
        @import url('${DOCUMENT_GOOGLE_FONTS_URL}');
        :root { 
          --cv-font: ${getDocumentFontStack(design.font)}; 
          --cv-base-size: ${design.fontSize}px; 
          --cv-spacing: ${design.spacing}; 
          --cv-accent: ${design.accentColor}; 
          --cv-page-margin: ${layoutMetrics.pageMarginPx}px; 
          --cv-page-gap: ${layoutMetrics.pageGapPx}px;
          --cv-page-width: ${layoutMetrics.pageWidthCss};
          --cv-page-height: ${layoutMetrics.pageHeightCss};
          --cv-section-gap: ${layoutMetrics.sectionGapPx}px;
          --cv-column-gap: ${Math.max(8, layoutMetrics.sectionGapPx + 8)}px;
        }
        .custom-scrollbar::-webkit-scrollbar { width: 8px; height: 8px; }
        .custom-scrollbar::-webkit-scrollbar-track { background: transparent; }
        .custom-scrollbar::-webkit-scrollbar-thumb { background: ${isDarkUI ? '#444' : '#ccc'}; border-radius: 4px; }
        .cv-document { 
          font-family: var(--cv-font) !important; color: #111827; font-size: var(--cv-base-size); position: relative; z-index: 10; 
          overflow-wrap: break-word;
          word-wrap: break-word;
          white-space: normal;
        }
        .cv-document *, .cv-page * {
          font-family: inherit;
        }
        #cv-document-root.cv-document * {
          min-width: 0;
          max-width: 100%;
          box-sizing: border-box;
          word-break: normal;
          hyphens: none;
        }
        /* Name / job title in the header. These must WRAP, not stay on one line:
           in the Full-Sidebar layouts the same header renders in a 32%-wide
           column, where nowrap pushed the title straight over the main
           content. Keep this identical to the print rules in
           CVSnapshotDocument so the canvas is WYSIWYG. */
        .cv-header-name, .cv-header-role {
          display: inline-block;
          max-width: 100%;
          overflow: visible !important;
          text-overflow: clip;
          white-space: normal !important;
          word-break: normal;
          overflow-wrap: break-word;
        }
        .cv-page {
          font-family: var(--cv-font) !important; color: #111827; font-size: var(--cv-base-size); position: relative; z-index: 10; 
          background: #ffffff;
          box-sizing: border-box;
          overflow: visible;
        }
        .cv-document .text-gray-400 { color: #9ca3af; }
        .cv-document .text-gray-300 { color: #d1d5db; }
        .cv-document .text-gray-200 { color: #e5e7eb; }
        .cv-document .text-gray-100 { color: #f3f4f6; }
        .cv-document .text-white { color: #ffffff; }

        /* Shared paper ink/weight baseline (also travels into the PDF export).
           Injected BEFORE the dark-sidebar override below, whose !important
           white rule is more specific and must keep winning. */
        ${DOCUMENT_TYPOGRAPHY_CSS}
        
        /* Dark Sidebar Override Rules */
        .cv-document .cv-dark-sidebar,
        .cv-document .cv-dark-sidebar h1,
        .cv-document .cv-dark-sidebar h2,
        .cv-document .cv-dark-sidebar h3,
        .cv-document .cv-dark-sidebar h4,
        .cv-document .cv-dark-sidebar h5,
        .cv-document .cv-dark-sidebar h6,
        .cv-document .cv-dark-sidebar span,
        .cv-document .cv-dark-sidebar div,
        .cv-document .cv-dark-sidebar p,
        .cv-document .cv-dark-sidebar li {
          color: rgba(255, 255, 255, 0.95) !important;
        }
        .cv-document .cv-dark-sidebar .cv-accent-text {
          color: var(--cv-accent) !important;
        }
        .cv-document .cv-dark-sidebar .text-gray-400,
        .cv-document .cv-dark-sidebar .text-gray-500,
        .cv-document .cv-dark-sidebar .text-slate-400,
        .cv-document .cv-dark-sidebar .cv-subtitle,
        .cv-document .cv-dark-sidebar .cv-date {
          color: rgba(255, 255, 255, 0.6) !important;
        }
        .cv-document .cv-dark-sidebar .border-slate-600,
        .cv-document .cv-dark-sidebar .border-gray-200,
        .cv-document .cv-dark-sidebar .border-gray-300 {
          border-color: rgba(255, 255, 255, 0.15) !important;
        }
        
        /* Container queries for responsive typography */
        .cv-document, .cv-document > div, .cv-document > div > div {
          container-type: inline-size;
        }
        
        .cv-name { font-size: min(calc(var(--cv-base-size) * 2.5), 8cqw); line-height: 1.1; }
        .cv-name-narrow { font-size: min(calc(var(--cv-base-size) * 2.0), 8cqw); line-height: 1.1; }
        .cv-role { font-size: min(calc(var(--cv-base-size) * 1.15), 5.5cqw); }
        .cv-heading { font-size: calc(var(--cv-base-size) * 1.1); }
        .cv-title { font-size: calc(var(--cv-base-size) * 1.05); }
        .cv-subtitle { font-size: calc(var(--cv-base-size) * 0.95); }
        .cv-date { font-size: calc(var(--cv-base-size) * 0.85); }
        .cv-contact { font-size: calc(var(--cv-base-size) * 0.85); }
        .cv-contact-horizontal {
          flex-wrap: nowrap !important;
          overflow: hidden;
          font-size: min(calc(var(--cv-base-size) * 0.85), 2cqw) !important;
        }
        .cv-body { font-size: inherit; line-height: calc(1.6 * var(--cv-spacing)); overflow-wrap: anywhere; word-break: break-word; hyphens: auto; }
        .cv-document .cv-body, .cv-document .cv-prose p { text-align: justify; }
        .cv-document p, .cv-document ul, .cv-document li { font-size: inherit !important; line-height: inherit !important; margin: 0; padding: 0; }
        .cv-document ul { list-style-type: disc !important; padding-left: 1.25rem !important; }
        .cv-document li { display: list-item !important; }
        .cv-document svg, .cv-document .lucide { vertical-align: middle !important; display: inline-block !important; }
        .cv-document .cv-contact span, .cv-document .cv-contact svg { display: inline-flex !important; align-items: center !important; }
        .cv-document .cv-contact svg { margin-top: -0.1em !important; }
        .cv-prose p { margin-bottom: calc(0.3em * var(--cv-spacing)) !important; }
        .cv-prose ul { list-style-type: disc !important; padding-left: 1.25rem !important; margin-top: calc(0.25em * var(--cv-spacing)) !important; margin-bottom: calc(0.25em * var(--cv-spacing)) !important; }
        .cv-prose li { display: list-item !important; margin-bottom: calc(0.15em * var(--cv-spacing)) !important; }
        /* A wrapped bullet used to strand its last word on a line of its own, which reads
           as a blank line in the exported PDF. text-wrap: pretty moves the break earlier. */
        .cv-document li { text-wrap: pretty; }
        [contenteditable]:empty:before { content: attr(placeholder); color: #9ca3af; pointer-events: none; display: block; }
        /* Read-only previews: hide edit affordances and empty-field placeholders */
        .cv-readonly .entry-controls { display: none !important; }
        .cv-readonly [contenteditable]:empty:before { content: '' !important; display: none !important; }
        .cv-readonly .group-hover\/entry\:opacity-100 { opacity: 0 !important; }
        /* ─── SECTION SPOTLIGHT ─────────────────────────────────────
         * While a section is selected (clicked), every OTHER section on the
         * sheet is blurred and dimmed, so the selected one reads as the object
         * in focus — the same "spotlight" idea as a photo editor's selection
         * mask. The blur is applied per section rather than to the page: a
         * filter on an ancestor cannot be undone by a descendant, so blurring
         * the page would blur the selected section too. */
        .cv-has-selection .cv-section-wrapper {
          filter: blur(2px);
          opacity: 0.4;
          transition: filter 0.2s ease, opacity 0.2s ease;
        }
        .cv-has-selection .cv-section-wrapper[data-selected="true"] {
          filter: none;
          opacity: 1;
        }
        /* ─── ONE BORDER ON THE SELECTED SECTION ────────────────────
         * The section frame owns the only lime box. Anything nested inside it
         * that would draw a second one is neutralised while that section is the
         * selected object: a focused field's emerald outline/border, an entry's
         * hover ring. Without this a click landed three boxes on the same
         * section — the frame, the field outline, and the entry ring.
         * The grey hover border on a field is deliberately KEPT: it is a "this
         * is editable" affordance, not a selection border, and it only appears
         * on the one field under the pointer. */
        .cv-has-selection .cv-section-wrapper[data-selected="true"] [contenteditable]:focus,
        .cv-has-selection .cv-section-wrapper[data-selected="true"] [contenteditable]:focus-visible,
        .cv-has-selection .cv-section-wrapper[data-selected="true"] .cv-item:hover,
        .cv-has-selection .cv-section-wrapper[data-selected="true"] .cv-item:focus-within {
          box-shadow: none !important;
          outline: none !important;
        }
        .cv-has-selection .cv-section-wrapper[data-selected="true"] [contenteditable]:focus,
        .cv-has-selection .cv-section-wrapper[data-selected="true"] [contenteditable]:focus-visible {
          border-color: transparent !important;
        }
        /* ─── …AND THE CHAT-MODE RING, WHICH IS PAINTED ON :hover ────
         * The rule above misses the worst case. In chat mode the field's focus
         * ring comes from moriHoverClass (CoreUI) — a "hover:" variant, so it is
         * live whenever the pointer is over the field, which is exactly the
         * state you are in right after clicking an entry. A click therefore left
         * the section frame AND the field's ring on screen together: two borders
         * around the same entry. That is the bug this block exists to fix.
         *
         * BOTH properties have to go. The ring is a spread box-shadow sitting on
         * a tinted background (bg-emerald-500/20), so neutralising the shadow
         * alone still leaves the mint fill reading as a second box.
         *
         * Two scopes keep this from over-reaching:
         *  - .cv-chat-mode — so the ordinary "this is editable" hover tint is
         *    untouched outside chat mode. cv-chat-mode is published on the canvas
         *    root from the moriChatMode prop.
         *  - [data-selected="true"] — so the ring still does its job while the
         *    section is merely hovered, where it is the only thing telling you
         *    which entry Mori is about to act on.
         *
         * (No backticks in this comment — it lives inside a template literal.) */
        .cv-chat-mode.cv-has-selection .cv-section-wrapper[data-selected="true"] [contenteditable]:hover {
          box-shadow: none !important;
          background-color: transparent !important;
        }
        .cv-accent-text { color: var(--cv-accent) !important; }
        .cv-accent-bg { background-color: var(--cv-accent) !important; }
        .cv-accent-border { border-color: var(--cv-accent) !important; }
        .cv-document .cv-gap-sm { gap: calc(var(--cv-item-gap, 12px) * 0.67 * var(--cv-spacing)) !important; }
        .cv-document .cv-gap-md { gap: calc(var(--cv-item-gap, 12px) * var(--cv-spacing)) !important; }
        .cv-document .cv-gap-lg { gap: calc(var(--cv-item-gap, 12px) * 1.33 * var(--cv-spacing)) !important; }

        /* ─── UNIFIED SPACING RHYTHM ────────────────────────────────
         * The snippet registry mixes fixed Tailwind utilities (pb-5, mb-4, p-4…)
         * with the tokenised cv-gap-* classes, so changing design.spacing moved
         * list items but not headers/boxes → inconsistent padding around snippet
         * items. These overrides route every structural spacing through the ONE
         * --cv-spacing token (== 1 by default, so no visual change), keeping the
         * whole page in sync. Scoped to the CV canvas root so the cover-letter
         * document (a different renderer) is untouched. */
        #cv-document-root.cv-document .pb-3 { padding-bottom: calc(12px * var(--cv-spacing)) !important; }
        #cv-document-root.cv-document .pb-4 { padding-bottom: calc(16px * var(--cv-spacing)) !important; }
        #cv-document-root.cv-document .pb-5 { padding-bottom: calc(20px * var(--cv-spacing)) !important; }
        #cv-document-root.cv-document .pb-6 { padding-bottom: calc(24px * var(--cv-spacing)) !important; }
        #cv-document-root.cv-document .mb-0 { margin-bottom: 0 !important; }
        #cv-document-root.cv-document .mb-0\.5 { margin-bottom: calc(2px * var(--cv-spacing)) !important; }
        #cv-document-root.cv-document .mb-1 { margin-bottom: calc(4px * var(--cv-spacing)) !important; }
        #cv-document-root.cv-document .mb-1\.5, #cv-document-root.cv-document .mb-1-5 { margin-bottom: calc(6px * var(--cv-spacing)) !important; }
        #cv-document-root.cv-document .mb-2 { margin-bottom: calc(8px * var(--cv-spacing)) !important; }
        #cv-document-root.cv-document .mb-3 { margin-bottom: calc(12px * var(--cv-spacing)) !important; }
        #cv-document-root.cv-document .mb-4 { margin-bottom: calc(16px * var(--cv-spacing)) !important; }
        #cv-document-root.cv-document .mb-6 { margin-bottom: calc(24px * var(--cv-spacing)) !important; }
        #cv-document-root.cv-document .pb-2 { padding-bottom: calc(8px * var(--cv-spacing)) !important; }
        #cv-document-root.cv-document .pb-3 { padding-bottom: calc(12px * var(--cv-spacing)) !important; }
        #cv-document-root.cv-document .pb-4 { padding-bottom: calc(16px * var(--cv-spacing)) !important; }
        #cv-document-root.cv-document .pb-5 { padding-bottom: calc(20px * var(--cv-spacing)) !important; }
        #cv-document-root.cv-document .pb-6 { padding-bottom: calc(24px * var(--cv-spacing)) !important; }
        #cv-document-root.cv-document .p-4 { padding: calc(16px * var(--cv-spacing)) !important; }
        #cv-document-root.cv-document .p-5 { padding: calc(20px * var(--cv-spacing)) !important; }
        #cv-document-root.cv-document .p-6 { padding: calc(24px * var(--cv-spacing)) !important; }
        #cv-document-root.cv-document .gap-3 { gap: calc(12px * var(--cv-spacing)) !important; }
        #cv-document-root.cv-document .gap-4 { gap: calc(16px * var(--cv-spacing)) !important; }
        #cv-document-root.cv-document .gap-5 { gap: calc(20px * var(--cv-spacing)) !important; }
        #cv-document-root.cv-document .gap-0\.5 { gap: calc(2px * var(--cv-spacing)) !important; }
        #cv-document-root.cv-document .gap-y-0\.5 { row-gap: calc(2px * var(--cv-spacing)) !important; }
        #cv-document-root.cv-document .gap-x-3 { column-gap: calc(12px * var(--cv-spacing)) !important; }

        /* ─── SECTION TITLE RHYTHM ─────────────────────────────────
         * The heading's gap to its first entry used to be frozen at its Tailwind
         * mb-1.5 (6px) while the entries underneath were spaced by
         * --cv-item-gap: raising Item gap in the Design panel pulled the entries
         * apart and left the title welded to the first one. The title's gap is
         * now HALF the item gap — 6px at the default 12px, so nothing moves on
         * an untouched document — which keeps the heading visibly closer to its
         * own content than the entries are to each other while still scaling
         * with the control. (Specificity alone would not be enough: these rules
         * sit after the mb-* block above for exactly that reason.)
         *
         * The icon is sized in font-relative units = the title's own font size.
         * The fixed pixel size the styles pass in remains the fallback; at the
         * default base size the heading is ~13.2px, so a 16px glyph read as
         * larger than the words it labels.
         *
         * Hover: section names are renameable inline ("Work Experience" ↔
         * "Experience"), so the heading underlines itself under the pointer
         * like every other editable field on the sheet — the affordance was
         * missing, which made the heading read as a label rather than a field. */
        #cv-document-root.cv-document .cv-section-title { margin-bottom: calc(var(--cv-item-gap, 12px) * 0.5 * var(--cv-spacing)) !important; }
        #cv-document-root.cv-document .cv-section-title > svg,
        #cv-document-root.cv-document .cv-section-title .lucide { width: 1em !important; height: 1em !important; }
        #cv-document-root.cv-document .cv-section-title [contenteditable="true"] { cursor: text; }
        #cv-document-root.cv-document .cv-section-title:hover [contenteditable="true"] { box-shadow: inset 0 -0.08em 0 0 var(--cv-accent); }
        
        /* Entry descriptions are ONE combined view: paragraphs and bullets
           always render together. There is deliberately no bullets-only /
           paragraph-only class — those display:none'd half of the stored
           content, so text the user typed vanished from the document. */
        .cv-document p:empty,
        .cv-document p:has(> br:only-child),
        .cv-document ul:empty {
          display: none !important;
          margin: 0 !important;
          padding: 0 !important;
        }

        .cv-page-visualizer { position: absolute; inset: 0; pointer-events: none; z-index: 1; background-size: 100% calc(var(--cv-page-height) + var(--cv-page-gap)); background-image: linear-gradient(to bottom, #ffffff 0, #ffffff var(--cv-page-height), transparent var(--cv-page-height), transparent calc(var(--cv-page-height) + var(--cv-page-gap))); filter: drop-shadow(0 15px 25px rgba(0,0,0,0.15)); }
        .cv-page-visualizer::after {
          content: "";
          position: absolute;
          inset: 0;
          pointer-events: none;
          background-size: 100% calc(var(--cv-page-height) + var(--cv-page-gap));
          background-image: linear-gradient(to bottom, transparent var(--cv-page-height), rgba(239, 68, 68, 0.4) var(--cv-page-height), rgba(239, 68, 68, 0.4) calc(var(--cv-page-height) + 2px), transparent calc(var(--cv-page-height) + 2px));
        }
        
        .cv-page-breakable { page-break-inside: auto; break-inside: auto; }
        
        @media print {
          @page { margin: 0; size: ${design.pageSize.toLowerCase()}; }
          body { -webkit-print-color-adjust: exact; print-color-adjust: exact; background: white; }
          .no-print { display: none !important; }
          .cv-page { overflow: hidden !important; }
          .cv-document-wrapper { transform: none !important; padding: 0 !important; box-shadow: none !important; margin: 0 !important; overflow: visible !important; }
          .cv-document { width: 100% !important; min-height: auto !important; box-shadow: none !important; margin: 0 !important; padding: 0 !important; overflow: visible !important; display: block !important; height: auto !important; mask-image: none !important; -webkit-mask-image: none !important; }
          .cv-page-breakable { margin-top: 0 !important; }
          .cv-section-wrapper { break-inside: avoid !important; page-break-inside: avoid !important; display: block !important; width: 100% !important; }
          .cv-section { break-inside: auto !important; page-break-inside: auto !important; display: block !important; width: 100% !important; }
          .cv-item { break-inside: avoid !important; page-break-inside: avoid !important; display: block !important; width: 100% !important; }
          .cv-keep-with-next { break-inside: avoid !important; page-break-inside: avoid !important; break-after: avoid !important; display: block !important; width: 100% !important; }
          .cv-item-avoid { break-inside: avoid !important; page-break-inside: avoid !important; display: block !important; }
          .cv-page-visualizer { display: none !important; }
          .cv-has-selection .cv-section-wrapper { filter: none !important; opacity: 1 !important; }
        }
        @keyframes fadeInUp { from { opacity: 0; transform: translate(-50%, 10px); } to { opacity: 1; transform: translate(-50%, 0); } }
        .animate-fade-in-up { animation: fadeInUp 0.2s ease-out forwards; }
        /* ─── SECTION MOVE ───────────────────────────────────────────
         * Two FLIP keyframes, driven by canvas-move-animation.ts. They run as a
         * CSS *animation* rather than a transition on purpose: a move is a
         * one-shot gesture, and an animation cannot be re-triggered by an
         * unrelated React re-render — which a transform transition can be, and
         * was, because the shell re-renders from the pagination pass and the fit
         * report while the move is still settling.
         *
         * --mv-y is the distance the element has to travel to appear where it was
         * before the reorder. --mv-s exists only on the page: the wrapper already
         * carries the zoom scale inline, and an animation overrides inline
         * styles, so the keyframes have to rebuild it or the sheet would flash at
         * 100% for the length of the move.
         *
         * No fill mode: when the animation ends the element falls back to its own
         * styles, which is the settled layout. The "to" frames therefore have to
         * match what the element looks like at rest, or the end of the move pops.
         * (No backticks in this comment — it lives inside a template literal.) */
        @keyframes cv-move-page {
          from { transform: translateY(var(--mv-y, 0px)) scale(var(--mv-s, 1)); }
          to   { transform: translateY(0px) scale(var(--mv-s, 1)); }
        }
        @keyframes cv-move-section {
          from { transform: translateY(var(--mv-y, 0px)); }
          to   { transform: translateY(0px); }
        }
        @media print {
          /* Never let a move that was still in flight reach the printer. */
          .cv-section-wrapper, .cv-document-wrapper { animation: none !important; transform: none !important; }
        }
        /* ─── MOTION ───────────────────────────────────────────────────────
         * One curve for every structural change, so adding a section, adding an
         * entry and switching template feel like the same product (the same
         * easing the editor's side panels use). Short on purpose: a CV editor is
         * used dozens of times a minute and anything above ~320ms reads as lag.
         *
         * CSS animations (not JS) because they only have to run ONCE per element
         * and stay on the compositor: a new section or entry is a NEW element, so
         * the animation plays exactly when it appears and never replays on an
         * unrelated re-render. */
        @keyframes snippetEntrance {
          from { opacity: 0; transform: translateY(6px) scale(0.995); }
          to   { opacity: 1; transform: translateY(0) scale(1); }
        }
        @keyframes cvTemplateIn {
          from { opacity: 0; transform: scale(0.994); }
          to   { opacity: 1; transform: scale(1); }
        }
        @keyframes cvEntryIn {
          from { opacity: 0; transform: translateY(4px); }
          to   { opacity: 1; transform: translateY(0); }
        }
        .snippet-anim { 
          animation: snippetEntrance 0.28s cubic-bezier(0.22, 1, 0.36, 1) both; 
          transition: transform 0.4s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.4s cubic-bezier(0.22, 1, 0.36, 1);
        }
        /* Template change: the canvas content remounts (keyed by templateAnimKey),
           so this is the transition between two templates rather than a hard cut. */
        .cv-document-wrapper { animation: cvTemplateIn 0.26s cubic-bezier(0.22, 1, 0.36, 1) both; }
        .cv-page {
          transition: transform 0.4s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.4s cubic-bezier(0.22, 1, 0.36, 1), box-shadow 0.4s cubic-bezier(0.22, 1, 0.36, 1);
        }
        .cv-section, .cv-item {
          transition: transform 0.3s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.3s cubic-bezier(0.22, 1, 0.36, 1);
        }
        /* A freshly-inserted entry (new key ⇒ new node) slides in; existing
           entries are untouched because their animation already finished. */
        .cv-item { animation: cvEntryIn 0.22s cubic-bezier(0.22, 1, 0.36, 1) both; }

        /* Accessibility: honour the OS setting. Reduces to a cross-fade at worst,
           and removes every transform so nothing moves. */
        @media (prefers-reduced-motion: reduce) {
          .snippet-anim, .cv-document-wrapper, .cv-item {
            animation: none !important;
          }
          .cv-page, .cv-item, .cv-section, .snippet-anim {
            transition: opacity 0.15s linear !important;
          }
        }
      `}} />
      </div>
    </CanvasContext.Provider>
  );
});

CVCanvasEngine.displayName = 'CVCanvasEngine';

export default CVCanvasEngine;
