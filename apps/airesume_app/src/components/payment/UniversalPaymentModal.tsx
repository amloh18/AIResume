'use client';

import React, { useState, useEffect, useMemo } from 'react';
import { createPortal } from 'react-dom';
import { motion, AnimatePresence } from 'framer-motion';
import posthog from 'posthog-js';
import Logo from '@/components/ui/Logo';
import { X, Check, CreditCard, Zap, Star, Shield, Crown, Gift, Brain, Users, Globe, ArrowRight, Target, BarChart3, Download, FileText, CheckCircle, ChevronDown, ChevronUp, Info, Sparkles } from 'lucide-react';
import { PricingPlan } from '@/types/pricing';
import { usePricingPlans, DatabasePricingPlan } from '@/lib/hooks/usePricingPlans';
import toast from '@/lib/hot-toast';
import AnimatedAppShowcase, { type ShowcaseSceneId } from '@/components/shared/AnimatedAppShowcase';

interface UniversalPaymentModalProps {
  isOpen: boolean;
  onClose: () => void;
  preselectedPlanKey?: string;
  onSuccess?: (subscription: any) => void;
  returnUrl?: string; // URL to return to after successful payment
  triggerContext?: string; // Context of what triggered the modal (e.g., 'cv-creation', 'ats-check')
  // Admin mode features
  adminMode?: boolean;
  previewMode?: boolean;
  subjectUserId?: string; // User ID for admin operations
  currentUserPlan?: string; // Current plan of the subject user
  // Optional pricing data props to avoid duplicate API calls
  plans?: DatabasePricingPlan[];
  promotionalOffers?: any[];
  locationData?: any;
  regionalPricing?: any;
  getRegionalPrice?: (plan: DatabasePricingPlan) => string;
  getMonthlyEquivalent?: (plan: DatabasePricingPlan) => { price: string; showMonthly: boolean };
  getCurrencySymbol?: () => string;
  getEffectivePrice?: (plan: DatabasePricingPlan) => number;
  hasPromotionalPricing?: (plan: DatabasePricingPlan) => boolean;
}

interface DiscountCode {
  code: string;
  discountType: 'percentage' | 'fixed';
  discountValue: number;
  currency: string;
  description: string;
}

const UniversalPaymentModal: React.FC<UniversalPaymentModalProps> = ({
  isOpen,
  onClose,
  preselectedPlanKey,
  onSuccess,
  returnUrl,
  triggerContext,
  adminMode = false,
  previewMode = false,
  subjectUserId,
  currentUserPlan: propCurrentUserPlan,
  // Optional pricing data props
  plans: propPlans,
  promotionalOffers: propPromotionalOffers,
  locationData: propLocationData,
  regionalPricing: propRegionalPricing,
  getRegionalPrice: propGetRegionalPrice,
  getMonthlyEquivalent: propGetMonthlyEquivalent,
  getCurrencySymbol: propGetCurrencySymbol,
  getEffectivePrice: propGetEffectivePrice,
  hasPromotionalPricing: propHasPromotionalPricing
}) => {
  const session = null; // Session handling - using unified auth system
  const [step, setStep] = useState(1);
  const [billingCycle, setBillingCycle] = useState<'monthly' | 'yearly'>(
    preselectedPlanKey?.includes('monthly') ? 'monthly' : 'yearly'
  );
  const [selectedPlan, setSelectedPlan] = useState<PricingPlan | null>(null);
  const [loading, setLoading] = useState(false);
  const [discountCode, setDiscountCode] = useState('');
  const [appliedDiscount, setAppliedDiscount] = useState<DiscountCode | null>(null);
  const [discountError, setDiscountError] = useState<string | null>(null);
  const [currentUserPlan, setCurrentUserPlan] = useState<string>(propCurrentUserPlan || 'free');
  const [userCurrentPlan, setUserCurrentPlan] = useState<any>(null);
  const [showPromotionalPricing, setShowPromotionalPricing] = useState(false);
  const [userChangedPlan, setUserChangedPlan] = useState(false); // Track if user manually changed plan
  const [providerHealth, setProviderHealth] = useState<{
    activeProvider: 'stripe' | 'cashfree' | 'razorpay';
    healthy: boolean | null;
  }>({ activeProvider: 'stripe', healthy: null });
  const [providerHealthLoading, setProviderHealthLoading] = useState(false);
  const [userSubscription, setUserSubscription] = useState<any>(null);
  const [activeShowcaseIdx, setActiveShowcaseIdx] = useState(0);

  const paywallShowcaseFeatures: { id: ShowcaseSceneId; label: string; badge: string }[] = useMemo(
    () => [
      { id: 'editor-ai', label: 'Best CV Editor with AI Built-In', badge: 'AI Editor' },
      { id: 'tailored-docs', label: 'Tailored CV & Cover Letter', badge: '1-Click Tailor' },
      { id: 'jobs-fresh', label: '2–4k Fresh Jobs Daily Added', badge: 'Live Feed' },
      { id: 'jobs-sponsorship', label: 'Auto Sponsorship Tags (UK & USA)', badge: 'UK & USA' },
      { id: 'auto-apply', label: 'Auto Job Application Agent', badge: 'Auto-Apply' },
      { id: 'job-tracker', label: 'Job Tracker', badge: 'Kanban' },
    ],
    []
  );

  useEffect(() => {
    if (!isOpen) return;
    const timer = window.setInterval(() => {
      setActiveShowcaseIdx((idx) => (idx + 1) % paywallShowcaseFeatures.length);
    }, 4000);
    return () => window.clearInterval(timer);
  }, [isOpen, paywallShowcaseFeatures.length]);

  const PLAN_TIERS: Record<string, number> = {
    free: 1,
    starter_monthly: 1,
    starter_yearly: 1,
    focused_monthly: 2,
    focused_yearly: 2,
  };

  /** Canonical automated job application limit summary per plan (mirrors entitlements/limits.ts). */
  const getAutoApplyLimitLabel = (planKey: string): { short: string; bullet: string } => {
    const key = (planKey || '').toLowerCase();
    if (key.includes('focused')) {
      return {
        short: '50 automated job applications / day',
        bullet: '50 automated job applications / day (up to 1,500/mo)',
      };
    }
    if (key.includes('starter')) {
      return {
        short: '10 automated job applications / month',
        bullet: '10 automated job applications / month (10/day max)',
      };
    }
    return {
      short: '10 automated job applications (lifetime)',
      bullet: '10 automated job applications lifetime (10/day max)',
    };
  };

  const getPlanFeaturesWithAutoApply = (plan: PricingPlan): string[] => {
    const autoApply = getAutoApplyLimitLabel(plan.key);
    const filtered = (plan.features || []).filter((f) => {
      const lower = f.toLowerCase();
      return !lower.includes('automated job') && !lower.includes('auto-apply') && !lower.includes('auto job');
    });
    return [autoApply.bullet, ...filtered];
  };

  const getTransitionInfo = (targetPlanKey: string) => {
    const currentPlanKey = currentUserPlan || 'free';
    const currentTier = PLAN_TIERS[currentPlanKey] || 1;
    const targetTier = PLAN_TIERS[targetPlanKey] || 1;
    
    const currentInterval = currentPlanKey.includes('yearly') ? 'yearly' : currentPlanKey.includes('quarterly') ? 'quarterly' : 'monthly';
    const targetInterval = targetPlanKey.includes('yearly') ? 'yearly' : targetPlanKey.includes('quarterly') ? 'quarterly' : 'monthly';

    if (currentPlanKey === targetPlanKey) {
      return { type: 'none', message: '', isDowngrade: false, isImmediate: true };
    }

    if (targetTier > currentTier) {
      return {
        type: 'upgrade',
        message: 'Upgrade Mode: You will get immediate access. Unused time will be credited.',
        isDowngrade: false,
        isImmediate: true
      };
    }

    if (targetTier < currentTier) {
      return {
        type: 'downgrade',
        message: 'Downgrade Mode: You will retain access until the end of your billing cycle. Changes will take effect on renewal.',
        isDowngrade: true,
        isImmediate: false
      };
    }

    // Same tier, check billing frequency
    const isCurrentShorter = currentInterval === 'monthly' || currentInterval === 'quarterly';
    const isTargetYearly = targetInterval === 'yearly';

    if (isCurrentShorter && isTargetYearly) {
      return {
        type: 'cross_cycle_upgrade',
        message: 'Switching to Annual: Unused credit will apply to your annual plan immediately.',
        isDowngrade: false,
        isImmediate: true
      };
    }

    if (currentInterval === 'yearly' && (targetInterval === 'monthly' || targetInterval === 'quarterly')) {
      return {
        type: 'downgrade',
        message: 'Downgrade Mode: You will retain access until the end of your billing cycle. Changes will take effect on renewal.',
        isDowngrade: true,
        isImmediate: false
      };
    }

    return { type: 'none', message: '', isDowngrade: false, isImmediate: true };
  };

  const getSimulatedProrationCredit = () => {
    if (!userSubscription || !selectedPlan) return 0;
    
    const transition = getTransitionInfo(selectedPlan.key);
    if (transition.type !== 'upgrade' && transition.type !== 'cross_cycle_upgrade') {
      return 0;
    }

    const { currentPeriodStart, currentPeriodEnd, purchasePrice } = userSubscription;
    if (!currentPeriodStart || !currentPeriodEnd || !purchasePrice || purchasePrice <= 0) {
      return 0;
    }

    const start = new Date(currentPeriodStart);
    const end = new Date(currentPeriodEnd);
    const now = new Date();

    if (now >= end || now <= start) {
      return 0;
    }

    const oneDay = 24 * 60 * 60 * 1000;
    const totalDays = Math.ceil((end.getTime() - start.getTime()) / oneDay);
    const remainingDays = Math.ceil((end.getTime() - now.getTime()) / oneDay);

    if (totalDays <= 0 || remainingDays <= 0) {
      return 0;
    }

    const credit = (remainingDays / totalDays) * purchasePrice;
    return Math.round(credit * 100) / 100;
  };

  // Use the shared pricing hook only if props are not provided
  // Hooks must be called unconditionally at top level
  const hookResult = usePricingPlans({});

  // Use props if provided and non-empty, otherwise fall back to hook result
  // This ensures we always have plans if available from either source
  const pricingPlansRaw = (propPlans && propPlans.length > 0)
    ? propPlans
    : (hookResult.plans.length > 0 ? hookResult.plans : (propPlans ?? hookResult.plans));
  const promotionalOffers = propPromotionalOffers ?? hookResult.promotionalOffers;
  const locationData = propLocationData ?? hookResult.locationData;
  const regionalPricing = propRegionalPricing ?? hookResult.regionalPricing;
  // Show loading if: we're using hook and it's loading, OR props are provided but empty and hook is loading
  const plansLoading = (propPlans && propPlans.length > 0)
    ? false
    : hookResult.loading;
  const plansError = (propPlans && propPlans.length > 0) ? null : hookResult.error;
  const getRegionalPrice = propGetRegionalPrice ?? hookResult.getRegionalPrice;
  const getMonthlyEquivalent = propGetMonthlyEquivalent ?? hookResult.getMonthlyEquivalent;
  const getCurrencySymbol = propGetCurrencySymbol ?? hookResult.getCurrencySymbol;
  const getEffectivePrice = propGetEffectivePrice ?? hookResult.getEffectivePrice;
  const hasPromotionalPricing = propHasPromotionalPricing ?? hookResult.hasPromotionalPricing;

  // Convert DatabasePricingPlan to PricingPlan format
  // Ensure pricingPlans is always an array to prevent filter errors
  const basePricingPlans: PricingPlan[] = Array.isArray(pricingPlansRaw)
    ? (pricingPlansRaw as unknown as PricingPlan[])
    : [];

  // Ensure current user's plan is always included in the list, even if it was filtered out
  // This allows the "Current Plan" label to be shown when invoked from settings
  const [enhancedPricingPlans, setEnhancedPricingPlans] = useState<PricingPlan[]>(basePricingPlans);

  useEffect(() => {
    if (isOpen && currentUserPlan) {
      const currentPlanExists = basePricingPlans.some(plan => plan.key === currentUserPlan);

      if (!currentPlanExists && hookResult.plans.length > 0) {
        // Find current plan from the hook result (which has all plans, not filtered)
        const currentPlan = hookResult.plans.find((plan: DatabasePricingPlan) => plan.key === currentUserPlan);

        if (currentPlan) {
          // Add current plan to the list so it can be displayed with "Current Plan" label
          setEnhancedPricingPlans([...basePricingPlans, currentPlan as unknown as PricingPlan]);
        } else {
          setEnhancedPricingPlans(basePricingPlans);
        }
      } else {
        setEnhancedPricingPlans(basePricingPlans);
      }
    } else {
      setEnhancedPricingPlans(basePricingPlans);
    }
  }, [isOpen, currentUserPlan, basePricingPlans, hookResult.plans]);

  // Use enhanced pricing plans (includes current plan if it was filtered out)
  // Deduplicate by key to prevent React key collisions
  const pricingPlans = useMemo(() => {
    const seen = new Set<string>();
    return enhancedPricingPlans.filter(plan => {
      if (seen.has(plan.key)) return false;
      seen.add(plan.key);
      return true;
    });
  }, [enhancedPricingPlans]);

  // Debug logging to help diagnose issues
  useEffect(() => {
    if (isOpen) {
      console.log('UniversalPaymentModal - Plans state:', {
        propPlans: propPlans?.length ?? 0,
        hookPlans: hookResult.plans?.length ?? 0,
        pricingPlansRaw: pricingPlansRaw?.length ?? 0,
        pricingPlans: pricingPlans.length,
        plansLoading,
        plansError,
        usingProps: !!propPlans
      });
    }
  }, [isOpen, propPlans, hookResult.plans, pricingPlansRaw, pricingPlans, plansLoading, plansError]);

  // Track modal open events
  useEffect(() => {
    if (isOpen) {
      posthog.capture('payment_modal_opened', {
        preselected_plan: preselectedPlanKey ?? null,
        trigger_context: triggerContext ?? null,
        admin_mode: adminMode,
      });
    }
  }, [isOpen]);

  // Reset selected plan when modal closes
  useEffect(() => {
    if (!isOpen) {
      setSelectedPlan(null);
      setStep(1);
      setDiscountCode('');
      setAppliedDiscount(null);
      setDiscountError(null);
    }
  }, [isOpen]);

  // Reset userChangedPlan when modal closes
  useEffect(() => {
    if (!isOpen) {
      setUserChangedPlan(false);
    }
  }, [isOpen]);

  // Set preselected plan when plans are loaded or when preselectedPlanKey changes
  useEffect(() => {
    // Only proceed if modal is open and we have plans
    if (!isOpen || pricingPlans.length === 0) {
      return;
    }

    // Don't auto-select if user has manually changed the plan
    if (userChangedPlan) return;

    if (preselectedPlanKey) {
      // Always set the preselected plan, even if one is already selected
      const plan = pricingPlans.find((p: PricingPlan) => p.key === preselectedPlanKey);
      if (plan) {
        // Only update if it's different from current selection
        if (!selectedPlan || selectedPlan.key !== preselectedPlanKey) {
          // Attach regional pricing to preselected plan
          const dbPlan = plan as unknown as DatabasePricingPlan;
          // Determine the correct price based on plan key and billing interval
        let planPrice = 0;
        if (plan.key === 'focused_monthly') {
          planPrice = dbPlan.price_monthly || 0;
        } else if (plan.key === 'focused_quarterly') {
          planPrice = dbPlan.price_quarterly || 0;
        } else if (plan.key === 'focused_yearly') {
          planPrice = dbPlan.price_yearly || 0;
        } else if (plan.key === 'focused_yearly') {
          planPrice = dbPlan.price_one_time || 0;
        } else {
          planPrice = getEffectivePrice(dbPlan) || 0;
        }

          const currencySymbol = getCurrencySymbol();
          const monthlyEquivalent = getMonthlyEquivalent(dbPlan);
          const regionalPriceStr = getRegionalPrice(dbPlan);
          // Extract numeric price from regional price string
          const extractNumericFromString = (priceString: string): number => {
            if (!priceString) return 0;
            let cleaned = priceString.replace(/[^\d.,]/g, '');
            cleaned = cleaned.replace(/,/g, '');
            return parseFloat(cleaned) || 0;
          };
          const finalPrice = regionalPriceStr ? extractNumericFromString(regionalPriceStr) : planPrice;

          const planWithPricing = {
            ...plan,
            regionalPricing: {
              price: finalPrice || planPrice || 0,
              currencySymbol: currencySymbol,
              currency: regionalPricing?.currency || locationData?.currency || 'USD'
            },
            durationInfo: monthlyEquivalent.showMonthly ? {
              displayText: monthlyEquivalent.price
            } : undefined
          };
          setSelectedPlan(planWithPricing);
        }
      } else {
        console.warn(`Plan with key "${preselectedPlanKey}" not found in pricing plans`);
      }
    } else if (!selectedPlan && pricingPlans.length > 0) {
      // Default to first paid plan (prefer professional plans)
      // Try to find a professional plan first
      const professionalPlan = pricingPlans.find((p: PricingPlan) =>
        p.key === 'focused_monthly' || p.key === 'focused_quarterly' || p.key === 'focused_yearly' || p.key === 'focused_yearly'
      );

      // Fallback to first paid plan (not free)
      const paidPlan = professionalPlan || pricingPlans.find((p: PricingPlan) => p.key !== 'free');

      if (paidPlan) {
        // Attach regional pricing to default plan
        const dbPlan = paidPlan as unknown as DatabasePricingPlan;
        // Determine the correct price based on plan key and billing interval
        let planPrice = 0;
        if (paidPlan.key === 'focused_monthly') {
          planPrice = dbPlan.price_monthly || 0;
        } else if (paidPlan.key === 'focused_quarterly') {
          planPrice = dbPlan.price_quarterly || 0;
        } else if (paidPlan.key === 'focused_yearly') {
          planPrice = dbPlan.price_yearly || 0;
        } else if (paidPlan.key === 'focused_yearly') {
          planPrice = dbPlan.price_one_time || 0;
        } else {
          planPrice = getEffectivePrice(dbPlan) || 0;
        }

        // Use regional currency symbol, not hardcoded
        const currencySymbol = getCurrencySymbol();
        const monthlyEquivalent = getMonthlyEquivalent(dbPlan);
        const regionalPriceStr = getRegionalPrice(dbPlan);
        // Extract numeric price from regional price string
        const extractNumericFromString = (priceString: string): number => {
          if (!priceString) return 0;
          let cleaned = priceString.replace(/[^\d.,]/g, '');
          cleaned = cleaned.replace(/,/g, '');
          return parseFloat(cleaned) || 0;
        };
        const finalPrice = regionalPriceStr ? extractNumericFromString(regionalPriceStr) : planPrice;

        const planWithPricing = {
          ...paidPlan,
          regionalPricing: {
            price: finalPrice || planPrice || 0,
            currencySymbol: currencySymbol,
            currency: regionalPricing?.currency || locationData?.currency || 'USD'
          },
          durationInfo: monthlyEquivalent.showMonthly ? {
            displayText: monthlyEquivalent.price
          } : undefined
        };
        setSelectedPlan(planWithPricing);
      }
    }
  }, [pricingPlans, preselectedPlanKey, isOpen, getEffectivePrice, getCurrencySymbol, getMonthlyEquivalent, regionalPricing, locationData, getRegionalPrice, userChangedPlan]);

  // Check if any plans have promotional pricing
  useEffect(() => {
    if (promotionalOffers.length > 0) {
      const hasPromo = promotionalOffers.some((offer: any) =>
        offer.promotionalPricing && offer.promotionalPricing.length > 0
      );
      setShowPromotionalPricing(hasPromo);
    }
  }, [promotionalOffers]);

  // Fetch user data when modal opens (only if not in admin mode)
  useEffect(() => {
    const fetchUserData = async () => {
      if (!isOpen || adminMode) return;

      try {
        const [userResponse, planResponse] = await Promise.all([
          fetch('/api/user'),
          fetch('/api/user/current-plan')
        ]);

        if (userResponse.ok) {
          const userData = await userResponse.json();
          if (userData.success && userData.user) {
            setCurrentUserPlan(userData.user.currentPlanKey || 'free');
            setUserSubscription(userData.user.subscription || null);
          }
        }

        if (planResponse.ok) {
          const planData = await planResponse.json();
          setUserCurrentPlan(planData);
        }
      } catch (error) {
        console.error('Error fetching user data:', error);
      }
    };

    fetchUserData();
  }, [isOpen, adminMode]);

  // Check payment provider health when modal opens
  useEffect(() => {
    const fetchProviderInfo = async () => {
      if (!isOpen) return;

      setProviderHealthLoading(true);
      try {
        const controller = new AbortController();
        const timeoutId = setTimeout(() => controller.abort(), 5000);

        const response = await fetch('/api/payment/provider', {
          signal: controller.signal,
          cache: 'no-store',
        });

        clearTimeout(timeoutId);

        if (response.ok) {
          const data = await response.json();
          setProviderHealth({
            activeProvider: data.activeProvider || 'stripe',
            healthy: data.health?.[data.activeProvider] ?? true,
          });
        } else {
          setProviderHealth({ activeProvider: 'stripe', healthy: true });
        }
      } catch (error: any) {
        if (error.name === 'AbortError') {
          console.warn('Payment provider check timed out');
        } else {
          console.error('Error checking payment provider:', error);
        }
        setProviderHealth({ activeProvider: 'stripe', healthy: true });
      } finally {
        setProviderHealthLoading(false);
      }
    };

    fetchProviderInfo();
  }, [isOpen]);

  const applyDiscountCode = async () => {
    if (!discountCode.trim() || !selectedPlan) return;

    setDiscountError(null);
    setLoading(true);

    try {
      const response = await fetch('/api/discount/validate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          code: discountCode.trim().toUpperCase(),
          planId: selectedPlan._id,
          amount: getPlanPrice(selectedPlan)
        })
      });

      const data = await response.json();

      if (data.success) {
        setAppliedDiscount(data.discount);
        setDiscountError(null);
      } else {
        setDiscountError(data.error || 'Invalid discount code');
        setAppliedDiscount(null);
      }
    } catch (error) {
      setDiscountError('Failed to validate discount code');
      setAppliedDiscount(null);
    } finally {
      setLoading(false);
    }
  };

  const removeDiscountCode = () => {
    setDiscountCode('');
    setAppliedDiscount(null);
    setDiscountError(null);
  };

  // Helper function to extract numeric value from price string

  // Helper function to extract numeric value from price string
  const extractNumericPrice = (priceString: string): number => {
    if (!priceString) return 0;
    // Remove all non-numeric characters except dots and commas
    let cleaned = priceString.replace(/[^\d.,]/g, '');
    // Handle comma as thousands separator (e.g., 1,999 -> 1999)
    cleaned = cleaned.replace(/,/g, '');
    return parseFloat(cleaned) || 0;
  };

  const getPlanPrice = (plan: PricingPlan) => {
    if (plan.key === 'free') return 0;

    // Use regional pricing if available (attached when plan is selected)
    const regionalPrice = (plan as any).regionalPricing;
    if (regionalPrice?.price) {
      return regionalPrice.price;
    }

    // Fallback to computed price field from API
    const dbPlan = plan as unknown as DatabasePricingPlan;
    if (dbPlan.price) return dbPlan.price;

    return 0;
  };

  const getFinalPrice = () => {
    if (!selectedPlan) return 0;

    const basePrice = getPlanPrice(selectedPlan);
    if (!appliedDiscount) return basePrice;

    let discountAmount = 0;
    if (appliedDiscount.discountType === 'percentage') {
      discountAmount = (basePrice * appliedDiscount.discountValue) / 100;
    } else {
      discountAmount = appliedDiscount.discountValue;
    }

    return Math.max(0, basePrice - discountAmount);
  };

  const getUSDPlanPrice = (plan: PricingPlan) => {
    if (plan.key === 'free') return 0;
    
    // Use the explicit usdPrice field from our updated API
    const dbPlan = plan as unknown as any;
    if (dbPlan.usdPrice !== undefined && dbPlan.usdPrice > 0) return dbPlan.usdPrice;

    // Legacy fallbacks if usdPrice is missing or 0
    const promotional = getPromotionalPricing(plan);
    const hasPromo = promotional && promotional.pricing;
    
    if (plan.key.includes('focused_monthly')) {
      return (hasPromo && promotional.pricing.monthly) ? promotional.pricing.monthly : (dbPlan.price_monthly || 12.99);
    } else if (plan.key.includes('focused_quarterly')) {
      return (hasPromo && promotional.pricing.quarterly) ? promotional.pricing.quarterly : (dbPlan.price_quarterly || 34.99);
    } else if (plan.key.includes('focused_yearly')) {
      return (hasPromo && promotional.pricing.yearly) ? promotional.pricing.yearly : (dbPlan.price_yearly || 99.00);
    } else if (plan.key.includes('focused_yearly')) {
      return (hasPromo && promotional.pricing.oneTime) ? promotional.pricing.oneTime : (dbPlan.price_one_time || 199.00);
    } else if (plan.key === 'starter_monthly') {
      return 0;
    } else if (plan.key === 'starter_yearly') {
      return 19.99;
    } else if (plan.key === 'focused_monthly') {
      return 9.99;
    } else if (plan.key === 'focused_yearly') {
      return 79.99;
    }

    return getEffectivePrice(dbPlan) || 0;
  };

  const getUSDFinalPrice = () => {
    if (!selectedPlan) return 0;

    const basePrice = getUSDPlanPrice(selectedPlan);
    if (!appliedDiscount) return basePrice;

    let discountAmount = 0;
    if (appliedDiscount.discountType === 'percentage') {
      discountAmount = (basePrice * appliedDiscount.discountValue) / 100;
    } else {
      discountAmount = appliedDiscount.discountValue;
    }

    return Math.max(0, basePrice - discountAmount);
  };

  const getBillingInterval = (plan: PricingPlan) => {
    if (plan.key === 'free') return 'free';
    // Determine interval from plan key first, then fallback to billingCycle
    if (plan.key.includes('quarterly') || plan.key.includes('quaterly')) return 'quarterly';
    if (plan.key.includes('yearly') || plan.key.includes('yealry')) return 'yearly';
    if (plan.key.includes('lifetime')) return 'lifetime';
    if (plan.key.includes('monthly')) return 'monthly';
    return plan.billingCycle || 'monthly';
  };

  // Get promotional pricing for a plan
  const getPromotionalPricing = (plan: PricingPlan) => {
    if (!showPromotionalPricing || !promotionalOffers.length) return null;

    for (const offer of promotionalOffers) {
      const promotionalPricing = offer.promotionalPricing?.find((pp: any) =>
        pp.planId === plan._id || pp.planId === plan.key
      );
      if (promotionalPricing) {
        return {
          offer,
          pricing: promotionalPricing
        };
      }
    }
    return null;
  };

  // getEffectivePrice is now provided by the usePricingPlans hook

  // Check if a plan is the user's current plan
  const isCurrentPlan = (plan: PricingPlan) => {
    if (adminMode) return false;
    if (currentUserPlan === 'free' && plan.key === 'starter_monthly') return true;
    return plan.key === currentUserPlan;
  };

  // Get plan status text
  const getPlanStatusText = (plan: PricingPlan) => {
    if (isCurrentPlan(plan)) {
      return 'Current Plan';
    }
    if (plan.key === 'free' && currentUserPlan !== 'free') {
      return 'Downgrade';
    }
    if (plan.key !== 'free' && currentUserPlan === 'free') {
      return 'Upgrade';
    }
    if (plan.key !== 'free' && currentUserPlan !== 'free') {
      return 'Change Plan';
    }
    return 'Select Plan';
  };

  const handlePayment = async () => {
    if (!selectedPlan) return;

    // In preview mode, just close the modal
    if (previewMode) {
      onClose();
      return;
    }

    setLoading(true);

    try {
      if (selectedPlan.key === 'free') {
        // Activate free plan
        const response = await fetch('/api/subscription/activate-free', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' }
        });

        if (response.ok) {
          const data = await response.json();
          if (data.success) {
            onSuccess?.(data.subscription);
            onClose();
            // Refresh the page to update UI
            if (returnUrl) {
              window.location.href = returnUrl;
            } else {
              window.location.reload();
            }
          }
        }
      } else if (adminMode && subjectUserId) {
        // Admin mode - grant plan directly
        try {
          const response = await fetch(`/api/admin/users/${subjectUserId}/subscription/upgrade`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              planKey: selectedPlan.key,
              interval: getBillingInterval(selectedPlan),
              reason: 'Admin granted via payment modal'
            })
          });

          if (response.ok) {
            const data = await response.json();
            if (data.success) {
              onSuccess?.(data.subscription);
              onClose();
              toast.success(`Plan ${selectedPlan.name} granted successfully!`);
            } else {
              toast.error(data.error || 'Failed to grant plan');
            }
          } else {
            // Try to parse JSON error, fallback to text if it's HTML
            const contentType = response.headers.get('content-type');
            if (contentType && contentType.includes('application/json')) {
              const errorData = await response.json();
              toast.error(errorData.error || 'Failed to grant plan');
            } else {
              const errorText = await response.text();
              console.error('Non-JSON error response:', errorText);
              toast.error(`Failed to grant plan (error ${response.status}). Please try again.`);
            }
          }
        } catch (fetchError) {
          console.error('Error granting plan:', fetchError);
          toast.error('Network error while granting plan. Please try again.');
        }
      } else {
        // Regular payment flow — redirect to provider checkout
        const body = {
          planKey: selectedPlan.key,
          interval: getBillingInterval(selectedPlan),
          discountCode: appliedDiscount?.code || undefined,
          couponCode: appliedDiscount?.code || undefined,
          returnUrl: returnUrl || window.location.href,
          triggerContext
        };

        const response = await fetch('/api/checkout/session', {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
          },
          credentials: 'include',
          body: JSON.stringify(body)
        });

        if (response.ok) {
          const data = await response.json();

          if (data.downgrade_scheduled && data.success) {
            onSuccess?.(data.subscription);
            onClose();
            alert(data.message || 'Subscription scheduled to downgrade at renewal.');
            if (returnUrl) {
              window.location.href = returnUrl;
            } else {
              window.location.reload();
            }
            return;
          }

          if (data.zero_amount && data.success) {
            onSuccess?.(data.subscription);
            onClose();
            // Use the URL returned by the server (it has the correct query params already)
            const redirectTarget = data.url || data.redirect_url || returnUrl;
            if (redirectTarget) {
              window.location.href = redirectTarget;
            } else {
              window.location.reload();
            }
            return;
          }

          // Redirect to Stripe/Cashfree/Razorpay checkout
          if (data.url || data.redirect_url) {
            window.location.href = data.url || data.redirect_url;
          } else {
            throw new Error(data.error || 'Payment gateway did not return a checkout URL');
          }

        } else {
          // Handle error response
          let errorMessage = 'Failed to create checkout session';

          const contentType = response.headers.get('content-type');

          try {
            if (contentType && contentType.includes('application/json')) {
              const errorData = await response.json();
              if (errorData && Object.keys(errorData).length > 0) {
                console.error('Checkout session error:', errorData);
                errorMessage = errorData.error || errorData.details || errorData.message || errorMessage;
              } else {
                console.error('Checkout session error - Empty response:', {
                  status: response.status,
                  statusText: response.statusText,
                  url: response.url
                });
                errorMessage = `Server error (${response.status}): ${response.statusText || 'Empty response received'}`;
              }
            } else {
              const errorText = await response.text();
              errorMessage = `Server error (${response.status}): ${errorText || response.statusText || 'Unknown error'}`;
              console.error('Checkout session error - Non-JSON response:', {
                status: response.status,
                statusText: response.statusText,
                body: errorText.substring(0, 200)
              });
            }
          } catch (parseError) {
            console.error('Failed to parse error response:', parseError);
            errorMessage = `Server error (${response.status}): ${response.statusText || 'Unknown error'}`;
          }

          throw new Error(errorMessage);
        }
      }
    } catch (error) {
      console.error('Error processing payment:', error);

      // Provide more detailed error messages
      let errorMsg = 'An unknown error occurred';
      if (error instanceof TypeError && error.message.includes('Failed to fetch')) {
        errorMsg = 'Network error: Unable to connect to payment server. Please check your internet connection and try again.';
        console.error('Network error details:', {
          message: error.message,
          stack: error.stack,
          url: '/api/checkout/session'
        });
      } else if (error instanceof Error) {
        errorMsg = error.message;
      }

      toast.error(errorMsg, { id: 'payment-error' });
    } finally {
      setLoading(false);
    }
  };

  const canUpgrade = (plan: PricingPlan) => {
    if (plan.key === 'free') return false;
    if (currentUserPlan === 'free') return true;

    const planOrder: Record<string, number> = {
      free: 0,
      starter_monthly: 1,
      starter_yearly: 2,
      focused_monthly: 3,
      focused_yearly: 4,
    };
    
    const targetOrder = planOrder[plan.key] ?? 0;
    const currentOrder = planOrder[currentUserPlan] ?? 0;
    return targetOrder > currentOrder;
  };

  // Get plan icon component (matching landing page)
  const getPlanIcon = (planKey: string) => {
    const key = planKey.toLowerCase();
    if (key === 'free') return Brain;
    if (key.includes('starter')) return Target;
    if (key.includes('focused')) return Sparkles;
    
    switch (key) {
      case 'focused_monthly': return Crown;
      case 'focused_quarterly': return Users;
      case 'focused_yearly': return Globe;
      case 'focused_yearly': return Star;
      default: return Brain;
    }
  };

  const getPlanColor = (planKey: string) => {
    const key = planKey.toLowerCase();
    if (key.includes('focused')) return 'text-teal-500 bg-teal-500/10';
    
    switch (key) {
      case 'free': return 'text-gray-600 bg-gray-100 dark:text-gray-300 dark:bg-gray-800';
      default: return 'text-gray-600 bg-gray-100 dark:text-gray-400 dark:bg-white/5';
    }
  };

  // Track window width for responsive sidebar (matching JobSidebar)
  const [windowWidth, setWindowWidth] = useState(typeof window !== 'undefined' ? window.innerWidth : 768);

  useEffect(() => {
    if (typeof window === 'undefined') return;

    const handleResize = () => {
      setWindowWidth(window.innerWidth);
    };

    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Features data for left side panel
  const features = [
    {
      id: 'ats-scoring',
      title: 'ATS Scoring & Editing',
      description: 'Real-time feedback on how well your CV parses for specific job descriptions.',
      icon: CheckCircle,
      color: 'from-teal-400 to-teal-500',
      bgColor: 'from-teal-400/10 to-teal-500/10',
    },
    {
      id: 'advanced-structuring',
      title: 'Advanced Sentence Structuring',
      description: 'AI that rewrites your bullets using the STAR method (Situation, Task, Action, Result).',
      icon: Target,
      color: 'from-blue-400 to-blue-500',
      bgColor: 'from-blue-400/10 to-blue-500/10',
    },
    {
      id: 'ai-cover-letter',
      title: 'AI Cover Letter Generator',
      description: 'Generate unlimited tailored cover letters for specific job URLs.',
      icon: FileText,
      color: 'from-purple-400 to-purple-500',
      bgColor: 'from-purple-400/10 to-purple-500/10',
    },
    {
      id: 'linkedin-enhancer',
      title: 'LinkedIn Enhancer',
      description: 'Get AI suggestions for profile headlines and "About" sections to stand out.',
      icon: Globe,
      color: 'from-orange-400 to-orange-500',
      bgColor: 'from-orange-400/10 to-orange-500/10',
    },
    {
      id: 'interview-coach',
      title: 'Interview Prep',
      description: 'Access the AI-driven mock interview simulator to practice and perfect your answers.',
      icon: BarChart3,
      color: 'from-green-400 to-green-500',
      bgColor: 'from-green-400/10 to-green-500/10',
    },
    {
      id: 'unlimited-ai',
      title: 'Unlimited AI Generation',
      description: 'Break free from credit limits. Generate as much optimized content as you need.',
      icon: Download,
      color: 'from-pink-400 to-pink-500',
      bgColor: 'from-pink-400/10 to-pink-500/10',
    }
  ];

  // Handle hydration for portal
  const [mounted, setMounted] = useState(false);
  useEffect(() => {
    setMounted(true);
    return () => setMounted(false);
  }, []);

  // Close on Escape key
  useEffect(() => {
    if (!isOpen) return;
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [isOpen, onClose]);

  if (!isOpen || !mounted) return null;

  return createPortal(
    <AnimatePresence>
      {isOpen && (
        <>
          {/* Modal Container - Centered Card */}
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
            className="fixed inset-0 z-[99999] flex items-center justify-center p-0 sm:p-4 md:p-6 bg-black/60 dark:bg-black/75 backdrop-blur-sm overflow-hidden"
            onClick={(e) => e.target === e.currentTarget && onClose?.()}
          >
            <motion.div
              role="dialog"
              aria-modal="true"
              aria-labelledby="payment-modal-title"
              initial={{ opacity: 0, y: 20, scale: 0.98 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 20, scale: 0.98 }}
              transition={{ type: 'spring', damping: 28, stiffness: 260 }}
              className="relative flex flex-col tablet:flex-row bg-[var(--bg-primary)] text-[var(--text-primary)] w-full h-full sm:h-[min(748px,94vh)] sm:max-w-[min(1144px,95vw)] sm:rounded-[28px] border border-[var(--border-primary)] shadow-2xl overflow-hidden overscroll-contain"
              onClick={(e) => e.stopPropagation()}
            >
              {/* Close Button */}
              <button
                type="button"
                onClick={onClose}
                className="absolute top-4 right-4 p-2 rounded-full bg-[var(--bg-secondary)] hover:bg-[var(--bg-tertiary)] border border-[var(--border-primary)] transition-all flex-shrink-0 z-[100] active:scale-95 group"
                aria-label="Close"
              >
                <X className="w-4 h-4 text-[var(--text-secondary)] group-hover:text-[var(--text-primary)] transition-colors" />
              </button>

              {/* Left Side — Animated Feature Mockup (1:1 quarter-window peek) */}
              <div className="w-full tablet:w-[42%] shrink-0 hidden tablet:flex flex-col p-4 pr-0">
                <div className="h-full rounded-2xl bg-[#151711] text-white p-5 flex flex-col justify-between overflow-y-auto overscroll-contain border border-white/10">
                  {/* Brand + Pitch */}
                  <div>
                    <div className="inline-flex items-center gap-2">
                      <Logo size="xs" />
                      <span className="text-sm font-bold tracking-tight text-white">
                        AIResume
                      </span>
                    </div>

                    <h1 className="mt-3.5 text-[22px] font-extrabold leading-[1.15] tracking-tight">
                      Everything you need to land the{' '}
                      <span className="text-teal-400">interview.</span>
                    </h1>
                  </div>

                  {/* 1:1 Animated App Window Frame */}
                  <div className="my-3.5">
                    <AnimatePresence mode="wait">
                      <motion.div
                        key={paywallShowcaseFeatures[activeShowcaseIdx].id}
                        initial={{ opacity: 0, scale: 0.98 }}
                        animate={{ opacity: 1, scale: 1 }}
                        exit={{ opacity: 0, scale: 0.98 }}
                        transition={{ duration: 0.3 }}
                      >
                        <AnimatedAppShowcase
                          scene={paywallShowcaseFeatures[activeShowcaseIdx].id}
                          title={paywallShowcaseFeatures[activeShowcaseIdx].label}
                          badge={paywallShowcaseFeatures[activeShowcaseIdx].badge}
                        />
                      </motion.div>
                    </AnimatePresence>
                  </div>

                  {/* Trust row */}
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 border-t border-white/10 pt-3 text-[10px] font-mono tracking-wider uppercase text-white/55">
                    <span className="inline-flex items-center gap-1.5">
                      <Shield className="w-3.5 h-3.5 text-teal-400" /> Secure checkout
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <CheckCircle className="w-3.5 h-3.5 text-teal-400" /> Cancel anytime
                    </span>
                    <span className="inline-flex items-center gap-1.5">
                      <Zap className="w-3.5 h-3.5 text-teal-400" /> Instant access
                    </span>
                  </div>
                </div>
              </div>

              {/* Right Side - Payment Interface */}
              <div className="w-full tablet:w-[58%] bg-[var(--bg-primary)] overflow-y-auto overscroll-contain flex flex-col">
                <div className={`${step === 2 ? 'p-4 sm:px-6 sm:py-5' : 'p-6 sm:p-8'} w-full flex flex-col justify-between min-h-full bg-transparent`}>

                {/* Header */}
                {/* Header moved inside plans container */}

                {/* Content */}
                 <div className="flex-1 flex flex-col justify-between w-full">
                  {step === 1 && (
                    <>
                      {/* Current Plan Info - Displayed outside cards */}
                      {/* Current Plan moved inside plans container */}

                      {/* Selected Plan Display (if preselected and different from current) - REMOVED DUPLICATE BLOCK */}


                      {/* Unified Plans Container */}
                      {(() => {
                        const allPlans = Array.isArray(pricingPlans) && pricingPlans.length > 0
                          ? pricingPlans.filter(plan => plan.key !== 'free')
                          : [];

                        const cyclePlans = allPlans.filter(plan => {
                          const key = plan.key.toLowerCase();
                          if (billingCycle === 'monthly') {
                            return adminMode
                              ? key.includes('monthly')
                              : key === 'starter_monthly' || key === 'focused_monthly';
                          }
                          return adminMode
                            ? key.includes('yearly')
                            : key === 'starter_yearly' || key === 'focused_yearly';
                        }).sort((a, b) => {
                          if (a.key.includes('starter')) return -1;
                          if (b.key.includes('starter')) return 1;
                          return 0;
                        });

                        const displayPlans = cyclePlans.length > 0
                          ? cyclePlans
                          : allPlans.filter(p => !p.key.toLowerCase().includes('smart')).slice(0, 2);

                        const selectPlanWithPricing = (plan: PricingPlan) => {
                          const dbPlan = plan as unknown as DatabasePricingPlan;
                          const regionalPriceStr = getRegionalPrice(dbPlan);
                          const effectivePrice = getEffectivePrice(dbPlan);
                          const currencySymbol = getCurrencySymbol();
                          const monthlyEquivalent = getMonthlyEquivalent(dbPlan);
                          const cleaned = regionalPriceStr ? regionalPriceStr.replace(/[^\d.,]/g, '').replace(/,/g, '') : '';
                          const numericPrice = parseFloat(cleaned) || effectivePrice || 0;

                          setUserChangedPlan(true);
                          setSelectedPlan({
                            ...plan,
                            regionalPricing: {
                              price: numericPrice,
                              currencySymbol,
                              currency: regionalPricing?.currency || locationData?.currency || 'USD',
                            },
                            durationInfo: monthlyEquivalent.showMonthly
                              ? { displayText: monthlyEquivalent.price }
                              : undefined,
                          } as PricingPlan);
                        };

                        return (
                          <div className="flex flex-col gap-5 max-w-full mx-auto w-full transition-all duration-300">
                            {/* --- HEADER + INTERVAL SWITCH --- */}
                            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-3 pr-10">
                              <h2
                                id="payment-modal-title"
                                className="text-2xl sm:text-[26px] font-bold tracking-tight text-[var(--text-primary)]"
                              >
                                Choose Your Plans
                              </h2>

                              <div
                                role="tablist"
                                aria-label="Billing interval"
                                className="inline-flex shrink-0 items-center gap-1 self-start sm:self-auto rounded-full border border-[var(--border-primary)] bg-[var(--bg-tertiary)] p-1"
                              >
                                {(['monthly', 'yearly'] as const).map((cycle) => {
                                  const active = billingCycle === cycle;
                                  return (
                                    <button
                                      key={cycle}
                                      type="button"
                                      role="tab"
                                      aria-selected={active}
                                      onClick={() => setBillingCycle(cycle)}
                                      className={`inline-flex items-center gap-1.5 rounded-full px-3.5 py-1.5 text-xs font-bold transition-all duration-200 ${
                                        active
                                          ? 'bg-teal-600 text-white shadow-sm dark:bg-teal-400 dark:text-slate-950'
                                          : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                                      }`}
                                    >
                                      <span>{cycle === 'monthly' ? 'Monthly' : 'Yearly'}</span>
                                      {cycle === 'yearly' && (
                                        <span className="rounded-full bg-teal-400 px-1.5 py-0.5 text-[9px] font-black uppercase tracking-wide text-slate-950 dark:bg-teal-950 dark:text-teal-300">
                                          10% OFF
                                        </span>
                                      )}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>

                            {/* --- PLAN CARDS (STACKED) --- */}
                            {plansLoading && displayPlans.length === 0 ? (
                              <div className="flex flex-col gap-4 w-full">
                                {[0, 1].map((idx) => (
                                  <div
                                    key={idx}
                                    className="h-44 rounded-2xl border border-[var(--border-primary)] bg-[var(--bg-secondary)] animate-pulse"
                                  />
                                ))}
                              </div>
                            ) : (
                              <div className="flex flex-col gap-4 w-full">
                                {displayPlans.map((plan) => {
                                  const dbPlan = plan as unknown as DatabasePricingPlan;
                                  const regionalPrice = getRegionalPrice(dbPlan);
                                  const effectivePrice = getEffectivePrice(dbPlan);
                                  const monthlyEquivalent = getMonthlyEquivalent(dbPlan);
                                  const currencySymbol = getCurrencySymbol();
                                  const isSelected = selectedPlan?.key === plan.key;
                                  const isFocused = plan.key.includes('focused');
                                  const isCurrent = isCurrentPlan(plan);
                                  const planName = plan.name
                                    .replace(' Monthly', '')
                                    .replace(' Yearly', '')
                                    .replace(' Quarterly', '');

                                  const isYearlyPlan = plan.key.includes('yearly');
                                  const displayPrice = isYearlyPlan && monthlyEquivalent.showMonthly
                                    ? monthlyEquivalent.price.replace(/\/m\*?$/, '')
                                    : (regionalPrice || `${currencySymbol}${effectivePrice}`);
                                  const suffix = '/ month';
                                  const priceNote = isYearlyPlan
                                    ? `${regionalPrice || `${currencySymbol}${effectivePrice}`} billed annually`
                                    : plan.key === 'starter_monthly' && effectivePrice === 0
                                      ? 'Free for now — $0 invoices emailed'
                                      : 'Billed monthly, cancel anytime';

                                  const ctaLabel = isCurrent
                                    ? 'Your Current Plan'
                                    : plan.key === 'starter_monthly'
                                      ? 'Activate Free Plan'
                                      : isFocused
                                        ? 'Go Pro'
                                        : `Choose ${planName}`;

                                  return (
                                    <div
                                      key={plan.key}
                                      onClick={() => {
                                        if (isCurrent) return;
                                        selectPlanWithPricing(plan);
                                      }}
                                      className={`relative grid gap-5 rounded-2xl border p-5 transition-all duration-200 sm:grid-cols-[minmax(0,0.9fr)_minmax(0,1.1fr)] sm:items-center sm:gap-6 sm:p-6 ${
                                        isCurrent
                                          ? 'border-[var(--border-primary)] bg-[var(--bg-secondary)]'
                                          : isFocused
                                            ? 'border border-teal-600/40 dark:border-teal-400/35 bg-gradient-to-br from-teal-50/60 via-[var(--bg-primary)] to-teal-50/30 dark:from-teal-950/30 dark:via-[var(--bg-primary)] dark:to-teal-500/[0.05] cursor-pointer shadow-sm'
                                            : isSelected
                                              ? 'border-teal-600/50 bg-[var(--bg-secondary)] ring-1 ring-teal-600/20 cursor-pointer'
                                              : 'border-[var(--border-primary)] bg-[var(--bg-primary)] hover:border-[var(--border-secondary)] cursor-pointer'
                                      }`}
                                    >
                                      <div className="flex flex-col justify-between gap-4">
                                        <div>
                                          <div className="flex flex-wrap items-center gap-2">
                                            <h3 className="text-base font-bold text-[var(--text-primary)]">
                                              {planName}
                                            </h3>
                                            {isFocused && !isCurrent && (
                                              <span className="rounded-md bg-teal-400 px-2 py-0.5 text-[10px] font-black uppercase tracking-wider text-slate-950">
                                                Best offer
                                              </span>
                                            )}
                                            {!isFocused && !isCurrent && (
                                              <span className="rounded-md bg-[var(--bg-tertiary)] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                                                Limited use
                                              </span>
                                            )}
                                            {isCurrent && (
                                              <span className="rounded-md bg-[var(--bg-tertiary)] px-2 py-0.5 text-[10px] font-bold uppercase tracking-wider text-[var(--text-secondary)]">
                                                Current
                                              </span>
                                            )}
                                          </div>

                                          <div className="mt-2.5 flex items-baseline gap-1.5">
                                            <span className="text-[32px] font-extrabold leading-none tracking-tight text-[var(--text-primary)] tabular-nums">
                                              {displayPrice}
                                            </span>
                                            <span className="text-xs font-medium text-[var(--text-secondary)]">
                                              {suffix}
                                            </span>
                                          </div>

                                          {priceNote && (
                                            <p className="mt-1.5 text-[11px] font-medium text-[var(--text-secondary)]">
                                              {priceNote}
                                            </p>
                                          )}
                                        </div>

                                        <button
                                          type="button"
                                          disabled={isCurrent}
                                          onClick={(event) => {
                                            event.stopPropagation();
                                            if (isCurrent) return;
                                            selectPlanWithPricing(plan);
                                            setStep(2);
                                          }}
                                          className={`w-full rounded-xl px-5 py-2.5 text-xs font-bold tracking-wide transition-all duration-150 ${
                                            isCurrent
                                              ? 'cursor-default bg-[var(--bg-tertiary)] text-[var(--text-secondary)]'
                                              : isFocused
                                                ? 'bg-teal-600 hover:bg-teal-700 text-white dark:bg-teal-400 dark:hover:bg-teal-300 dark:text-slate-950 shadow-sm active:scale-[0.99]'
                                                : 'bg-[var(--bg-tertiary)] hover:bg-[var(--border-primary)] text-[var(--text-primary)] active:scale-[0.99]'
                                          }`}
                                        >
                                          {ctaLabel}
                                        </button>
                                      </div>

                                      <div className="flex flex-col gap-2.5 sm:border-l sm:border-[var(--border-primary)] sm:pl-6 justify-center">
                                        <div
                                          className={`inline-flex items-center gap-1.5 self-start rounded-lg px-2.5 py-1 text-[11px] font-semibold border ${
                                            isFocused
                                              ? 'bg-teal-500/10 text-teal-700 dark:text-teal-300 border-teal-500/25'
                                              : 'bg-[var(--bg-tertiary)] text-[var(--text-primary)] border-[var(--border-primary)]'
                                          }`}
                                        >
                                          <Zap
                                            className={`h-3 w-3 shrink-0 ${
                                              isFocused
                                                ? 'text-teal-600 dark:text-teal-400'
                                                : 'text-[var(--text-secondary)]'
                                            }`}
                                          />
                                          <span>{getAutoApplyLimitLabel(plan.key).short}</span>
                                        </div>
                                        <ul className="grid content-center gap-1.5">
                                          {getPlanFeaturesWithAutoApply(plan).slice(0, 5).map((feature, i) => (
                                            <li key={i} className="flex items-start gap-2">
                                              <CheckCircle
                                                className={`mt-[2px] h-3.5 w-3.5 shrink-0 ${
                                                  isFocused
                                                    ? 'text-teal-600 dark:text-teal-400'
                                                    : 'text-[var(--text-tertiary)]'
                                                }`}
                                              />
                                              <span className="text-xs font-medium leading-snug text-[var(--text-secondary)]">
                                                {feature.split(':')[0]}
                                              </span>
                                            </li>
                                          ))}
                                        </ul>
                                      </div>
                                    </div>
                                  );
                                })}
                              </div>
                            )}
                          </div>
                        );
                      })()}

                      {/* Legal Footer */}
                      <div className="mt-6 pt-4 text-center">
                        <p className="text-[11px] text-[var(--text-secondary)] leading-relaxed">
                          By continuing, you agree to our{' '}
                          <a href="/terms" target="_blank" rel="noopener noreferrer" className="underline hover:text-[var(--text-primary)]">
                            Terms of Service
                          </a>,{' '}
                          <a href="/privacy-policy" target="_blank" rel="noopener noreferrer" className="underline hover:text-[var(--text-primary)]">
                            Privacy Policy
                          </a>{' '}and{' '}
                          <a href="/legal/support" target="_blank" rel="noopener noreferrer" className="underline hover:text-[var(--text-primary)]">
                            Refund &amp; Cancellation Policy
                          </a>.
                        </p>
                      </div>
                    </>
                  )}

                  {
                    step === 2 && selectedPlan && (
                      <div className="flex flex-col flex-1 w-full justify-center items-center max-w-2xl mx-auto">
                        <div className="w-full max-w-md mx-auto flex flex-col">
                          {/* Inline Heading + Back to Plans */}
                          <div className="flex items-center justify-between gap-3 pr-9 mb-0.5">
                            <h2 className="text-xl font-bold text-gray-900 dark:text-white leading-tight">
                              Complete Your Order
                            </h2>
                            <button
                              type="button"
                              onClick={() => setStep(1)}
                              className="inline-flex items-center gap-1 text-[11px] font-mono uppercase tracking-wide text-gray-500 hover:text-gray-900 dark:text-gray-400 dark:hover:text-white transition-colors shrink-0"
                            >
                              <span>← Back to Plans</span>
                            </button>
                          </div>
                          <p className="text-[11px] text-gray-500 dark:text-gray-400 text-left mb-2.5">
                            Please review your subscription details below
                          </p>

                          <div className="w-full rounded-2xl border border-gray-200/70 dark:border-white/10 bg-white dark:bg-white/[0.03] shadow-sm overflow-hidden text-left">
                          {/* Plan header: name + what it costs, side by side */}
                          <div className="flex items-start justify-between gap-4 px-4 py-3 border-b border-gray-200/60 dark:border-white/10">
                            <div className="min-w-0">
                              <span className="block text-[10px] font-mono uppercase tracking-widest text-gray-400 dark:text-gray-500">
                                Selected plan
                              </span>
                              <h3 className="mt-0.5 text-base font-black text-gray-900 dark:text-white leading-tight">
                                {(() => {
                                  if (!selectedPlan) return 'No Plan Selected';
                                  if (selectedPlan.key === 'focused_yearly') return 'Focused Annual Plan';
                                  if (selectedPlan.key === 'focused_quarterly') return 'Focused Quarterly Plan';
                                  if (selectedPlan.key === 'focused_monthly') return 'Focused Monthly Plan';
                                  return selectedPlan.name || `Plan ${selectedPlan.key}`;
                                })()}
                              </h3>
                              <p className="mt-0.5 text-[11px] text-gray-500 dark:text-gray-400 leading-snug">
                                {(() => {
                                  if (!selectedPlan) return 'Please select a plan';
                                  const billingInterval = getBillingInterval(selectedPlan);
                                  if (billingInterval === 'one-time') {
                                    return 'One-time payment. Access to all premium features.';
                                  } else if (billingInterval === 'yearly') {
                                    return 'Billed once yearly. Access to all premium features.';
                                  } else if (billingInterval === 'quarterly') {
                                    return 'Billed once quarterly. Access to all premium features.';
                                  } else {
                                    return 'Billed monthly. Access to all premium features.';
                                  }
                                })()}
                              </p>
                            </div>
                            {selectedPlan && (
                              <div className="text-right shrink-0">
                                <span className="block text-lg font-black text-gray-900 dark:text-white tabular-nums leading-tight">
                                  {(() => {
                                    const regionalPrice = (selectedPlan as any).regionalPricing;
                                    const currencySymbol = regionalPrice?.currencySymbol || regionalPricing?.currencySymbol || getCurrencySymbol();
                                    const currency = regionalPrice?.currency || regionalPricing?.currency || 'USD';
                                    const price = getFinalPrice().toFixed(2);
                                    return currency === 'USD'
                                      ? `${currencySymbol}${price}`
                                      : `$${getUSDFinalPrice().toFixed(2)}`;
                                  })()}
                                </span>
                                <span className="block text-[10px] font-mono uppercase tracking-wider text-gray-400 dark:text-gray-500">
                                  {(() => {
                                    const billingInterval = getBillingInterval(selectedPlan);
                                    if (billingInterval === 'one-time') return 'one-time';
                                    if (billingInterval === 'yearly') return 'per year';
                                    if (billingInterval === 'quarterly') return 'per quarter';
                                    return 'per month';
                                  })()}
                                </span>
                              </div>
                            )}
                          </div>

                          {/* Transition Info Banner */}
                          {(() => {
                            const transitionInfo = getTransitionInfo(selectedPlan.key);
                            if (transitionInfo.type === 'none') return null;
                            const prorationCredit = getSimulatedProrationCredit();

                            if (transitionInfo.isDowngrade) {
                              return (
                                <div className="mx-3.5 mt-2.5 px-3 py-2 rounded-xl bg-amber-50/70 dark:bg-amber-950/20 border border-amber-200 dark:border-amber-500/30 text-left">
                                  <p className="text-[11px] leading-snug text-amber-800 dark:text-amber-300">
                                    <span className="font-semibold uppercase tracking-wide mr-1">Downgrade Scheduled:</span>
                                    <span className="text-amber-700 dark:text-amber-400">{transitionInfo.message}</span>
                                  </p>
                                </div>
                              );
                            } else {
                              const targetPrice = getPlanPrice(selectedPlan);
                              const isYearly = selectedPlan.key.includes('yearly');
                              const daysInPeriod = isYearly ? 365 : (selectedPlan.key.includes('quarterly') ? 90 : 30);
                              const extensionDays = targetPrice > 0 ? Math.round(prorationCredit / (targetPrice / daysInPeriod)) : 0;

                              return (
                                <div className="mx-3.5 mt-2.5 px-3 py-2 rounded-xl bg-teal-50/70 dark:bg-teal-950/20 border border-teal-200 dark:border-teal-500/30 text-left">
                                  <p className="text-[11px] leading-snug">
                                    <span className="font-semibold text-teal-800 dark:text-teal-300 uppercase tracking-wide mr-1.5">
                                      Immediate Plan Switch
                                    </span>
                                    <span className="text-gray-600 dark:text-gray-400">
                                      {transitionInfo.message}
                                    </span>
                                  </p>
                                  {prorationCredit > 0 && extensionDays > 0 && (
                                    <p className="text-[10.5px] text-teal-700 dark:text-teal-400 font-semibold mt-0.5 leading-snug">
                                      Proration credit of {getCurrencySymbol()}{prorationCredit.toFixed(2)} extends your new plan by {extensionDays} days.
                                    </p>
                                  )}
                                </div>
                              );
                            }
                          })()}

                          {/* What's included — a section of the receipt, not another card */}
                          <div className="px-4 py-2.5 border-b border-gray-200/60 dark:border-white/10">
                            <h4 className="text-[10px] font-mono tracking-widest text-gray-400 dark:text-gray-500 uppercase mb-1.5">
                              What&apos;s included
                            </h4>
                            <div className="grid gap-1.5 sm:grid-cols-2">
                              {getPlanFeaturesWithAutoApply(selectedPlan).slice(0, 4).map((feature, i) => (
                                <div key={i} className="flex items-start gap-1.5">
                                  <div className="w-3.5 h-3.5 rounded-full bg-teal-500/10 dark:bg-teal-500/20 flex items-center justify-center mt-0.5 flex-shrink-0">
                                    <Check className="w-2.5 h-2.5 text-teal-600 dark:text-teal-400" />
                                  </div>
                                  <span className="text-[11.5px] font-medium text-gray-700 dark:text-gray-300 leading-snug">
                                    {feature.split(':')[0]}
                                  </span>
                                </div>
                              ))}
                            </div>
                          </div>

                          {/*
                            No coupon form.

                            Codes are applied on the payment gateway's own checkout page
                            (Stripe / Cashfree / Razorpay), which is the only place that can
                            validate them against the real coupon. Keeping a second input
                            here invited users to type a code that this modal could never
                            honour, and the gateway then asked for it again.
                          */}

                          {/* Order summary — the receipt rows of the same card */}
                          <div className="px-4 py-2.5 space-y-1.5">
                            <h4 className="text-[10px] font-mono tracking-widest text-gray-400 dark:text-gray-500 uppercase">
                              Order summary
                            </h4>
                            <div className="flex justify-between text-gray-600 dark:text-gray-400 text-xs">
                              <span>Subtotal</span>
                              <span className="font-semibold text-gray-900 dark:text-white">
                                {(() => {
                                  const regionalPrice = (selectedPlan as any).regionalPricing;
                                  const currencySymbol = regionalPrice?.currencySymbol || regionalPricing?.currencySymbol || getCurrencySymbol();
                                  const price = getPlanPrice(selectedPlan).toFixed(2);
                                  const currency = regionalPrice?.currency || regionalPricing?.currency || 'USD';
                                  const isUSD = currency === 'USD';
                                  return isUSD ? `${currencySymbol}${price}` : `$${getUSDPlanPrice(selectedPlan).toFixed(2)} (~${currencySymbol}${price})`;
                                })()}
                              </span>
                            </div>

                            <div className="flex justify-between text-gray-600 dark:text-gray-400 text-xs">
                              <span>Discount</span>
                              <span className={appliedDiscount ? 'text-teal-600 dark:text-teal-400 font-bold' : 'text-gray-500'}>
                                {appliedDiscount ? (
                                  <>
                                    {(() => {
                                      const regionalPrice = selectedPlan ? (selectedPlan as any).regionalPricing : null;
                                      const currencySymbol = regionalPrice?.currencySymbol || regionalPricing?.currencySymbol || getCurrencySymbol();
                                      const discountAmount = getPlanPrice(selectedPlan) - getFinalPrice();
                                      const currency = regionalPrice?.currency || regionalPricing?.currency || 'USD';
                                      const isUSD = currency === 'USD';
                                      if (isUSD) {
                                        return `-${currencySymbol}${discountAmount.toFixed(2)}`;
                                      } else {
                                        const usdDiscountAmount = getUSDPlanPrice(selectedPlan) - getUSDFinalPrice();
                                        return `-$${usdDiscountAmount.toFixed(2)} (~${currencySymbol}${discountAmount.toFixed(2)})`;
                                      }
                                    })()}
                                  </>
                                ) : (
                                  <>
                                    {(() => {
                                      const regionalPrice = selectedPlan ? (selectedPlan as any).regionalPricing : null;
                                      const currencySymbol = regionalPrice?.currencySymbol || regionalPricing?.currencySymbol || getCurrencySymbol();
                                      const currency = regionalPrice?.currency || regionalPricing?.currency || 'USD';
                                      const isUSD = currency === 'USD';
                                      return isUSD ? `-${currencySymbol}0.00` : `-$0.00 (~${currencySymbol}0.00)`;
                                    })()}
                                  </>
                                )}
                              </span>
                            </div>

                            {/* Proration Credit Row */}
                            {(() => {
                              const prorationCredit = getSimulatedProrationCredit();
                              if (prorationCredit <= 0) return null;
                              return (
                                <div className="flex justify-between text-teal-600 dark:text-teal-400 text-xs">
                                  <span>Proration Credit Applied</span>
                                  <span className="font-bold">
                                    -{getCurrencySymbol()}{prorationCredit.toFixed(2)}
                                  </span>
                                </div>
                              );
                            })()}

                            {/* Cost display split by upgrade/downgrade */}
                            {(() => {
                              const transitionInfo = getTransitionInfo(selectedPlan.key);
                              const currencySymbol = getCurrencySymbol();
                              
                              if (transitionInfo.isDowngrade) {
                                return (
                                  <>
                                    <div className="flex justify-between text-gray-900 dark:text-white font-black text-sm pt-2 border-t border-gray-200/50 dark:border-white/10">
                                      <span>Due Today</span>
                                      <span className="text-gray-500">
                                        {currencySymbol}0.00
                                      </span>
                                    </div>
                                    <div className="flex justify-between text-gray-900 dark:text-white font-black text-base pt-1">
                                      <span>Next Renewal Rate</span>
                                      <span className="text-teal-600 dark:text-teal-400">
                                        {currencySymbol}{getFinalPrice().toFixed(2)}
                                      </span>
                                    </div>
                                    {userSubscription?.currentPeriodEnd && (
                                      <div className="text-[10px] text-gray-400 mt-1 text-center font-bold">
                                        Downgrade takes effect on: {new Date(userSubscription.currentPeriodEnd).toLocaleDateString('en-US', {
                                          year: 'numeric',
                                          month: 'long',
                                          day: 'numeric'
                                        })}
                                      </div>
                                    )}
                                  </>
                                );
                              } else {
                                return (
                                  <div className="flex justify-between text-gray-900 dark:text-white font-black text-base pt-2 border-t border-gray-200/50 dark:border-white/10">
                                    <span>Total Amount</span>
                                    <span className="text-teal-600 dark:text-teal-400">
                                      {(() => {
                                        const regionalPrice = selectedPlan ? (selectedPlan as any).regionalPricing : null;
                                        const price = getFinalPrice().toFixed(2);
                                        const currency = regionalPrice?.currency || regionalPricing?.currency || 'USD';
                                        const isUSD = currency === 'USD';
                                        return isUSD ? `${currencySymbol}${price}` : `$${getUSDFinalPrice().toFixed(2)} (~${currencySymbol}${price})`;
                                      })()}
                                    </span>
                                  </div>
                                );
                              }
                            })()}

                          </div>

                          {/* Provider Health Status */}
                          {!getTransitionInfo(selectedPlan.key).isDowngrade && (
                            providerHealthLoading ? (
                              <div className="mx-5 mb-4 p-3 bg-gray-100 dark:bg-white/5 rounded-lg text-sm text-gray-500 dark:text-white/40 flex items-center justify-center gap-2">
                                <div className="animate-spin rounded-full h-3 w-3 border-b-2 border-gray-400"></div>
                                <span>Checking system status...</span>
                              </div>
                            ) : (
                              <>
                                {providerHealth.healthy === false && (
                                  <div className="mx-5 mb-4 p-3 bg-blue-50 dark:bg-blue-900/10 border border-blue-200 dark:border-blue-500/30 rounded-lg text-left">
                                    <div className="flex items-start gap-2">
                                      <Info className="w-5 h-5 text-blue-600 dark:text-blue-400 flex-shrink-0 mt-0.5" />
                                      <div className="flex-1">
                                        <p className="text-sm font-medium text-blue-800 dark:text-blue-300">
                                          External System Check
                                        </p>
                                        <p className="text-xs text-blue-700 dark:text-blue-400 mt-1 leading-relaxed">
                                          Our automated check is taking longer than expected. You can still try to proceed, or try again in a few moments.
                                        </p>
                                      </div>
                                    </div>
                                  </div>
                                )}
                              </>
                            )
                          )}

                          <div className="px-4 pb-3 pt-1">
                          {/* Proceed to Payment Button */}
                          <button
                            onClick={handlePayment}
                            disabled={loading}
                            className="w-full py-2.5 bg-[#013f2e] hover:bg-[#02523c] text-white rounded-xl font-black disabled:bg-gray-200 dark:disabled:bg-gray-800 disabled:text-gray-400 dark:disabled:text-gray-600 disabled:cursor-not-allowed transition-all active:scale-95 text-sm flex items-center justify-center gap-2.5"
                          >
                            {loading ? (
                              <>
                                <div className="animate-spin rounded-full h-4 w-4 border-b-2 border-current"></div>
                                <span>Securing Session...</span>
                              </>
                            ) : (
                              <>
                                <span>
                                  {(() => {
                                    if (selectedPlan?.key === 'starter_monthly') return 'Subscribe for Free';
                                    if (getTransitionInfo(selectedPlan.key).isDowngrade) return 'Schedule Downgrade';
                                    return 'Secure Checkout';
                                  })()}
                                </span>
                                <ArrowRight className="w-4 h-4" />
                              </>
                            )}
                          </button>

                          {/* Terms and Conditions */}
                          <div className="mt-2 text-center">
                            <p className="text-[10px] text-gray-500 dark:text-white/40 leading-relaxed">
                              By proceeding, you agree to our{' '}
                              <a href="/terms" target="_blank" rel="noopener noreferrer" className="text-teal-600 dark:text-teal-400 hover:underline">
                                Terms of Service
                              </a>{' '}and{' '}
                              <a href="/privacy-policy" target="_blank" rel="noopener noreferrer" className="text-teal-600 dark:text-teal-400 hover:underline">
                                Privacy Policy
                              </a>
                            </p>
                          </div>
                          </div>
                          </div>
                        </div>
                      </div>
                    )
                  }
                </div>
              </div>
            </div>
            </motion.div>
          </motion.div>
        </>
      )}
    </AnimatePresence>,
    document.body
  );
};

export default UniversalPaymentModal;
