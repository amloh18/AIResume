import React from 'react';
import { Quote, AlignJustify, Columns, LayoutTemplate, Sidebar, User, Briefcase, GraduationCap, FolderOpen, Award, Trophy, Code2, Globe, Heart, BookOpen, Users, MapPin, Phone, Mail, Linkedin, Link as LinkIcon, Github, Twitter, Facebook, Instagram, Youtube, Dribbble, Twitch, Figma, Gitlab, Plus } from 'lucide-react';
import ListEntry from './components/ListEntry';
import { AvatarEditable } from './components/AvatarEditable';
import { LevelMeter } from './components/LevelMeter';
import { deriveCareerStats, normalizeInterestsList, normalizeLanguages } from '@/lib/utils/cv-snippet-data';
// UNIFIED TYPOGRAPHY SYSTEM
// ==========================================
const TYPOGRAPHY = {
  name: "cv-name font-bold leading-tight tracking-tight text-gray-900",
  nameNarrow: "cv-name-narrow font-bold leading-tight tracking-tight text-gray-900",
  role: "cv-role font-semibold tracking-widest uppercase cv-accent-text",
  contact: "cv-contact font-medium tracking-wide text-gray-600",
  sectionTitle: "cv-heading font-extrabold uppercase tracking-[0.15em] text-gray-900",
  itemTitle: "cv-title font-bold text-gray-900",
  itemSubtitle: "cv-subtitle font-semibold italic text-gray-600",
  date: "cv-date font-bold tracking-widest uppercase cv-accent-text",
  body: "cv-body cv-prose text-gray-800",
};

/* ─── Narrow-zone grid ───────────────────────────────────────────────────────
 * A two-up grid is a good idea on a full-width page and a bad one in a 32%
 * sidebar or a 50/50 column, where each cell ends up ~35mm wide and every card
 * wraps to three lines. These snippets therefore read the zone they are
 * rendered into (`isNarrow` is supplied by CanvasSnippet/StaticLayoutRenderer)
 * and collapse to a single column there, so the SAME snippet renders sensibly in
 * every layout instead of being distorted by one of them. */
const twoColGrid = (isNarrow?: boolean, extra = '') =>
  `grid ${isNarrow ? 'grid-cols-1' : 'grid-cols-2'} cv-gap-sm ${extra}`.trim();

/* ─── Inline "add skill" ──────────────────────────────────────────────────────
 * A skills section is grouped by category, and the thing a user wants to add
 * most often is ONE MORE SKILL under an existing category — not a whole new
 * category. The rail's "+" adds a category (see `addSkillCategory`), so the
 * per-category affordance lives here, next to the skills it appends to, and is
 * absent in read-only renders and in the PDF (`no-print`). */
const InlineAddSkill = ({ onClick, isDark, label = 'Add skill' }: any) => {
  if (!onClick) return null;
  return (
    <button
      type="button"
      data-add-skill
      onClick={(event: React.MouseEvent) => {
        event.preventDefault();
        event.stopPropagation();
        onClick();
      }}
      className={`no-print mt-1 inline-flex items-center gap-1 rounded-full border border-dashed px-2.5 py-[2px] text-[0.78em] font-semibold transition-colors ${isDark ? 'border-slate-600 text-slate-400 hover:border-emerald-400 hover:text-emerald-300' : 'border-gray-300 text-gray-400 hover:border-emerald-500 hover:text-emerald-600'}`}
      title="Add a skill to this category"
    >
      <Plus size={10} /> {label}
    </button>
  );
};

// ==========================================
// ENTRY HEADER — Smart cascade layout
// Title · Subtitle · Date on one row.
// When title fills width → subtitle+date wrap to next line.
// When subtitle also fills width → date wraps again.
// No separator words (at, from, by, |).
// Words only break internally if no whitespace available.
// Two-column split snippets bypass this entirely (date is its own column).
// ==========================================
const ENTRY_HEADER_STYLES = {
  // Outer wrapper: flex-wrap row in wide mode, flex-col in narrow
  row: 'flex flex-wrap items-baseline gap-x-1.5 gap-y-0.5 w-full',
  col: 'flex flex-col gap-0.5 w-full',
  // Title: does not shrink unnecessarily, wraps internally only when exceeding container width.
  // We force direct children inline so the comma flows naturally with the title text.
  titleWrap: 'shrink-0 max-w-full overflow-wrap-anywhere [&>*]:inline',
  // Subtitle: does not shrink, wraps internally only when exceeding container width
  subtitleWrap: 'shrink-0 max-w-full overflow-wrap-anywhere',
  // Date: never shrinks, always pushed to next line if no room (ml-auto in row mode)
  dateWrap: 'shrink-0 ml-auto whitespace-nowrap',
  // In narrow/sidebar mode date is just inline
  dateWrapNarrow: 'shrink-0 whitespace-nowrap',
} as const;

// Inline style for overflow-wrap since Tailwind doesn't have it natively
const OVERFLOW_WRAP_ANYWHERE: React.CSSProperties = { overflowWrap: 'anywhere', wordBreak: 'normal' };

interface EntryHeaderProps {
  isNarrow?: boolean;
  title?: React.ReactNode;
  subtitle?: React.ReactNode;
  date?: React.ReactNode;
  titleClass?: string;
  subtitleClass?: string;
  dateClass?: string;
}

const EntryHeader: React.FC<EntryHeaderProps> = ({
  isNarrow = false,
  title,
  subtitle,
  date,
  titleClass = '',
  subtitleClass = '',
  dateClass = '',
}) => {
  if (isNarrow) {
    // Narrow mode (sidebar/column): always stacked
    return (
      <div className="flex flex-col gap-0.5 w-full">
        {title && <div className={`${ENTRY_HEADER_STYLES.titleWrap} ${titleClass}`} style={OVERFLOW_WRAP_ANYWHERE}>{title}</div>}
        {subtitle && <div className={`${ENTRY_HEADER_STYLES.subtitleWrap} ${subtitleClass}`} style={OVERFLOW_WRAP_ANYWHERE}>{subtitle}</div>}
        {date && <div className={`${ENTRY_HEADER_STYLES.dateWrapNarrow} ${dateClass}`}>{date}</div>}
      </div>
    );
  }

  // Wide mode: all on one flex-wrap row.
  // The CSS flex-wrap handles the cascade automatically:
  //   • Title + subtitle + date all try to fit on one line.
  //   • Title does not grow, keeping subtitle close (separated by a comma).
  //   • When line is full, subtitle+date wrap to next line together.
  //   • If subtitle is also full-width, date wraps alone.
  //   • ml-auto on date pushes it to the right end of whichever line it lands on.
  // Wide mode: all on one flex-wrap row.
  // We merge title and subtitle into a single inline container. This prevents them from being
  // blockified as individual flex items, ensuring they flow and wrap together like a single text line.
  return (
    <div className={ENTRY_HEADER_STYLES.row}>
      {(title || subtitle) && (
        <div className="min-w-0 max-w-full overflow-wrap-anywhere [&_*]:inline" style={OVERFLOW_WRAP_ANYWHERE}>
          {title && <span className={titleClass}>{title}</span>}
          {title && subtitle && <span className="opacity-70 font-normal mr-1.5">,</span>}
          {subtitle && <span className={subtitleClass}>{subtitle}</span>}
        </div>
      )}
      {date && (
        <div className={`${ENTRY_HEADER_STYLES.dateWrap} ${dateClass}`}>
          {date}
        </div>
      )}
    </div>
  );
};

// ==========================================
// TITLE STYLES REGISTRY
// ==========================================
export const getNetworkIcon = (network: string) => {
  const n = (network || '').toLowerCase();
  if (n.includes('linkedin')) return Linkedin;
  if (n.includes('github')) return Github;
  if (n.includes('twitter')) return Twitter;
  if (n.includes('facebook')) return Facebook;
  if (n.includes('instagram')) return Instagram;
  if (n.includes('youtube')) return Youtube;
  if (n.includes('dribbble')) return Dribbble;
  if (n.includes('twitch')) return Twitch;
  if (n.includes('figma')) return Figma;
  if (n.includes('gitlab')) return Gitlab;
  return LinkIcon;
};

export const ContactLinks = ({ data, Editable, isNarrow, showIcons, design, align = 'justify-center', readOnly }: any) => {
  const links: React.ReactNode[] = [];
  const headerLinks = design?.headerLinks || {};
  const isVisible = (key: string) => headerLinks[key] !== false;
  
  const seenValues = new Set<string>();

  const hasValue = (val: any): boolean => {
    if (!val) return false;
    if (typeof val === 'string') {
      return val.trim() !== '';
    }
    if (typeof val === 'object') {
      return Object.values(val).some(v => typeof v === 'string' && v.trim() !== '');
    }
    return false;
  };

  const addLink = (key: string, value: any, node: React.ReactNode, alwaysFilterIfEmpty = false) => {
    if (!isVisible(key)) return;
    
    const isEmpty = !hasValue(value);
    if (isEmpty && (readOnly || alwaysFilterIfEmpty)) {
      return;
    }

    if (value && typeof value === 'string') {
      const normalized = value.toLowerCase().replace(/^(https?:\/\/)?(www\.)?/, '').replace(/\/$/, '').trim();
      if (seenValues.has(normalized)) return;
      seenValues.add(normalized);
    }
    links.push(node);
  };
  
  addLink('location', data?.basics?.location, <span className={`flex items-center gap-1.5 ${align}`} key="loc">{showIcons && <MapPin size={13} /> }<Editable path="basics.location" nowrap /></span>);
  addLink('phone', data?.basics?.phone, <span className={`flex items-center gap-1.5 ${align}`} key="phone">{showIcons && <Phone size={13} /> }<Editable path="basics.phone" nowrap /></span>);
  addLink('email', data?.basics?.email, <span className={`flex items-center gap-1.5 ${align}`} key="email">{showIcons && <Mail size={13} /> }<Editable path="basics.email" breakAll /></span>);
  
  // Legacy root fields
  if (data?.basics?.linkedin || !readOnly) {
    addLink('linkedin', data?.basics?.linkedin, <span className={`flex items-center gap-1.5 ${align}`} key="li">{showIcons && <Linkedin size={13} /> }<Editable path="basics.linkedin" breakAll /></span>);
  }
  if (data?.basics?.website || !readOnly) {
    addLink('website', data?.basics?.website, <span className={`flex items-center gap-1.5 ${align}`} key="web">{showIcons && <LinkIcon size={13} /> }<Editable path="basics.website" breakAll /></span>);
  }
  
  // Profiles array
  if (data?.basics?.profiles && Array.isArray(data.basics.profiles)) {
    data.basics.profiles.forEach((profile: any, index: number) => {
      const net = profile.network?.toLowerCase() || `link-${index}`;
      const Icon = getNetworkIcon(net);
      addLink(net, profile.url, <span className={`flex items-center gap-1.5 ${align}`} key={`prof-${index}`}>{showIcons && <Icon size={13} /> }<Editable path={`basics.profiles.${index}.url`} breakAll /></span>, true);
    });
  }

  return (
    <>
      {links.map((link, i) => (
        <React.Fragment key={i}>
          {link}
          {!isNarrow && i < links.length - 1 && <span>&bull;</span>}
        </React.Fragment>
      ))}
    </>
  );
};

const LEGACY_SKILL_GROUP_LABELS: Record<string, string> = {
  languages: 'Core Languages',
  frameworks: 'Frameworks',
  tools: 'Tools & Tech',
  databases: 'Databases',
  soft: 'Soft Skills',
};

const splitSkillsText = (value: any): string[] => {
  if (Array.isArray(value)) {
    return value
      .map((item: any) => {
        if (typeof item === 'string') return item.trim();
        if (item && typeof item === 'object') return (item.name || item.skill || item.label || '').trim();
        return '';
      })
      .filter(Boolean);
  }

  if (typeof value !== 'string') {
    return [];
  }

  return value
    .split(/[,\n]/)
    .map((item) => item.trim())
    .filter(Boolean);
};

const clampSkillRating = (value: any, fallback = 4) => {
  const numeric = Number(value);
  if (!Number.isFinite(numeric)) return fallback;
  return Math.min(5, Math.max(1, Math.round(numeric)));
};

const normalizeSkillGroups = (rawSkills: any) => {
  if (Array.isArray(rawSkills)) {
    return rawSkills
      .map((group: any, index: number) => {
        if (typeof group === 'string') {
          const skills = splitSkillsText(group);
          return {
            key: `skills-group-${index}`,
            category: 'Skills',
            skillsText: group,
            skills,
            rating: undefined,
            levels: undefined,
            groupIndex: index,
            pathCategory: `skills.${index}.category`,
            pathSkills: `skills.${index}.skillsText`,
          };
        }

        const skillsText = typeof group?.skillsText === 'string'
          ? group.skillsText
          : splitSkillsText(group?.skills || group?.keywords || []).join(', ');

        const skills = splitSkillsText(skillsText);
        return {
          /* Stable React key.
           *
           * The skills renderers used to key each group by `${category}-${index}`.
           * The category is itself an Editable field, so the key changed on every
           * keystroke and React unmounted the group — taking the contentEditable
           * with it. That is the "skills lose focus after one character" bug: the
           * caret was in a node that no longer existed. The group's id (or, when
           * the record predates ids, its index) never changes while typing. */
          key: group?.id ? `skills-group-${group.id}` : `skills-group-${index}`,
          category: group?.category || group?.name || `Skills ${index + 1}`,
          skillsText,
          skills,
          rating: typeof group?.rating === 'number' ? group.rating : undefined,
          levels: Array.isArray(group?.levels) ? group.levels : undefined,
          groupIndex: index,
          pathCategory: `skills.${index}.category`,
          pathSkills: `skills.${index}.skillsText`,
        };
      })
      .filter((group) => group.category || group.skills.length > 0 || group.skillsText);
  }

  if (rawSkills && typeof rawSkills === 'object') {
    return Object.entries(rawSkills)
      .filter(([, value]) => typeof value === 'string' && value.trim())
      .map(([key, value], index) => ({
        key: `skills-group-${index}`,
        category: LEGACY_SKILL_GROUP_LABELS[key] || key,
        skillsText: value as string,
        skills: splitSkillsText(value),
        rating: undefined,
        levels: undefined as number[] | undefined,
        groupIndex: index,
        pathCategory: null,
        pathSkills: `skills.${key}`,
      }));
  }

  if (typeof rawSkills === 'string' && rawSkills.trim()) {
    return [{
      key: 'skills-group-0',
      category: 'Skills',
      skillsText: rawSkills,
      skills: splitSkillsText(rawSkills),
      rating: undefined,
      levels: undefined as number[] | undefined,
      groupIndex: 0,
      pathCategory: null,
      pathSkills: 'skills',
    }];
  }

  return [];
};

const flattenSkillItems = (rawSkills: any) => (
  normalizeSkillGroups(rawSkills).flatMap((group) =>
    group.skills.map((label, index) => ({
      label,
      category: group.category,
      rating: clampSkillRating(group.levels?.[index] ?? group.rating, 3),
      pathSkills: group.pathSkills,
      pathLevel: `skills.${group.groupIndex ?? 0}.levels.${index}`,
      skillIndex: index
    }))
  )
);

const SECTION_ICONS: any = {
  summary: User,
  experience: Briefcase,
  education: GraduationCap,
  projects: FolderOpen,
  certifications: Award,
  awards: Trophy,
  skills: Code2,
  languages: Globe,
  interests: Heart,
  publications: BookOpen,
  volunteer: Users,
  references: Users,
  contact: Phone,
};

/* ─── SECTION TITLES ─────────────────────────────────────────────────────────
 * Every style carries `cv-section-title` on the element that owns the title's
 * bottom gap. The two stylesheets (canvas + snapshot) then drive BOTH of the
 * title's visual relationships from tokens:
 *   • its gap to the first entry follows --cv-item-gap, so the Design panel's
 *     Item gap control opens the title → entry space too, instead of the title
 *     hugging the first entry while only the entries drifted apart;
 *   • its icon is sized in font-relative units, i.e. to the title's own type
 *     size, rather than the fixed 14-16px that read as slightly larger than the
 *     title itself.
 * The Tailwind mb-* and size-* utilities below stay as the no-token fallback. */
const TITLE_TOKEN_CLASS = 'cv-section-title';

export const TITLE_STYLES: Record<string, React.FC<{ children: React.ReactNode; isDark: boolean; showIcons?: boolean; titleKey?: string }>> = {
  'standard': ({ children, isDark, showIcons, titleKey }) => {
    const Icon = showIcons && titleKey && SECTION_ICONS[titleKey] ? SECTION_ICONS[titleKey] : null;
    return <h3 className={`${TYPOGRAPHY.sectionTitle} ${TITLE_TOKEN_CLASS} mb-1.5 border-b-[1.5px] pb-1.5 cv-keep-with-next ${isDark ? 'text-white border-slate-700' : 'cv-accent-border text-gray-900'} flex items-center gap-2`}>{Icon && <Icon size={16} className="cv-accent-text" />}{children}</h3>;
  },
  'minimal': ({ children, isDark, showIcons, titleKey }) => {
    const Icon = showIcons && titleKey && SECTION_ICONS[titleKey] ? SECTION_ICONS[titleKey] : null;
    return <h3 className={`${TYPOGRAPHY.sectionTitle} ${TITLE_TOKEN_CLASS} mb-1.5 cv-keep-with-next ${isDark ? 'text-white' : 'cv-accent-text'} flex items-center gap-2`}>{Icon && <Icon size={16} />}{children}</h3>;
  },
  'accent': ({ children, isDark, showIcons, titleKey }) => {
    const Icon = showIcons && titleKey && SECTION_ICONS[titleKey] ? SECTION_ICONS[titleKey] : null;
    return <h3 className={`${TYPOGRAPHY.sectionTitle} ${TITLE_TOKEN_CLASS} mb-1.5 border-b-[1.5px] pb-1.5 cv-keep-with-next ${isDark ? 'text-white border-slate-700' : 'text-gray-900 border-gray-900'} flex items-center gap-2`}>{Icon && <Icon size={16} className="cv-accent-text" />}{children}</h3>;
  },
  'boxed': ({ children, isDark, showIcons, titleKey }) => {
    const Icon = showIcons && titleKey && SECTION_ICONS[titleKey] ? SECTION_ICONS[titleKey] : null;
    return <div className={`inline-flex items-center gap-2 border px-2 py-1 ${TITLE_TOKEN_CLASS} mb-1.5 ${TYPOGRAPHY.date} cv-keep-with-next ${isDark ? 'border-slate-500 text-slate-200' : 'border-gray-800 text-gray-800'}`}>{Icon && <Icon size={14} />}{children}</div>;
  },
  'sidebar-default': ({ children, isDark, showIcons, titleKey }) => {
    const Icon = showIcons && titleKey && SECTION_ICONS[titleKey] ? SECTION_ICONS[titleKey] : null;
    return <h3 className={`${TYPOGRAPHY.sectionTitle} ${TITLE_TOKEN_CLASS} mb-1 border-b pb-1 cv-keep-with-next ${isDark ? 'text-slate-300 border-slate-600' : 'text-gray-800 border-gray-300'} flex items-center gap-2`}>{Icon && <Icon size={14} />}{children}</h3>;
  },
  'designer': ({ children, isDark, showIcons, titleKey }) => {
    const Icon = showIcons && titleKey && SECTION_ICONS[titleKey] ? SECTION_ICONS[titleKey] : null;
    return <h3 className={`${TYPOGRAPHY.sectionTitle} ${TITLE_TOKEN_CLASS} mb-2 cv-keep-with-next ${isDark ? 'text-white' : 'text-gray-800'} flex items-center gap-2`}>{Icon && <Icon size={16} className="cv-accent-text" />}{children}</h3>;
  },
  'lines': ({ children, isDark, showIcons, titleKey }) => {
    const Icon = showIcons && titleKey && SECTION_ICONS[titleKey] ? SECTION_ICONS[titleKey] : null;
    return <div className={`flex items-center gap-4 ${TITLE_TOKEN_CLASS} mb-2 cv-keep-with-next`}><div className={`h-px flex-1 ${isDark ? 'bg-slate-700' : 'bg-gray-300'}`}></div><h3 className={`${TYPOGRAPHY.sectionTitle} mb-0 ${isDark ? 'text-white' : 'text-gray-900'} flex items-center gap-2`}>{Icon && <Icon size={16} className="cv-accent-text" />}{children}</h3><div className={`h-px flex-1 ${isDark ? 'bg-slate-700' : 'bg-gray-300'}`}></div></div>;
  },
};

// ==========================================
// 70+ PREMIUM SNIPPET REGISTRY
// ==========================================
export const SNIPPETS: Record<string, { id: string; name: string; category: string; render: (props: any) => React.ReactNode }> = {
  // === HEADERS (7) ===
  'header-minimal': { id: 'header-minimal', name: 'Minimal Center', category: 'Header', render: ({ data, Editable, zoneId, isDark, showIcons, design, layoutZones, Title, readOnly }: any) => {
    const isNarrow = ['sidebar', 'left', 'right'].includes(zoneId);
    const hasSidebarContact = design.splitContactInSidebar !== false && layoutZones && Object.values(layoutZones).flat().some((block: any) => block?.type === 'sidebar-contact');
    const align = design.headerAlign || (isNarrow ? 'left' : 'center');
    const alignClass = align === 'center' ? 'items-center text-center w-full' : (align === 'right' ? 'items-end text-right w-full' : 'items-start text-left w-full');
    const justifyClass = align === 'center' ? 'justify-center' : (align === 'right' ? 'justify-end' : 'justify-start');

    return (
      <div className={`flex flex-col snippet-anim w-full cv-keep-with-next gap-3 pb-2 ${isNarrow ? alignClass : 'items-center'} ${isDark ? 'text-gray-300' : 'text-gray-600'}`}>
        <Title titleKey="header" overrideClass="hidden" />
        <div className={`min-w-0 w-full flex flex-col ${alignClass}`}>
          <h1 className={`${isNarrow ? TYPOGRAPHY.nameNarrow : TYPOGRAPHY.name} ${isDark ? 'text-white' : 'text-gray-900'} mb-0.5 pr-1`}><Editable path="basics.name" className="break-words" /></h1>
          <h2 className={`${TYPOGRAPHY.role} ${isDark ? 'text-gray-400' : ''} mb-1 pr-1`}><Editable path="basics.title" className="break-words" /></h2>
          {!hasSidebarContact && (
            <div className={`flex ${isNarrow ? 'flex-col gap-0.5' : 'flex-wrap gap-x-3 gap-y-0.5 items-center'} ${alignClass} ${TYPOGRAPHY.contact}`}>
              <ContactLinks data={data} Editable={Editable} isNarrow={isNarrow} showIcons={showIcons} design={design} align={justifyClass} />
            </div>
          )}
        </div>
      </div>
    );
  }},
  'header-split': { id: 'header-split', name: 'Split Modern', category: 'Header', render: ({ data, Editable, zoneId, isDark, showIcons, design, layoutZones, Title, readOnly }: any) => {
    const isNarrow = ['sidebar', 'left', 'right'].includes(zoneId);
    const hasSidebarContact = design.splitContactInSidebar !== false && layoutZones && Object.values(layoutZones).flat().some((block: any) => block?.type === 'sidebar-contact');
    const align = design.headerAlign || 'left';
    const alignClass = align === 'center' ? 'items-center text-center w-full' : (align === 'right' ? 'items-end text-right w-full' : 'items-start text-left w-full');
    const justifyClass = align === 'center' ? 'justify-center' : (align === 'right' ? 'justify-end' : 'justify-start');

    return (
      <div className={`flex ${isNarrow ? `flex-col gap-4 ${alignClass}` : 'justify-between items-center'} pb-5 border-b-[1.5px] ${isDark ? 'border-slate-600' : 'border-slate-200'} snippet-anim w-full cv-keep-with-next`}>
        <Title titleKey="header" overrideClass="hidden" />
        <div className={`flex ${isNarrow ? `flex-col ${alignClass}` : 'items-center'} gap-4 min-w-0 flex-1`}>
          {data?.basics?.showAvatar && <AvatarEditable data={data} sizeClass={isNarrow ? 'w-24 h-24' : 'w-16 h-16'} shapeClass="rounded-full shadow-md" readOnly={readOnly} />}
          <div className={`min-w-0 flex flex-col ${alignClass}`}>
            <h1 className={`${isNarrow ? 'text-2xl' : 'text-3xl'} font-bold tracking-tight ${isDark ? 'text-white' : 'text-slate-800'} mb-1.5 pr-1`}><Editable path="basics.name" className="break-words" /></h1>
            <h2 className={`text-xs font-semibold tracking-widest uppercase ${isDark ? 'text-emerald-400' : 'text-emerald-600'} pr-1`}><Editable path="basics.title" className="break-words" /></h2>
          </div>
        </div>
        {!hasSidebarContact && (
          <div className={`${isNarrow ? `text-left w-full mt-2 flex-col ${alignClass}` : 'text-right flex-row justify-end flex-wrap gap-x-4 gap-y-1.5 items-center'} ${TYPOGRAPHY.contact} flex ${isDark ? 'text-slate-300' : 'text-slate-600'} shrink-0 max-w-[50%] min-w-0`}>
            <ContactLinks data={data} Editable={Editable} isNarrow={isNarrow} showIcons={showIcons} design={design} align={justifyClass} />
          </div>
        )}
      </div>
    );
  }},
  'header-avatar': { id: 'header-avatar', name: 'Avatar Left Bold', category: 'Header', render: ({ data, Editable, zoneId, isDark, showIcons, design, layoutZones, Title, readOnly }: any) => {
    const isNarrow = ['sidebar', 'left', 'right'].includes(zoneId);
    const hasSidebarContact = design.splitContactInSidebar !== false && layoutZones && Object.values(layoutZones).flat().some((block: any) => block?.type === 'sidebar-contact');
    const align = design.headerAlign || 'left';
    const alignClass = align === 'center' ? 'items-center text-center w-full' : (align === 'right' ? 'items-end text-right w-full' : 'items-start text-left w-full');
    const justifyClass = align === 'center' ? 'justify-center' : (align === 'right' ? 'justify-end' : 'justify-start');

    return (
      <div className={`flex ${isNarrow ? `flex-col ${alignClass}` : 'items-center'} gap-5 pb-5 snippet-anim w-full cv-keep-with-next`}>
        <Title titleKey="header" overrideClass="hidden" />
        {data?.basics?.showAvatar && <AvatarEditable data={data} sizeClass={isNarrow ? 'w-28 h-28' : 'w-24 h-24'} shapeClass="rounded-full shadow-lg" borderClass={isDark ? 'border-2 border-slate-700' : 'border-4 border-white'} readOnly={readOnly} />}
        <div className={`min-w-0 w-full flex flex-col ${alignClass}`}>
          <h1 className={`${isNarrow ? TYPOGRAPHY.nameNarrow : TYPOGRAPHY.name} ${isDark ? 'text-white' : 'text-gray-900'} mb-1.5 pr-1`}><Editable path="basics.name" className="break-words" /></h1>
          <h2 className={`${TYPOGRAPHY.role} mb-3 pr-1`}><Editable path="basics.title" className="break-words" /></h2>
          {!hasSidebarContact && (
            <div className={`flex ${isNarrow ? `flex-col gap-1.5 ${alignClass}` : `flex-wrap gap-x-4 gap-y-1.5 items-center ${justifyClass}`} ${TYPOGRAPHY.contact} ${isDark ? 'text-gray-300' : 'text-gray-500'}`}>
              <ContactLinks data={data} Editable={Editable} isNarrow={isNarrow} showIcons={showIcons} design={design} align={justifyClass} />
            </div>
          )}
        </div>
      </div>
    );
  }},
  'header-boxed': { id: 'header-boxed', name: 'Elegant Box', category: 'Header', render: ({ data, Editable, zoneId, isDark, showIcons, design, layoutZones, Title, readOnly }: any) => {
    const isNarrow = ['sidebar', 'left', 'right'].includes(zoneId);
    const hasSidebarContact = design.splitContactInSidebar !== false && layoutZones && Object.values(layoutZones).flat().some((block: any) => block?.type === 'sidebar-contact');
    const align = design.headerAlign || (isNarrow ? 'left' : 'center');
    const alignClass = align === 'center' ? 'items-center text-center w-full' : (align === 'right' ? 'items-end text-right w-full' : 'items-start text-left w-full');
    const justifyClass = align === 'center' ? 'justify-center' : (align === 'right' ? 'justify-end' : 'justify-start');

    return (
      <div className={`flex ${isNarrow ? `flex-col ${alignClass}` : 'items-center text-left'} gap-5 pb-5 snippet-anim w-full cv-keep-with-next`}>
        <Title titleKey="header" overrideClass="hidden" />
        {data?.basics?.showAvatar && <AvatarEditable data={data} sizeClass={isNarrow ? 'w-28 h-28 mb-4' : 'w-24 h-24'} shapeClass="rounded-full shadow-xl" borderClass={isDark ? 'border-2 border-slate-700' : 'border-[4px] border-white'} readOnly={readOnly} />}
        <div className={`min-w-0 w-full flex flex-col ${alignClass}`}>
          <div className={`inline-block border-[2px] px-6 py-1.5 mb-4 tracking-[0.25em] uppercase ${isDark ? 'border-white text-white' : 'border-gray-900 text-gray-900'}`}>
            <h1 className={`${isNarrow ? 'text-xl' : 'text-2xl'} font-bold leading-none pr-1`}><Editable path="basics.name" className="break-words" /></h1>
          </div>
          <h2 className={`${TYPOGRAPHY.role} mb-5 ${isDark ? 'text-gray-400' : ''} pr-1`}><Editable path="basics.title" className="break-words" /></h2>
          {!hasSidebarContact && (
            <div className={`flex ${isNarrow ? `flex-col gap-1.5 ${alignClass}` : `flex-wrap gap-x-4 gap-y-1.5 ${justifyClass}`} ${TYPOGRAPHY.contact}`}>
              <ContactLinks data={data} Editable={Editable} isNarrow={isNarrow} showIcons={showIcons} design={design} align={justifyClass} />
            </div>
          )}
        </div>
      </div>
    );
  }},
  'header-executive': { id: 'header-executive', name: 'Executive Stacked', category: 'Header', render: ({ data, Editable, zoneId, isDark, showIcons, design, layoutZones, Title, readOnly }: any) => {
    const isNarrow = ['sidebar', 'left', 'right'].includes(zoneId);
    const hasSidebarContact = design.splitContactInSidebar !== false && layoutZones && Object.values(layoutZones).flat().some((block: any) => block?.type === 'sidebar-contact');
    const align = design.headerAlign || 'left';
    const alignClass = align === 'center' ? 'items-center text-center w-full' : (align === 'right' ? 'items-end text-right w-full' : 'items-start text-left w-full');
    const justifyClass = align === 'center' ? 'justify-center' : (align === 'right' ? 'justify-end' : 'justify-start');

    return (
      <div className={`flex ${isNarrow ? `flex-col ${alignClass}` : 'items-center text-left'} gap-5 pb-4 border-b-[1.5px] ${isDark ? 'border-slate-700' : 'border-gray-900'} snippet-anim w-full cv-keep-with-next`}>
        <Title titleKey="header" overrideClass="hidden" />
        {data?.basics?.showAvatar && <AvatarEditable data={data} sizeClass={isNarrow ? 'w-24 h-24 mb-3' : 'w-20 h-24'} shapeClass="rounded shadow-md" borderClass={isDark ? 'border border-slate-600' : ''} readOnly={readOnly} />}
        <div className={`min-w-0 w-full flex flex-col ${alignClass}`}>
          <h1 className={`${isNarrow ? 'text-2xl' : 'text-3xl uppercase'} font-extrabold tracking-widest mb-2 ${isDark ? 'text-white' : 'text-gray-900'} pr-1`}><Editable path="basics.name" className="break-words" /></h1>
          {!hasSidebarContact && (
            <div className={`flex ${isNarrow ? `flex-col gap-1.5 ${alignClass}` : `flex-wrap gap-x-4 gap-y-1.5 ${justifyClass}`} ${TYPOGRAPHY.contact} ${isDark ? 'text-gray-300' : 'text-gray-800'}`}>
              <ContactLinks data={data} Editable={Editable} isNarrow={isNarrow} showIcons={showIcons} design={design} align={justifyClass} />
            </div>
          )}
        </div>
      </div>
    );
  }},
  'header-accent': { id: 'header-accent', name: 'Accent Side Bar', category: 'Header', render: ({ data, Editable, zoneId, isDark, Title, showIcons, design, layoutZones, readOnly }: any) => {
    const isNarrow = ['sidebar', 'left', 'right'].includes(zoneId);
    const hasSidebarContact = design.splitContactInSidebar !== false && layoutZones && Object.values(layoutZones).flat().some((block: any) => block?.type === 'sidebar-contact');
    const align = design.headerAlign || 'left';
    const alignClass = align === 'center' ? 'items-center text-center w-full' : (align === 'right' ? 'items-end text-right w-full' : 'items-start text-left w-full');
    const justifyClass = align === 'center' ? 'justify-center' : (align === 'right' ? 'justify-end' : 'justify-start');

    return (
      <div className="snippet-anim w-full cv-keep-with-next">
        <Title titleKey="header" overrideClass="hidden" />
        <div className={`flex ${isNarrow ? `flex-col gap-6 ${alignClass}` : 'justify-between items-center gap-6'}`}>
          <div className={`min-w-0 flex ${isNarrow ? `flex-col ${alignClass} w-full` : 'items-center flex-1 gap-4'}`}>
            {data?.basics?.showAvatar && <AvatarEditable data={data} sizeClass={isNarrow ? 'w-24 h-24 mb-4' : 'w-16 h-16'} shapeClass="rounded-full shadow-md" readOnly={readOnly} />}
            <div className={`min-w-0 flex flex-col ${alignClass}`}>
              <h1 className={`${isNarrow ? 'text-3xl' : 'text-4xl'} font-light tracking-widest uppercase mb-2 ${isDark ? 'text-white' : 'text-gray-800'} pr-1`}><Editable path="basics.name" className="break-words" /></h1>
              <h2 className={`${TYPOGRAPHY.role} tracking-[0.25em] pr-1`}><Editable path="basics.title" className="break-words" /></h2>
            </div>
          </div>
          {!hasSidebarContact && (
            <div className={`flex items-stretch gap-3 ${isNarrow ? `w-full ${justifyClass} text-center` : 'text-right'} shrink-0 max-w-[45%]`}>
              <div className="w-1.5 cv-accent-bg shrink-0 rounded-full"></div>
              <div className={`${TYPOGRAPHY.contact} flex flex-col justify-center gap-1 ${isDark ? 'text-gray-300' : 'text-gray-700'} min-w-0`}>
                <ContactLinks data={data} Editable={Editable} isNarrow={true} showIcons={showIcons} design={design} align={justifyClass} />
              </div>
            </div>
          )}
        </div>
      </div>
    );
  }},
  'header-creative': { id: 'header-creative', name: 'Creative Block', category: 'Header', render: ({ data, Editable, zoneId, isDark, showIcons, design, layoutZones, Title, readOnly }: any) => {
    const isNarrow = ['sidebar', 'left', 'right'].includes(zoneId);
    const hasSidebarContact = design.splitContactInSidebar !== false && layoutZones && Object.values(layoutZones).flat().some((block: any) => block?.type === 'sidebar-contact');
    const align = design.headerAlign || 'left';
    const alignClass = align === 'center' ? 'items-center text-center w-full' : (align === 'right' ? 'items-end text-right w-full' : 'items-start text-left w-full');
    const justifyClass = align === 'center' ? 'justify-center' : (align === 'right' ? 'justify-end' : 'justify-start');

    return (
      <div className={`flex ${isNarrow ? `flex-col ${alignClass} p-4 py-6` : 'items-center text-left p-6'} gap-6 rounded-xl snippet-anim cv-keep-with-next cv-accent-bg text-white shadow-lg`}>
        <Title titleKey="header" overrideClass="hidden" />
        {data?.basics?.showAvatar && <AvatarEditable data={data} sizeClass={isNarrow ? 'w-24 h-24 mb-2' : 'w-24 h-24'} shapeClass="rounded-full shadow-2xl" borderClass="border-4 border-white/20" readOnly={readOnly} />}
        <div className={`min-w-0 flex-1 flex flex-col ${alignClass}`}>
          <h1 className={`${isNarrow ? 'text-xl' : 'text-4xl'} font-black tracking-tight mb-1 pr-1`}><Editable path="basics.name" className="break-words" /></h1>
          <h2 className={`${isNarrow ? 'text-[10px] tracking-wider' : 'text-sm tracking-widest'} font-semibold uppercase opacity-90 mb-4 pr-1`}><Editable path="basics.title" className="break-words" /></h2>
          {!hasSidebarContact && (
            <div className={`flex ${isNarrow ? `flex-col gap-1.5 ${alignClass}` : `flex-wrap gap-x-4 gap-y-1.5 ${justifyClass}`} text-xs font-medium opacity-90`}>
              <ContactLinks data={data} Editable={Editable} isNarrow={isNarrow} showIcons={showIcons} design={design} align={justifyClass} />
            </div>
          )}
        </div>
      </div>
    );
  }},

  // === SUMMARIES (6) ===
  'summary-clean': { id: 'summary-clean', name: 'Clean Paragraph', category: 'Summary', render: ({ data, Editable, isDark, Title }: any) => (
    <div className="snippet-anim cv-section"><Title titleKey="summary" /><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><Editable path="basics.summary" multiline /></div></div>
  )},
  'summary-highlight': { id: 'summary-highlight', name: 'Left Accent Highlight', category: 'Summary', render: ({ data, Editable, isDark, Title }: any) => (
    <div className="snippet-anim cv-section"><Title titleKey="summary" /><div className="p-4 border-l-[4px] rounded-r-lg cv-accent-border cv-keep-with-next shadow-sm bg-gray-500/5"><div className={`${TYPOGRAPHY.body} italic opacity-90`}><Editable path="basics.summary" multiline /></div></div></div>
  )},
  'summary-quote': { id: 'summary-quote', name: 'Quotation Mark', category: 'Summary', render: ({ data, Editable, isDark, Title }: any) => (
    <div className="snippet-anim flex gap-4 items-start cv-section"><div className={`shrink-0 pt-1 cv-accent-text opacity-50`}><Quote size={28} fill="currentColor"/></div><div className="flex-1"><Title titleKey="summary" /><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><Editable path="basics.summary" multiline /></div></div></div>
  )},
  'summary-centered': { id: 'summary-centered', name: 'Centered Block', category: 'Summary', render: ({ data, Editable, isDark, Title }: any) => (
    <div className="snippet-anim text-center cv-section"><Title titleKey="summary" overrideClass={`${TYPOGRAPHY.sectionTitle} text-center mb-3 ${isDark ? 'text-white' : 'text-gray-900'}`} /><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'} mx-auto`}><Editable path="basics.summary" multiline /></div></div>
  )},
  'summary-boxed': { id: 'summary-boxed', name: 'Border Box', category: 'Summary', render: ({ data, Editable, isDark, Title }: any) => (
    <div className={`snippet-anim border p-5 rounded-xl shadow-sm cv-section cv-keep-with-next ${isDark ? 'border-slate-700 bg-slate-900/50' : 'border-gray-200 bg-white'}`}><Title titleKey="summary" overrideClass={`${TYPOGRAPHY.sectionTitle} mb-3 ${isDark ? 'text-white' : 'text-gray-900'}`} /><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><Editable path="basics.summary" multiline /></div></div>
  )},
  'summary-bold': { id: 'summary-bold', name: 'Bold Intro', category: 'Summary', render: ({ data, Editable, isDark, Title }: any) => (
    <div className="snippet-anim cv-section"><Title titleKey="summary" /><div className={`${TYPOGRAPHY.body} font-medium text-[1.1em] leading-[1.8] ${isDark ? 'text-gray-200' : 'text-gray-800'}`}><Editable path="basics.summary" multiline /></div></div>
  )},

  // === EXPERIENCE (6) ===
  'experience-standard': { id: 'experience-standard', name: 'Standard Flow', category: 'Experience', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const isNarrow = ['sidebar', 'left', 'right'].includes(zoneId);
    const expData = Array.isArray(data?.experience) ? data.experience : [];
    if (expData.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="experience" /><div className="flex flex-col cv-gap-md">{expData.map((exp: any, idx: number) => (<ListEntry key={exp.id} collection="experience" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="cv-keep-with-next mb-1"><EntryHeader isNarrow={isNarrow} title={<h4 className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`experience.${idx}.role`} /></h4>} subtitle={<div className={`${TYPOGRAPHY.itemSubtitle} ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`experience.${idx}.company`} /></div>} date={<span className={`${TYPOGRAPHY.date} ${isDark ? '' : 'text-gray-500'}`}><Editable path={`experience.${idx}.startDate`} nowrap isDate={true} />{exp.startDate && exp.endDate ? " - " : null}<Editable path={`experience.${idx}.endDate`} nowrap isDate={true} /></span>} /></div><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><Editable path={`experience.${idx}.description`} multiline html /></div></ListEntry>))}</div></div>);
  }},
  'experience-split': { id: 'experience-split', name: 'Split Columns', category: 'Experience', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const isNarrow = ['sidebar', 'left', 'right'].includes(zoneId);
    const expData = data?.experience || [];
    if (expData.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="experience" /><div className="flex flex-col cv-gap-lg">{expData.map((exp: any, idx: number) => (<ListEntry key={exp.id} collection="experience" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className={`flex ${isNarrow ? 'flex-col gap-1.5' : 'gap-5'}`}><div className={`${isNarrow ? 'w-full' : 'w-[25%]'} shrink-0 cv-keep-with-next`}><div className={`${TYPOGRAPHY.date} break-words`}><Editable path={`experience.${idx}.startDate`} isDate={true} />{exp.startDate && exp.endDate ? " - " : null}<Editable path={`experience.${idx}.endDate`} isDate={true} /></div></div><div className={`${isNarrow ? 'w-full' : 'w-[75%]'} min-w-0`}><div className="cv-keep-with-next"><h4 className={`${TYPOGRAPHY.itemTitle} inline break-words ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`experience.${idx}.company`} /></h4>{exp.company && exp.role ? <span className="opacity-70 font-normal mr-1.5">,</span> : null}<span className={`${TYPOGRAPHY.itemSubtitle} inline ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`experience.${idx}.role`} /></span></div><div className={`${TYPOGRAPHY.body} mt-2 ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><Editable path={`experience.${idx}.description`} multiline html /></div></div></div></ListEntry>))}</div></div>);
  }},
  'experience-harvard': { id: 'experience-harvard', name: 'Harvard Dense', category: 'Experience', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const isNarrow = ['sidebar', 'left', 'right'].includes(zoneId);
    const expData = data?.experience || [];
    if (expData.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="experience" /><div className="flex flex-col cv-gap-md">{expData.map((exp: any, idx: number) => (<ListEntry key={exp.id} collection="experience" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="cv-keep-with-next mb-1"><EntryHeader isNarrow={isNarrow} title={<h4 className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`experience.${idx}.company`} /></h4>} subtitle={<span className={`${TYPOGRAPHY.itemSubtitle} font-semibold italic`}><Editable path={`experience.${idx}.role`} /></span>} date={<span className={`${TYPOGRAPHY.date}`}><Editable path={`experience.${idx}.startDate`} nowrap isDate={true} />{exp.startDate && exp.endDate ? " - " : null}<Editable path={`experience.${idx}.endDate`} nowrap isDate={true} /></span>} /></div><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-800'}`}><Editable path={`experience.${idx}.description`} multiline html /></div></ListEntry>))}</div></div>);
  }},
  'experience-timeline': { id: 'experience-timeline', name: 'Vertical Timeline', category: 'Experience', render: ({ data, Editable, isDark, Title, moveEntry, deleteEntry }: any) => {
    const expData = data?.experience || [];
    if (expData.length === 0) return null;
    return (
    <div className="snippet-anim cv-section"><Title titleKey="experience" /><div className={`border-l-2 ml-2 flex flex-col cv-gap-lg ${isDark ? 'border-slate-700' : 'border-gray-200'}`}>{expData.map((exp: any, idx: number) => (<ListEntry key={exp.id} collection="experience" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="relative pl-6"><div className={`absolute w-3 h-3 border-[3px] rounded-full -left-[7px] top-1 cv-accent-border ${isDark ? 'bg-slate-900' : 'bg-white'}`}></div><div className="cv-keep-with-next mb-1"><EntryHeader title={<h4 className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`experience.${idx}.role`} /></h4>} subtitle={<div className={`${TYPOGRAPHY.itemSubtitle} ${isDark ? 'text-gray-400' : 'text-gray-500'}`}><Editable path={`experience.${idx}.company`} /></div>} date={<span className={`${TYPOGRAPHY.date} ${isDark ? 'text-gray-400' : 'text-gray-500'}`}><Editable path={`experience.${idx}.startDate`} nowrap isDate={true} />{exp.startDate && exp.endDate ? " - " : null}<Editable path={`experience.${idx}.endDate`} nowrap isDate={true} /></span>} /></div><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><Editable path={`experience.${idx}.description`} multiline html /></div></div></ListEntry>))}</div></div>
  )}},
  'experience-compact': { id: 'experience-compact', name: 'Compact Inline', category: 'Experience', render: ({ data, Editable, isDark, Title, moveEntry, deleteEntry }: any) => {
    const expData = data?.experience || [];
    if (expData.length === 0) return null;
    return (
    <div className="snippet-anim cv-section"><Title titleKey="experience" /><div className="flex flex-col cv-gap-md">{expData.map((exp: any, idx: number) => (<ListEntry key={exp.id} collection="experience" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="cv-keep-with-next mb-1"><EntryHeader title={<span className={`${TYPOGRAPHY.itemTitle}`}><Editable path={`experience.${idx}.role`} /></span>} subtitle={<span className={`${TYPOGRAPHY.itemSubtitle}`}><Editable path={`experience.${idx}.company`} /></span>} date={<span className={`${TYPOGRAPHY.date} ${isDark ? 'text-gray-400' : 'text-gray-500'}`}><Editable path={`experience.${idx}.startDate`} nowrap isDate={true} />{exp.startDate && exp.endDate ? " - " : null}<Editable path={`experience.${idx}.endDate`} nowrap isDate={true} /></span>} /></div><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><Editable path={`experience.${idx}.description`} multiline html /></div></ListEntry>))}</div></div>
  )}},
  'experience-accent': { id: 'experience-accent', name: 'Accent Ribbon', category: 'Experience', render: ({ data, Editable, isDark, Title, moveEntry, deleteEntry }: any) => {
    const expData = data?.experience || [];
    if (expData.length === 0) return null;
    return (
    <div className="snippet-anim cv-section"><Title titleKey="experience" /><div className="flex flex-col cv-gap-lg">{expData.map((exp: any, idx: number) => (<ListEntry key={exp.id} collection="experience" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className={`pl-4 border-l-[3px] cv-accent-border`}><div className="cv-keep-with-next mb-1"><h4 className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-100' : 'text-gray-900'} mb-1`}><Editable path={`experience.${idx}.role`} /></h4><EntryHeader subtitle={<span className={`${TYPOGRAPHY.itemSubtitle} ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`experience.${idx}.company`} /></span>} date={<span className={`${TYPOGRAPHY.date} opacity-80`}><Editable path={`experience.${idx}.startDate`} nowrap isDate={true} />{exp.startDate && exp.endDate ? " - " : null}<Editable path={`experience.${idx}.endDate`} nowrap isDate={true} /></span>} /></div><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><Editable path={`experience.${idx}.description`} multiline html /></div></div></ListEntry>))}</div></div>
  )}},

  // === EDUCATION (6) ===
  'education-standard': { id: 'education-standard', name: 'Standard Flow', category: 'Education', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const isNarrow = ['sidebar', 'left', 'right'].includes(zoneId);
    const eduData = Array.isArray(data?.education) ? data.education : [];
    return (<div className="snippet-anim cv-section"><Title titleKey="education" /><div className="flex flex-col cv-gap-md">{eduData.map((edu: any, idx: number) => (<ListEntry key={edu.id} collection="education" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="cv-keep-with-next mb-1"><EntryHeader isNarrow={isNarrow} title={<h4 className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`education.${idx}.degree`} /></h4>} subtitle={<div className={`${TYPOGRAPHY.itemSubtitle} ${isDark ? 'text-gray-400' : 'text-gray-700'}`}><Editable path={`education.${idx}.institution`} /></div>} date={<span className={`${TYPOGRAPHY.date}`}><Editable path={`education.${idx}.startDate`} nowrap isDate={true} />{edu.startDate && edu.endDate ? " - " : null}<Editable path={`education.${idx}.endDate`} nowrap isDate={true} /></span>} /></div><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`education.${idx}.description`} multiline /></div></ListEntry>))}</div></div>);
  }},
  'education-split': { id: 'education-split', name: 'Split Columns', category: 'Education', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const isNarrow = ['sidebar', 'left', 'right'].includes(zoneId);
    const eduData = data?.education || [];
    return (<div className="snippet-anim cv-section"><Title titleKey="education" /><div className="flex flex-col cv-gap-lg">{eduData.map((edu: any, idx: number) => (<ListEntry key={edu.id} collection="education" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className={`flex ${isNarrow ? 'flex-col gap-1.5' : 'gap-5'}`}><div className={`${isNarrow ? 'w-full' : 'w-[25%]'} shrink-0 cv-keep-with-next`}><div className={`${TYPOGRAPHY.date} break-words`}><Editable path={`education.${idx}.startDate`} isDate={true} />{edu.startDate && edu.endDate ? " - " : null}<Editable path={`education.${idx}.endDate`} isDate={true} /></div></div><div className={`${isNarrow ? 'w-full' : 'w-[75%]'} min-w-0`}><div className="cv-keep-with-next"><h4 className={`${TYPOGRAPHY.itemTitle} inline break-words ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`education.${idx}.institution`} /></h4>{edu.institution && edu.degree ? <span className="opacity-70 font-normal mr-1.5">,</span> : null}<span className={`${TYPOGRAPHY.itemSubtitle} inline ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`education.${idx}.degree`} /></span></div><div className={`${TYPOGRAPHY.body} mt-1.5 ${isDark ? 'text-gray-400' : 'text-gray-700'}`}><Editable path={`education.${idx}.description`} multiline /></div></div></div></ListEntry>))}</div></div>);
  }},
  'education-harvard': { id: 'education-harvard', name: 'Harvard Dense', category: 'Education', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const isNarrow = ['sidebar', 'left', 'right'].includes(zoneId);
    return (<div className="snippet-anim cv-section"><Title titleKey="education" /><div className="flex flex-col cv-gap-md">{data.education.map((edu: any, idx: number) => (<ListEntry key={edu.id} collection="education" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="cv-keep-with-next mb-1"><EntryHeader isNarrow={isNarrow} title={<h4 className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`education.${idx}.institution`} /></h4>} subtitle={<span className={`${TYPOGRAPHY.itemSubtitle} font-semibold italic`}><Editable path={`education.${idx}.degree`} /></span>} date={<span className={`${TYPOGRAPHY.date}`}><Editable path={`education.${idx}.startDate`} nowrap isDate={true} />{edu.startDate && edu.endDate ? " - " : null}<Editable path={`education.${idx}.endDate`} nowrap isDate={true} /></span>} /></div><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-400' : 'text-gray-800'}`}><Editable path={`education.${idx}.description`} multiline /></div></ListEntry>))}</div></div>);
  }},
  'education-timeline': { id: 'education-timeline', name: 'Vertical Timeline', category: 'Education', render: ({ data, Editable, isDark, Title, moveEntry, deleteEntry }: any) => {
    const eduData = data?.education || [];
    if (eduData.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="education" /><div className={`border-l-2 ml-2 flex flex-col cv-gap-lg ${isDark ? 'border-slate-700' : 'border-gray-200'}`}>{eduData.map((edu: any, idx: number) => (<ListEntry key={edu.id} collection="education" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="relative pl-6"><div className={`absolute w-3 h-3 border-[3px] rounded-full -left-[7px] top-1 cv-accent-border ${isDark ? 'bg-slate-800' : 'bg-white'}`}></div><div className="cv-keep-with-next mb-1"><EntryHeader title={<h4 className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`education.${idx}.degree`} /></h4>} subtitle={<div className={`${TYPOGRAPHY.itemSubtitle} ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`education.${idx}.institution`} /></div>} date={<span className={`${TYPOGRAPHY.date}`}><Editable path={`education.${idx}.startDate`} nowrap isDate={true} />{edu.startDate && edu.endDate ? " - " : null}<Editable path={`education.${idx}.endDate`} nowrap isDate={true} /></span>} /></div><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`education.${idx}.description`} multiline /></div></div></ListEntry>))}</div></div>);
  }},
  'education-compact': { id: 'education-compact', name: 'Compact Inline', category: 'Education', render: ({ data, Editable, isDark, Title, moveEntry, deleteEntry }: any) => {
    const eduData = data?.education || [];
    if (eduData.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="education" /><div className="flex flex-col cv-gap-md">{eduData.map((edu: any, idx: number) => (<ListEntry key={edu.id} collection="education" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="cv-keep-with-next mb-1"><EntryHeader title={<span className={`${TYPOGRAPHY.itemTitle}`}><Editable path={`education.${idx}.degree`} /></span>} subtitle={<span className={`${TYPOGRAPHY.itemSubtitle}`}><Editable path={`education.${idx}.institution`} /></span>} date={<span className={`${TYPOGRAPHY.date} ${isDark ? 'text-gray-400' : 'text-gray-500'}`}><Editable path={`education.${idx}.startDate`} nowrap isDate={true} />{edu.startDate && edu.endDate ? " - " : null}<Editable path={`education.${idx}.endDate`} nowrap isDate={true} /></span>} /></div><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`education.${idx}.description`} multiline /></div></ListEntry>))}</div></div>);
  }},
  'education-blocks': { id: 'education-blocks', name: 'Shaded Blocks', category: 'Education', render: ({ data, Editable, isDark, Title, moveEntry, deleteEntry }: any) => {
    const eduData = data?.education || [];
    if (eduData.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="education" /><div className="flex flex-col cv-gap-md">{eduData.map((edu: any, idx: number) => (<ListEntry key={edu.id} collection="education" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className={`p-4 rounded-xl ${isDark ? 'bg-slate-800/50' : 'bg-gray-50'} border ${isDark ? 'border-slate-700/50' : 'border-gray-100'}`}><div className="cv-keep-with-next mb-1"><EntryHeader title={<h4 className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`education.${idx}.degree`} /></h4>} subtitle={<div className={`${TYPOGRAPHY.itemSubtitle} ${isDark ? 'text-gray-400' : 'text-gray-700'}`}><Editable path={`education.${idx}.institution`} /></div>} date={<span className={`${TYPOGRAPHY.date}`}><Editable path={`education.${idx}.startDate`} nowrap isDate={true} />{edu.startDate && edu.endDate ? " - " : null}<Editable path={`education.${idx}.endDate`} nowrap isDate={true} /></span>} /></div><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`education.${idx}.description`} multiline /></div></div></ListEntry>))}</div></div>);
  }},

  // === PROJECTS (6) ===
  'projects-standard': { id: 'projects-standard', name: 'Standard Flow', category: 'Projects', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const isNarrow = ['sidebar', 'left', 'right'].includes(zoneId);
    const prjData = Array.isArray(data?.projects) ? data.projects : [];
    if (prjData.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="projects" /><div className="flex flex-col cv-gap-md">{prjData.map((prj: any, idx: number) => (<ListEntry key={prj.id} collection="projects" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="cv-keep-with-next mb-1"><EntryHeader isNarrow={isNarrow} title={<h4 className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`projects.${idx}.name`} /></h4>} subtitle={<div className={`${TYPOGRAPHY.itemSubtitle} ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`projects.${idx}.role`} /></div>} date={<span className={`${TYPOGRAPHY.date} ${isDark ? '' : 'text-gray-500'}`}><Editable path={`projects.${idx}.startDate`} nowrap isDate={true} />{prj.startDate && prj.endDate ? " - " : null}<Editable path={`projects.${idx}.endDate`} nowrap isDate={true} /></span>} /></div><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><Editable path={`projects.${idx}.description`} multiline html /></div></ListEntry>))}</div></div>);
  }},
  'projects-split': { id: 'projects-split', name: 'Split Columns', category: 'Projects', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const isNarrow = ['sidebar', 'left', 'right'].includes(zoneId);
    const prjData = data?.projects || [];
    if (prjData.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="projects" /><div className="flex flex-col cv-gap-lg">{prjData.map((prj: any, idx: number) => (<ListEntry key={prj.id} collection="projects" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className={`flex ${isNarrow ? 'flex-col gap-1.5' : 'gap-5'}`}><div className={`${isNarrow ? 'w-full' : 'w-[25%]'} shrink-0 cv-keep-with-next`}><div className={`${TYPOGRAPHY.date} break-words`}><Editable path={`projects.${idx}.startDate`} isDate={true} />{prj.startDate && prj.endDate ? " - " : null}<Editable path={`projects.${idx}.endDate`} isDate={true} /></div></div><div className={`${isNarrow ? 'w-full' : 'w-[75%]'} min-w-0`}><div className="cv-keep-with-next"><h4 className={`${TYPOGRAPHY.itemTitle} inline break-words ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`projects.${idx}.name`} /></h4>{prj.name && prj.role ? <span className="opacity-70 font-normal mr-1.5">,</span> : null}<span className={`${TYPOGRAPHY.itemSubtitle} inline ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`projects.${idx}.role`} /></span></div><div className={`${TYPOGRAPHY.body} mt-1.5 ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><Editable path={`projects.${idx}.description`} multiline html /></div></div></div></ListEntry>))}</div></div>);
  }},
  'projects-harvard': { id: 'projects-harvard', name: 'Harvard Dense', category: 'Projects', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const isNarrow = ['sidebar', 'left', 'right'].includes(zoneId);
    const prjData = data?.projects || [];
    if (prjData.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="projects" /><div className="flex flex-col cv-gap-md">{prjData.map((prj: any, idx: number) => (<ListEntry key={prj.id} collection="projects" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="cv-keep-with-next mb-1"><EntryHeader isNarrow={isNarrow} title={<h4 className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`projects.${idx}.name`} /></h4>} subtitle={<span className={`${TYPOGRAPHY.itemSubtitle} font-semibold italic`}><Editable path={`projects.${idx}.role`} /></span>} date={<span className={`${TYPOGRAPHY.date}`}><Editable path={`projects.${idx}.startDate`} nowrap isDate={true} />{prj.startDate && prj.endDate ? " - " : null}<Editable path={`projects.${idx}.endDate`} nowrap isDate={true} /></span>} /></div><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-800'}`}><Editable path={`projects.${idx}.description`} multiline html /></div></ListEntry>))}</div></div>);
  }},
  'projects-timeline': { id: 'projects-timeline', name: 'Vertical Timeline', category: 'Projects', render: ({ data, Editable, isDark, Title, moveEntry, deleteEntry }: any) => {
    const prjData = data?.projects || [];
    if (prjData.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="projects" /><div className={`border-l-2 ml-2 flex flex-col cv-gap-lg ${isDark ? 'border-slate-700' : 'border-gray-200'}`}>{prjData.map((prj: any, idx: number) => (<ListEntry key={prj.id} collection="projects" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="relative pl-6"><div className={`absolute w-3 h-3 border-[3px] rounded-full -left-[7px] top-1 cv-accent-border ${isDark ? 'bg-slate-800' : 'bg-white'}`}></div><div className="cv-keep-with-next mb-1"><EntryHeader title={<h4 className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`projects.${idx}.name`} /></h4>} subtitle={<div className={`${TYPOGRAPHY.itemSubtitle} ${isDark ? 'text-gray-400' : 'text-gray-500'}`}><Editable path={`projects.${idx}.role`} /></div>} date={<span className={`${TYPOGRAPHY.date} ${isDark ? 'text-gray-400' : 'text-gray-500'}`}><Editable path={`projects.${idx}.startDate`} nowrap isDate={true} />{prj.startDate && prj.endDate ? " - " : null}<Editable path={`projects.${idx}.endDate`} nowrap isDate={true} /></span>} /></div><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><Editable path={`projects.${idx}.description`} multiline html /></div></div></ListEntry>))}</div></div>);
  }},
  'projects-compact': { id: 'projects-compact', name: 'Compact Inline', category: 'Projects', render: ({ data, Editable, isDark, Title, moveEntry, deleteEntry }: any) => {
    const prjData = data?.projects || [];
    if (prjData.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="projects" /><div className="flex flex-col cv-gap-md">{prjData.map((prj: any, idx: number) => (<ListEntry key={prj.id} collection="projects" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="cv-keep-with-next mb-1"><EntryHeader title={<span className={`${TYPOGRAPHY.itemTitle}`}><Editable path={`projects.${idx}.name`} /></span>} subtitle={<span className={`${TYPOGRAPHY.itemSubtitle}`}><Editable path={`projects.${idx}.role`} /></span>} date={<span className={`${TYPOGRAPHY.date} ${isDark ? 'text-gray-400' : 'text-gray-500'}`}><Editable path={`projects.${idx}.startDate`} nowrap isDate={true} />{prj.startDate && prj.endDate ? " - " : null}<Editable path={`projects.${idx}.endDate`} nowrap isDate={true} /></span>} /></div><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><Editable path={`projects.${idx}.description`} multiline html /></div></ListEntry>))}</div></div>);
  }},
  'projects-grid': { id: 'projects-grid', name: '2-Column Grid', category: 'Projects', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const isNarrow = ['sidebar', 'left', 'right'].includes(zoneId);
    const prjData = data?.projects || [];
    if (prjData.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="projects" /><div className={`grid ${isNarrow ? 'grid-cols-1' : 'grid-cols-2'} cv-gap-md`}>{prjData.map((prj: any, idx: number) => (<ListEntry key={prj.id} collection="projects" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className={`h-full p-4 rounded-xl border transition-colors hover:border-emerald-500/30 ${isDark ? 'bg-slate-800/40 border-slate-700' : 'bg-white border-gray-200 shadow-sm'}`}><div className="cv-keep-with-next"><h4 className={`${TYPOGRAPHY.itemTitle} mb-1 break-words ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`projects.${idx}.name`} /></h4><div className={`flex justify-between items-baseline mb-2`}><span className={`${TYPOGRAPHY.itemSubtitle} break-words ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`projects.${idx}.role`} /></span><span className={`${TYPOGRAPHY.date} text-[10px]`}><Editable path={`projects.${idx}.startDate`} nowrap isDate={true} />{prj.startDate && prj.endDate ? " - " : null}<Editable path={`projects.${idx}.endDate`} nowrap isDate={true} /></span></div></div><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><Editable path={`projects.${idx}.description`} multiline html /></div></div></ListEntry>))}</div></div>);
  }},

  // === CERTIFICATIONS (5) ===
  'certifications-standard': { id: 'certifications-standard', name: 'Standard List', category: 'Certifications', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const isNarrow = ['sidebar', 'left', 'right'].includes(zoneId);
    const certData = Array.isArray(data?.certifications) ? data.certifications : [];
    if (certData.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="certifications" /><div className="flex flex-col cv-gap-sm">{certData.map((cert: any, idx: number) => (<ListEntry key={cert.id} collection="certifications" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="cv-keep-with-next"><EntryHeader isNarrow={isNarrow} title={<h4 className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`certifications.${idx}.name`} /></h4>} subtitle={<div className={`${TYPOGRAPHY.itemSubtitle} ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`certifications.${idx}.issuer`} /></div>} date={<span className={`${TYPOGRAPHY.date} ${isDark ? '' : 'text-gray-500'}`}><Editable path={`certifications.${idx}.startDate`} nowrap isDate={true} />{cert.startDate && cert.endDate ? " - " : null}<Editable path={`certifications.${idx}.endDate`} nowrap isDate={true} /></span>} /></div></ListEntry>))}</div></div>);
  }},
  'certifications-harvard': { id: 'certifications-harvard', name: 'Harvard Dense', category: 'Certifications', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const isNarrow = ['sidebar', 'left', 'right'].includes(zoneId);
    const certData = data?.certifications || [];
    if (certData.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="certifications" /><div className="flex flex-col cv-gap-sm">{certData.map((cert: any, idx: number) => (<ListEntry key={cert.id} collection="certifications" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="cv-keep-with-next"><EntryHeader isNarrow={isNarrow} title={<div className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`certifications.${idx}.name`} /></div>} subtitle={<span className={`${TYPOGRAPHY.itemSubtitle} font-normal italic`}><Editable path={`certifications.${idx}.issuer`} /></span>} date={<span className={`${TYPOGRAPHY.date}`}><Editable path={`certifications.${idx}.startDate`} nowrap isDate={true} />{cert.startDate && cert.endDate ? " - " : null}<Editable path={`certifications.${idx}.endDate`} nowrap isDate={true} /></span>} /></div></ListEntry>))}</div></div>);
  }},
  'certifications-compact': { id: 'certifications-compact', name: 'Compact Inline', category: 'Certifications', render: ({ data, Editable, isDark, Title, moveEntry, deleteEntry }: any) => {
    const certData = data?.certifications || [];
    if (certData.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="certifications" /><div className="flex flex-col cv-gap-sm">{certData.map((cert: any, idx: number) => (<ListEntry key={cert.id} collection="certifications" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="cv-keep-with-next"><EntryHeader title={<span className={`${TYPOGRAPHY.itemTitle}`}><Editable path={`certifications.${idx}.name`} /></span>} subtitle={<span className={`${TYPOGRAPHY.itemSubtitle}`}><Editable path={`certifications.${idx}.issuer`} /></span>} date={<span className={`${TYPOGRAPHY.date} ${isDark ? 'text-gray-400' : 'text-gray-500'}`}><Editable path={`certifications.${idx}.startDate`} nowrap isDate={true} />{cert.startDate && cert.endDate ? " - " : null}<Editable path={`certifications.${idx}.endDate`} nowrap isDate={true} /></span>} /></div></ListEntry>))}</div></div>);
  }},

  // === AWARDS (3) ===
  'awards-standard': { id: 'awards-standard', name: 'Standard List', category: 'Awards', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const isNarrow = ['sidebar', 'left', 'right'].includes(zoneId);
    const awdData = Array.isArray(data?.awards) ? data.awards : [];
    if (awdData.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="awards" /><div className="flex flex-col cv-gap-sm">{awdData.map((awd: any, idx: number) => (<ListEntry key={awd.id} collection="awards" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="cv-keep-with-next"><EntryHeader isNarrow={isNarrow} title={<h4 className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`awards.${idx}.name`} /></h4>} subtitle={<div className={`${TYPOGRAPHY.itemSubtitle} ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`awards.${idx}.issuer`} /></div>} date={<span className={`${TYPOGRAPHY.date} ${isDark ? '' : 'text-gray-500'}`}><Editable path={`awards.${idx}.startDate`} nowrap isDate={true} />{awd.startDate && awd.endDate ? " - " : null}<Editable path={`awards.${idx}.endDate`} nowrap isDate={true} /></span>} /></div></ListEntry>))}</div></div>);
  }},
  'awards-compact': { id: 'awards-compact', name: 'Compact Inline', category: 'Awards', render: ({ data, Editable, isDark, Title, moveEntry, deleteEntry }: any) => {
    const awdData = data?.awards || [];
    if (awdData.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="awards" /><div className="flex flex-col cv-gap-sm">{awdData.map((awd: any, idx: number) => (<ListEntry key={awd.id} collection="awards" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="cv-keep-with-next"><EntryHeader title={<span className={`${TYPOGRAPHY.itemTitle}`}><Editable path={`awards.${idx}.name`} /></span>} subtitle={<span className={`${TYPOGRAPHY.itemSubtitle}`}><Editable path={`awards.${idx}.issuer`} /></span>} date={<span className={`${TYPOGRAPHY.date} ${isDark ? 'text-gray-400' : 'text-gray-500'}`}><Editable path={`awards.${idx}.startDate`} nowrap isDate={true} />{awd.startDate && awd.endDate ? " - " : null}<Editable path={`awards.${idx}.endDate`} nowrap isDate={true} /></span>} /></div></ListEntry>))}</div></div>);
  }},

  // === PUBLICATIONS ===
  'publications-standard': { id: 'publications-standard', name: 'Standard Flow', category: 'Publications', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const isNarrow = ['sidebar', 'left', 'right'].includes(zoneId);
    const pubData = Array.isArray(data?.publications) ? data.publications : [];
    if (pubData.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="publications" /><div className="flex flex-col cv-gap-md">{pubData.map((pub: any, idx: number) => (<ListEntry key={pub.id} collection="publications" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="cv-keep-with-next mb-1"><EntryHeader isNarrow={isNarrow} title={<h4 className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`publications.${idx}.title`} /></h4>} subtitle={<div className={`${TYPOGRAPHY.itemSubtitle} ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`publications.${idx}.publisher`} /></div>} date={<span className={`${TYPOGRAPHY.date} ${isDark ? '' : 'text-gray-500'}`}><Editable path={`publications.${idx}.startDate`} nowrap isDate={true} />{pub.startDate && pub.endDate ? " - " : null}<Editable path={`publications.${idx}.endDate`} nowrap isDate={true} /></span>} /></div><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><Editable path={`publications.${idx}.description`} multiline html /></div></ListEntry>))}</div></div>);
  }},

  // === VOLUNTEER ===
  'volunteer-standard': { id: 'volunteer-standard', name: 'Standard Flow', category: 'Volunteer', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const isNarrow = ['sidebar', 'left', 'right'].includes(zoneId);
    const volData = Array.isArray(data?.volunteer) ? data.volunteer : [];
    if (volData.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="volunteer" /><div className="flex flex-col cv-gap-md">{volData.map((vol: any, idx: number) => (<ListEntry key={vol.id} collection="volunteer" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="cv-keep-with-next mb-1"><EntryHeader isNarrow={isNarrow} title={<h4 className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`volunteer.${idx}.role`} /></h4>} subtitle={<div className={`${TYPOGRAPHY.itemSubtitle} ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`volunteer.${idx}.organization`} /></div>} date={<span className={`${TYPOGRAPHY.date} ${isDark ? '' : 'text-gray-500'}`}><Editable path={`volunteer.${idx}.startDate`} nowrap isDate={true} />{vol.startDate && vol.endDate ? " - " : null}<Editable path={`volunteer.${idx}.endDate`} nowrap isDate={true} /></span>} /></div><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><Editable path={`volunteer.${idx}.description`} multiline html /></div></ListEntry>))}</div></div>);
  }},

  // === REFERENCES ===
  'references-standard': { id: 'references-standard', name: 'Standard Block', category: 'References', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const isNarrow = ['sidebar', 'left', 'right'].includes(zoneId);
    const refData = Array.isArray(data?.references) ? data.references : [];
    if (refData.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="references" /><div className={`grid ${isNarrow ? 'grid-cols-1' : 'grid-cols-2'} cv-gap-lg`}>{refData.map((ref_item: any, idx: number) => (<ListEntry key={ref_item.id} collection="references" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="cv-keep-with-next"><h4 className={`${TYPOGRAPHY.itemTitle} mb-1 break-words ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`references.${idx}.name`} /></h4><div className={`${TYPOGRAPHY.itemSubtitle} mb-2 ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`references.${idx}.role`} /></div><div className={`${TYPOGRAPHY.body} font-medium ${isDark ? 'text-blue-400' : 'text-blue-600'}`}><Editable path={`references.${idx}.contact`} breakAll /></div></div></ListEntry>))}</div></div>);
  }},

  // === SKILLS (6) ===
  'skills-tags': { id: 'skills-tags', name: 'Text Blocks', category: 'Skills', render: ({ data, Editable, isDark, Title, readOnly, moveEntry, deleteEntry }: any) => {
    const groups = normalizeSkillGroups(data?.skills);
    if (groups.length === 0) return null;
    return (
      <div className="snippet-anim cv-section">
        <Title titleKey="skills" />
        <div className="flex flex-col cv-gap-sm">
          {groups.map((group) => (
            <ListEntry key={group.key} collection="skills" index={group.groupIndex} moveEntry={moveEntry} deleteEntry={deleteEntry}>
              <div className="cv-item-avoid">
                <div className={`${TYPOGRAPHY.itemTitle} mb-1 ${isDark ? 'text-gray-300' : 'text-gray-700'}`}>
                  {group.pathCategory ? <Editable path={group.pathCategory} nowrap /> : group.category}
                </div>
                <div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-400' : 'text-gray-600'}`}>
                  {group.pathSkills ? <Editable path={group.pathSkills} /> : group.skillsText}
                </div>
              </div>
            </ListEntry>
          ))}
        </div>
      </div>
    );
  }},
  /* ─── Why there is no ">10 skills" second layout any more ─────────────────
   * These two snippets used to switch to a grouped-text layout once the CV held
   * more than ten skills. The switch was evaluated on every render, so TYPING the
   * comma that created the eleventh skill swapped the entire subtree out from
   * under the caret — the pill being edited was unmounted and focus was lost after
   * exactly one character. Pills also happen to be what the user picked, in every
   * layout, so the layout is now stable and wraps instead of switching. */
  'skills-pills': { id: 'skills-pills', name: 'Solid Pills', category: 'Skills', render: ({ data, Editable, isDark, Title, readOnly }: any) => {
    const allSkills = flattenSkillItems(data?.skills);
    if (allSkills.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="skills" /><div className="flex flex-wrap cv-gap-sm">{allSkills.map((skill: any, i: number) => (<span key={i} className={`max-w-full break-words px-3 py-1.5 text-[0.85em] font-semibold rounded-md border cv-item-avoid ${isDark ? "bg-slate-700 border-slate-600 text-slate-200" : "bg-slate-100 border-slate-200 text-slate-700"}`}><Editable path={skill.pathSkills} overrideValue={skill.label} arrayIndex={skill.skillIndex} /></span>))}</div></div>);
  }},
  'skills-round-pills': { id: 'skills-round-pills', name: 'Round Pills', category: 'Skills', render: ({ data, Editable, isDark, Title, readOnly }: any) => {
    const allSkills = flattenSkillItems(data?.skills);
    if (allSkills.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="skills" /><div className="flex flex-wrap cv-gap-sm">{allSkills.map((skill: any, i: number) => (<span key={i} className={`max-w-full break-words px-4 py-1.5 text-[0.85em] font-semibold rounded-full border cv-item-avoid ${isDark ? "bg-slate-700 border-slate-600 text-slate-200" : "bg-slate-100 border-slate-200 text-slate-700"}`}><Editable path={skill.pathSkills} overrideValue={skill.label} arrayIndex={skill.skillIndex} /></span>))}</div></div>);
  }},
  'skills-dots': { id: 'skills-dots', name: 'Dot Rating', category: 'Skills', render: ({ data, Editable, isDark, Title, readOnly }: any) => {
    const allSkills = flattenSkillItems(data?.skills);
    if (allSkills.length === 0) return null;
    return (<div className="snippet-anim w-full cv-section"><Title titleKey="skills" /><div className="grid grid-cols-1 cv-gap-sm">{allSkills.map((skill: any, i: number) => (<div key={i} className={`flex justify-between items-center ${TYPOGRAPHY.body} cv-item-avoid`}><span className={`min-w-0 truncate font-medium ${isDark ? 'text-gray-200' : 'text-gray-800'}`}><Editable path={skill.pathSkills} overrideValue={skill.label} arrayIndex={skill.skillIndex} nowrap /></span><LevelMeter path={skill.pathLevel} value={skill.rating} valueType="number" isDark={isDark} /></div>))}</div></div>);
  }},
  'skills-category-inline': { id: 'skills-category-inline', name: 'Category Inline', category: 'Skills', render: ({ data, Editable, isDark, Title, readOnly, moveEntry, deleteEntry }: any) => {
    const groups = normalizeSkillGroups(data?.skills);
    if (groups.length === 0) return null;
    return (
      <div className="snippet-anim cv-section">
        <Title titleKey="skills" />
        <div className="flex flex-col cv-gap-sm">
          {groups.map((group) => (
            <ListEntry key={group.key} collection="skills" index={group.groupIndex} moveEntry={moveEntry} deleteEntry={deleteEntry}>
              <div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'} cv-item-avoid`}>
                <span className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-100' : 'text-gray-900'} mr-2`}>
                  {group.pathCategory ? <Editable path={group.pathCategory} nowrap /> : group.category}
                </span>
                {group.pathSkills ? <Editable path={group.pathSkills} /> : group.skillsText}
              </div>
            </ListEntry>
          ))}
        </div>
      </div>
    );
  }},

  // === LANGUAGES ===
  'languages-comma': { id: 'languages-comma', name: 'Comma Separated', category: 'Languages', render: ({ data, Editable, isDark, Title }: any) => {
    const langs = normalizeLanguages(data?.languages);
    if (langs.length === 0) return null;
    return (
      <div className="snippet-anim cv-section cv-item-avoid">
        <Title titleKey="languages" />
        <div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}>
          {langs.map((lang, i) => (
            <span key={lang.pathLanguage}>
              <Editable path={lang.pathLanguage} />
              <> (<Editable path={lang.pathFluency} nowrap />)</>
              {i < langs.length - 1 ? ', ' : ''}
            </span>
          ))}
        </div>
      </div>
    );
  }},
  'languages-dots': { id: 'languages-dots', name: 'Dot Rating', category: 'Languages', render: ({ data, Editable, isDark, Title }: any) => {
    const langs = normalizeLanguages(data?.languages);
    if (langs.length === 0) return null;
    return (<div className="snippet-anim w-full cv-section cv-item-avoid"><Title titleKey="languages" /><div className="grid grid-cols-1 gap-y-2 gap-x-4 cv-gap-sm">{langs.map((lang) => (<div key={lang.pathLanguage} className={`flex justify-between items-center ${TYPOGRAPHY.body}`}><span className={`min-w-0 truncate font-medium ${isDark ? 'text-gray-200' : 'text-gray-800'}`}><Editable path={lang.pathLanguage} nowrap /></span><LevelMeter path={lang.pathFluency} value={lang.fluency || lang.level} isDark={isDark} /></div>))}</div></div>);
  }},
  'languages-bars': { id: 'languages-bars', name: 'Progress Bars', category: 'Languages', render: ({ data, Editable, isDark, Title }: any) => {
    const langs = normalizeLanguages(data?.languages);
    if (langs.length === 0) return null;
    return (<div className="snippet-anim w-full cv-section cv-item-avoid"><Title titleKey="languages" /><div className="flex flex-col cv-gap-sm">{langs.map((lang) => (<div key={lang.pathLanguage} className={`flex justify-between items-center ${TYPOGRAPHY.body}`}><span className={`w-1/2 truncate font-medium ${isDark ? 'text-gray-200' : 'text-gray-700'}`}><Editable path={lang.pathLanguage} nowrap /></span><LevelMeter path={lang.pathFluency} value={lang.fluency || lang.level} variant="bar" isDark={isDark} /></div>))}</div></div>);
  }},
  'languages-pills': { id: 'languages-pills', name: 'Solid Pills', category: 'Languages', render: ({ data, Editable, isDark, Title }: any) => {
    const langs = normalizeLanguages(data?.languages);
    if (langs.length === 0) return null;
    return (<div className="snippet-anim cv-section cv-item-avoid"><Title titleKey="languages" /><div className="flex flex-wrap cv-gap-sm">{langs.map((lang) => (<span key={lang.pathLanguage} className={`max-w-full break-words px-3 py-1.5 text-[0.85em] font-semibold rounded-md border ${isDark ? 'bg-slate-700 border-slate-600 text-slate-200' : 'bg-slate-100 border-slate-200 text-slate-700'}`}><Editable path={lang.pathLanguage} /></span>))}</div></div>);
  }},
  'languages-round-pills': { id: 'languages-round-pills', name: 'Round Pills', category: 'Languages', render: ({ data, Editable, isDark, Title }: any) => {
    const langs = normalizeLanguages(data?.languages);
    if (langs.length === 0) return null;
    return (<div className="snippet-anim cv-section cv-item-avoid"><Title titleKey="languages" /><div className="flex flex-wrap cv-gap-sm">{langs.map((lang) => (<span key={lang.pathLanguage} className={`max-w-full break-words px-4 py-1.5 text-[0.85em] font-semibold rounded-full border ${isDark ? 'bg-slate-700 border-slate-600 text-slate-200' : 'bg-slate-100 border-slate-200 text-slate-700'}`}><Editable path={lang.pathLanguage} /></span>))}</div></div>);
  }},

  // === INTERESTS ===
  'interests-comma': { id: 'interests-comma', name: 'Comma Separated', category: 'Interests', render: ({ data, Editable, isDark, Title }: any) => {
    const items = normalizeInterestsList(data?.interests);
    if (items.length === 0) return null;
    return (<div className="snippet-anim cv-section cv-item-avoid"><Title titleKey="interests" /><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}>{items.map((item, i) => (<span key={item.path}><Editable path={item.path} />{i < items.length - 1 ? ', ' : ''}</span>))}</div></div>);
  }},
  'interests-pills': { id: 'interests-pills', name: 'Outline Pills', category: 'Interests', render: ({ data, Editable, isDark, Title }: any) => {
    const items = normalizeInterestsList(data?.interests);
    if (items.length === 0) return null;
    return (<div className="snippet-anim cv-section cv-item-avoid"><Title titleKey="interests" /><div className="flex flex-wrap cv-gap-sm">{items.map((item) => (<span key={item.path} className={`max-w-full break-words px-3 py-1.5 text-[0.85em] font-medium border rounded-full ${isDark ? 'border-slate-500 text-slate-200' : 'border-gray-400 text-gray-800'}`}><Editable path={item.path} /></span>))}</div></div>);
  }},

  // === SIDEBAR SPECIFIC ===
  'sidebar-contact': { id: 'sidebar-contact', name: 'Contact List', category: 'Sidebar', render: ({ data, Editable, isDark, Title, showIcons, design, readOnly }: any) => {
    if (design?.splitContactInSidebar === false) return null;
    const headerLinks = design?.headerLinks || {};
    const isVisible = (key: string) => headerLinks[key] !== false;
    const hasValue = (val: any): boolean => {
      if (!val) return false;
      if (typeof val === 'string') return val.trim() !== '';
      if (typeof val === 'object') return Object.values(val).some(v => typeof v === 'string' && v.trim() !== '');
      return false;
    };
    return (
      <div className={`snippet-anim cv-section ${isDark ? 'text-white' : 'text-gray-900'} w-full min-w-0 cv-item-avoid`}><Title titleKey="contact" /><div className={`flex flex-col gap-2.5 cv-gap-sm ${TYPOGRAPHY.body} ${isDark ? 'text-slate-300' : 'text-gray-700'} break-all`}>
        {isVisible('location') && (!readOnly || hasValue(data?.basics?.location)) && <div className="flex items-center gap-2 min-w-0">{showIcons && <MapPin size={14} />}<Editable path="basics.location" nowrap /></div>}
        {isVisible('phone') && (!readOnly || hasValue(data?.basics?.phone)) && <div className="flex items-center gap-2 min-w-0">{showIcons && <Phone size={14} />}<Editable path="basics.phone" nowrap /></div>}
        {isVisible('email') && (!readOnly || hasValue(data?.basics?.email)) && <div className="flex items-center gap-2 min-w-0">{showIcons && <Mail size={14} />}<Editable path="basics.email" breakAll /></div>}
        {isVisible('linkedin') && (data?.basics?.linkedin || !readOnly) && (!readOnly || hasValue(data?.basics?.linkedin)) && <div className="flex items-center gap-2 min-w-0">{showIcons && <Linkedin size={14} />}<Editable path="basics.linkedin" breakAll /></div>}
        {isVisible('website') && (data?.basics?.website || !readOnly) && (!readOnly || hasValue(data?.basics?.website)) && <div className="flex items-center gap-2 min-w-0">{showIcons && <LinkIcon size={14} />}<Editable path="basics.website" breakAll /></div>}
        {data?.basics?.profiles && Array.isArray(data.basics.profiles) && data.basics.profiles.map((profile: any, index: number) => {
          const net = profile.network?.toLowerCase() || `link-${index}`;
          if (!isVisible(net)) return null;
          if (!hasValue(profile.url)) return null;
          const Icon = getNetworkIcon(net);
          return <div key={`prof-${index}`} className="flex items-center gap-2">{showIcons && <Icon size={14} />}<Editable path={`basics.profiles.${index}.url`} breakAll /></div>;
        })}
      </div></div>
    );
  }}

  // =======================================================
  // NEW SNIPPETS — HEADER (3 new)
  // =======================================================
  ,'header-typographic': { id: 'header-typographic', name: 'Typographic Display', category: 'Header', render: ({ data, Editable, zoneId, isDark, showIcons, design, layoutZones, Title }: any) => {
    const isNarrow = ['sidebar', 'left', 'right'].includes(zoneId);
    const hasSidebarContact = design.splitContactInSidebar !== false && layoutZones && Object.values(layoutZones).flat().some((b: any) => b?.type === 'sidebar-contact');
    const align = design.headerAlign || 'left';
    const alignClass = align === 'center' ? 'items-center text-center w-full' : (align === 'right' ? 'items-end text-right w-full' : 'items-start text-left w-full');
    const justifyClass = align === 'center' ? 'justify-center' : (align === 'right' ? 'justify-end' : 'justify-start');

    return (
      <div className={`snippet-anim w-full cv-keep-with-next flex flex-col ${alignClass}`}>
        <Title titleKey="header" overrideClass="hidden" />
        <div className={`w-full flex flex-col ${alignClass}`}>
          <h1 className={`font-black leading-none tracking-tighter mb-2 ${isNarrow ? 'text-3xl' : 'text-5xl'} ${isDark ? 'text-white' : 'text-gray-900'} pr-1`}><Editable path="basics.name" className="break-words" /></h1>
          <div className={`flex items-center gap-3 mb-3 ${isNarrow ? 'w-full' : ''} ${justifyClass}`}>
            {align !== 'left' && <div className="h-[2px] flex-1 cv-accent-bg" />}
            <div className="h-[2px] w-10 cv-accent-bg shrink-0" />
            <h2 className={`${TYPOGRAPHY.role} text-[0.85em] shrink-0 pr-1`}><Editable path="basics.title" className="break-words" /></h2>
            {align !== 'right' && <div className="h-[2px] flex-1 cv-accent-bg" />}
          </div>
          {!hasSidebarContact && (
            <div className={`flex ${isNarrow ? 'flex-col gap-1.5' : 'flex-wrap gap-x-5 gap-y-1'} ${justifyClass} ${TYPOGRAPHY.contact} ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>
              <ContactLinks data={data} Editable={Editable} isNarrow={isNarrow} showIcons={showIcons} design={design} align={justifyClass} />
            </div>
          )}
        </div>
      </div>
    );
  }}
  ,'header-column-left': { id: 'header-column-left', name: 'Column Split', category: 'Header', render: ({ data, Editable, zoneId, isDark, showIcons, design, layoutZones, Title }: any) => {
    const isNarrow = ['sidebar', 'left', 'right'].includes(zoneId);
    const hasSidebarContact = design.splitContactInSidebar !== false && layoutZones && Object.values(layoutZones).flat().some((b: any) => b?.type === 'sidebar-contact');
    const align = design.headerAlign || 'left';
    const alignClass = align === 'center' ? 'items-center text-center w-full' : (align === 'right' ? 'items-end text-right w-full' : 'items-start text-left w-full');
    const justifyClass = align === 'center' ? 'justify-center' : (align === 'right' ? 'justify-end' : 'justify-start');

    return (
      <div className={`snippet-anim w-full cv-keep-with-next flex ${isNarrow ? `flex-col gap-3 ${alignClass}` : 'gap-8 items-end'} pb-4 border-b ${isDark ? 'border-slate-700' : 'border-gray-200'}`}>
        <Title titleKey="header" overrideClass="hidden" />
        <div className={`${isNarrow ? 'w-full' : 'flex-1'} min-w-0 flex flex-col ${alignClass}`}>
          <h1 className={`font-bold leading-tight ${isNarrow ? TYPOGRAPHY.nameNarrow : TYPOGRAPHY.name} ${isDark ? 'text-white' : 'text-gray-900'} pr-1`}><Editable path="basics.name" className="break-words" /></h1>
          <h2 className={`${TYPOGRAPHY.role} mt-1 pr-1`}><Editable path="basics.title" className="break-words" /></h2>
        </div>
        {!hasSidebarContact && (
          <div className={`flex flex-col gap-1 shrink-0 ${TYPOGRAPHY.contact} ${isDark ? 'text-gray-400' : 'text-gray-500'} ${isNarrow ? `w-full ${alignClass}` : 'text-right max-w-[45%]'}`}>
            <ContactLinks data={data} Editable={Editable} isNarrow={true} showIcons={showIcons} design={design} align={justifyClass} />
          </div>
        )}
      </div>
    );
  }}
  ,'header-banner': { id: 'header-banner', name: 'Accent Banner', category: 'Header', render: ({ data, Editable, zoneId, isDark, showIcons, design, layoutZones, Title }: any) => {
    const isNarrow = ['sidebar', 'left', 'right'].includes(zoneId);
    const hasSidebarContact = design.splitContactInSidebar !== false && layoutZones && Object.values(layoutZones).flat().some((b: any) => b?.type === 'sidebar-contact');
    const align = design.headerAlign || 'left';
    const alignClass = align === 'center' ? 'items-center text-center w-full' : (align === 'right' ? 'items-end text-right w-full' : 'items-start text-left w-full');
    const justifyClass = align === 'center' ? 'justify-center' : (align === 'right' ? 'justify-end' : 'justify-start');

    return (
      <div className={`snippet-anim w-full cv-keep-with-next flex flex-col ${alignClass}`}>
        <Title titleKey="header" overrideClass="hidden" />
        <div className={`cv-accent-bg rounded-lg px-5 py-4 mb-3 w-full flex flex-col ${alignClass}`}>
          <h1 className={`font-extrabold tracking-tight text-white leading-tight ${isNarrow ? 'text-2xl' : 'text-3xl'} pr-1`}><Editable path="basics.name" className="break-words" /></h1>
          <h2 className="text-[0.82em] font-semibold tracking-widest uppercase text-white/80 mt-0.5 pr-1"><Editable path="basics.title" className="break-words" /></h2>
        </div>
        {!hasSidebarContact && (
          <div className={`flex ${isNarrow ? `flex-col gap-1.5 ${alignClass}` : `flex-wrap gap-x-4 gap-y-1 ${justifyClass}`} ${TYPOGRAPHY.contact} ${isDark ? 'text-gray-400' : 'text-gray-600'}`}>
            <ContactLinks data={data} Editable={Editable} isNarrow={isNarrow} showIcons={showIcons} design={design} align={justifyClass} />
          </div>
        )}
      </div>
    );
  }}

  // =======================================================
  // NEW SNIPPETS — SUMMARY (5 new)
  // =======================================================
  ,'summary-two-col': { id: 'summary-two-col', name: 'Paragraph + Strengths', category: 'Summary', render: ({ data, Editable, isDark, Title }: any) => (
    <div className="snippet-anim cv-section">
      <Title titleKey="summary" />
      <div className="flex gap-6 items-start">
        <div className={`flex-1 min-w-0 ${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><Editable path="basics.summary" multiline /></div>
        <div className={`shrink-0 w-[36%] flex flex-col gap-2 border-l pl-5 ${isDark ? 'border-slate-700' : 'border-gray-200'}`}>
          {[0,1,2].map(i => (
            <div key={i} className={`flex items-start gap-2 ${TYPOGRAPHY.body}`}>
              <span className="cv-accent-text font-black mt-0.5 shrink-0 text-[14px]">▸</span>
              <Editable path={`basics.strength${i+1}`} />
            </div>
          ))}
        </div>
      </div>
    </div>
  )}
  ,'summary-large-opener': { id: 'summary-large-opener', name: 'Large Opening Line', category: 'Summary', render: ({ data, Editable, isDark, Title }: any) => {
    const summary = (data?.basics?.summary || '').trim();
    const dotIdx = summary.search(/[.!?]/);
    const opener = dotIdx > 0 ? summary.slice(0, dotIdx + 1) : summary;
    const rest = dotIdx > 0 ? summary.slice(dotIdx + 1).trim() : '';
    return (
      <div className="snippet-anim cv-section">
        <Title titleKey="summary" />
        <p className={`text-[1.12em] font-semibold leading-snug mb-2 ${isDark ? 'text-gray-100' : 'text-gray-800'}`}>{opener || <Editable path="basics.summary" />}</p>
        {rest && <p className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-600'}`}>{rest}</p>}
      </div>
    );
  }}
  ,'summary-stats': { id: 'summary-stats', name: 'Stats + Paragraph', category: 'Summary', render: ({ data, Editable, isDark, Title }: any) => {
    const stats = deriveCareerStats(data);
    return (
    <div className="snippet-anim cv-section">
      <Title titleKey="summary" />
      <div className={`flex gap-4 mb-4 py-3 border-y ${isDark ? 'border-slate-700' : 'border-gray-200'}`}>
        {[{val: stats.years, lbl:'Years Exp.', path: 'stats.years'},{val: stats.projects, lbl:'Projects', path: 'stats.projects'},{val: stats.industries, lbl:'Industries', path: 'stats.industries'}].map((item) => (
          <div key={item.path} className="flex flex-col items-center flex-1 text-center">
            <span className="text-[1.6em] font-black cv-accent-text leading-none"><Editable path={item.path} overrideValue={item.val} nowrap /></span>
            <span className={`text-[9px] uppercase tracking-widest font-bold mt-0.5 ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>{item.lbl}</span>
          </div>
        ))}
      </div>
      <div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><Editable path="basics.summary" multiline /></div>
    </div>
    );
  }}
  ,'summary-card-dark': { id: 'summary-card-dark', name: 'Statement Card', category: 'Summary', render: ({ data, Editable, isDark, Title }: any) => (
    <div className="snippet-anim cv-section">
      <Title titleKey="summary" />
      <div className="rounded-xl p-5 cv-accent-bg">
        <div className="text-[0.82em] font-medium leading-relaxed text-white/90"><Editable path="basics.summary" multiline /></div>
      </div>
    </div>
  )}
  ,'summary-minimal-line': { id: 'summary-minimal-line', name: 'Minimal With Rule', category: 'Summary', render: ({ data, Editable, isDark, Title }: any) => (
    <div className="snippet-anim cv-section">
      <Title titleKey="summary" />
      <div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-600'} leading-relaxed`}><Editable path="basics.summary" multiline /></div>
    </div>
  )}

  // =======================================================
  // NEW SNIPPETS — EXPERIENCE (5 new)
  // =======================================================
  ,'experience-card': { id: 'experience-card', name: 'Card Per Role', category: 'Experience', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const expData = Array.isArray(data?.experience) ? data.experience : []; if (expData.length === 0) return null;
    const isNarrow = ['sidebar','left','right'].includes(zoneId);
    return (<div className="snippet-anim cv-section"><Title titleKey="experience" /><div className="flex flex-col cv-gap-md">{expData.map((exp: any, idx: number) => (<ListEntry key={exp.id} collection="experience" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className={`rounded-xl border p-4 ${isDark ? 'border-slate-700 bg-slate-800/50' : 'border-gray-200 bg-white shadow-sm'}`}><div className="cv-keep-with-next mb-1"><EntryHeader isNarrow={isNarrow} title={<h4 className={`${TYPOGRAPHY.itemTitle} cv-accent-text`}><Editable path={`experience.${idx}.role`} /></h4>} subtitle={<div className={`${TYPOGRAPHY.itemSubtitle} ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`experience.${idx}.company`} /></div>} date={<span className={`${TYPOGRAPHY.date} ${isDark ? 'text-gray-400' : 'text-gray-500'}`}><Editable path={`experience.${idx}.startDate`} nowrap isDate={true} />{exp.startDate && exp.endDate ? " - " : null}<Editable path={`experience.${idx}.endDate`} nowrap isDate={true} /></span>} /></div><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><Editable path={`experience.${idx}.description`} multiline html /></div></div></ListEntry>))}</div></div>);
  }}
  ,'experience-pill-date': { id: 'experience-pill-date', name: 'Pill Date Badge', category: 'Experience', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const expData = Array.isArray(data?.experience) ? data.experience : []; if (expData.length === 0) return null;
    const isNarrow = ['sidebar','left','right'].includes(zoneId);
    return (<div className="snippet-anim cv-section"><Title titleKey="experience" /><div className="flex flex-col cv-gap-lg">{expData.map((exp: any, idx: number) => (<ListEntry key={exp.id} collection="experience" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div><div className={`cv-keep-with-next mb-2`}><EntryHeader isNarrow={isNarrow} title={<h4 className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`experience.${idx}.role`} /></h4>} subtitle={<div className={`${TYPOGRAPHY.itemSubtitle} ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`experience.${idx}.company`} /></div>} date={<span className="text-[10px] font-bold px-2.5 py-1 rounded-full cv-accent-bg text-white tracking-wider"><Editable path={`experience.${idx}.startDate`} nowrap isDate={true} />{exp.startDate && exp.endDate ? " - " : null}<Editable path={`experience.${idx}.endDate`} nowrap isDate={true} /></span>} /></div><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><Editable path={`experience.${idx}.description`} multiline html /></div></div></ListEntry>))}</div></div>);
  }}
  ,'experience-two-row': { id: 'experience-two-row', name: 'Two Row Dense', category: 'Experience', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const expData = Array.isArray(data?.experience) ? data.experience : []; if (expData.length === 0) return null;
    const isNarrow = ['sidebar','left','right'].includes(zoneId);
    return (<div className="snippet-anim cv-section"><Title titleKey="experience" /><div className="flex flex-col cv-gap-lg">{expData.map((exp: any, idx: number) => (<ListEntry key={exp.id} collection="experience" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div><div className="cv-keep-with-next mb-1"><EntryHeader title={<h4 className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`experience.${idx}.role`} /></h4>} subtitle={<span className={`${TYPOGRAPHY.itemSubtitle} ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`experience.${idx}.company`} /></span>} date={<span className={`${TYPOGRAPHY.date} ${isDark ? 'text-gray-500' : 'text-gray-400'}`}><Editable path={`experience.${idx}.startDate`} nowrap isDate={true} />{exp.startDate && exp.endDate ? " - " : null}<Editable path={`experience.${idx}.endDate`} nowrap isDate={true} /></span>} /></div><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><Editable path={`experience.${idx}.description`} multiline html /></div></div></ListEntry>))}</div></div>);
  }}
  ,'experience-minimal-list': { id: 'experience-minimal-list', name: 'Minimal Single Line', category: 'Experience', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const expData = Array.isArray(data?.experience) ? data.experience : []; if (expData.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="experience" /><div className="flex flex-col cv-gap-sm">{expData.map((exp: any, idx: number) => (<ListEntry key={exp.id} collection="experience" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className={`py-1.5 border-b ${isDark ? 'border-slate-800' : 'border-gray-100'} cv-keep-with-next`}><EntryHeader title={<span className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`experience.${idx}.role`} /></span>} subtitle={<span className={`${TYPOGRAPHY.itemSubtitle} ${isDark ? 'text-gray-400' : 'text-gray-500'}`}><Editable path={`experience.${idx}.company`} /></span>} date={<span className={`${TYPOGRAPHY.date} ${isDark ? 'text-gray-500' : 'text-gray-400'}`}><Editable path={`experience.${idx}.startDate`} nowrap isDate={true} />{exp.startDate && exp.endDate ? " - " : null}<Editable path={`experience.${idx}.endDate`} nowrap isDate={true} /></span>} /></div></ListEntry>))}</div></div>);
  }}
  ,'experience-numbered': { id: 'experience-numbered', name: 'Editorial Numbered', category: 'Experience', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const expData = Array.isArray(data?.experience) ? data.experience : []; if (expData.length === 0) return null;
    const isNarrow = ['sidebar','left','right'].includes(zoneId);
    return (<div className="snippet-anim cv-section"><Title titleKey="experience" /><div className="flex flex-col cv-gap-lg">{expData.map((exp: any, idx: number) => (<ListEntry key={exp.id} collection="experience" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className={`flex gap-4`}><div className={`shrink-0 font-black text-[2em] leading-none cv-accent-text opacity-30 w-8 text-right`}>{String(idx+1).padStart(2,'0')}</div><div className="flex-1 min-w-0"><div className="cv-keep-with-next mb-1"><EntryHeader isNarrow={isNarrow} title={<h4 className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`experience.${idx}.role`} /></h4>} subtitle={<div className={`${TYPOGRAPHY.itemSubtitle} ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`experience.${idx}.company`} /></div>} date={<span className={`${TYPOGRAPHY.date} ${isDark ? 'text-gray-400' : 'text-gray-500'}`}><Editable path={`experience.${idx}.startDate`} nowrap isDate={true} />{exp.startDate && exp.endDate ? " - " : null}<Editable path={`experience.${idx}.endDate`} nowrap isDate={true} /></span>} /></div><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><Editable path={`experience.${idx}.description`} multiline html /></div></div></div></ListEntry>))}</div></div>);
  }}

  // =======================================================
  // NEW SNIPPETS — EDUCATION (5 new)
  // =======================================================
  ,'education-card': { id: 'education-card', name: 'Card Per Degree', category: 'Education', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const eduData = Array.isArray(data?.education) ? data.education : [];
    const isNarrow = ['sidebar','left','right'].includes(zoneId);
    return (<div className="snippet-anim cv-section"><Title titleKey="education" /><div className="flex flex-col cv-gap-md">{eduData.map((edu: any, idx: number) => (<ListEntry key={edu.id} collection="education" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className={`rounded-xl border p-4 ${isDark ? 'border-slate-700 bg-slate-800/50' : 'border-gray-100 bg-gray-50'}`}><div className="cv-keep-with-next mb-1"><EntryHeader isNarrow={isNarrow} title={<h4 className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`education.${idx}.degree`} /></h4>} subtitle={<div className={`${TYPOGRAPHY.itemSubtitle} italic ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`education.${idx}.institution`} /></div>} date={<span className={`${TYPOGRAPHY.date} ${isDark ? 'text-gray-400' : 'text-gray-500'}`}><Editable path={`education.${idx}.startDate`} nowrap isDate={true} />{edu.startDate && edu.endDate ? " - " : null}<Editable path={`education.${idx}.endDate`} nowrap isDate={true} /></span>} /></div><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`education.${idx}.description`} multiline /></div></div></ListEntry>))}</div></div>);
  }}
  ,'education-pill-year': { id: 'education-pill-year', name: 'Year Pill Focus', category: 'Education', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const eduData = Array.isArray(data?.education) ? data.education : [];
    const isNarrow = ['sidebar','left','right'].includes(zoneId);
    return (<div className="snippet-anim cv-section"><Title titleKey="education" /><div className="flex flex-col cv-gap-lg">{eduData.map((edu: any, idx: number) => (<ListEntry key={edu.id} collection="education" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className={`flex ${isNarrow ? 'flex-col gap-2' : 'gap-4 items-start'} cv-keep-with-next`}><div className="shrink-0"><span className="inline-block text-[10px] font-bold px-2.5 py-1.5 rounded-lg cv-accent-bg text-white tracking-wider"><Editable path={`education.${idx}.startDate`} nowrap isDate={true} />{edu.startDate && edu.endDate ? " - " : null}<Editable path={`education.${idx}.endDate`} nowrap isDate={true} /></span></div><div className="flex-1 min-w-0"><EntryHeader isNarrow={isNarrow} title={<h4 className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`education.${idx}.institution`} /></h4>} subtitle={<div className={`${TYPOGRAPHY.itemSubtitle} italic ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`education.${idx}.degree`} /></div>} /><div className={`${TYPOGRAPHY.body} mt-1 ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`education.${idx}.description`} multiline /></div></div></div></ListEntry>))}</div></div>);
  }}
  ,'education-institution-first': { id: 'education-institution-first', name: 'Institution Hero', category: 'Education', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const eduData = Array.isArray(data?.education) ? data.education : [];
    const isNarrow = ['sidebar','left','right'].includes(zoneId);
    return (<div className="snippet-anim cv-section"><Title titleKey="education" /><div className="flex flex-col cv-gap-lg">{eduData.map((edu: any, idx: number) => (<ListEntry key={edu.id} collection="education" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="cv-keep-with-next mb-1"><EntryHeader isNarrow={isNarrow} title={<h4 className={`${TYPOGRAPHY.itemTitle} text-[1.05em] font-extrabold ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`education.${idx}.institution`} /></h4>} subtitle={<div className={`${TYPOGRAPHY.itemSubtitle} italic ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`education.${idx}.degree`} /></div>} date={<span className={`${TYPOGRAPHY.date} ${isDark ? 'text-gray-500' : 'text-gray-400'}`}><Editable path={`education.${idx}.startDate`} nowrap isDate={true} />{edu.startDate && edu.endDate ? " - " : null}<Editable path={`education.${idx}.endDate`} nowrap isDate={true} /></span>} /></div><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`education.${idx}.description`} multiline /></div></ListEntry>))}</div></div>);
  }}
  ,'education-minimal': { id: 'education-minimal', name: 'Minimal One Line', category: 'Education', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const eduData = Array.isArray(data?.education) ? data.education : [];
    return (<div className="snippet-anim cv-section"><Title titleKey="education" /><div className="flex flex-col cv-gap-sm">{eduData.map((edu: any, idx: number) => (<ListEntry key={edu.id} collection="education" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className={`py-1.5 border-b ${isDark ? 'border-slate-800' : 'border-gray-100'} cv-keep-with-next`}><EntryHeader title={<span className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`education.${idx}.degree`} /></span>} subtitle={<span className={`${TYPOGRAPHY.itemSubtitle} ${isDark ? 'text-gray-400' : 'text-gray-500'}`}><Editable path={`education.${idx}.institution`} /></span>} date={<span className={`${TYPOGRAPHY.date} ${isDark ? 'text-gray-500' : 'text-gray-400'}`}><Editable path={`education.${idx}.startDate`} nowrap isDate={true} />{edu.startDate && edu.endDate ? " - " : null}<Editable path={`education.${idx}.endDate`} nowrap isDate={true} /></span>} /></div></ListEntry>))}</div></div>);
  }}
  ,'education-bordered': { id: 'education-bordered', name: 'Left Border Rule', category: 'Education', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const eduData = Array.isArray(data?.education) ? data.education : [];
    const isNarrow = ['sidebar','left','right'].includes(zoneId);
    return (<div className="snippet-anim cv-section"><Title titleKey="education" /><div className="flex flex-col cv-gap-lg">{eduData.map((edu: any, idx: number) => (<ListEntry key={edu.id} collection="education" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="pl-4 border-l-[3px] cv-accent-border"><div className="cv-keep-with-next mb-1"><EntryHeader isNarrow={isNarrow} title={<h4 className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`education.${idx}.degree`} /></h4>} subtitle={<div className={`${TYPOGRAPHY.itemSubtitle} italic ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`education.${idx}.institution`} /></div>} date={<span className={`${TYPOGRAPHY.date} ${isDark ? 'text-gray-400' : 'text-gray-500'}`}><Editable path={`education.${idx}.startDate`} nowrap isDate={true} />{edu.startDate && edu.endDate ? " - " : null}<Editable path={`education.${idx}.endDate`} nowrap isDate={true} /></span>} /></div><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`education.${idx}.description`} multiline /></div></div></ListEntry>))}</div></div>);
  }}

  // =======================================================
  // NEW SNIPPETS — PROJECTS (5 new)
  // =======================================================
  ,'projects-card-tags': { id: 'projects-card-tags', name: 'Card with Tech Tags', category: 'Projects', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const projData = Array.isArray(data?.projects) ? data.projects : []; if (projData.length === 0) return null;
    const isNarrow = ['sidebar','left','right'].includes(zoneId);
    return (<div className="snippet-anim cv-section"><Title titleKey="projects" /><div className="flex flex-col cv-gap-md">{projData.map((proj: any, idx: number) => (<ListEntry key={proj.id} collection="projects" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className={`rounded-xl border p-4 flex flex-col gap-2.5 ${isDark ? 'border-slate-700 bg-slate-800/50' : 'border-gray-200 bg-white shadow-sm'}`}><div className="cv-keep-with-next mb-1"><EntryHeader isNarrow={isNarrow} title={<h4 className={`${TYPOGRAPHY.itemTitle} cv-accent-text`}><Editable path={`projects.${idx}.name`} /></h4>} date={<span className={`${TYPOGRAPHY.date} ${isDark ? 'text-gray-400' : 'text-gray-500'}`}><Editable path={`projects.${idx}.startDate`} nowrap isDate={true} />{proj.startDate && proj.endDate ? " - " : null}<Editable path={`projects.${idx}.endDate`} nowrap isDate={true} /></span>} /></div><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><Editable path={`projects.${idx}.description`} multiline html /></div><div className="flex flex-wrap gap-1.5 pt-0.5"><div className={`text-[10px] font-bold px-2.5 py-0.5 rounded-full cv-accent-bg/20 cv-accent-text overflow-wrap-anywhere`}><Editable path={`projects.${idx}.tech`} /></div></div></div></ListEntry>))}</div></div>);
  }}
  ,'projects-featured': { id: 'projects-featured', name: 'Featured + List', category: 'Projects', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const projData = Array.isArray(data?.projects) ? data.projects : []; if (projData.length === 0) return null;
    const featured = projData[0]; const rest = projData.slice(1);
    return (<div className="snippet-anim cv-section"><Title titleKey="projects" /><div className="flex flex-col cv-gap-md"><ListEntry collection="projects" index={0} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className={`rounded-xl p-5 cv-accent-bg/10 border cv-accent-border`}><div className="cv-keep-with-next mb-1"><h4 className={`${TYPOGRAPHY.itemTitle} cv-accent-text text-[1.1em] mb-1 overflow-wrap-anywhere`}><Editable path="projects.0.name" /></h4><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'} mb-1.5`}><Editable path="projects.0.description" multiline html /></div></div><div className={`${TYPOGRAPHY.date}`}><Editable path="projects.0.startDate" nowrap isDate={true} />{featured.startDate && featured.endDate ? " - " : null}<Editable path="projects.0.endDate" nowrap isDate={true} /></div></div></ListEntry>{rest.map((proj: any, idx: number) => (<ListEntry key={proj.id} collection="projects" index={idx+1} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className={`py-1.5 border-b ${isDark ? 'border-slate-800' : 'border-gray-100'} cv-keep-with-next`}><EntryHeader title={<span className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-200' : 'text-gray-800'}`}><Editable path={`projects.${idx+1}.name`} /></span>} date={<span className={`${TYPOGRAPHY.date}`}><Editable path={`projects.${idx+1}.startDate`} nowrap isDate={true} />{proj.startDate && proj.endDate ? " - " : null}<Editable path={`projects.${idx+1}.endDate`} nowrap isDate={true} /></span>} /></div></ListEntry>))}</div></div>);
  }}
  ,'projects-numbered': { id: 'projects-numbered', name: 'Editorial Numbered', category: 'Projects', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const projData = Array.isArray(data?.projects) ? data.projects : []; if (projData.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="projects" /><div className="flex flex-col cv-gap-lg">{projData.map((proj: any, idx: number) => (<ListEntry key={proj.id} collection="projects" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="flex gap-4"><div className="shrink-0 font-black text-[2em] leading-none cv-accent-text opacity-25 w-8 text-right">{String(idx+1).padStart(2,'0')}</div><div className="flex-1 min-w-0 cv-keep-with-next"><h4 className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-100' : 'text-gray-900'} mb-1 overflow-wrap-anywhere`}><Editable path={`projects.${idx}.name`} /></h4><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><Editable path={`projects.${idx}.description`} multiline html /></div></div></div></ListEntry>))}</div></div>);
  }}
  ,'projects-minimal-list': { id: 'projects-minimal-list', name: 'Minimal Compact', category: 'Projects', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const projData = Array.isArray(data?.projects) ? data.projects : []; if (projData.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="projects" /><div className="flex flex-col cv-gap-sm">{projData.map((proj: any, idx: number) => (<ListEntry key={proj.id} collection="projects" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className={`py-1.5 border-b ${isDark ? 'border-slate-800' : 'border-gray-100'} cv-keep-with-next`}><div className="mb-0.5"><EntryHeader title={<span className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-100' : 'text-gray-900'}`}><Editable path={`projects.${idx}.name`} /></span>} date={<span className={`${TYPOGRAPHY.date}`}><Editable path={`projects.${idx}.startDate`} nowrap isDate={true} />{proj.startDate && proj.endDate ? " - " : null}<Editable path={`projects.${idx}.endDate`} nowrap isDate={true} /></span>} /></div><div className={`${TYPOGRAPHY.body} italic ${isDark ? 'text-gray-400' : 'text-gray-600'}`}><Editable path={`projects.${idx}.description`} multiline html /></div></div></ListEntry>))}</div></div>);
  }}
  ,'projects-card-accent': { id: 'projects-card-accent', name: 'Accent Header Card', category: 'Projects', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const projData = Array.isArray(data?.projects) ? data.projects : []; if (projData.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="projects" /><div className="flex flex-col cv-gap-md">{projData.map((proj: any, idx: number) => (<ListEntry key={proj.id} collection="projects" index={idx} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className={`rounded-xl overflow-hidden border ${isDark ? 'border-slate-700' : 'border-gray-200'} shadow-sm cv-keep-with-next`}><div className="cv-accent-bg px-4 py-2 flex justify-between items-center"><span className="text-white font-bold text-[0.85em] overflow-wrap-anywhere"><Editable path={`projects.${idx}.name`} /></span><span className="text-white/70 text-[0.75em] whitespace-nowrap ml-2"><Editable path={`projects.${idx}.startDate`} nowrap isDate={true} />{proj.startDate && proj.endDate ? " - " : null}<Editable path={`projects.${idx}.endDate`} nowrap isDate={true} /></span></div><div className={`p-4 ${isDark ? 'bg-slate-800/50' : 'bg-white'}`}><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><Editable path={`projects.${idx}.description`} multiline html /></div></div></div></ListEntry>))}</div></div>);
  }}

  // =======================================================
  // NEW SNIPPETS — SKILLS (5 new)
  // =======================================================
  ,'skills-grouped-sections': { id: 'skills-grouped-sections', name: 'Grouped by Category', category: 'Skills', render: ({ data, Editable, isDark, Title, readOnly, moveEntry, deleteEntry }: any) => {
    const groups = normalizeSkillGroups(data?.skills);
    if (groups.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="skills" /><div className="flex flex-col cv-gap-md">{groups.map((group) => (<ListEntry key={group.key} collection="skills" index={group.groupIndex} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="cv-item-avoid"><div className={`text-[0.72em] uppercase tracking-widest font-bold mb-1.5 ${isDark ? 'text-gray-500' : 'text-gray-400'}`}>{group.pathCategory ? <Editable path={group.pathCategory} nowrap /> : group.category}</div><div className="flex flex-wrap gap-1.5">{group.pathSkills ? <Editable path={group.pathSkills} /> : group.skills.map((skill: string, i: number) => (<span key={i} className={`max-w-full break-words text-[0.85em] px-2.5 py-0.5 rounded-md font-medium ${isDark ? 'bg-slate-700 text-gray-300' : 'bg-gray-100 text-gray-700'}`}>{skill}</span>))}</div></div></ListEntry>))}</div></div>);
  }}
  ,'skills-star-rating': { id: 'skills-star-rating', name: 'Star Rating', category: 'Skills', render: ({ data, Editable, isDark, Title }: any) => {
    const items = flattenSkillItems(data?.skills);
    if (items.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="skills" /><div className="flex flex-col cv-gap-sm">{items.map((skill: any, i: number) => (<div key={i} className="flex justify-between items-center"><span className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><Editable path={skill.pathSkills} overrideValue={skill.label} arrayIndex={skill.skillIndex} nowrap /></span><LevelMeter path={skill.pathLevel} value={skill.rating} valueType="number" variant="stars" isDark={isDark} /></div>))}</div></div>);
  }}
  ,'skills-two-col-list': { id: 'skills-two-col-list', name: 'Two Column List', category: 'Skills', render: ({ data, Editable, isDark, Title, isNarrow }: any) => {
    const items = flattenSkillItems(data?.skills);
    if (items.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="skills" /><div className={twoColGrid(isNarrow)}>{items.map((skill: any, i: number) => (<div key={i} className={`flex items-center gap-1.5 ${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><span className="cv-accent-text text-[10px] shrink-0">●</span><Editable path={skill.pathSkills} overrideValue={skill.label} arrayIndex={skill.skillIndex} nowrap /></div>))}</div></div>);
  }}
  ,'skills-accent-badges': { id: 'skills-accent-badges', name: 'Accent Solid Badges', category: 'Skills', render: ({ data, Editable, isDark, Title }: any) => {
    const items = flattenSkillItems(data?.skills);
    if (items.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="skills" /><div className="flex flex-wrap gap-1.5">{items.map((skill: any, i: number) => (<span key={i} className="max-w-full break-words text-[10px] font-bold px-2.5 py-1 rounded-md cv-accent-bg text-white tracking-wide"><Editable path={skill.pathSkills} overrideValue={skill.label} arrayIndex={skill.skillIndex} nowrap /></span>))}</div></div>);
  }}
  ,'skills-compact-inline': { id: 'skills-compact-inline', name: 'Compact Inline All', category: 'Skills', render: ({ data, Editable, isDark, Title }: any) => {
    const all = flattenSkillItems(data?.skills);
    if (all.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="skills" /><p className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'} leading-relaxed`}>{all.map((skill: any, i: number) => <span key={i}><Editable path={skill.pathSkills} overrideValue={skill.label} arrayIndex={skill.skillIndex} nowrap />{i < all.length-1 && <span className={`mx-1.5 ${isDark ? 'text-gray-600' : 'text-gray-300'}`}>·</span>}</span>)}</p></div>);
  }}

  // =======================================================
  // NEW SNIPPETS — CERTIFICATIONS (5 new)
  // =======================================================
  ,'certifications-timeline': { id: 'certifications-timeline', name: 'Timeline Dots', category: 'Certifications', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const certs = Array.isArray(data?.certifications) ? data.certifications : []; if (certs.length === 0) return null;
    const isNarrow = ['sidebar','left','right'].includes(zoneId);
    return (<div className="snippet-anim cv-section"><Title titleKey="certifications" /><div className={`border-l-2 ml-2 flex flex-col cv-gap-md ${isDark ? 'border-slate-700' : 'border-gray-200'}`}>{certs.map((c: any, i: number) => (<ListEntry key={c.id} collection="certifications" index={i} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="relative pl-5"><div className={`absolute w-2.5 h-2.5 rounded-full -left-[22px] top-1 cv-accent-bg`} /><div className="cv-keep-with-next"><EntryHeader isNarrow={isNarrow} title={<div className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-200' : 'text-gray-800'} overflow-wrap-anywhere`}><Editable path={`certifications.${i}.name`} /></div>} subtitle={<div className={`${TYPOGRAPHY.itemSubtitle}`}><Editable path={`certifications.${i}.issuer`} /></div>} date={<div className={`${TYPOGRAPHY.date} mt-0.5`}><Editable path={`certifications.${i}.startDate`} nowrap isDate={true} />{c.startDate && c.endDate ? " - " : null}<Editable path={`certifications.${i}.endDate`} nowrap isDate={true} /></div>} /></div></div></ListEntry>))}</div></div>);
  }}
  ,'certifications-badge': { id: 'certifications-badge', name: 'Badge Pills', category: 'Certifications', render: ({ data, Editable, isDark, Title, moveEntry, deleteEntry }: any) => {
    const certs = Array.isArray(data?.certifications) ? data.certifications : []; if (certs.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="certifications" /><div className="flex flex-wrap gap-2">{certs.map((c: any, i: number) => (<ListEntry key={c.id} collection="certifications" index={i} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className={`px-3 py-1.5 rounded-xl border text-[0.85em] font-semibold ${isDark ? 'border-slate-600 bg-slate-800 text-gray-200' : 'border-gray-200 bg-white text-gray-700 shadow-sm'}`}><div className="font-bold cv-accent-text overflow-wrap-anywhere"><Editable path={`certifications.${i}.name`} /></div><div className={`text-[0.72em] mt-0.5 ${isDark ? 'text-gray-400' : 'text-gray-500'}`}><Editable path={`certifications.${i}.issuer`} /></div></div></ListEntry>))}</div></div>);
  }}
  ,'certifications-grid': { id: 'certifications-grid', name: '2-Col Card Grid', category: 'Certifications', render: ({ data, Editable, isDark, Title, moveEntry, deleteEntry, isNarrow }: any) => {
    const certs = Array.isArray(data?.certifications) ? data.certifications : []; if (certs.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="certifications" /><div className={twoColGrid(isNarrow)}>{certs.map((c: any, i: number) => (<ListEntry key={c.id} collection="certifications" index={i} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className={`p-3 rounded-lg border ${isDark ? 'border-slate-700 bg-slate-800/50' : 'border-gray-200 bg-gray-50'}`}><div className={`${TYPOGRAPHY.itemTitle} text-[0.85em] ${isDark ? 'text-gray-200' : 'text-gray-800'} mb-0.5 overflow-wrap-anywhere`}><Editable path={`certifications.${i}.name`} /></div><div className={`text-[9px] ${isDark ? 'text-gray-400' : 'text-gray-500'}`}><Editable path={`certifications.${i}.issuer`} /> <Editable path={`certifications.${i}.startDate`} nowrap isDate={true} /></div></div></ListEntry>))}</div></div>);
  }}
  ,'certifications-minimal': { id: 'certifications-minimal', name: 'Minimal Single Line', category: 'Certifications', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const certs = Array.isArray(data?.certifications) ? data.certifications : []; if (certs.length === 0) return null;
    const isNarrow = ['sidebar','left','right'].includes(zoneId);
    return (<div className="snippet-anim cv-section"><Title titleKey="certifications" /><div className="flex flex-col cv-gap-sm">{certs.map((c: any, i: number) => (<ListEntry key={c.id} collection="certifications" index={i} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className={`py-1 border-b ${isDark ? 'border-slate-800' : 'border-gray-100'} cv-keep-with-next`}><EntryHeader isNarrow={isNarrow} title={<span className={`${TYPOGRAPHY.itemTitle} text-[0.85em] ${isDark ? 'text-gray-200' : 'text-gray-800'}`}><Editable path={`certifications.${i}.name`} /></span>} subtitle={<span className={`${TYPOGRAPHY.date}`}><Editable path={`certifications.${i}.issuer`} /></span>} date={<span className={`${TYPOGRAPHY.date} ml-auto`}><Editable path={`certifications.${i}.startDate`} nowrap isDate={true} />{c.startDate && c.endDate ? " - " : null}<Editable path={`certifications.${i}.endDate`} nowrap isDate={true} /></span>} /></div></ListEntry>))}</div></div>);
  }}
  ,'certifications-bordered': { id: 'certifications-bordered', name: 'Left Border Row', category: 'Certifications', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const certs = Array.isArray(data?.certifications) ? data.certifications : []; if (certs.length === 0) return null;
    const isNarrow = ['sidebar','left','right'].includes(zoneId);
    return (<div className="snippet-anim cv-section"><Title titleKey="certifications" /><div className="flex flex-col cv-gap-md">{certs.map((c: any, i: number) => (<ListEntry key={c.id} collection="certifications" index={i} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="pl-4 border-l-[3px] cv-accent-border cv-keep-with-next"><EntryHeader isNarrow={isNarrow} title={<div className={`${TYPOGRAPHY.itemTitle} text-[0.9em] ${isDark ? 'text-gray-200' : 'text-gray-800'} overflow-wrap-anywhere`}><Editable path={`certifications.${i}.name`} /></div>} subtitle={<div className={`${TYPOGRAPHY.date} mt-0.5`}><Editable path={`certifications.${i}.issuer`} /></div>} date={<div className={`${TYPOGRAPHY.date} mt-0.5`}><Editable path={`certifications.${i}.startDate`} nowrap isDate={true} />{c.startDate && c.endDate ? " - " : null}<Editable path={`certifications.${i}.endDate`} nowrap isDate={true} /></div>} /></div></ListEntry>))}</div></div>);
  }}

  // =======================================================
  // NEW SNIPPETS — AWARDS (5 new)
  // =======================================================
  ,'awards-timeline': { id: 'awards-timeline', name: 'Timeline Flow', category: 'Awards', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const awards = Array.isArray(data?.awards) ? data.awards : []; if (awards.length === 0) return null;
    const isNarrow = ['sidebar','left','right'].includes(zoneId);
    return (<div className="snippet-anim cv-section"><Title titleKey="awards" /><div className={`border-l-2 ml-2 flex flex-col cv-gap-md ${isDark ? 'border-slate-700' : 'border-gray-200'}`}>{awards.map((a: any, i: number) => (<ListEntry key={a.id} collection="awards" index={i} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="relative pl-5"><div className="absolute w-2.5 h-2.5 rounded-full -left-[22px] top-1 cv-accent-bg" /><div className="cv-keep-with-next"><EntryHeader isNarrow={isNarrow} title={<div className={`${TYPOGRAPHY.itemTitle} ${isDark ? 'text-gray-200' : 'text-gray-800'} overflow-wrap-anywhere`}><Editable path={`awards.${i}.title`} /></div>} subtitle={<div className={`${TYPOGRAPHY.date} mt-0.5`}><Editable path={`awards.${i}.issuer`} /></div>} date={<div className={`${TYPOGRAPHY.date} mt-0.5`}><Editable path={`awards.${i}.date`} nowrap isDate={true} /></div>} /></div></div></ListEntry>))}</div></div>);
  }}
  ,'awards-featured': { id: 'awards-featured', name: 'Featured First', category: 'Awards', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const awards = Array.isArray(data?.awards) ? data.awards : []; if (awards.length === 0) return null;
    const isNarrow = ['sidebar','left','right'].includes(zoneId);
    const [first, ...rest] = awards;
    return (<div className="snippet-anim cv-section"><Title titleKey="awards" /><ListEntry collection="awards" index={0} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className={`rounded-xl p-4 mb-3 cv-accent-bg/10 border cv-accent-border flex gap-3 items-start`}><span className="text-[1.5em]">🏆</span><div className="cv-keep-with-next w-full"><EntryHeader isNarrow={isNarrow} title={<div className={`${TYPOGRAPHY.itemTitle} cv-accent-text overflow-wrap-anywhere`}><Editable path={`awards.0.title`} /></div>} subtitle={<div className={`${TYPOGRAPHY.date} mt-0.5`}><Editable path={`awards.0.issuer`} /></div>} date={<div className={`${TYPOGRAPHY.date} mt-0.5`}><Editable path={`awards.0.date`} nowrap isDate={true} /></div>} /></div></div></ListEntry>{rest.map((a: any, i: number) => (<ListEntry key={a.id} collection="awards" index={i+1} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className={`py-1 border-b ${isDark ? 'border-slate-800' : 'border-gray-100'} cv-keep-with-next`}><EntryHeader isNarrow={isNarrow} title={<span className={`${TYPOGRAPHY.itemTitle} text-[0.85em] ${isDark ? 'text-gray-200' : 'text-gray-800'}`}><Editable path={`awards.${i+1}.title`} /></span>} date={<span className={`${TYPOGRAPHY.date} ml-auto`}><Editable path={`awards.${i+1}.date`} nowrap isDate={true} /></span>} /></div></ListEntry>))}</div>);
  }}
  ,'awards-badge': { id: 'awards-badge', name: 'Trophy Badges', category: 'Awards', render: ({ data, Editable, isDark, Title, moveEntry, deleteEntry }: any) => {
    const awards = Array.isArray(data?.awards) ? data.awards : []; if (awards.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="awards" /><div className="flex flex-col cv-gap-sm">{awards.map((a: any, i: number) => (<ListEntry key={a.id} collection="awards" index={i} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className={`flex items-center gap-3 px-3 py-2 rounded-lg border ${isDark ? 'border-slate-700 bg-slate-800/50' : 'border-gray-200 bg-gray-50'}`}><span className="text-[1.2em] shrink-0">🏆</span><div><div className={`${TYPOGRAPHY.itemTitle} text-[0.85em] ${isDark ? 'text-gray-200' : 'text-gray-800'} overflow-wrap-anywhere`}><Editable path={`awards.${i}.title`} /></div><div className={`${TYPOGRAPHY.date}`}><Editable path={`awards.${i}.issuer`} /> <Editable path={`awards.${i}.date`} nowrap isDate={true} /></div></div></div></ListEntry>))}</div></div>);
  }}
  ,'awards-minimal-list': { id: 'awards-minimal-list', name: 'Minimal Compact', category: 'Awards', render: ({ data, Editable, zoneId, isDark, Title, moveEntry, deleteEntry }: any) => {
    const awards = Array.isArray(data?.awards) ? data.awards : []; if (awards.length === 0) return null;
    const isNarrow = ['sidebar','left','right'].includes(zoneId);
    return (<div className="snippet-anim cv-section"><Title titleKey="awards" /><div className="flex flex-col cv-gap-sm">{awards.map((a: any, i: number) => (<ListEntry key={a.id} collection="awards" index={i} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className={`py-1 border-b ${isDark ? 'border-slate-800' : 'border-gray-100'} cv-keep-with-next`}><EntryHeader isNarrow={isNarrow} title={<span className={`${TYPOGRAPHY.itemTitle} text-[0.85em] ${isDark ? 'text-gray-200' : 'text-gray-800'}`}><Editable path={`awards.${i}.title`} /></span>} subtitle={<span className={`${TYPOGRAPHY.date}`}><Editable path={`awards.${i}.issuer`} /></span>} date={<span className={`${TYPOGRAPHY.date} ml-auto`}><Editable path={`awards.${i}.date`} nowrap isDate={true} /></span>} /></div></ListEntry>))}</div></div>);
  }}
  ,'awards-card': { id: 'awards-card', name: 'Card Grid', category: 'Awards', render: ({ data, Editable, isDark, Title, moveEntry, deleteEntry, isNarrow }: any) => {
    const awards = Array.isArray(data?.awards) ? data.awards : []; if (awards.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="awards" /><div className={twoColGrid(isNarrow)}>{awards.map((a: any, i: number) => (<ListEntry key={a.id} collection="awards" index={i} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className={`p-3 rounded-lg border ${isDark ? 'border-slate-700 bg-slate-800/50' : 'border-gray-200 bg-white shadow-sm'}`}><div className={`${TYPOGRAPHY.itemTitle} text-[0.85em] ${isDark ? 'text-gray-200' : 'text-gray-800'} mb-0.5 overflow-wrap-anywhere`}><Editable path={`awards.${i}.title`} /></div><div className={`text-[9px] ${isDark ? 'text-gray-400' : 'text-gray-500'}`}><Editable path={`awards.${i}.issuer`} /> <Editable path={`awards.${i}.date`} nowrap isDate={true} /></div></div></ListEntry>))}</div></div>);
  }}

  // =======================================================
  // NEW SNIPPETS — LANGUAGES (5 new)
  // =======================================================
  ,'languages-grid-cards': { id: 'languages-grid-cards', name: 'Grid Cards', category: 'Languages', render: ({ data, Editable, isDark, Title, isNarrow }: any) => {
    const langs = normalizeLanguages(data?.languages); if (langs.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="languages" /><div className={twoColGrid(isNarrow)}>{langs.map((l) => (<div key={l.pathLanguage} className={`p-3 rounded-lg border flex justify-between items-center ${isDark ? 'border-slate-700 bg-slate-800/50' : 'border-gray-200 bg-gray-50'}`}><span className={`${TYPOGRAPHY.itemTitle} text-[0.85em] ${isDark ? 'text-gray-200' : 'text-gray-800'}`}><Editable path={l.pathLanguage} nowrap /></span><span className={`text-[9px] font-bold uppercase tracking-wider ${isDark ? 'text-gray-400' : 'text-gray-500'}`}><Editable path={l.pathFluency} nowrap /></span></div>))}</div></div>);
  }}
  ,'languages-accent-pills': { id: 'languages-accent-pills', name: 'Accent Pills', category: 'Languages', render: ({ data, Editable, isDark, Title }: any) => {
    const langs = normalizeLanguages(data?.languages); if (langs.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="languages" /><div className="flex flex-wrap gap-2">{langs.map((l) => (<div key={l.pathLanguage} className={`max-w-full break-words px-3 py-1.5 rounded-full text-[0.85em] font-bold cv-accent-bg text-white flex items-center gap-2`}><span className="min-w-0"><Editable path={l.pathLanguage} nowrap /></span><span className="w-1 h-1 rounded-full bg-white/40" /><span className="opacity-80 font-semibold"><Editable path={l.pathFluency} nowrap /></span></div>))}</div></div>);
  }}
  ,'languages-two-col': { id: 'languages-two-col', name: 'Two Column', category: 'Languages', render: ({ data, Editable, isDark, Title, isNarrow }: any) => {
    const langs = normalizeLanguages(data?.languages); if (langs.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="languages" /><div className={twoColGrid(isNarrow)}>{langs.map((l) => (<div key={l.pathLanguage} className={`flex justify-between items-center py-1 border-b ${isDark ? 'border-slate-800' : 'border-gray-100'}`}><span className={`${TYPOGRAPHY.body} font-medium ${isDark ? 'text-gray-200' : 'text-gray-800'}`}><Editable path={l.pathLanguage} nowrap /></span><span className={`${TYPOGRAPHY.body} text-[0.9em] italic ${isDark ? 'text-gray-400' : 'text-gray-500'}`}><Editable path={l.pathFluency} nowrap /></span></div>))}</div></div>);
  }}
  ,'languages-minimal-list': { id: 'languages-minimal-list', name: 'Minimal Inline', category: 'Languages', render: ({ data, Editable, isDark, Title }: any) => {
    const langs = normalizeLanguages(data?.languages); if (langs.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="languages" /><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}>{langs.map((l, i) => (<span key={l.pathLanguage}><Editable path={l.pathLanguage} nowrap /> <span className={isDark ? 'text-gray-500' : 'text-gray-400'}>(<Editable path={l.pathFluency} nowrap />)</span>{i < langs.length - 1 && ', '}</span>))}</div></div>);
  }}
  ,'languages-circle-dots': { id: 'languages-circle-dots', name: 'Circle Level Dots', category: 'Languages', render: ({ data, Editable, isDark, Title }: any) => {
    const langs = normalizeLanguages(data?.languages); if (langs.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="languages" /><div className="flex flex-col cv-gap-sm">{langs.map((l) => (<div key={l.pathLanguage} className="flex justify-between items-center"><span className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><Editable path={l.pathLanguage} nowrap /></span><LevelMeter path={l.pathFluency} value={l.fluency || l.level} isDark={isDark} /></div>))}</div></div>);
  }}

  // =======================================================
  // NEW SNIPPETS — INTERESTS (5 new)
  // =======================================================
  ,'interests-accent-pills': { id: 'interests-accent-pills', name: 'Accent Pills', category: 'Interests', render: ({ data, Editable, isDark, Title }: any) => {
    const items = normalizeInterestsList(data?.interests); if (items.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="interests" /><div className="flex flex-wrap gap-2">{items.map((item) => (<span key={item.path} className={`max-w-full break-words px-3 py-1 rounded-full text-[0.85em] font-medium border ${isDark ? 'border-slate-600 text-gray-300' : 'border-gray-200 text-gray-600'} cv-accent-text-hover`}><Editable path={item.path} /></span>))}</div></div>);
  }}
  ,'interests-icon-grid': { id: 'interests-icon-grid', name: 'Icon Grid', category: 'Interests', render: ({ data, Editable, isDark, Title, isNarrow }: any) => {
    const items = normalizeInterestsList(data?.interests); if (items.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="interests" /><div className={twoColGrid(isNarrow)}>{items.map((item) => (<div key={item.path} className={`flex items-center gap-2 ${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><span className="text-[1.2em] opacity-80">✦</span><Editable path={item.path} /></div>))}</div></div>);
  }}
  ,'interests-minimal-bold': { id: 'interests-minimal-bold', name: 'Minimal Bold List', category: 'Interests', render: ({ data, Editable, isDark, Title }: any) => {
    const items = normalizeInterestsList(data?.interests); if (items.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="interests" /><p className={`${TYPOGRAPHY.body} font-bold ${isDark ? 'text-gray-200' : 'text-gray-800'}`}>{items.map((item, i) => <span key={item.path}><Editable path={item.path} />{i < items.length - 1 && <span className={`mx-1.5 font-normal ${isDark ? 'text-gray-600' : 'text-gray-300'}`}>·</span>}</span>)}</p></div>);
  }}
  ,'interests-card': { id: 'interests-card', name: 'Card Layout', category: 'Interests', render: ({ data, Editable, isDark, Title }: any) => {
    const items = normalizeInterestsList(data?.interests); if (items.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="interests" /><div className="flex flex-wrap gap-2">{items.map((item) => (<div key={item.path} className={`max-w-full break-words px-3 py-1.5 rounded-lg border ${TYPOGRAPHY.body} ${isDark ? 'border-slate-700 bg-slate-800/50 text-gray-300' : 'border-gray-200 bg-gray-50 text-gray-700'}`}><Editable path={item.path} /></div>))}</div></div>);
  }}
  ,'interests-two-col': { id: 'interests-two-col', name: 'Two Column', category: 'Interests', render: ({ data, Editable, isDark, Title, isNarrow }: any) => {
    const items = normalizeInterestsList(data?.interests); if (items.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="interests" /><div className={twoColGrid(isNarrow)}>{items.map((item) => (<div key={item.path} className={`flex items-center gap-1.5 ${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><span className="cv-accent-text text-[10px] shrink-0">▸</span><Editable path={item.path} /></div>))}</div></div>);
  }}

  // =======================================================
  // NEW SNIPPETS — SIDEBAR (5 new)
  // =======================================================
  ,'sidebar-skills-grouped': { id: 'sidebar-skills-grouped', name: 'Skills by Group', category: 'Sidebar', render: ({ data, Editable, isDark, Title, readOnly, moveEntry, deleteEntry }: any) => {
    const groups = normalizeSkillGroups(data?.skills);
    if (groups.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="skills" /><div className="flex flex-col cv-gap-lg">{groups.map((group) => (<ListEntry key={group.key} collection="skills" index={group.groupIndex} moveEntry={moveEntry} deleteEntry={deleteEntry}><div className="cv-item-avoid"><div className={`text-[0.78em] uppercase tracking-widest font-bold mb-2 ${isDark ? 'text-gray-400' : 'text-gray-500'} border-b pb-1 ${isDark ? 'border-slate-700' : 'border-gray-200'}`}>{group.pathCategory ? <Editable path={group.pathCategory} nowrap /> : group.category}</div><div className={`${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}>{group.pathSkills ? <Editable path={group.pathSkills} /> : group.skills.join(', ')}</div></div></ListEntry>))}</div></div>);
  }}
  ,'sidebar-bio': { id: 'sidebar-bio', name: 'Mini Bio', category: 'Sidebar', render: ({ data, Editable, isDark, Title }: any) => (
    <div className="snippet-anim cv-section">
      <Title titleKey="summary" overrideClass="hidden" />
      <div className="pl-3 border-l-2 cv-accent-border">
        <div className={`text-[0.9em] italic leading-relaxed ${isDark ? 'text-gray-300' : 'text-gray-600'}`}><Editable path="basics.summary" multiline /></div>
      </div>
    </div>
  )}
  ,'sidebar-key-stats': { id: 'sidebar-key-stats', name: 'Career Stats', category: 'Sidebar', render: ({ data, Editable, isDark, Title }: any) => {
    const stats = deriveCareerStats(data);
    return (
    <div className="snippet-anim cv-section">
      <Title titleKey="summary" overrideClass="hidden" />
      <div className="flex flex-col cv-gap-md">
        {[{val: stats.years, lbl:'Years Exp.', path: 'stats.years'},{val: stats.projects, lbl:'Projects', path: 'stats.projects'},{val: stats.industries, lbl:'Industries', path: 'stats.industries'}].map((item) => (
          <div key={item.path} className={`flex items-center gap-4 py-2 border-b ${isDark ? 'border-slate-800' : 'border-gray-100'}`}>
            <span className="text-[1.6em] font-black cv-accent-text leading-none w-12 text-right"><Editable path={item.path} overrideValue={item.val} nowrap /></span>
            <span className={`text-[9px] uppercase tracking-widest font-bold ${isDark ? 'text-gray-400' : 'text-gray-500'}`}>{item.lbl}</span>
          </div>
        ))}
      </div>
    </div>
    );
  }}
  ,'sidebar-tech-list': { id: 'sidebar-tech-list', name: 'Tech Stack List', category: 'Sidebar', render: ({ data, Editable, isDark, Title, readOnly }: any) => {
    const all = flattenSkillItems(data?.skills);
    if (all.length === 0) return null;
    return (<div className="snippet-anim cv-section"><Title titleKey="skills" /><div className="flex flex-col cv-gap-sm">{all.map((skill: any, i: number) => (<div key={i} className={`flex items-center gap-2 ${TYPOGRAPHY.body} ${isDark ? 'text-gray-300' : 'text-gray-700'}`}><span className="cv-accent-text text-[12px]">✓</span><Editable path={skill.pathSkills} overrideValue={skill.label} arrayIndex={skill.skillIndex} nowrap /></div>))}</div></div>);
  }}
  ,'sidebar-social-links': { id: 'sidebar-social-links', name: 'Social Links', category: 'Sidebar', render: ({ data, Editable, isDark, Title, showIcons, design }: any) => (
    <div className="snippet-anim cv-section">
      <Title titleKey="header" overrideClass="hidden" />
      <div className="flex flex-col cv-gap-sm">
        <ContactLinks data={data} Editable={Editable} isNarrow={true} showIcons={showIcons} design={design} align="justify-start" layout="col" />
      </div>
    </div>
  )}
};

export const SNIPPET_FAMILIES: Record<string, string[]> = {
  'standard': ['-standard'],
  'split': ['-split', '-columns', '-two-col'],
  'timeline': ['-timeline'],
  'compact': ['-compact', '-harvard', '-dense', 'minimal-list'],
  'accent': ['-accent', '-creative', '-ribbon', 'banner', 'pill', 'badges'],
  'card': ['-card', '-blocks', '-boxed', '-grid-cards'],
  'minimal': ['-minimal', '-clean']
};

export const ATS_SNIPPETS: string[] = [
  'header-minimal', 'header-executive',
  'summary-clean', 'summary-minimal-line',
  'experience-standard', 'experience-minimal-list', 'experience-harvard',
  'education-standard', 'education-minimal', 'education-harvard',
  'projects-standard', 'projects-minimal-list', 'projects-harvard',
  'skills-category-inline', 'skills-grouped', 'skills-compact-inline',
  'languages-minimal-list', 'languages-two-col',
  'interests-minimal-bold', 'interests-two-col',
  'certifications-minimal', 'certifications-harvard',
  'awards-minimal-list', 'awards-harvard'
];

// ==========================================
// 15+ PRO TEMPLATES REGISTRY
// ==========================================
export const CANVAS_TEMPLATES = [
  // Minimalist Single — the single-column house style, and the fallback every
  // unmapped legacy template resolves to. Its defaults are a deliberately dense,
  // print-like setting: Playfair Display at 10px with 0.7 line spacing, a 25px
  // page margin and NO section gap (the section headings carry their own
  // rhythm), 1px between entries, a black accent, and bullets rather than the
  // hybrid paragraph/bullet mix. Every one of these is a `preferred*` field so
  // the Design panel still overrides them per document.
  { id: 'tpl-1', name: 'Minimalist Single', type: '1-col', titleStyle: 'minimal', preferredSectionGap: 0, preferredItemGap: 1, preferredSpacing: 0.75, preferredFontSize: 11, preferredPageMargin: 25, preferredFont: 'Playfair Display', preferredAccentColor: '#000000', zones: { main: ['header-minimal', 'summary-clean', 'experience-standard', 'education-standard', 'projects-standard', 'skills-category-inline'] } },
  { id: 'tpl-2', name: 'Modern Split', type: '2-col', titleStyle: 'standard', preferredSectionGap: 18, preferredItemGap: 10, zones: { header: ['header-minimal'], left: ['experience-standard', 'projects-standard', 'education-standard'], right: ['summary-highlight', 'skills-pills', 'languages-comma'] } },
  { id: 'tpl-3', name: 'Professional Sidebar Left', type: 'sidebar-left', titleStyle: 'standard', sidebarTitleStyle: 'sidebar-default', preferredSidebarBgColor: '#f8fafc', preferredSectionGap: 14, preferredItemGap: 8, zones: { sidebar: ['header-avatar', 'sidebar-contact', 'skills-pills', 'languages-dots'], main: ['summary-clean', 'experience-standard', 'projects-compact', 'education-standard'] } },
  { id: 'tpl-4', name: 'Executive Sidebar Right', type: 'sidebar-right', titleStyle: 'minimal', sidebarTitleStyle: 'sidebar-default', preferredSidebarBgColor: '#f8fafc', preferredSectionGap: 14, preferredItemGap: 8, zones: { main: ['header-split', 'summary-clean', 'experience-timeline', 'education-standard'], sidebar: ['sidebar-contact', 'skills-category-inline', 'interests-pills'] } },
  { id: 'tpl-5', name: 'Two Column 50/50', type: '2-col', titleStyle: 'accent', preferredSectionGap: 16, preferredItemGap: 10, zones: { header: ['header-boxed'], left: ['experience-split'], right: ['education-split', 'projects-split', 'skills-tags'] } },
  { id: 'tpl-6', name: 'Harvard Executive', type: '1-col', titleStyle: 'standard', preferredSectionGap: 24, preferredItemGap: 12, zones: { main: ['header-executive', 'experience-harvard', 'projects-harvard', 'education-harvard', 'certifications-harvard'] } },
  { id: 'tpl-7', name: 'Designer Portfolio', type: '1-col', titleStyle: 'designer', preferredSectionGap: 20, preferredItemGap: 10, zones: { main: ['header-accent', 'summary-clean', 'experience-timeline', 'projects-timeline', 'skills-pills'] } },
  { id: 'tpl-8', name: 'Split Professional', type: '1-col', titleStyle: 'accent', preferredSectionGap: 20, preferredItemGap: 10, zones: { main: ['header-split', 'summary-clean', 'experience-split', 'projects-split', 'education-split', 'skills-dots'] } },
  { id: 'tpl-9', name: 'Creative Sidebar Left', type: 'sidebar-left-dark', titleStyle: 'minimal', sidebarTitleStyle: 'sidebar-default', preferredSidebarBgColor: '#1e293b', preferredSectionGap: 14, preferredItemGap: 8, zones: { sidebar: ['header-creative', 'sidebar-contact', 'skills-pills'], main: ['summary-highlight', 'experience-timeline', 'projects-compact', 'education-standard'] } },
  { id: 'tpl-10', name: 'Header & Right Sidebar', type: 'top-sidebar-right', titleStyle: 'standard', sidebarTitleStyle: 'sidebar-default', preferredSidebarBgColor: '#f8fafc', preferredSectionGap: 16, preferredItemGap: 8, zones: { header: ['header-split'], main: ['summary-clean', 'experience-standard', 'education-standard'], sidebar: ['sidebar-contact', 'skills-pills', 'languages-comma'] } },
  { id: 'tpl-11', name: 'Header & Left Sidebar', type: 'top-sidebar-left', titleStyle: 'minimal', sidebarTitleStyle: 'sidebar-default', preferredSidebarBgColor: '#f8fafc', preferredSectionGap: 16, preferredItemGap: 8, zones: { header: ['header-minimal'], sidebar: ['sidebar-contact', 'skills-pills'], main: ['summary-clean', 'experience-standard', 'education-standard'] } },
  { id: 'tpl-12', name: 'Modern Header Sidebar', type: 'top-sidebar-right', titleStyle: 'accent', sidebarTitleStyle: 'sidebar-default', preferredSidebarBgColor: '#f8fafc', preferredSectionGap: 16, preferredItemGap: 8, zones: { header: ['header-accent'], main: ['summary-highlight', 'experience-split', 'education-split'], sidebar: ['sidebar-contact', 'skills-pills'] } },
  { id: 'tpl-13', name: 'Dense One-Pager', type: 'hybrid-split', titleStyle: 'standard', preferredSectionGap: 10, preferredItemGap: 6, zones: { header: ['header-minimal'], main: ['summary-clean', 'experience-compact'], left: ['projects-compact', 'education-compact'], right: ['skills-category-inline', 'certifications-standard', 'awards-standard'] } },
  { id: 'tpl-14', name: 'Academic CV', type: '1-col', titleStyle: 'lines', preferredSectionGap: 24, preferredItemGap: 12, zones: { main: ['header-boxed', 'summary-clean', 'education-standard', 'experience-harvard', 'publications-standard', 'references-standard'] } },
  { id: 'tpl-15', name: 'Tech Lead Left Sidebar', type: 'sidebar-left-dark', titleStyle: 'standard', sidebarTitleStyle: 'designer', preferredSidebarBgColor: '#1e293b', preferredSectionGap: 14, preferredItemGap: 8, zones: { sidebar: ['header-avatar', 'sidebar-contact', 'skills-tags', 'languages-bars'], main: ['summary-quote', 'experience-split', 'projects-split', 'education-compact'] } }
];

export const TEMPLATE_CATEGORIES = [
  { id: 'single', name: 'Single Column', desc: 'Traditional top-to-bottom flow. Ideal for ATS compatibility.', types: ['1-col'], icon: <AlignJustify size={24}/> },
  { id: 'split', name: 'Split / Two Column', desc: 'Modern layouts separating your experience from secondary details.', types: ['2-col'], icon: <Columns size={24}/> },
  { id: 'header-sidebar', name: 'Header & Sidebar', desc: 'Full-width header combined with a compact side column.', types: ['top-sidebar-left', 'top-sidebar-right'], icon: <LayoutTemplate size={24}/> },
  { id: 'full-sidebar', name: 'Full Sidebar', desc: 'Continuous side panel that runs from top to bottom.', types: ['sidebar-left', 'sidebar-right', 'sidebar-left-dark', 'sidebar-right-dark'], icon: <Sidebar size={24}/> },
  { id: 'hybrid', name: 'Hybrid One-Pager', desc: 'Combines 1-column core sections with a 2-column bottom grid for density.', types: ['hybrid-split'], icon: <LayoutTemplate size={24}/> }
];

// --- HELPER FUNCTIONS ---
const getNestedValue = (obj: any, path: string) => path.split('.').reduce((acc: any, part: string) => acc && acc[part], obj);
const setNestedValue = (obj: any, path: string, value: any) => {
  const keys = path.split('.');
  const lastKey = keys.pop()!;
  const deepClone = JSON.parse(JSON.stringify(obj));
  const target = keys.reduce((acc: any, key: string) => acc[key], deepClone);
  target[lastKey] = value;
  return deepClone;
};
const generateId = () => Math.random().toString(36).substr(2, 9);
const escapeRegExp = (string: string) => string.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// ==========================================
