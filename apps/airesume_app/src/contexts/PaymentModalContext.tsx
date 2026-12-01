'use client';

import React, { createContext, useContext, useState, useCallback, Suspense } from 'react';
import dynamic from 'next/dynamic';

const UniversalPaymentModal = dynamic(() => import('@/components/payment/UniversalPaymentModal'), { ssr: false });

interface PaymentModalContextType {
  openPaymentModal: (options?: PaymentModalOptions) => void;
  closePaymentModal: () => void;
  isPaymentModalOpen: boolean;
}

interface PaymentModalOptions {
  preselectedPlanKey?: string;
  onSuccess?: (subscription: any) => void;
  onClose?: () => void;
  returnUrl?: string;
  triggerContext?: string;
}

const PaymentModalContext = createContext<PaymentModalContextType | undefined>(undefined);

export const usePaymentModal = () => {
  const context = useContext(PaymentModalContext);
  if (!context) {
    throw new Error('usePaymentModal must be used within a PaymentModalProvider');
  }
  return context;
};

interface PaymentModalProviderProps {
  children: React.ReactNode;
}

function isEditorOnboardingActive(): boolean {
  if (typeof window === 'undefined') return false;
  if (!window.location.pathname.startsWith('/editor')) return false;
  const params = new URLSearchParams(window.location.search);
  return (
    params.get('fromOnboarding') === 'true' ||
    sessionStorage.getItem('fromOnboarding') === 'true' ||
    sessionStorage.getItem('onboardingReturnUrl') !== null
  );
}

export const PaymentModalProvider: React.FC<PaymentModalProviderProps> = ({ children }) => {
  const [isOpen, setIsOpen] = useState(false);
  const [modalOptions, setModalOptions] = useState<PaymentModalOptions>({});

  const openPaymentModal = useCallback((options: PaymentModalOptions = {}) => {
    if (isEditorOnboardingActive()) {
      return;
    }
    setModalOptions(options);
    setIsOpen(true);
  }, []);

  const closePaymentModal = useCallback((isSuccess = false) => {
    const closeCallback = modalOptions.onClose;
    setIsOpen(false);
    setModalOptions({});
    if (!isSuccess) {
      closeCallback?.();
    }
  }, [modalOptions.onClose]);

  const handleSuccess = useCallback((subscription: any) => {
    modalOptions.onSuccess?.(subscription);
    closePaymentModal(true);
  }, [modalOptions.onSuccess, closePaymentModal]);

  return (
    <PaymentModalContext.Provider
      value={{
        openPaymentModal,
        closePaymentModal: () => closePaymentModal(false),
        isPaymentModalOpen: isOpen,
      }}
    >
      {children}
      <UniversalPaymentModal
        isOpen={isOpen}
        onClose={() => closePaymentModal(false)}
        preselectedPlanKey={modalOptions.preselectedPlanKey}
        onSuccess={handleSuccess}
        returnUrl={modalOptions.returnUrl}
        triggerContext={modalOptions.triggerContext}
      />
    </PaymentModalContext.Provider>
  );
};
