import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  AlertCircle,
  Calendar,
  CheckCircle2,
  Clock,
  Images,
  Lock,
  MapPin,
  ScanFace,
  ShieldCheck,
} from 'lucide-react';
import { api, SnapSphereApiError } from '../api/client';
import {
  DEFAULT_GUEST_PAGE_CONFIG,
  type EffectiveGuestNoticeDTO,
  type GuestBackgroundPreset,
  type GuestEventInfoDTO,
  type GuestEventLandingResponse,
  type GuestPageConfig,
} from '../types/snapsphere';
import {
  Button,
  cn,
  Field,
  fieldInputClassName,
  formatDate,
} from '../components/ui';

export interface GuestPresetTheme {
  pageBg: string;
  headerBg: string;
  headerText: string;
  headerMuted: string;
  accent: string;
  cardBg: string;
  cardBorder: string;
  text: string;
  muted: string;
  isDarkCanvas: boolean;
}

export const GUEST_PRESET_THEMES: Record<GuestBackgroundPreset, GuestPresetTheme> = {
  royal_purple_gold: {
    pageBg: '#F8F5EF',
    headerBg: '#241238',
    headerText: '#F8F5EF',
    headerMuted: '#CEC4DA',
    accent: '#C8A45D',
    cardBg: '#FFFFFF',
    cardBorder: '#E5DDE8',
    text: '#251D31',
    muted: '#5F566B',
    isDarkCanvas: false,
  },
  ivory_editorial: {
    pageBg: '#F8F5EF',
    headerBg: '#453624',
    headerText: '#FBF8F0',
    headerMuted: '#E6DCC8',
    accent: '#C8A45D',
    cardBg: '#FFFFFF',
    cardBorder: '#DFD4BE',
    text: '#251D31',
    muted: '#5F566B',
    isDarkCanvas: false,
  },
  midnight_velvet: {
    pageBg: '#241238',
    headerBg: '#191423',
    headerText: '#F8F5EF',
    headerMuted: '#CEC4DA',
    accent: '#C8A45D',
    cardBg: '#2E1F42',
    cardBorder: '#4A3C5C',
    text: '#F8F5EF',
    muted: '#CEC4DA',
    isDarkCanvas: true,
  },
  rose_atelier: {
    pageBg: '#FBF6F7',
    headerBg: '#4C3440',
    headerText: '#FBF8F7',
    headerMuted: '#E6CFD6',
    accent: '#C8A45D',
    cardBg: '#FFFFFF',
    cardBorder: '#E7D4DA',
    text: '#251D31',
    muted: '#5F566B',
    isDarkCanvas: false,
  },
  olive_botanical: {
    pageBg: '#F6F7F2',
    headerBg: '#2F3A2D',
    headerText: '#F8F9F5',
    headerMuted: '#CED7CB',
    accent: '#C8A45D',
    cardBg: '#FFFFFF',
    cardBorder: '#D5DDD0',
    text: '#251D31',
    muted: '#555E52',
    isDarkCanvas: false,
  },
  wisteria_bloom: {
    pageBg: '#F7F6FA',
    headerBg: '#3F354E',
    headerText: '#FBF9F7',
    headerMuted: '#D6CFE0',
    accent: '#C8A45D',
    cardBg: '#FFFFFF',
    cardBorder: '#DFD8EA',
    text: '#251D31',
    muted: '#5F566B',
    isDarkCanvas: false,
  },
  temple_arch: {
    pageBg: '#FBF6EE',
    headerBg: '#3A1530',
    headerText: '#FBF6EE',
    headerMuted: '#E4D0DC',
    accent: '#C6933C',
    cardBg: '#FFFFFF',
    cardBorder: '#E2D0B8',
    text: '#251D31',
    muted: '#5F566B',
    isDarkCanvas: false,
  },
  modern_frame: {
    pageBg: '#F5F4F8',
    headerBg: '#292234',
    headerText: '#F7F4F7',
    headerMuted: '#CEC7D8',
    accent: '#C8A45D',
    cardBg: '#FFFFFF',
    cardBorder: '#D8D2E2',
    text: '#251D31',
    muted: '#5F566B',
    isDarkCanvas: false,
  },
};

export function resolveGuestConfig(event?: GuestEventInfoDTO | null): GuestPageConfig {
  const raw = event?.guest_page_config_json;
  return {
    background_preset: raw?.background_preset || DEFAULT_GUEST_PAGE_CONFIG.background_preset,
    custom_background_url: raw?.custom_background_url ?? null,
    text_order: raw?.text_order || DEFAULT_GUEST_PAGE_CONFIG.text_order,
    welcome_heading: raw?.welcome_heading || DEFAULT_GUEST_PAGE_CONFIG.welcome_heading,
    welcome_body: raw?.welcome_body || DEFAULT_GUEST_PAGE_CONFIG.welcome_body,
    cta_label: raw?.cta_label || DEFAULT_GUEST_PAGE_CONFIG.cta_label,
    notice_enabled: raw?.notice_enabled ?? DEFAULT_GUEST_PAGE_CONFIG.notice_enabled,
    notice_mode: raw?.notice_mode || DEFAULT_GUEST_PAGE_CONFIG.notice_mode,
    notice_manual_text: raw?.notice_manual_text ?? '',
  };
}

export function resolveGuestTheme(event?: GuestEventInfoDTO | null): GuestPresetTheme {
  const cfg = resolveGuestConfig(event);
  return GUEST_PRESET_THEMES[cfg.background_preset] ?? GUEST_PRESET_THEMES.royal_purple_gold;
}

export function GuestCanvasShell({
  theme,
  customBackgroundUrl,
  slug,
  maxWidthClass = 'max-w-[560px]',
  children,
}: {
  theme: GuestPresetTheme;
  customBackgroundUrl?: string | null;
  slug?: string;
  maxWidthClass?: string;
  children: React.ReactNode;
}) {
  return (
    <div
      className="relative min-h-screen w-full"
      style={{ backgroundColor: theme.pageBg, color: theme.text }}
    >
      {customBackgroundUrl && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 bg-cover bg-center opacity-20"
          style={{ backgroundImage: `url(${customBackgroundUrl})` }}
        />
      )}

      {/* Top Royal Brand Strip */}
      <header
        className="relative z-10 border-b"
        style={{
          backgroundColor: theme.headerBg,
          borderColor: theme.isDarkCanvas ? '#4A3C5C' : '#3B2358',
          color: theme.headerText,
        }}
      >
        <div className="mx-auto flex max-w-[1040px] items-center justify-between px-4 py-3.5 sm:px-6">
          <Link
            to={slug ? `/e/${slug}` : '/'}
            className="flex items-center gap-2.5 focus-visible:outline-2 focus-visible:outline-[#C8A45D]"
          >
            <img src="/icon.svg" alt="" width="32" height="32" className="shrink-0" onError={e => { e.currentTarget.hidden = true; }} />
            <span className="font-serif-studio text-[19px] font-medium leading-none">
              SnapSphere
            </span>
          </Link>
          <span className="hidden min-[380px]:inline text-[12px] font-medium" style={{ color: theme.headerMuted }}>
            Scan · View · Download
          </span>
        </div>
      </header>

      <main className={cn('relative z-10 mx-auto w-full px-4 py-7 sm:px-6 sm:py-10', maxWidthClass)}>
        {children}
      </main>
    </div>
  );
}

export function GuestPinGate({
  slug,
  eventTitle,
  theme,
  onVerified,
}: {
  slug: string;
  eventTitle: string;
  theme: GuestPresetTheme;
  onVerified: () => Promise<void> | void;
}) {
  const [pin, setPin] = useState('');
  const [verifying, setVerifying] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = pin.trim();
    if (!/^\d{4}$/.test(cleaned)) {
      setError('Enter the 4-digit numeric PIN shared by the host.');
      return;
    }

    setError(null);
    setVerifying(true);
    try {
      await api.verifyGuestPin(slug, cleaned);
      await onVerified();
    } catch (err) {
      setError(
        err instanceof SnapSphereApiError
          ? err.message
          : 'Unable to verify event PIN. Please try again.'
      );
    } finally {
      setVerifying(false);
    }
  }

  return (
    <section
      className="rounded-[16px] border p-6 sm:p-8"
      style={{
        backgroundColor: theme.cardBg,
        borderColor: theme.cardBorder,
        color: theme.text,
      }}
    >
      <div className="flex items-center gap-2.5 text-[15px] font-semibold">
        <Lock
          className="h-4 w-4 shrink-0"
          style={{ color: theme.isDarkCanvas ? theme.accent : '#513078' }}
          aria-hidden="true"
        />
        <h1 className="font-serif-studio text-[24px] font-medium leading-[1.2]">
          Enter event PIN
        </h1>
      </div>

      <p className="mt-2.5 text-[14px] leading-[1.55]" style={{ color: theme.muted }}>
        <strong style={{ color: theme.text }}>{eventTitle}</strong> is protected by a 4-digit guest
        PIN. Enter it once to access face search and your photos.
      </p>

      <form onSubmit={handleSubmit} className="mt-5 space-y-4">
        <Field label="4-digit event PIN" htmlFor="guest-pin-input" error={error} required>
          <input
            id="guest-pin-input"
            type="password"
            inputMode="numeric"
            pattern="\d{4}"
            maxLength={4}
            autoComplete="one-time-code"
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
            placeholder="••••"
            required
            className={cn(fieldInputClassName, 'font-mono-studio text-center text-[20px] tracking-[0.35em]')}
          />
        </Field>

        <Button
          type="submit"
          variant="primary"
          size="lg"
          loading={verifying}
          disabled={pin.length !== 4}
          className="w-full"
        >
          Unlock event
        </Button>
      </form>
    </section>
  );
}

export function GuestUnavailableCard({
  theme,
  title,
  message,
}: {
  theme: GuestPresetTheme;
  title: string;
  message: string;
}) {
  return (
    <section
      className="rounded-[16px] border p-6 text-center sm:p-8"
      style={{
        backgroundColor: theme.cardBg,
        borderColor: theme.cardBorder,
        color: theme.text,
      }}
    >
      <AlertCircle
        className="mx-auto mb-3 h-7 w-7"
        style={{ color: theme.isDarkCanvas ? theme.accent : '#8e2334' }}
        aria-hidden="true"
      />
      <h1 className="font-serif-studio text-[26px] font-medium leading-[1.2]">{title}</h1>
      <p className="mx-auto mt-2.5 max-w-[44ch] text-[15px] leading-[1.55]" style={{ color: theme.muted }}>
        {message}
      </p>
    </section>
  );
}

export function GuestLandingPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();

  const [landing, setLanding] = useState<GuestEventLandingResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<{ code: string; message: string } | null>(null);

  const fetchLanding = useCallback(async () => {
    if (!slug) return;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.getGuestEvent(slug);
      setLanding(res);
    } catch (err) {
      if (err instanceof SnapSphereApiError) {
        setLoadError({ code: err.code, message: err.message });
      } else {
        setLoadError({
          code: 'NETWORK_ERROR',
          message: 'Unable to reach the event gallery right now. Check your connection and retry.',
        });
      }
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void fetchLanding();
  }, [fetchLanding]);

  // Honor ?step=face-search or ?step=gallery cleanly
  useEffect(() => {
    const step = searchParams.get('step');
    if (!slug || !step || loading || loadError || !landing) return;
    if (landing.event.pin_required && !landing.event.pin_verified) return;

    if (step === 'face-search') {
      navigate(`/e/${slug}/scan`, { replace: true });
    } else if (step === 'gallery') {
      const suffix = landing.event.gallery_browse_enabled ? '?browse=true' : '';
      navigate(`/e/${slug}/gallery${suffix}`, { replace: true });
    }
  }, [landing, loadError, loading, navigate, searchParams, slug]);

  const theme = useMemo(() => resolveGuestTheme(landing?.event), [landing?.event]);
  const config = useMemo(() => resolveGuestConfig(landing?.event), [landing?.event]);

  const effectiveNotice: EffectiveGuestNoticeDTO | null = useMemo(() => {
    if (!landing) return null;
    if (landing.effective_notice) return landing.effective_notice;
    if (!config.notice_enabled) return null;
    if (config.notice_mode === 'manual') {
      const text = config.notice_manual_text.trim();
      return text ? { enabled: true, text, tone: 'info', source: 'manual' } : null;
    }
    if (landing.processing_summary.pending_media_count > 0) {
      return {
        enabled: true,
        text: 'Photos are currently uploading and indexing — check back shortly for the complete set.',
        tone: 'processing',
        source: 'auto',
      };
    }
    if (landing.processing_summary.photos_are_ready) {
      return {
        enabled: true,
        text: 'Your gallery is ready — find your photos below.',
        tone: 'ready',
        source: 'auto',
      };
    }
    return {
      enabled: true,
      text: 'Photos are being prepared — check back shortly.',
      tone: 'info',
      source: 'auto',
    };
  }, [config, landing]);

  if (loading) {
    return (
      <GuestCanvasShell theme={GUEST_PRESET_THEMES.royal_purple_gold} slug={slug}>
        <section className="rounded-[16px] border border-[#e5dde8] bg-white p-8 text-center">
          <p className="font-serif-studio text-[22px] font-medium text-[#251d31]">
            Opening your event gallery...
          </p>
          <p className="mt-2 text-[14px] text-[#5f566b]">Preparing invitation details.</p>
        </section>
      </GuestCanvasShell>
    );
  }

  if (loadError || !landing) {
    const title =
      loadError?.code === 'EVENT_LINK_DISABLED'
        ? 'Guest link paused'
        : loadError?.code === 'EVENT_EXPIRED'
          ? 'Event gallery closed'
          : 'Event not found';
    return (
      <GuestCanvasShell theme={GUEST_PRESET_THEMES.royal_purple_gold} slug={slug}>
        <GuestUnavailableCard
          theme={GUEST_PRESET_THEMES.royal_purple_gold}
          title={title}
          message={
            loadError?.message ||
            'This QR link may have been rotated by the host. Ask the venue desk for the current link.'
          }
        />
      </GuestCanvasShell>
    );
  }

  const { event, processing_summary } = landing;

  if (event.pin_required && !event.pin_verified) {
    return (
      <GuestCanvasShell
        theme={theme}
        customBackgroundUrl={config.custom_background_url}
        slug={slug}
      >
        <GuestPinGate
          slug={slug}
          eventTitle={event.title}
          theme={theme}
          onVerified={fetchLanding}
        />
      </GuestCanvasShell>
    );
  }

  const eventLabel = event.custom_function_label || event.function_type;
  const ctaLabel = config.cta_label.trim() || 'Find my photos';

  const namesBlock = (
    <div key="names" className="text-center">
      <h1
        className="font-script-banner text-[44px] sm:text-[54px] font-normal leading-[1.12]"
        style={{ color: theme.text }}
      >
        {event.title}
      </h1>
      {event.host_name && (
        <p className="mt-1 text-[14px]" style={{ color: theme.muted }}>
          Hosted by {event.host_name}
        </p>
      )}
    </div>
  );

  const eventMetaBlock = (
    <div key="meta" className="flex flex-wrap items-center justify-center gap-x-4 gap-y-1.5 text-[14px]" style={{ color: theme.muted }}>
      <span className="font-medium" style={{ color: theme.isDarkCanvas ? theme.accent : '#513078' }}>
        {eventLabel}
      </span>
      {event.event_date && (
        <span className="inline-flex items-center gap-1.5">
          <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
          {formatDate(event.event_date)}
        </span>
      )}
      {event.venue && (
        <span className="inline-flex items-center gap-1.5">
          <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
          {event.venue}
        </span>
      )}
    </div>
  );

  const welcomeBlock = (
    <div key="welcome" className="text-center">
      <h2
        className="font-serif-studio text-[22px] sm:text-[24px] font-medium leading-[1.25]"
        style={{ color: theme.text }}
      >
        {config.welcome_heading || 'Find your moments'}
      </h2>
      <p className="mx-auto mt-2 max-w-[46ch] text-[15px] leading-[1.6]" style={{ color: theme.muted }}>
        {event.welcome_line || config.welcome_body}
      </p>
    </div>
  );

  const actionBlock = (
    <div key="actions" className="space-y-3 pt-1">
      {event.face_search_enabled ? (
        <Button
          variant="primary"
          size="lg"
          className="w-full min-h-[48px] text-[15px]"
          onClick={() => navigate(`/e/${slug}/scan`)}
          leftIcon={<ScanFace className="h-5 w-5" aria-hidden="true" />}
        >
          {ctaLabel}
        </Button>
      ) : (
        <div className="border-y border-[#e5dde8] bg-[#f4eff3] px-4 py-3 text-center text-[14px] text-[#5f566b]">
          Selfie face search is disabled for this event.
        </div>
      )}

      {/* Strictly ONLY rendered if host enabled gallery_browse_enabled */}
      {event.gallery_browse_enabled && (
        <Button
          variant="secondary"
          size="lg"
          className="w-full"
          onClick={() => navigate(`/e/${slug}/gallery?browse=true`)}
          leftIcon={<Images className="h-4 w-4" aria-hidden="true" />}
        >
          Browse event gallery
        </Button>
      )}
    </div>
  );

  const orderedBlocks =
    config.text_order === 'event_first'
      ? [eventMetaBlock, namesBlock, welcomeBlock, actionBlock]
      : config.text_order === 'welcome_first'
        ? [welcomeBlock, namesBlock, eventMetaBlock, actionBlock]
        : config.text_order === 'scan_first'
          ? [actionBlock, namesBlock, eventMetaBlock, welcomeBlock]
          : [namesBlock, eventMetaBlock, welcomeBlock, actionBlock];

  return (
    <GuestCanvasShell
      theme={theme}
      customBackgroundUrl={config.custom_background_url}
      slug={slug}
    >
      <article
        className="rounded-[16px] border shadow-sm"
        style={{
          backgroundColor: theme.cardBg,
          borderColor: theme.cardBorder,
          color: theme.text,
        }}
      >
        {/* Champagne Gold Top Hairline */}
        <div className="h-1.5 w-full rounded-t-[15px]" style={{ backgroundColor: theme.accent }} />

        <div className="space-y-5 p-6 sm:p-8">
          {orderedBlocks}

          {/* Automated or Manual Event Status Notice */}
          {effectiveNotice?.enabled && effectiveNotice.text && (
            <div
              className={cn(
                'flex items-start gap-2.5 border-y px-4 py-3 text-[13px]',
                effectiveNotice.tone === 'ready'
                  ? 'border-[#bfd5c6] bg-[#e7f0ea] text-[#2d4a37]'
                  : effectiveNotice.tone === 'processing'
                    ? 'border-[#cdc1d3] bg-[#eee7f3] text-[#493062]'
                    : effectiveNotice.tone === 'warning'
                      ? 'border-[#e6cf9f] bg-[#f8eedc] text-[#6e4814]'
                      : 'border-[#e5dde8] bg-[#fbf9f7] text-[#251d31]'
              )}
            >
              {effectiveNotice.tone === 'ready' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <Clock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <div className="min-w-0">
                <p className="font-medium leading-[1.45]">{effectiveNotice.text}</p>
                {processing_summary.ready_media_count > 0 && (
                  <p className="mt-0.5 text-[12px] opacity-85">
                    {processing_summary.ready_media_count} ready photos &amp; videos indexed
                  </p>
                )}
              </div>
            </div>
          )}

          {/* Privacy & Isolation Guarantee */}
          <div
            className="flex items-start gap-2.5 border-t pt-4 text-[13px]"
            style={{ borderColor: theme.cardBorder, color: theme.muted }}
          >
            <ShieldCheck
              className="mt-0.5 h-4 w-4 shrink-0"
              style={{ color: theme.isDarkCanvas ? theme.accent : '#513078' }}
              aria-hidden="true"
            />
            <p className="leading-[1.5]">
              {event.strict_face_isolation
                ? 'Private face isolation is enabled: you only see photos and videos where you appear. Your selfie is deleted immediately after matching.'
                : 'Your selfie is processed temporarily in memory and deleted right after matching.'}
            </p>
          </div>
        </div>
      </article>
    </GuestCanvasShell>
  );
}
