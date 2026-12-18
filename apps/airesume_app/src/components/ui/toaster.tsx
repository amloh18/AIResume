"use client"

import { useToast } from "@/hooks/use-toast"
import {
  Toast,
  ToastClose,
  ToastDescription,
  ToastProvider,
  ToastTitle,
  ToastViewport,
} from "@/components/ui/toast"
import CompanyLogo from "@/components/ui/CompanyLogo"

export function Toaster() {
  const { toasts } = useToast()

  return (
    <ToastProvider duration={5000}>
      {toasts.map(function ({ id, title, description, action, company, logoUrl, ...props }) {
        // Check if description is a React element (custom component)
        const isCustomComponent = typeof description === 'object' && description !== null && 'type' in description;

        return (
          <Toast key={id} {...props}>
            <div className="flex w-full min-w-0 items-center justify-between gap-3">
              <div className="flex flex-1 items-center gap-2.5 min-w-0">
                {company && (
                  <CompanyLogo
                    company={company}
                    size={28}
                    logoUrl={logoUrl}
                  />
                )}
                <div className="flex flex-1 flex-col min-w-0 gap-0.5 overflow-hidden">
                  {title && <ToastTitle className="text-white line-clamp-1 break-words">{title}</ToastTitle>}
                  {description && (
                    <span className="text-small text-gray-400 line-clamp-2 break-words leading-snug">
                      {description}
                    </span>
                  )}
                </div>
              </div>
              <div className="flex items-center gap-2 shrink-0 whitespace-nowrap">
                {action}
                {!isCustomComponent && <ToastClose />}
              </div>
            </div>
          </Toast>
        )
      })}
      <ToastViewport />
    </ToastProvider>
  )
}

