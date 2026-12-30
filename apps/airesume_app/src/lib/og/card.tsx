import { ImageResponse } from 'next/og'

/**
 * Shared Open Graph / Twitter card renderer.
 *
 * ⚠️ WHY EVERY ROUTE THAT SETS `openGraph` NEEDS ITS OWN `opengraph-image.tsx`
 *
 * Next applies a segment's `opengraph-image` file to that segment only. When a page exports its own
 * `openGraph` object, Next REPLACES the accumulated `openGraph` wholesale rather than merging it —
 * see `case 'openGraph'` in `node_modules/next/dist/lib/metadata/resolve-metadata.js`, which assigns
 * `newResolvedMetadata.openGraph = resolveOpenGraph(metadata.openGraph, ...)`. `resolveOpenGraph`
 * then sets `images` from that page's own `og.images`, so an inherited image is dropped.
 * `mergeStaticMetadata` (same file) is the only thing that puts `images` back, and it restores them
 * from a file convention **in the same segment** — it early-returns when that segment has no
 * metadata files, and `resolveStaticMetadata(tree[2])` only ever reads the current segment.
 *
 * Net effect: a single `app/opengraph-image.tsx` does NOT cover nested routes that declare their own
 * `openGraph`. It covers the homepage (same segment as the file) and any route that sets no
 * `openGraph` of its own. Every route that does set one needs its own card file — that is why the
 * routes under `app/features`, `app/templates`, `app/explore` and `app/ai-resume-builder` each ship
 * an `opengraph-image.tsx` that calls `renderOgCard` here.
 *
 * Drawn with Satori-safe flexbox + inline SVG only: zero external font/asset fetches that could 404
 * at build time. Aligns with the editorial alabaster-and-forest design language (#F7F5F0 + #013F2E
 * + #0E1A15). Next statically optimizes these at build time, and `twitter-image` falls back to them.
 */

/** 1200×630 is the 1.91:1 ratio both Open Graph and `summary_large_image` expect. */
export const OG_SIZE = { width: 1200, height: 630 } as const

export const OG_CONTENT_TYPE = 'image/png'

export type OgCardVariant = 'default' | 'job' | 'template' | 'profile'

const TOKENS = {
  bgCanvas: '#F7F5F0',
  bgCard: '#FFFFFF',
  bgSubtle: '#EFECE4',
  bgActionSoft: '#E8F3EE',
  bgActionWarm: '#F6ECC6',
  bgFooter: '#0E1A15',
  brandPrimary: '#013F2E',
  brandAccent: '#10B981',
  brandHighlight: '#84CC16',
  textPrimary: '#111827',
  textSecondary: '#4B5563',
  textMuted: '#7A766E',
  textOnDark: '#F3F5F2',
  textMutedOnDark: '#9CA3AF',
  borderHairline: '#DDD8CE',
  borderOnDark: '#22352C',
} as const

// Precomputed diagonal halftone dots for the bottom-right editorial accent (Satori-safe SVG).
const HALFTONE_DOTS: Array<{ cx: number; cy: number; r: number; o: number }> = []
for (let row = 0; row < 11; row++) {
  for (let col = 0; col < 11; col++) {
    const diag = row + col
    if (diag < 6 || diag > 18) continue
    HALFTONE_DOTS.push({
      cx: 18 + col * 28,
      cy: 18 + row * 28,
      r: diag >= 10 && diag <= 14 ? 4.2 : 2.6,
      o: diag >= 10 && diag <= 14 ? 0.14 : 0.08,
    })
  }
}

function renderRightPreviewCard(variant: OgCardVariant) {
  if (variant === 'job') {
    return (
      <div
        style={{
          width: 390,
          display: 'flex',
          flexDirection: 'column',
          background: TOKENS.bgCard,
          border: `1px solid ${TOKENS.borderHairline}`,
          borderRadius: 20,
          overflow: 'hidden',
          boxShadow: '0 16px 36px rgba(14, 26, 21, 0.08)',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '20px 24px',
            borderBottom: `1px solid ${TOKENS.borderHairline}`,
          }}
        >
          <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
            <div style={{ display: 'flex', fontSize: 13, fontWeight: 700, color: TOKENS.textMuted, letterSpacing: 1.4 }}>
              EARLY APPLICATION
            </div>
            <div style={{ display: 'flex', fontSize: 20, fontWeight: 700, color: TOKENS.textPrimary }}>
              Role Match Ready
            </div>
          </div>
          <div
            style={{
              display: 'flex',
              padding: '6px 12px',
              borderRadius: 999,
              background: TOKENS.bgActionSoft,
              color: TOKENS.brandPrimary,
              fontSize: 13,
              fontWeight: 700,
            }}
          >
            Top 100
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', padding: '20px 24px', gap: 14 }}>
          {[
            { label: 'Tailored ATS Resume', val: '94% fit' },
            { label: 'Role-Specific Answers', val: 'Drafted' },
            { label: 'Application Tracker', val: 'Synced' },
          ].map((row) => (
            <div
              key={row.label}
              style={{
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'space-between',
                padding: '10px 14px',
                borderRadius: 10,
                background: TOKENS.bgCanvas,
                border: `1px solid ${TOKENS.borderHairline}`,
              }}
            >
              <div style={{ display: 'flex', fontSize: 15, fontWeight: 600, color: TOKENS.textPrimary }}>
                {row.label}
              </div>
              <div style={{ display: 'flex', fontSize: 14, fontWeight: 700, color: TOKENS.brandPrimary }}>
                {row.val}
              </div>
            </div>
          ))}
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '15px 24px',
            background: TOKENS.bgActionWarm,
            borderTop: `1px solid ${TOKENS.borderHairline}`,
            fontSize: 15,
            fontWeight: 700,
            color: TOKENS.textPrimary,
          }}
        >
          Review &amp; Apply →
        </div>
      </div>
    )
  }

  if (variant === 'template') {
    return (
      <div
        style={{
          width: 390,
          display: 'flex',
          flexDirection: 'column',
          background: TOKENS.bgCard,
          border: `1px solid ${TOKENS.borderHairline}`,
          borderRadius: 20,
          overflow: 'hidden',
          boxShadow: '0 16px 36px rgba(14, 26, 21, 0.08)',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '18px 24px',
            borderBottom: `1px solid ${TOKENS.borderHairline}`,
            background: TOKENS.bgSubtle,
          }}
        >
          <div style={{ display: 'flex', fontSize: 15, fontWeight: 700, color: TOKENS.brandPrimary }}>
            ATS-Safe Blueprint
          </div>
          <div
            style={{
              display: 'flex',
              padding: '5px 12px',
              borderRadius: 999,
              background: TOKENS.brandPrimary,
              color: TOKENS.textOnDark,
              fontSize: 12,
              fontWeight: 700,
            }}
          >
            100% Parseable
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', padding: '22px 24px', gap: 14 }}>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', width: 170, height: 14, borderRadius: 4, background: TOKENS.brandPrimary }} />
            <div style={{ display: 'flex', width: 250, height: 9, borderRadius: 4, background: TOKENS.borderHairline }} />
          </div>
          <div style={{ display: 'flex', height: 1, background: TOKENS.borderHairline }} />
          <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
            <div style={{ display: 'flex', width: 110, height: 10, borderRadius: 4, background: TOKENS.brandAccent }} />
            <div style={{ display: 'flex', width: '100%', height: 9, borderRadius: 4, background: TOKENS.bgSubtle }} />
            <div style={{ display: 'flex', width: '88%', height: 9, borderRadius: 4, background: TOKENS.bgSubtle }} />
          </div>
          <div style={{ display: 'flex', gap: 8, marginTop: 4 }}>
            {['Executive', 'Minimal', 'Modern'].map((tag) => (
              <div
                key={tag}
                style={{
                  display: 'flex',
                  padding: '6px 12px',
                  borderRadius: 8,
                  border: `1px solid ${TOKENS.borderHairline}`,
                  background: TOKENS.bgCanvas,
                  fontSize: 13,
                  fontWeight: 600,
                  color: TOKENS.textSecondary,
                }}
              >
                {tag}
              </div>
            ))}
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '15px 24px',
            background: TOKENS.bgActionSoft,
            borderTop: `1px solid ${TOKENS.borderHairline}`,
            fontSize: 15,
            fontWeight: 700,
            color: TOKENS.brandPrimary,
          }}
        >
          Customize Free →
        </div>
      </div>
    )
  }

  if (variant === 'profile') {
    return (
      <div
        style={{
          width: 390,
          display: 'flex',
          flexDirection: 'column',
          background: TOKENS.bgCard,
          border: `1px solid ${TOKENS.borderHairline}`,
          borderRadius: 20,
          overflow: 'hidden',
          boxShadow: '0 16px 36px rgba(14, 26, 21, 0.08)',
        }}
      >
        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            gap: 16,
            padding: '22px 24px',
            borderBottom: `1px solid ${TOKENS.borderHairline}`,
          }}
        >
          <div
            style={{
              width: 52,
              height: 52,
              borderRadius: 999,
              background: TOKENS.brandPrimary,
              display: 'flex',
              alignItems: 'center',
              justifyContent: 'center',
              color: TOKENS.textOnDark,
              fontSize: 22,
              fontWeight: 700,
            }}
          >
            CV
          </div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
            <div style={{ display: 'flex', fontSize: 18, fontWeight: 700, color: TOKENS.textPrimary }}>
              Candidate Portfolio
            </div>
            <div style={{ display: 'flex', fontSize: 13, color: TOKENS.textMuted }}>
              Verified Experience &amp; Skills
            </div>
          </div>
        </div>

        <div style={{ display: 'flex', flexDirection: 'column', padding: '20px 24px', gap: 12 }}>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {['Experience', 'Projects', 'Skills', 'ATS Ready'].map((chip) => (
              <div
                key={chip}
                style={{
                  display: 'flex',
                  padding: '7px 13px',
                  borderRadius: 8,
                  background: TOKENS.bgCanvas,
                  border: `1px solid ${TOKENS.borderHairline}`,
                  fontSize: 14,
                  fontWeight: 600,
                  color: TOKENS.textPrimary,
                }}
              >
                {chip}
              </div>
            ))}
          </div>
        </div>

        <div
          style={{
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'center',
            padding: '15px 24px',
            background: TOKENS.bgActionSoft,
            borderTop: `1px solid ${TOKENS.borderHairline}`,
            fontSize: 15,
            fontWeight: 700,
            color: TOKENS.brandPrimary,
          }}
        >
          View Profile →
        </div>
      </div>
    )
  }

  // Default: Pattern B editorial ATS readiness card
  return (
    <div
      style={{
        width: 390,
        display: 'flex',
        flexDirection: 'column',
        background: TOKENS.bgCard,
        border: `1px solid ${TOKENS.borderHairline}`,
        borderRadius: 20,
        overflow: 'hidden',
        boxShadow: '0 16px 36px rgba(14, 26, 21, 0.08)',
      }}
    >
      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'space-between',
          padding: '20px 24px',
          borderBottom: `1px solid ${TOKENS.borderHairline}`,
        }}
      >
        <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
          <div style={{ display: 'flex', fontSize: 12, fontWeight: 700, color: TOKENS.textMuted, letterSpacing: 1.4 }}>
            ATS SCORE
          </div>
          <div style={{ display: 'flex', alignItems: 'baseline', gap: 8 }}>
            <span style={{ fontSize: 18, color: TOKENS.textMuted }}>68%</span>
            <span style={{ fontSize: 16, color: TOKENS.textMuted }}>→</span>
            <span style={{ fontSize: 28, fontWeight: 800, color: TOKENS.brandPrimary }}>94%</span>
          </div>
        </div>
        <div
          style={{
            display: 'flex',
            padding: '6px 12px',
            borderRadius: 999,
            background: TOKENS.bgActionSoft,
            color: TOKENS.brandPrimary,
            fontSize: 13,
            fontWeight: 700,
          }}
        >
          Keyword Aligned
        </div>
      </div>

      <div style={{ display: 'flex', flexDirection: 'column', padding: '18px 24px', gap: 12 }}>
        <div style={{ display: 'flex', fontSize: 14, color: TOKENS.textSecondary, lineHeight: 1.45 }}>
          Job-tailored resume bullets, ATS-safe structure, and pipeline tracking in one place.
        </div>
        <div style={{ display: 'flex', gap: 8 }}>
          {['ATS Safe', 'Tailored CV', 'Tracked'].map((chip) => (
            <div
              key={chip}
              style={{
                display: 'flex',
                padding: '6px 11px',
                borderRadius: 8,
                background: TOKENS.bgCanvas,
                border: `1px solid ${TOKENS.borderHairline}`,
                fontSize: 13,
                fontWeight: 600,
                color: TOKENS.textPrimary,
              }}
            >
              {chip}
            </div>
          ))}
        </div>
      </div>

      <div
        style={{
          display: 'flex',
          alignItems: 'center',
          justifyContent: 'center',
          padding: '15px 24px',
          background: TOKENS.bgActionSoft,
          borderTop: `1px solid ${TOKENS.borderHairline}`,
          fontSize: 15,
          fontWeight: 700,
          color: TOKENS.brandPrimary,
        }}
      >
        Start Tailoring →
      </div>
    </div>
  )
}

export function renderOgCard({
  eyebrow,
  title,
  subtitle,
  ctaLabel = 'Build Your Resume →',
  cardVariant = 'default',
}: {
  /** Optional short section label, e.g. "TEMPLATES". Rendered as an editorial eyebrow pill. */
  eyebrow?: string
  title: string
  subtitle: string
  ctaLabel?: string
  cardVariant?: OgCardVariant
}) {
  return new ImageResponse(
    (
      <div
        style={{
          width: '100%',
          height: '100%',
          display: 'flex',
          flexDirection: 'column',
          justifyContent: 'space-between',
          background: TOKENS.bgCanvas,
          position: 'relative',
          overflow: 'hidden',
        }}
      >
        {/* Subtle halftone dot-matrix architectural accent on right canvas */}
        <svg
          width="330"
          height="330"
          viewBox="0 0 330 330"
          style={{
            position: 'absolute',
            right: 16,
            bottom: 72,
          }}
        >
          {HALFTONE_DOTS.map((d, idx) => (
            <circle key={idx} cx={d.cx} cy={d.cy} r={d.r} fill={TOKENS.brandPrimary} opacity={d.o} />
          ))}
        </svg>

        {/* Main 2-column editorial hero */}
        <div
          style={{
            flex: 1,
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
            padding: '52px 68px 40px 68px',
            gap: 44,
          }}
        >
          {/* Left column: Eyebrow, sharp serif-style display headline, concise subtitle, solid CTA */}
          <div
            style={{
              flex: 1,
              display: 'flex',
              flexDirection: 'column',
              alignItems: 'flex-start',
              justifyContent: 'center',
              gap: 20,
            }}
          >
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div
                style={{
                  display: 'flex',
                  padding: '7px 16px',
                  borderRadius: 999,
                  background: TOKENS.bgSubtle,
                  border: `1px solid ${TOKENS.borderHairline}`,
                  color: TOKENS.brandPrimary,
                  fontSize: 15,
                  fontWeight: 700,
                  letterSpacing: 1.8,
                }}
              >
                {eyebrow || 'CAREER & APPLICATION AGENT'}
              </div>
            </div>

            <div
              style={{
                display: 'flex',
                fontSize: title.length > 34 ? 50 : 58,
                fontWeight: 800,
                color: TOKENS.textPrimary,
                lineHeight: 1.08,
                letterSpacing: -1.8,
                maxWidth: 640,
              }}
            >
              {title}
            </div>

            <div
              style={{
                display: 'flex',
                fontSize: 23,
                color: TOKENS.textSecondary,
                lineHeight: 1.42,
                maxWidth: 610,
              }}
            >
              {subtitle}
            </div>

            <div
              style={{
                display: 'flex',
                marginTop: 6,
                padding: '14px 26px',
                borderRadius: 8,
                background: TOKENS.brandPrimary,
                color: TOKENS.textOnDark,
                fontSize: 19,
                fontWeight: 700,
              }}
            >
              {ctaLabel}
            </div>
          </div>

          {/* Right column: Editorial preview card matching email Pattern B */}
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {renderRightPreviewCard(cardVariant)}
          </div>
        </div>

        {/* Dark architectural footer bar matching the email system (#0E1A15) */}
        <div
          style={{
            height: 82,
            width: '100%',
            background: TOKENS.bgFooter,
            borderTop: `1px solid ${TOKENS.borderOnDark}`,
            padding: '0 68px',
            display: 'flex',
            alignItems: 'center',
            justifyContent: 'space-between',
          }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
            <svg width="28" height="28" viewBox="0 0 32 32">
              <rect width="32" height="32" rx="7" fill={TOKENS.brandPrimary} />
              <path
                d="M10 22L22 10M22 10H13M22 10V19"
                stroke={TOKENS.brandHighlight}
                strokeWidth="2.8"
                strokeLinecap="round"
                strokeLinejoin="round"
              />
            </svg>
            <div style={{ display: 'flex', fontSize: 23, fontWeight: 700, color: TOKENS.textOnDark, letterSpacing: 0.4 }}>
              AIResume
            </div>
          </div>

          <div style={{ display: 'flex', alignItems: 'center', gap: 20 }}>
            <div style={{ display: 'flex', fontSize: 18, color: TOKENS.textMutedOnDark }}>
              buildairesume.com
            </div>
            <div
              style={{
                display: 'flex',
                fontSize: 16,
                fontWeight: 700,
                color: TOKENS.brandHighlight,
              }}
            >
              Build · Match · Apply
            </div>
          </div>
        </div>
      </div>
    ),
    { ...OG_SIZE }
  )
}
