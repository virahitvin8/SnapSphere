import React, {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useId,
  useMemo,
  useState,
} from 'react';
import { Link } from 'react-router-dom';
import { AnimatePresence, motion } from 'motion/react';
import { AlertCircle, CheckCircle2, Info, Loader2, X } from 'lucide-react';
import { clsx, type ClassValue } from 'clsx';
import { twMerge } from 'tailwind-merge';
import {
  api,
  resolveAuthToken,
  SnapSphereApiError,
  tokenStorage,
} from '../api/client';
import type {
  AccountRole,
  EventDetailDTO,
  EventSummaryDTO,
  UserDTO,
} from '../types/snapsphere';

// ---------------------------------------------------------------------------
// Shared Class & Format Utilities
// ---------------------------------------------------------------------------

export function cn(...inputs: ClassValue[]): string {
  return twMerge(clsx(inputs));
}

export function formatBytes(bytes: number | null | undefined): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const exp = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  const val = bytes / Math.pow(1024, exp);
  return `${val >= 100 || exp === 0 ? val.toFixed(0) : val.toFixed(1)} ${units[exp]}`;
}

export function formatDate(value?: string | null): string {
  if (!value) return 'Date not set';
  const parsed = new Date(value.length === 10 ? `${value}T00:00:00` : value);
  if (Number.isNaN(parsed.getTime())) return value;
  return new Intl.DateTimeFormat('en-IN', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  }).format(parsed);
}

export function formatRelativeTime(value?: string | null): string {
  if (!value) return 'Just now';
  const parsed = new Date(value);
  if (Number.isNaN(parsed.getTime())) return value;
  const diffSec = Math.round((Date.now() - parsed.getTime()) / 1000);
  if (diffSec < 45) return 'Just now';
  const diffMin = Math.round(diffSec / 60);
  if (diffMin < 60) return `${diffMin}m ago`;
  const diffHour = Math.round(diffMin / 60);
  if (diffHour < 24) return `${diffHour}h ago`;
  const diffDay = Math.round(diffHour / 24);
  if (diffDay < 7) return `${diffDay}d ago`;
  return formatDate(value);
}

export function buildPublicEventUrl(slug: string): string {
  if (typeof window === 'undefined') return `https://snapsphere.app/e/${slug}`;
  return `${window.location.origin}/e/${slug}`;
}

export function formatShortEventUrl(slug: string): string {
  if (typeof window === 'undefined') return `snapsphere.app/e/${slug}`;
  return `${window.location.host}/e/${slug}`;
}

export const fieldInputClassName =
  'w-full min-h-[42px] rounded-[8px] border border-[#C9BBD8] bg-white px-3.5 py-2.5 text-[14px] text-[#241238] placeholder:text-[#594B69]/85 transition-colors duration-150 focus:border-[#513078] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#F2ECF8] disabled:text-[#594B69]';

export const fieldSelectClassName =
  'w-full min-h-[42px] rounded-[8px] border border-[#C9BBD8] bg-white px-3.5 py-2.5 text-[14px] text-[#241238] transition-colors duration-150 focus:border-[#513078] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#F2ECF8]';

export const fieldTextareaClassName =
  'w-full min-h-[88px] rounded-[8px] border border-[#C9BBD8] bg-white px-3.5 py-2.5 text-[14px] leading-[1.55] text-[#241238] placeholder:text-[#594B69]/85 transition-colors duration-150 focus:border-[#513078] focus:outline-none disabled:cursor-not-allowed disabled:bg-[#F2ECF8]';

// ---------------------------------------------------------------------------
// Button
// ---------------------------------------------------------------------------

export interface ButtonProps extends React.ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: 'primary' | 'secondary' | 'ghost' | 'gold' | 'danger';
  size?: 'sm' | 'md' | 'lg';
  loading?: boolean;
  leftIcon?: React.ReactNode;
  rightIcon?: React.ReactNode;
}

const BUTTON_VARIANT_STYLES: Record<NonNullable<ButtonProps['variant']>, string> = {
  primary:
    'border-[#513078] bg-[#513078] text-white hover:border-[#422563] hover:bg-[#422563]',
  secondary:
    'border-[#C9BBD8] bg-white text-[#241238] hover:border-[#513078] hover:bg-[#F2ECF8]',
  ghost:
    'border-transparent bg-transparent text-[#513078] hover:border-[#E0D6EA] hover:bg-[#E9E0F1]',
  gold:
    'border-[#C8A45D] bg-[#C8A45D] text-[#241238] hover:border-[#B9944C] hover:bg-[#B9944C]',
  danger:
    'border-[#8B2032] bg-[#8B2032] text-white hover:border-[#721928] hover:bg-[#721928]',
};

const BUTTON_SIZE_STYLES: Record<NonNullable<ButtonProps['size']>, string> = {
  sm: 'min-h-[44px] sm:min-h-[36px] px-3 py-1.5 text-[13px] gap-1.5',
  md: 'min-h-[44px] sm:min-h-[40px] px-4 py-2 text-[14px] gap-2',
  lg: 'min-h-[44px] px-5 py-2.5 text-[15px] gap-2',
};

export function Button({
  variant = 'primary',
  size = 'md',
  loading = false,
  leftIcon,
  rightIcon,
  className,
  children,
  disabled,
  type = 'button',
  ...rest
}: ButtonProps) {
  return (
    <button
      type={type}
      disabled={disabled || loading}
      className={cn(
        'inline-flex max-w-full cursor-pointer items-center justify-center rounded-[8px] border font-medium text-center wrap-anywhere transition-colors duration-150 ease-out disabled:cursor-not-allowed disabled:opacity-55',
        BUTTON_VARIANT_STYLES[variant],
        BUTTON_SIZE_STYLES[size],
        className
      )}
      {...rest}
    >
      {loading ? <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" /> : leftIcon}
      <span>{children}</span>
      {!loading && rightIcon}
    </button>
  );
}

// ---------------------------------------------------------------------------
// Panel
// ---------------------------------------------------------------------------

export interface PanelProps {
  title?: string;
  description?: string;
  action?: React.ReactNode;
  headingLevel?: 'h2' | 'h3';
  noPadding?: boolean;
  className?: string;
  children: React.ReactNode;
}

export function Panel({
  title,
  description,
  action,
  headingLevel = 'h2',
  noPadding = false,
  className,
  children,
}: PanelProps) {
  const HeadingTag = headingLevel;
  const hasHeader = Boolean(title || description || action);

  return (
    <section
      className={cn(
        'rounded-[12px] border border-[#E0D6EA] bg-white',
        !noPadding && 'p-5 sm:p-6',
        className
      )}
    >
      {hasHeader && (
        <div
          className={cn(
            'flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between',
            noPadding ? 'border-b border-[#E0D6EA] px-5 py-4 sm:px-6' : 'mb-5'
          )}
        >
          <div className="min-w-0">
            {title && (
              <HeadingTag className="font-serif-studio text-[20px] sm:text-[22px] font-medium leading-[1.25] text-[#241238]">
                {title}
              </HeadingTag>
            )}
            {description && (
              <p className="mt-1 max-w-[65ch] text-[14px] leading-[1.55] text-[#594B69]">
                {description}
              </p>
            )}
          </div>
          {action && <div className="shrink-0">{action}</div>}
        </div>
      )}
      {children}
    </section>
  );
}

// ---------------------------------------------------------------------------
// Divider
// ---------------------------------------------------------------------------

export interface DividerProps {
  label?: string;
  className?: string;
}

export function Divider({ label, className }: DividerProps) {
  if (!label) {
    return <hr className={cn('my-5 border-0 border-t border-[#E0D6EA]', className)} />;
  }
  return (
    <div className={cn('my-5 flex items-center gap-3', className)} role="separator">
      <span className="h-px flex-1 bg-[#E0D6EA]" />
      <span className="text-[12px] font-medium text-[#594B69]">{label}</span>
      <span className="h-px flex-1 bg-[#E0D6EA]" />
    </div>
  );
}

// ---------------------------------------------------------------------------
// StatusPill
// ---------------------------------------------------------------------------

export type StatusTone = 'ready' | 'processing' | 'pending' | 'error' | 'neutral';

const STATUS_STYLE_MAP: Record<StatusTone, { bg: string; text: string; border: string; dot: string }> = {
  ready: {
    bg: 'bg-[#E4F0E8]',
    text: 'text-[#274A34]',
    border: 'border-[#B8D2C0]',
    dot: 'bg-[#274A34]',
  },
  processing: {
    bg: 'bg-[#E9E0F1]',
    text: 'text-[#513078]',
    border: 'border-[#C9BBD8]',
    dot: 'bg-[#513078]',
  },
  pending: {
    bg: 'bg-[#F7ECDA]',
    text: 'text-[#6C4712]',
    border: 'border-[#E3C996]',
    dot: 'bg-[#6C4712]',
  },
  error: {
    bg: 'bg-[#FBEBEF]',
    text: 'text-[#8B2032]',
    border: 'border-[#EBBEC6]',
    dot: 'bg-[#8B2032]',
  },
  neutral: {
    bg: 'bg-[#F2ECF8]',
    text: 'text-[#241238]',
    border: 'border-[#E0D6EA]',
    dot: 'bg-[#594B69]',
  },
};

function inferStatusTone(status: string): StatusTone {
  const normalized = status.toLowerCase();
  if (
    ['ready', 'completed', 'active', 'connected', 'verified_ok', 'live', 'enabled', 'published'].includes(
      normalized
    )
  ) {
    return 'ready';
  }
  if (
    [
      'processing',
      'uploading',
      'face_indexing',
      'preview_generated',
      'verified',
      'deduplicated',
      'uploaded',
      'pending',
      'archived',
    ].includes(normalized)
  ) {
    return 'processing';
  }
  if (['qr_ready', 'awaiting_upload', 'draft', 'retry_wait', 'created', 'paused', 'upcoming'].includes(normalized)) {
    return 'pending';
  }
  if (['failed', 'revoked', 'expired', 'deactivated', 'partial_failure', 'error'].includes(normalized)) {
    return 'error';
  }
  return 'neutral';
}

const STATUS_LABELS: Record<string, string> = {
  draft: 'Draft',
  qr_ready: 'QR ready',
  awaiting_upload: 'Awaiting upload',
  uploading: 'Uploading',
  processing: 'Processing',
  ready: 'Gallery live',
  archived: 'Past archive',
  expired: 'Expired',
  upcoming: 'Upcoming',
  live: 'Live event',
  published: 'Published',
  deactivated: 'Deactivated',
  pending: 'Invite pending',
  active: 'Active',
  revoked: 'Revoked',
  retry_wait: 'Retry queued',
  failed: 'Failed',
  completed: 'Completed',
  partial_failure: 'Partial failure',
  face_indexing: 'Face indexing',
  preview_generated: 'Preview ready',
};

export interface StatusPillProps {
  status: string;
  label?: string;
  tone?: StatusTone;
  live?: boolean;
  className?: string;
}

export function StatusPill({ status, label, tone, live = false, className }: StatusPillProps) {
  const resolvedTone = tone ?? inferStatusTone(status);
  const styles = STATUS_STYLE_MAP[resolvedTone];
  const displayLabel = label ?? STATUS_LABELS[status] ?? status.replace(/_/g, ' ');

  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[12px] font-medium leading-none whitespace-nowrap',
        styles.bg,
        styles.text,
        styles.border,
        className
      )}
    >
      <span
        className={cn('h-1.5 w-1.5 rounded-full', styles.dot, live && 'animate-pulse')}
        aria-hidden="true"
      />
      <span>{displayLabel}</span>
    </span>
  );
}

// ---------------------------------------------------------------------------
// Switch
// ---------------------------------------------------------------------------

export interface SwitchProps {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  description?: string;
  disabled?: boolean;
  id?: string;
  className?: string;
}

export function Switch({
  checked,
  onChange,
  label,
  description,
  disabled = false,
  id,
  className,
}: SwitchProps) {
  const autoId = useId();
  const controlId = id ?? autoId;

  return (
    <div className={cn('flex items-start justify-between gap-4 py-1', className)}>
      <div className="min-w-0">
        <label
          htmlFor={controlId}
          className={cn(
            'block text-[14px] font-medium text-[#241238]',
            !disabled && 'cursor-pointer'
          )}
        >
          {label}
        </label>
        {description && (
          <p className="mt-0.5 max-w-[60ch] text-[13px] leading-[1.5] text-[#594B69]">
            {description}
          </p>
        )}
      </div>
      <button
        id={controlId}
        type="button"
        role="switch"
        aria-checked={checked}
        disabled={disabled}
        onClick={() => onChange(!checked)}
        className={cn(
          'relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition-colors duration-150 ease-out disabled:cursor-not-allowed disabled:opacity-50',
          checked ? 'border-[#513078] bg-[#513078]' : 'border-[#C9BBD8] bg-[#E9E0F1]'
        )}
      >
        <span
          className={cn(
            'inline-block h-4.5 w-4.5 rounded-full bg-white shadow-xs transition-transform duration-150 ease-out',
            checked ? 'translate-x-[21px]' : 'translate-x-[2px]'
          )}
        />
      </button>
    </div>
  );
}

// ---------------------------------------------------------------------------
// Field
// ---------------------------------------------------------------------------

export interface FieldProps {
  label: string;
  htmlFor?: string;
  hint?: string;
  error?: string | null;
  required?: boolean;
  className?: string;
  children: React.ReactNode;
}

export function Field({
  label,
  htmlFor,
  hint,
  error,
  required = false,
  className,
  children,
}: FieldProps) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <label htmlFor={htmlFor} className="block text-[13px] font-medium text-[#241238]">
        {label}
        {required && (
          <span className="ml-1 text-[#8B2032]" aria-hidden="true">
            *
          </span>
        )}
      </label>
      {children}
      {hint && !error && <p className="text-[12px] leading-[1.45] text-[#594B69]">{hint}</p>}
      {error && (
        <p role="alert" className="text-[12px] font-medium leading-[1.45] text-[#8B2032]">
          {error}
        </p>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Modal
// ---------------------------------------------------------------------------

export interface ModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  description?: string;
  size?: 'sm' | 'md' | 'lg';
  footer?: React.ReactNode;
  children: React.ReactNode;
}

const MODAL_SIZE_STYLES: Record<NonNullable<ModalProps['size']>, string> = {
  sm: 'max-w-md',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
};

export function Modal({
  open,
  onClose,
  title,
  description,
  size = 'md',
  footer,
  children,
}: ModalProps) {
  const titleId = useId();

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, onClose]);

  return (
    <AnimatePresence>
      {open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4">
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
            className="fixed inset-0 bg-[#241238]/50"
            onClick={onClose}
            aria-hidden="true"
          />
          <motion.div
            role="dialog"
            aria-modal="true"
            aria-labelledby={titleId}
            initial={{ opacity: 0, y: 10, scale: 0.985 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: 6, scale: 0.985 }}
            transition={{ duration: 0.18, ease: [0.22, 1, 0.36, 1] }}
            className={cn(
              'relative z-10 max-h-[calc(100dvh-2rem)] w-full overflow-y-auto overscroll-contain rounded-[12px] border border-[#E0D6EA] bg-white shadow-xl',
              MODAL_SIZE_STYLES[size]
            )}
          >
            <div className="flex items-start justify-between gap-4 border-b border-[#E0D6EA] px-6 py-4">
              <div>
                <h2
                  id={titleId}
                  className="font-serif-studio text-[22px] font-medium leading-[1.25] text-[#241238]"
                >
                  {title}
                </h2>
                {description && (
                  <p className="mt-1 text-[14px] leading-[1.5] text-[#594B69]">{description}</p>
                )}
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close modal"
                className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-[8px] border border-transparent text-[#594B69] transition-colors hover:border-[#E0D6EA] hover:bg-[#F2ECF8] hover:text-[#241238]"
              >
                <X className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
            <div className="px-6 py-5">{children}</div>
            {footer && (
              <div className="flex flex-wrap items-center justify-end gap-3 border-t border-[#E0D6EA] bg-[#F8F5EF] px-6 py-4 rounded-b-[12px]">
                {footer}
              </div>
            )}
          </motion.div>
        </div>
      )}
    </AnimatePresence>
  );
}

// ---------------------------------------------------------------------------
// PageHeader
// ---------------------------------------------------------------------------

export interface BreadcrumbItem {
  label: string;
  to?: string;
}

export interface PageHeaderProps {
  title: string;
  description?: string;
  breadcrumbs?: BreadcrumbItem[];
  actions?: React.ReactNode;
  className?: string;
}

export function PageHeader({
  title,
  description,
  breadcrumbs,
  actions,
  className,
}: PageHeaderProps) {
  return (
    <header className={cn('mb-6 sm:mb-8', className)}>
      {breadcrumbs && breadcrumbs.length > 0 && (
        <nav aria-label="Breadcrumb" className="mb-2 flex flex-wrap items-center gap-1.5 text-[13px] text-[#594B69]">
          {breadcrumbs.map((crumb, idx) => (
            <React.Fragment key={`${crumb.label}-${idx}`}>
              {idx > 0 && <span aria-hidden="true">/</span>}
              {crumb.to ? (
                <Link to={crumb.to} className="hover:text-[#513078] hover:underline">
                  {crumb.label}
                </Link>
              ) : (
                <span className="text-[#241238]">{crumb.label}</span>
              )}
            </React.Fragment>
          ))}
        </nav>
      )}
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div className="min-w-0 flex-[1_1_26rem]">
          <h1 className="font-serif-studio text-[28px] sm:text-[34px] font-medium leading-[1.18] tracking-[-0.015em] text-[#241238]">
            {title}
          </h1>
          {description && (
            <p className="mt-2 max-w-[66ch] text-[15px] leading-[1.55] text-[#594B69]">
              {description}
            </p>
          )}
        </div>
        {actions && <div className="flex max-w-full flex-wrap items-center gap-2 sm:gap-3">{actions}</div>}
      </div>
    </header>
  );
}

// ---------------------------------------------------------------------------
// Toast Context
// ---------------------------------------------------------------------------

export type ToastVariant = 'success' | 'error' | 'info';

export interface ToastInput {
  title: string;
  description?: string;
  variant?: ToastVariant;
  durationMs?: number;
}

interface ToastItem extends Required<Omit<ToastInput, 'description'>> {
  id: string;
  description?: string;
}

interface ToastContextValue {
  showToast: (input: ToastInput) => void;
  success: (title: string, description?: string) => void;
  error: (title: string, description?: string) => void;
  info: (title: string, description?: string) => void;
}

const ToastContext = createContext<ToastContextValue | null>(null);

export function ToastProvider({ children }: { children: React.ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const dismiss = useCallback((id: string) => {
    setToasts((prev) => prev.filter((item) => item.id !== id));
  }, []);

  const showToast = useCallback(
    ({ title, description, variant = 'info', durationMs = 4500 }: ToastInput) => {
      const id = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
      setToasts((prev) => [...prev.slice(-3), { id, title, description, variant, durationMs }]);
      window.setTimeout(() => dismiss(id), durationMs);
    },
    [dismiss]
  );

  const value = useMemo<ToastContextValue>(
    () => ({
      showToast,
      success: (title, description) => showToast({ title, description, variant: 'success' }),
      error: (title, description) => showToast({ title, description, variant: 'error' }),
      info: (title, description) => showToast({ title, description, variant: 'info' }),
    }),
    [showToast]
  );

  return (
    <ToastContext.Provider value={value}>
      {children}
      <div
        aria-live="polite"
        className="pointer-events-none fixed right-4 bottom-4 z-50 flex w-[calc(100vw-2rem)] max-w-sm flex-col gap-2.5"
      >
        <AnimatePresence>
          {toasts.map((toast) => {
            const palette =
              toast.variant === 'success'
                ? 'border-[#B8D2C0] bg-[#FFFFFF] text-[#241238]'
                : toast.variant === 'error'
                  ? 'border-[#EBBEC6] bg-[#FFFFFF] text-[#241238]'
                  : 'border-[#C9BBD8] bg-[#FFFFFF] text-[#241238]';
            const iconColor =
              toast.variant === 'success'
                ? 'text-[#274A34]'
                : toast.variant === 'error'
                  ? 'text-[#8B2032]'
                  : 'text-[#513078]';
            const Icon =
              toast.variant === 'success'
                ? CheckCircle2
                : toast.variant === 'error'
                  ? AlertCircle
                  : Info;

            return (
              <motion.div
                key={toast.id}
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: 8 }}
                transition={{ duration: 0.16, ease: [0.22, 1, 0.36, 1] }}
                className={cn(
                  'pointer-events-auto flex items-start gap-3 rounded-[12px] border p-3.5 shadow-lg',
                  palette
                )}
              >
                <Icon className={cn('mt-0.5 h-4 w-4 shrink-0', iconColor)} aria-hidden="true" />
                <div className="min-w-0 flex-1">
                  <p className="text-[13px] font-semibold leading-[1.4] text-[#241238]">
                    {toast.title}
                  </p>
                  {toast.description && (
                    <p className="mt-0.5 text-[12px] leading-[1.45] text-[#594B69]">
                      {toast.description}
                    </p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={() => dismiss(toast.id)}
                  aria-label="Dismiss notification"
                  className="inline-flex h-7 w-7 shrink-0 cursor-pointer items-center justify-center rounded-[4px] text-[#594B69] hover:bg-[#F2ECF8] hover:text-[#241238]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              </motion.div>
            );
          })}
        </AnimatePresence>
      </div>
    </ToastContext.Provider>
  );
}

export function useToast(): ToastContextValue {
  const ctx = useContext(ToastContext);
  if (!ctx) {
    throw new Error('useToast must be used within a ToastProvider');
  }
  return ctx;
}

// ---------------------------------------------------------------------------
// Auth Context + Studio Sign-In Modal
// ---------------------------------------------------------------------------

const ACTIVE_EVENT_KEY = 'snapsphere_active_event_id';

export type AuthModalTab = 'signin' | 'register' | 'photographer';

interface AuthContextValue {
  user: UserDTO | null;
  role: AccountRole | null;
  scopedEventId: string | null;
  memberId: string | null;
  isAuthenticated: boolean;
  isDemo: boolean;
  loading: boolean;
  authenticating: boolean;
  events: EventSummaryDTO[];
  eventsLoading: boolean;
  selectedEventId: string | null;
  selectedEvent: EventSummaryDTO | null;
  setSelectedEventId: (eventId: string | null) => void;
  refreshUser: () => Promise<void>;
  refreshEvents: () => Promise<EventSummaryDTO[]>;
  upsertEventInList: (event: EventSummaryDTO | EventDetailDTO) => void;
  removeEventFromList: (eventId: string) => void;
  startDemoSession: () => Promise<void>;
  login: (email: string, password: string) => Promise<void>;
  register: (email: string, password: string, fullName: string) => Promise<void>;
  loginAsPhotographer: (inviteToken: string) => Promise<void>;
  logout: () => void;
  openAuthModal: (tab?: AuthModalTab) => void;
}

const AuthContext = createContext<AuthContextValue | null>(null);

export function AuthProvider({ children }: { children: React.ReactNode }) {
  const toast = useToast();
  const [user, setUser] = useState<UserDTO | null>(null);
  const [role, setRole] = useState<AccountRole | null>(null);
  const [scopedEventId, setScopedEventId] = useState<string | null>(null);
  const [memberId, setMemberId] = useState<string | null>(null);
  const [loading, setLoading] = useState<boolean>(true);
  const [authenticating, setAuthenticating] = useState<boolean>(false);
  const [events, setEvents] = useState<EventSummaryDTO[]>([]);
  const [eventsLoading, setEventsLoading] = useState<boolean>(false);
  const [selectedEventId, setSelectedEventIdState] = useState<string | null>(() => {
    try {
      return window.localStorage.getItem(ACTIVE_EVENT_KEY);
    } catch {
      return null;
    }
  });

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [authModalTab, setAuthModalTab] = useState<AuthModalTab>('signin');

  const setSelectedEventId = useCallback((eventId: string | null) => {
    setSelectedEventIdState(eventId);
    try {
      if (eventId) {
        window.localStorage.setItem(ACTIVE_EVENT_KEY, eventId);
      } else {
        window.localStorage.removeItem(ACTIVE_EVENT_KEY);
      }
    } catch {
      // ignore
    }
  }, []);

  const refreshEvents = useCallback(async (): Promise<EventSummaryDTO[]> => {
    if (!resolveAuthToken('auto')) {
      setEvents([]);
      return [];
    }
    setEventsLoading(true);
    try {
      const res = await api.listEvents({ limit: 50 });
      setEvents(res.events);
      setSelectedEventIdState((prev) => {
        if (prev && res.events.some((e) => e.id === prev)) return prev;
        const firstId = res.events[0]?.id ?? null;
        try {
          if (firstId) window.localStorage.setItem(ACTIVE_EVENT_KEY, firstId);
        } catch {
          // ignore
        }
        return firstId;
      });
      return res.events;
    } catch {
      return [];
    } finally {
      setEventsLoading(false);
    }
  }, []);

  const hydrateSession = useCallback(async () => {
    const token = resolveAuthToken('auto');
    if (!token) {
      setUser(null);
      setRole(null);
      setScopedEventId(null);
      setMemberId(null);
      setEvents([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    try {
      const me = await api.getMe();
      setUser(me.user);
      setRole(me.role);
      setScopedEventId(me.scoped_event_id);
      setMemberId(me.member_id);
      await refreshEvents();
    } catch {
      tokenStorage.clearAllAuthTokens();
      setUser(null);
      setRole(null);
      setScopedEventId(null);
      setMemberId(null);
      setEvents([]);
    } finally {
      setLoading(false);
    }
  }, [refreshEvents]);

  useEffect(() => {
    void hydrateSession();
  }, [hydrateSession]);

  const upsertEventInList = useCallback(
    (incoming: EventSummaryDTO | EventDetailDTO) => {
      const summary: EventSummaryDTO = {
        id: incoming.id,
        owner_user_id: incoming.owner_user_id,
        slug: incoming.slug,
        title: incoming.title,
        function_type: incoming.function_type,
        custom_function_label: incoming.custom_function_label,
        host_name: incoming.host_name,
        event_date: incoming.event_date,
        venue: incoming.venue,
        welcome_line: incoming.welcome_line,
        status: incoming.status,
        event_state: incoming.event_state,
        publish_state: incoming.publish_state,
        cross_event_archive_enabled: incoming.cross_event_archive_enabled,
        banner_config_json: incoming.banner_config_json,
        guest_page_config_json: incoming.guest_page_config_json,
        public_link_enabled: incoming.public_link_enabled,
        face_search_enabled: incoming.face_search_enabled,
        gallery_browse_enabled: incoming.gallery_browse_enabled,
        strict_face_isolation: incoming.strict_face_isolation,
        pin_required: incoming.pin_required,
        storage_provider: incoming.storage_provider,
        drive_folder_id: incoming.drive_folder_id,
        drive_folder_name: incoming.drive_folder_name,
        retention_days: incoming.retention_days,
        expires_at: incoming.expires_at,
        qr_version: incoming.qr_version,
        qr_rotated_at: incoming.qr_rotated_at,
        guest_url: incoming.guest_url,
        stats: incoming.stats,
        created_at: incoming.created_at,
        updated_at: incoming.updated_at,
      };
      setEvents((prev) => {
        const idx = prev.findIndex((item) => item.id === summary.id);
        if (idx === -1) return [summary, ...prev];
        const copy = [...prev];
        copy[idx] = summary;
        return copy;
      });
      setSelectedEventId(summary.id);
    },
    [setSelectedEventId]
  );

  const removeEventFromList = useCallback(
    (eventId: string) => {
      setEvents((prev) => {
        const next = prev.filter((item) => item.id !== eventId);
        if (selectedEventId === eventId) {
          setSelectedEventId(next[0]?.id ?? null);
        }
        return next;
      });
    },
    [selectedEventId, setSelectedEventId]
  );

  const startDemoSession = useCallback(async () => {
    setAuthenticating(true);
    try {
      tokenStorage.clearPhotographerToken();
      const res = await api.demoSession({ preset: 'bhargav-divya' });
      setUser(res.user);
      setRole(res.user.role);
      setScopedEventId(null);
      setMemberId(null);
      if (res.demo_event_id) {
        setSelectedEventId(res.demo_event_id);
      }
      await refreshEvents();
      setAuthModalOpen(false);
      toast.success('Demo Studio ready', 'Signed in with seeded example events.');
    } catch (err) {
      const msg = err instanceof SnapSphereApiError ? err.message : 'Unable to start demo session.';
      toast.error('Demo session failed', msg);
      throw err;
    } finally {
      setAuthenticating(false);
    }
  }, [refreshEvents, setSelectedEventId, toast]);

  const login = useCallback(
    async (email: string, password: string) => {
      setAuthenticating(true);
      try {
        tokenStorage.clearPhotographerToken();
        const res = await api.login({ email, password });
        setUser(res.user);
        setRole(res.user.role);
        setScopedEventId(null);
        setMemberId(null);
        await refreshEvents();
        setAuthModalOpen(false);
        toast.success('Signed in', `Welcome back, ${res.user.full_name}.`);
      } finally {
        setAuthenticating(false);
      }
    },
    [refreshEvents, toast]
  );

  const register = useCallback(
    async (email: string, password: string, fullName: string) => {
      setAuthenticating(true);
      try {
        tokenStorage.clearPhotographerToken();
        const res = await api.register({ email, password, full_name: fullName });
        setUser(res.user);
        setRole(res.user.role);
        setScopedEventId(null);
        setMemberId(null);
        await refreshEvents();
        setAuthModalOpen(false);
        toast.success('Account created', `Studio workspace ready for ${res.user.full_name}.`);
      } finally {
        setAuthenticating(false);
      }
    },
    [refreshEvents, toast]
  );

  const loginAsPhotographer = useCallback(
    async (inviteToken: string) => {
      setAuthenticating(true);
      try {
        tokenStorage.clearHostToken();
        const res = await api.verifyPhotographerToken(inviteToken);
        setUser(null);
        setRole('photographer');
        setScopedEventId(res.event.id);
        setMemberId(res.member.id);
        setEvents([res.event]);
        setSelectedEventId(res.event.id);
        setAuthModalOpen(false);
        toast.success('Photographer access verified', `Assigned to ${res.event.title}.`);
      } finally {
        setAuthenticating(false);
      }
    },
    [setSelectedEventId, toast]
  );

  const logout = useCallback(() => {
    tokenStorage.clearAllAuthTokens();
    setUser(null);
    setRole(null);
    setScopedEventId(null);
    setMemberId(null);
    setEvents([]);
    setSelectedEventId(null);
    toast.info('Signed out');
  }, [setSelectedEventId, toast]);

  const openAuthModal = useCallback((tab: AuthModalTab = 'signin') => {
    setAuthModalTab(tab);
    setAuthModalOpen(true);
  }, []);

  const selectedEvent = useMemo(
    () => events.find((item) => item.id === selectedEventId) ?? events[0] ?? null,
    [events, selectedEventId]
  );

  const value = useMemo<AuthContextValue>(
    () => ({
      user,
      role,
      scopedEventId,
      memberId,
      isAuthenticated: Boolean(role),
      isDemo: Boolean(user?.is_demo),
      loading,
      authenticating,
      events,
      eventsLoading,
      selectedEventId: selectedEvent?.id ?? null,
      selectedEvent,
      setSelectedEventId,
      refreshUser: hydrateSession,
      refreshEvents,
      upsertEventInList,
      removeEventFromList,
      startDemoSession,
      login,
      register,
      loginAsPhotographer,
      logout,
      openAuthModal,
    }),
    [
      user,
      role,
      scopedEventId,
      memberId,
      loading,
      authenticating,
      events,
      eventsLoading,
      selectedEvent,
      setSelectedEventId,
      hydrateSession,
      refreshEvents,
      upsertEventInList,
      removeEventFromList,
      startDemoSession,
      login,
      register,
      loginAsPhotographer,
      logout,
      openAuthModal,
    ]
  );

  return (
    <AuthContext.Provider value={value}>
      {children}
      <StudioAuthModal
        open={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        tab={authModalTab}
        setTab={setAuthModalTab}
        authenticating={authenticating}
        onDemo={startDemoSession}
        onLogin={login}
        onRegister={register}
        onPhotographer={loginAsPhotographer}
      />
    </AuthContext.Provider>
  );
}

export function useAuth(): AuthContextValue {
  const ctx = useContext(AuthContext);
  if (!ctx) {
    throw new Error('useAuth must be used within an AuthProvider');
  }
  return ctx;
}

// ---------------------------------------------------------------------------
// Internal Studio Auth Modal
// ---------------------------------------------------------------------------

interface StudioAuthModalProps {
  open: boolean;
  onClose: () => void;
  tab: AuthModalTab;
  setTab: (tab: AuthModalTab) => void;
  authenticating: boolean;
  onDemo: () => Promise<void>;
  onLogin: (email: string, password: string) => Promise<void>;
  onRegister: (email: string, password: string, fullName: string) => Promise<void>;
  onPhotographer: (inviteToken: string) => Promise<void>;
}

function StudioAuthModal({
  open,
  onClose,
  tab,
  setTab,
  authenticating,
  onDemo,
  onLogin,
  onRegister,
  onPhotographer,
}: StudioAuthModalProps) {
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [fullName, setFullName] = useState('');
  const [inviteToken, setInviteToken] = useState('');
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    setErrorMsg(null);
  }, [tab, open]);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setErrorMsg(null);
    try {
      if (tab === 'signin') {
        await onLogin(email.trim(), password);
      } else if (tab === 'register') {
        await onRegister(email.trim(), password, fullName.trim());
      } else {
        await onPhotographer(inviteToken.trim());
      }
    } catch (err) {
      setErrorMsg(err instanceof SnapSphereApiError ? err.message : 'Authentication failed.');
    }
  }

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Studio access"
      description="Sign in to manage events, start a seeded Demo Studio, or join as an invited photographer."
    >
      <div className="mb-5 grid grid-cols-3 gap-1.5 rounded-[8px] border border-[#E0D6EA] bg-[#F2ECF8] p-1">
        {(
          [
            { id: 'signin', label: 'Host sign in' },
            { id: 'register', label: 'Create account' },
            { id: 'photographer', label: 'Photographer' },
          ] as const
        ).map((item) => (
          <button
            key={item.id}
            type="button"
            onClick={() => setTab(item.id)}
            className={cn(
              'min-h-[36px] cursor-pointer rounded-[4px] px-2.5 py-1.5 text-[13px] font-medium transition-colors',
              tab === item.id
                ? 'bg-white text-[#241238] shadow-xs'
                : 'text-[#594B69] hover:text-[#241238]'
            )}
          >
            {item.label}
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="space-y-4">
        {tab === 'register' && (
          <Field label="Studio or host name" htmlFor="auth-fullname" required>
            <input
              id="auth-fullname"
              type="text"
              value={fullName}
              onChange={(e) => setFullName(e.target.value)}
              placeholder="Ananya Sharma"
              required
              className={fieldInputClassName}
            />
          </Field>
        )}

        {tab !== 'photographer' ? (
          <>
            <Field label="Email address" htmlFor="auth-email" required>
              <input
                id="auth-email"
                type="email"
                value={email}
                onChange={(e) => setEmail(e.target.value)}
                placeholder="host@studio.example"
                required
                className={fieldInputClassName}
              />
            </Field>
            <Field label="Password" htmlFor="auth-password" required>
              <input
                id="auth-password"
                type="password"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="Minimum 8 characters"
                required
                minLength={6}
                className={fieldInputClassName}
              />
            </Field>
          </>
        ) : (
          <Field
            label="Event invite token"
            htmlFor="auth-invite-token"
            hint="Paste the revocable ss_inv_ token shared by the event host."
            required
          >
            <input
              id="auth-invite-token"
              type="text"
              value={inviteToken}
              onChange={(e) => setInviteToken(e.target.value)}
              placeholder="ss_inv_..."
              required
              className={cn(fieldInputClassName, 'font-mono-studio')}
            />
          </Field>
        )}

        {errorMsg && (
          <p
            role="alert"
            className="rounded-[8px] border border-[#EBBEC6] bg-[#FBEBEF] px-3.5 py-2.5 text-[13px] font-medium text-[#8B2032]"
          >
            {errorMsg}
          </p>
        )}

        <div className="flex flex-col gap-2.5 pt-1 sm:flex-row sm:items-center sm:justify-between">
          <Button
            type="button"
            variant="gold"
            onClick={() => void onDemo()}
            loading={authenticating}
          >
            Enter Demo Studio
          </Button>
          <Button type="submit" variant="primary" loading={authenticating}>
            {tab === 'signin'
              ? 'Sign in'
              : tab === 'register'
                ? 'Create studio account'
                : 'Verify upload token'}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
