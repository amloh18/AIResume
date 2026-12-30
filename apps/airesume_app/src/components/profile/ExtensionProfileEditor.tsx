'use client';

import React, { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import {
  Save,
  Plus,
  Trash2,
  Copy,
  Check,
  Loader2,
  Sparkles,
  User as UserIcon,
  MapPin,
  Link2,
  Briefcase,
  Sliders,
  MessageSquareText,
  ArrowLeft,
} from 'lucide-react';
import toast from '@/lib/hot-toast';
import { authenticatedFetch } from '@/lib/utils/apiUtils';

interface AnswerBankItem {
  id?: string;
  question: string;
  answer: string;
  source?: string;
  updatedAt?: string;
}

interface ExtensionProfileState {
  identity: {
    firstName: string;
    lastName: string;
    fullName: string;
    email: string;
    phone: string;
    dateOfBirth: string;
    gender: string;
    nationality: string;
  };
  address: {
    line1: string;
    city: string;
    state: string;
    postalCode: string;
    country: string;
    countryCode: string;
    raw: string;
  };
  links: {
    linkedin: string;
    github: string;
    website: string;
    portfolio: string;
  };
  headline: {
    currentTitle: string;
    currentCompany: string;
    summary: string;
    industry: string;
    experienceLevel: string;
  };
  preferences: {
    expectedSalary: string;
    salaryMin: string;
    salaryCurrency: string;
    noticePeriodDays: string;
    needsSponsorship: boolean;
    willingToRelocate: boolean;
    targetRolesText: string;
    locationsText: string;
    workplaceTypes: string[];
  };
  skillsText: string;
}

interface PlanSummary {
  plan: string;
  planName: string;
  subscriptionStatus: string;
  aiAllowed: boolean;
  limits: { ai?: number; autoApplications?: number };
  usage: { ai?: number; autoApplications?: number };
}

const EMPTY_PROFILE: ExtensionProfileState = {
  identity: {
    firstName: '',
    lastName: '',
    fullName: '',
    email: '',
    phone: '',
    dateOfBirth: '',
    gender: '',
    nationality: '',
  },
  address: {
    line1: '',
    city: '',
    state: '',
    postalCode: '',
    country: '',
    countryCode: '',
    raw: '',
  },
  links: {
    linkedin: '',
    github: '',
    website: '',
    portfolio: '',
  },
  headline: {
    currentTitle: '',
    currentCompany: '',
    summary: '',
    industry: '',
    experienceLevel: '',
  },
  preferences: {
    expectedSalary: '',
    salaryMin: '',
    salaryCurrency: 'USD',
    noticePeriodDays: '',
    needsSponsorship: false,
    willingToRelocate: false,
    targetRolesText: '',
    locationsText: '',
    workplaceTypes: [],
  },
  skillsText: '',
};

function parseCsvList(raw: string): string[] {
  return raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
}

function hydrateProfileState(raw: any): ExtensionProfileState {
  const id = raw?.identity || {};
  const addr = raw?.address || {};
  const links = raw?.links || {};
  const head = raw?.headline || {};
  const prefs = raw?.preferences || {};

  return {
    identity: {
      firstName: id.firstName || '',
      lastName: id.lastName || '',
      fullName: id.fullName || '',
      email: id.email || '',
      phone: id.phone || '',
      dateOfBirth: id.dateOfBirth || '',
      gender: id.gender || '',
      nationality: id.nationality || '',
    },
    address: {
      line1: addr.line1 || '',
      city: addr.city || '',
      state: addr.state || '',
      postalCode: addr.postalCode || '',
      country: addr.country || '',
      countryCode: addr.countryCode || '',
      raw: addr.raw || '',
    },
    links: {
      linkedin: links.linkedin || '',
      github: links.github || '',
      website: links.website || '',
      portfolio: links.portfolio || '',
    },
    headline: {
      currentTitle: head.currentTitle || '',
      currentCompany: head.currentCompany || '',
      summary: head.summary || '',
      industry: head.industry || '',
      experienceLevel: head.experienceLevel || '',
    },
    preferences: {
      expectedSalary: prefs.expectedSalary || '',
      salaryMin: typeof prefs.salaryMin === 'number' ? String(prefs.salaryMin) : '',
      salaryCurrency: prefs.salaryCurrency || 'USD',
      noticePeriodDays: typeof prefs.noticePeriodDays === 'number' ? String(prefs.noticePeriodDays) : '',
      needsSponsorship: Boolean(prefs.needsSponsorship),
      willingToRelocate: Boolean(prefs.willingToRelocate),
      targetRolesText: Array.isArray(prefs.targetRoles) ? prefs.targetRoles.join(', ') : '',
      locationsText: Array.isArray(prefs.locations) ? prefs.locations.join(', ') : '',
      workplaceTypes: Array.isArray(prefs.workplaceTypes) ? prefs.workplaceTypes : [],
    },
    skillsText: Array.isArray(raw?.skills) ? raw.skills.join(', ') : '',
  };
}

export default function ExtensionProfileEditor() {
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [form, setForm] = useState<ExtensionProfileState>(EMPTY_PROFILE);
  const [answerBank, setAnswerBank] = useState<AnswerBankItem[]>([]);
  const [planSummary, setPlanSummary] = useState<PlanSummary | null>(null);
  const [copiedIndex, setCopiedIndex] = useState<number | null>(null);

  const loadProfile = useCallback(async () => {
    setLoading(true);
    try {
      const res = await authenticatedFetch('/api/extension/profile');
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || data?.error || 'Failed to load profile');
      }
      setForm(hydrateProfileState(data.profile));
      const bank = Array.isArray(data.answerBank)
        ? data.answerBank
        : Array.isArray(data.profile?.answerBank)
          ? data.profile.answerBank
          : [];
      setAnswerBank(bank);
      setPlanSummary({
        plan: data.plan || 'free',
        planName: data.planName || data.plan || 'Free',
        subscriptionStatus: data.subscriptionStatus || 'inactive',
        aiAllowed: Boolean(data.aiAllowed),
        limits: data.limits || {},
        usage: data.usage || {},
      });
    } catch (err: any) {
      toast.error(err?.message || 'Failed to load application profile');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadProfile();
  }, [loadProfile]);

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      const cleanedAnswerBank = answerBank
        .map((item) => ({
          ...item,
          question: item.question.trim(),
          answer: item.answer.trim(),
        }))
        .filter((item) => item.question.length > 0);

      const parsedSalaryMin = form.preferences.salaryMin.trim()
        ? Number(form.preferences.salaryMin)
        : undefined;
      const parsedNotice = form.preferences.noticePeriodDays.trim()
        ? Number(form.preferences.noticePeriodDays)
        : undefined;

      const payload = {
        profile: {
          identity: {
            firstName: form.identity.firstName,
            lastName: form.identity.lastName,
            fullName: [form.identity.firstName, form.identity.lastName].filter(Boolean).join(' ').trim(),
            phone: form.identity.phone,
            dateOfBirth: form.identity.dateOfBirth,
            gender: form.identity.gender,
            nationality: form.identity.nationality,
          },
          address: form.address,
          links: form.links,
          headline: form.headline,
          preferences: {
            expectedSalary: form.preferences.expectedSalary,
            ...(parsedSalaryMin !== undefined && Number.isFinite(parsedSalaryMin)
              ? { salaryMin: parsedSalaryMin }
              : {}),
            salaryCurrency: form.preferences.salaryCurrency,
            ...(parsedNotice !== undefined && Number.isFinite(parsedNotice)
              ? { noticePeriodDays: parsedNotice }
              : {}),
            needsSponsorship: form.preferences.needsSponsorship,
            willingToRelocate: form.preferences.willingToRelocate,
            targetRoles: parseCsvList(form.preferences.targetRolesText),
            locations: parseCsvList(form.preferences.locationsText),
            workplaceTypes: form.preferences.workplaceTypes,
          },
          skills: parseCsvList(form.skillsText),
        },
        answerBank: cleanedAnswerBank,
      };

      const res = await authenticatedFetch('/api/extension/profile', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (!res.ok || !data?.success) {
        throw new Error(data?.message || data?.error || 'Failed to save changes');
      }

      setForm(hydrateProfileState(data.profile));
      setAnswerBank(Array.isArray(data.answerBank) ? data.answerBank : cleanedAnswerBank);
      toast.success('Application form & Answer Bank saved');
    } catch (err: any) {
      toast.error(err?.message || 'Failed to save profile');
    } finally {
      setSaving(false);
    }
  };

  const toggleWorkplace = (mode: string) => {
    setForm((prev) => {
      const exists = prev.preferences.workplaceTypes.includes(mode);
      const next = exists
        ? prev.preferences.workplaceTypes.filter((w) => w !== mode)
        : [...prev.preferences.workplaceTypes, mode];
      return {
        ...prev,
        preferences: { ...prev.preferences, workplaceTypes: next },
      };
    });
  };

  const handleAddQa = () => {
    setAnswerBank((prev) => [
      ...prev,
      {
        id: `qa_${Date.now()}`,
        question: '',
        answer: '',
        source: 'manual',
        updatedAt: new Date().toISOString(),
      },
    ]);
  };

  const handleCopyQa = async (answer: string, idx: number) => {
    if (!answer) return;
    try {
      await navigator.clipboard?.writeText(answer);
      setCopiedIndex(idx);
      setTimeout(() => setCopiedIndex((cur) => (cur === idx ? null : cur)), 1800);
      toast.success('Copied to clipboard');
    } catch {
      toast.error('Failed to copy');
    }
  };

  if (loading) {
    return (
      <div className="flex min-h-[60vh] items-center justify-center">
        <Loader2 className="h-7 w-7 animate-spin text-[#013f2e] dark:text-emerald-400" />
      </div>
    );
  }

  return (
    <form onSubmit={handleSave} className="mx-auto max-w-4xl space-y-6 px-4 py-8 sm:px-6">
      {/* Header */}
      <div className="flex flex-col gap-4 sm:flex-row sm:items-center sm:justify-between">
        <div>
          <Link
            href="/dashboard/jobs"
            className="mb-2 inline-flex items-center gap-1.5 text-xs font-semibold text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white"
          >
            <ArrowLeft className="h-3.5 w-3.5" />
            Back to Jobs Hub
          </Link>
          <h1 className="text-2xl font-black tracking-tight text-gray-900 dark:text-white">
            Application Form &amp; Answer Bank
          </h1>
          <p className="mt-1 text-sm text-gray-600 dark:text-gray-400">
            Synced automatically with your BuildAIResume browser extension and Auto-Apply forms.
          </p>
        </div>

        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#013f2e] px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:brightness-95 disabled:opacity-60"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          <span>{saving ? 'Saving...' : 'Save Changes'}</span>
        </button>
      </div>

      {/* Plan Status Strip */}
      {planSummary && (
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-gray-200 bg-white px-5 py-3.5 shadow-sm dark:border-white/10 dark:bg-white/5">
          <div className="flex items-center gap-2.5">
            <Sparkles className="h-4 w-4 text-[#013f2e] dark:text-emerald-400" />
            <span className="text-sm font-bold text-gray-900 dark:text-white">
              {planSummary.planName}
            </span>
            <span className="rounded-full bg-gray-100 px-2.5 py-0.5 text-[11px] font-semibold capitalize text-gray-700 dark:bg-white/10 dark:text-gray-300">
              {planSummary.subscriptionStatus}
            </span>
          </div>
          <div className="flex flex-wrap items-center gap-4 text-xs text-gray-600 dark:text-gray-400">
            <span>
              Extension AI Answers:{' '}
              <strong className="text-gray-900 dark:text-white">
                {planSummary.aiAllowed
                  ? planSummary.limits.ai === -1
                    ? 'Unlimited'
                    : `${planSummary.usage.ai ?? 0} / ${planSummary.limits.ai ?? 0}`
                  : 'Upgrade to Starter Yearly or Focused'}
              </strong>
            </span>
            <span>
              Auto-Apply:{' '}
              <strong className="text-gray-900 dark:text-white">
                {planSummary.limits.autoApplications === -1
                  ? 'Unlimited'
                  : `${planSummary.usage.autoApplications ?? 0} / ${planSummary.limits.autoApplications ?? 0}`}
              </strong>
            </span>
          </div>
        </div>
      )}

      {/* Identity */}
      <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-white/5">
        <div className="mb-4 flex items-center gap-2">
          <UserIcon className="h-4 w-4 text-[#013f2e] dark:text-emerald-400" />
          <h2 className="text-sm font-bold uppercase tracking-wider text-gray-700 dark:text-gray-200">
            Identity &amp; Contact
          </h2>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label="First Name"
            value={form.identity.firstName}
            onChange={(v) => setForm((p) => ({ ...p, identity: { ...p.identity, firstName: v } }))}
          />
          <Field
            label="Last Name"
            value={form.identity.lastName}
            onChange={(v) => setForm((p) => ({ ...p, identity: { ...p.identity, lastName: v } }))}
          />
          <Field label="Account Email" value={form.identity.email} disabled />
          <Field
            label="Phone"
            value={form.identity.phone}
            onChange={(v) => setForm((p) => ({ ...p, identity: { ...p.identity, phone: v } }))}
          />
          <Field
            label="Date of Birth"
            placeholder="YYYY-MM-DD"
            value={form.identity.dateOfBirth}
            onChange={(v) => setForm((p) => ({ ...p, identity: { ...p.identity, dateOfBirth: v } }))}
          />
          <Field
            label="Gender (optional)"
            value={form.identity.gender}
            onChange={(v) => setForm((p) => ({ ...p, identity: { ...p.identity, gender: v } }))}
          />
          <Field
            label="Nationality"
            value={form.identity.nationality}
            onChange={(v) => setForm((p) => ({ ...p, identity: { ...p.identity, nationality: v } }))}
          />
        </div>
      </section>

      {/* Address */}
      <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-white/5">
        <div className="mb-4 flex items-center gap-2">
          <MapPin className="h-4 w-4 text-[#013f2e] dark:text-emerald-400" />
          <h2 className="text-sm font-bold uppercase tracking-wider text-gray-700 dark:text-gray-200">
            Address &amp; Location
          </h2>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label="Street Address"
            value={form.address.line1}
            onChange={(v) => setForm((p) => ({ ...p, address: { ...p.address, line1: v } }))}
          />
          <Field
            label="Display Location"
            placeholder="e.g. London, UK"
            value={form.address.raw}
            onChange={(v) => setForm((p) => ({ ...p, address: { ...p.address, raw: v } }))}
          />
          <Field
            label="City"
            value={form.address.city}
            onChange={(v) => setForm((p) => ({ ...p, address: { ...p.address, city: v } }))}
          />
          <Field
            label="State / Region"
            value={form.address.state}
            onChange={(v) => setForm((p) => ({ ...p, address: { ...p.address, state: v } }))}
          />
          <Field
            label="Postal Code"
            value={form.address.postalCode}
            onChange={(v) => setForm((p) => ({ ...p, address: { ...p.address, postalCode: v } }))}
          />
          <Field
            label="Country"
            value={form.address.country}
            onChange={(v) => setForm((p) => ({ ...p, address: { ...p.address, country: v } }))}
          />
        </div>
      </section>

      {/* Links */}
      <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-white/5">
        <div className="mb-4 flex items-center gap-2">
          <Link2 className="h-4 w-4 text-[#013f2e] dark:text-emerald-400" />
          <h2 className="text-sm font-bold uppercase tracking-wider text-gray-700 dark:text-gray-200">
            Links
          </h2>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label="LinkedIn URL"
            value={form.links.linkedin}
            onChange={(v) => setForm((p) => ({ ...p, links: { ...p.links, linkedin: v } }))}
          />
          <Field
            label="GitHub URL"
            value={form.links.github}
            onChange={(v) => setForm((p) => ({ ...p, links: { ...p.links, github: v } }))}
          />
          <Field
            label="Website"
            value={form.links.website}
            onChange={(v) => setForm((p) => ({ ...p, links: { ...p.links, website: v } }))}
          />
          <Field
            label="Portfolio URL"
            value={form.links.portfolio}
            onChange={(v) => setForm((p) => ({ ...p, links: { ...p.links, portfolio: v } }))}
          />
        </div>
      </section>

      {/* Headline & Skills */}
      <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-white/5">
        <div className="mb-4 flex items-center gap-2">
          <Briefcase className="h-4 w-4 text-[#013f2e] dark:text-emerald-400" />
          <h2 className="text-sm font-bold uppercase tracking-wider text-gray-700 dark:text-gray-200">
            Professional Profile &amp; Skills
          </h2>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label="Current Title"
            value={form.headline.currentTitle}
            onChange={(v) => setForm((p) => ({ ...p, headline: { ...p.headline, currentTitle: v } }))}
          />
          <Field
            label="Current Company"
            value={form.headline.currentCompany}
            onChange={(v) => setForm((p) => ({ ...p, headline: { ...p.headline, currentCompany: v } }))}
          />
          <Field
            label="Industry"
            value={form.headline.industry}
            onChange={(v) => setForm((p) => ({ ...p, headline: { ...p.headline, industry: v } }))}
          />
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-gray-700 dark:text-gray-300">
              Experience Level
            </label>
            <select
              value={form.headline.experienceLevel}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  headline: { ...p.headline, experienceLevel: e.target.value },
                }))
              }
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 focus:border-[#013f2e] focus:outline-none dark:border-white/10 dark:bg-black/30 dark:text-white"
            >
              <option value="">Select level</option>
              <option value="entry">Entry</option>
              <option value="mid">Mid</option>
              <option value="senior">Senior</option>
              <option value="executive">Executive</option>
            </select>
          </div>
          <div className="sm:col-span-2">
            <label className="mb-1.5 block text-xs font-semibold text-gray-700 dark:text-gray-300">
              Summary
            </label>
            <textarea
              rows={3}
              value={form.headline.summary}
              onChange={(e) =>
                setForm((p) => ({ ...p, headline: { ...p.headline, summary: e.target.value } }))
              }
              className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 focus:border-[#013f2e] focus:outline-none dark:border-white/10 dark:bg-black/30 dark:text-white"
            />
          </div>
          <div className="sm:col-span-2">
            <Field
              label="Skills (comma-separated)"
              placeholder="TypeScript, React, Node.js, PostgreSQL"
              value={form.skillsText}
              onChange={(v) => setForm((p) => ({ ...p, skillsText: v }))}
            />
          </div>
        </div>
      </section>

      {/* Preferences */}
      <section className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-white/5">
        <div className="mb-4 flex items-center gap-2">
          <Sliders className="h-4 w-4 text-[#013f2e] dark:text-emerald-400" />
          <h2 className="text-sm font-bold uppercase tracking-wider text-gray-700 dark:text-gray-200">
            Application Preferences
          </h2>
        </div>
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <Field
            label="Target Roles (comma-separated)"
            value={form.preferences.targetRolesText}
            onChange={(v) =>
              setForm((p) => ({ ...p, preferences: { ...p.preferences, targetRolesText: v } }))
            }
          />
          <Field
            label="Preferred Locations (comma-separated)"
            value={form.preferences.locationsText}
            onChange={(v) =>
              setForm((p) => ({ ...p, preferences: { ...p.preferences, locationsText: v } }))
            }
          />
          <Field
            label="Expected Salary"
            placeholder="e.g. $120,000 - $140,000"
            value={form.preferences.expectedSalary}
            onChange={(v) =>
              setForm((p) => ({ ...p, preferences: { ...p.preferences, expectedSalary: v } }))
            }
          />
          <div className="grid grid-cols-2 gap-3">
            <Field
              label="Min Salary"
              type="number"
              value={form.preferences.salaryMin}
              onChange={(v) =>
                setForm((p) => ({ ...p, preferences: { ...p.preferences, salaryMin: v } }))
              }
            />
            <div>
              <label className="mb-1.5 block text-xs font-semibold text-gray-700 dark:text-gray-300">
                Currency
              </label>
              <select
                value={form.preferences.salaryCurrency}
                onChange={(e) =>
                  setForm((p) => ({
                    ...p,
                    preferences: { ...p.preferences, salaryCurrency: e.target.value },
                  }))
                }
                className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 focus:border-[#013f2e] focus:outline-none dark:border-white/10 dark:bg-black/30 dark:text-white"
              >
                <option value="USD">USD</option>
                <option value="GBP">GBP</option>
                <option value="EUR">EUR</option>
                <option value="INR">INR</option>
                <option value="INR_LPA">INR_LPA</option>
              </select>
            </div>
          </div>
          <Field
            label="Notice Period (days)"
            type="number"
            value={form.preferences.noticePeriodDays}
            onChange={(v) =>
              setForm((p) => ({ ...p, preferences: { ...p.preferences, noticePeriodDays: v } }))
            }
          />
          <div>
            <label className="mb-1.5 block text-xs font-semibold text-gray-700 dark:text-gray-300">
              Workplace Types
            </label>
            <div className="flex flex-wrap gap-2 pt-1">
              {['remote', 'hybrid', 'onsite'].map((mode) => {
                const active = form.preferences.workplaceTypes.includes(mode);
                return (
                  <button
                    key={mode}
                    type="button"
                    onClick={() => toggleWorkplace(mode)}
                    className={`rounded-lg border px-3 py-1.5 text-xs font-semibold capitalize transition ${
                      active
                        ? 'border-[#013f2e] bg-[#013f2e] text-white'
                        : 'border-gray-200 bg-white text-gray-700 hover:bg-gray-50 dark:border-white/10 dark:bg-white/5 dark:text-gray-300'
                    }`}
                  >
                    {mode}
                  </button>
                );
              })}
            </div>
          </div>
          <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
            <input
              type="checkbox"
              checked={form.preferences.needsSponsorship}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  preferences: { ...p.preferences, needsSponsorship: e.target.checked },
                }))
              }
              className="h-4 w-4 rounded border-gray-300 text-[#013f2e]"
            />
            Require visa sponsorship
          </label>
          <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300">
            <input
              type="checkbox"
              checked={form.preferences.willingToRelocate}
              onChange={(e) =>
                setForm((p) => ({
                  ...p,
                  preferences: { ...p.preferences, willingToRelocate: e.target.checked },
                }))
              }
              className="h-4 w-4 rounded border-gray-300 text-[#013f2e]"
            />
            Willing to relocate
          </label>
        </div>
      </section>

      {/* Answer Bank */}
      <section
        id="answer-bank"
        className="rounded-2xl border border-gray-200 bg-white p-5 shadow-sm dark:border-white/10 dark:bg-white/5"
      >
        <div className="mb-4 flex items-center justify-between gap-3">
          <div className="flex items-center gap-2">
            <MessageSquareText className="h-4 w-4 text-[#013f2e] dark:text-emerald-400" />
            <h2 className="text-sm font-bold uppercase tracking-wider text-gray-700 dark:text-gray-200">
              Answer Bank ({answerBank.length})
            </h2>
          </div>
          <button
            type="button"
            onClick={handleAddQa}
            className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-xs font-bold text-gray-700 transition hover:bg-gray-50 dark:border-white/10 dark:bg-white/5 dark:text-white dark:hover:bg-white/10"
          >
            <Plus className="h-3.5 w-3.5" />
            Add Q&amp;A
          </button>
        </div>

        {answerBank.length === 0 ? (
          <p className="rounded-xl border border-dashed border-gray-200 px-4 py-6 text-center text-xs text-gray-500 dark:border-white/10 dark:text-gray-400">
            No saved question-answers yet. Answers generated by Auto-Apply or the extension, or added manually here, will sync across all your applications.
          </p>
        ) : (
          <div className="space-y-4">
            {answerBank.map((item, idx) => (
              <div
                key={item.id || `qa_${idx}`}
                className="space-y-2.5 rounded-xl border border-gray-200 bg-gray-50/70 p-4 dark:border-white/10 dark:bg-black/20"
              >
                <div className="flex items-center justify-between gap-2">
                  <input
                    type="text"
                    placeholder="Application question (e.g. Why do you want to work here?)"
                    value={item.question}
                    onChange={(e) =>
                      setAnswerBank((prev) =>
                        prev.map((row, i) => (i === idx ? { ...row, question: e.target.value } : row))
                      )
                    }
                    className="w-full rounded-lg border border-gray-200 bg-white px-3 py-1.5 text-sm font-semibold text-gray-900 focus:border-[#013f2e] focus:outline-none dark:border-white/10 dark:bg-black/30 dark:text-white"
                  />
                  <div className="flex shrink-0 items-center gap-1.5">
                    <button
                      type="button"
                      onClick={() => void handleCopyQa(item.answer, idx)}
                      title="Copy answer"
                      className="rounded-lg border border-gray-200 bg-white p-2 text-gray-600 hover:bg-gray-50 dark:border-white/10 dark:bg-white/5 dark:text-gray-300"
                    >
                      {copiedIndex === idx ? (
                        <Check className="h-3.5 w-3.5 text-emerald-500" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" />
                      )}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setAnswerBank((prev) => prev.filter((_, i) => i !== idx))
                      }
                      title="Remove Q&A"
                      className="rounded-lg border border-gray-200 bg-white p-2 text-rose-600 hover:bg-rose-50 dark:border-white/10 dark:bg-white/5 dark:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <textarea
                  rows={2}
                  placeholder="Saved answer..."
                  value={item.answer}
                  onChange={(e) =>
                    setAnswerBank((prev) =>
                      prev.map((row, i) => (i === idx ? { ...row, answer: e.target.value } : row))
                    )
                  }
                  className="w-full rounded-lg border border-gray-200 bg-white px-3 py-2 text-sm text-gray-800 focus:border-[#013f2e] focus:outline-none dark:border-white/10 dark:bg-black/30 dark:text-gray-200"
                />
              </div>
            ))}
          </div>
        )}
      </section>

      <div className="flex justify-end">
        <button
          type="submit"
          disabled={saving}
          className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#013f2e] px-5 py-2.5 text-sm font-bold text-white shadow-sm transition hover:brightness-95 disabled:opacity-60"
        >
          {saving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Save className="h-4 w-4" />}
          <span>{saving ? 'Saving...' : 'Save Changes'}</span>
        </button>
      </div>
    </form>
  );
}

function Field({
  label,
  value,
  onChange,
  placeholder,
  disabled,
  type = 'text',
}: {
  label: string;
  value: string;
  onChange?: (val: string) => void;
  placeholder?: string;
  disabled?: boolean;
  type?: string;
}) {
  return (
    <div>
      <label className="mb-1.5 block text-xs font-semibold text-gray-700 dark:text-gray-300">
        {label}
      </label>
      <input
        type={type}
        value={value}
        disabled={disabled}
        placeholder={placeholder}
        onChange={(e) => onChange?.(e.target.value)}
        className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm text-gray-900 focus:border-[#013f2e] focus:outline-none disabled:cursor-not-allowed disabled:bg-gray-100 disabled:text-gray-500 dark:border-white/10 dark:bg-black/30 dark:text-white dark:disabled:bg-white/5 dark:disabled:text-gray-400"
      />
    </div>
  );
}
