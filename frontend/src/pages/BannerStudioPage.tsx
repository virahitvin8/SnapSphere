import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  Bell,
  Check,
  Crosshair,
  Download,
  ExternalLink,
  FileCode2,
  FileText,
  Minus,
  Palette,
  Plus,
  QrCode,
  RotateCcw,
  Save,
  ScanFace,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import { api, SnapSphereApiError } from '../api/client';
import {
  BANNER_DEFAULT_PALETTES,
  BANNER_TEMPLATES,
  DEFAULT_BANNER_TEMPLATE,
  DEFAULT_GUEST_PAGE_CONFIG,
  type BannerFontStyle,
  type BannerPaperSize,
  type BannerTemplate,
  type GuestBackgroundPreset,
  type GuestPageConfig,
  type GuestTextOrder,
} from '../types/snapsphere';
import {
  BANNER_LAYOUT_LIMITS,
  BANNER_TEMPLATE_META,
  BannerCanvas,
  type BannerCanvasHandle,
  type BannerConfigWithLayout,
  GUEST_BACKGROUND_PRESETS,
  hasCustomBannerLayout,
  normalizeBannerLayout,
  PAPER_SIZE_DIMENSIONS_MM,
  TEXT_ORDER_OPTIONS,
} from '../components/BannerCanvas';
import {
  buildPublicEventUrl,
  Button,
  cn,
  Divider,
  Field,
  fieldInputClassName,
  fieldTextareaClassName,
  formatDate,
  PageHeader,
  Panel,
  Switch,
  useAuth,
  useToast,
} from '../components/ui';

type StudioTab = 'templates' | 'copy' | 'palette' | 'guest_page';
type PreviewMode = 'banner' | 'guest_mobile';

const FONT_STYLE_OPTIONS: Array<{
  id: BannerFontStyle;
  name: string;
  sample: string;
  family: string;
}> = [
  { id: 'script', name: 'Calligraphic Script', sample: 'Allura', family: "'Allura', cursive" },
  { id: 'editorial', name: 'Editorial Serif', sample: 'Newsreader', family: "'Newsreader', Georgia, serif" },
  { id: 'modern', name: 'Clean Geometric', sample: 'DM Sans', family: "'DM Sans', sans-serif" },
  { id: 'classic', name: 'Engraved Capitals', sample: 'SMALL CAPS', family: "'Newsreader', Georgia, serif" },
];

const QUICK_EVENT_PRESETS: Array<{
  id: string;
  chip: string;
  eventLabel: string;
  tagline: string;
}> = [
  { id: 'wedding', chip: 'Wedding', eventLabel: 'Wedding Ceremony', tagline: 'Capture · Cherish · Relive' },
  { id: 'reception', chip: 'Reception', eventLabel: 'Wedding Reception', tagline: 'An evening of joy & memories' },
  { id: 'haldi', chip: 'Haldi', eventLabel: 'Haldi Ceremony', tagline: 'Sunshine, laughter & golden moments' },
  { id: 'engagement', chip: 'Engagement', eventLabel: 'Engagement Celebration', tagline: 'The beginning of forever' },
  { id: 'baby_shower', chip: 'Baby Shower', eventLabel: 'Baby Shower', tagline: 'Celebrating a sweet new arrival' },
  { id: 'birthday', chip: 'Birthday', eventLabel: 'Birthday Celebration', tagline: 'Cheers to another bright year' },
  { id: 'anniversary', chip: 'Anniversary', eventLabel: 'Anniversary', tagline: 'Honoring the years together' },
  { id: 'remembrance', chip: 'Remembrance', eventLabel: 'In Loving Memory', tagline: 'Remembering a life cherished forever' },
];

function buildInitialBannerConfig(
  raw?: Partial<BannerConfigWithLayout> | null,
  fallbackLabel = 'Celebration'
): BannerConfigWithLayout {
  const template: BannerTemplate =
    raw?.template && BANNER_TEMPLATES.includes(raw.template)
      ? raw.template
      : DEFAULT_BANNER_TEMPLATE;
  const defaultPalette = BANNER_DEFAULT_PALETTES[template];
  const base: BannerConfigWithLayout = {
    template,
    palette: {
      background: raw?.palette?.background || defaultPalette.background,
      primary: raw?.palette?.primary || defaultPalette.primary,
      accent: raw?.palette?.accent || defaultPalette.accent,
      text: raw?.palette?.text || defaultPalette.text,
      border: raw?.palette?.border || defaultPalette.border,
    },
    instruction: raw?.instruction || 'Scan here, get your photos',
    tagline: raw?.tagline || 'Capture · Cherish · Relive',
    event_label: raw?.event_label || fallbackLabel,
    font_style: raw?.font_style || 'script',
    show_short_url: raw?.show_short_url ?? true,
    kicker: raw?.kicker ?? 'Moments gathered in one place',
    footer_subline: raw?.footer_subline ?? 'Your moments, gathered in one place',
    paper_size: raw?.paper_size || 'A3',
    qr_scale: raw?.qr_scale ?? 1,
    qr_offset_x: raw?.qr_offset_x ?? 0,
    qr_offset_y: raw?.qr_offset_y ?? 0,
    title_scale: raw?.title_scale ?? 1,
    custom_lines: Array.isArray(raw?.custom_lines)
      ? raw.custom_lines.slice(0, BANNER_LAYOUT_LIMITS.maxCustomLines)
      : [],
  };
  const layout = normalizeBannerLayout(base);
  return {
    ...base,
    qr_scale: layout.qrScale,
    qr_offset_x: layout.qrOffsetX,
    qr_offset_y: layout.qrOffsetY,
    title_scale: layout.titleScale,
    custom_lines: layout.customLines,
  };
}

function buildInitialGuestConfig(raw?: Partial<GuestPageConfig> | null): GuestPageConfig {
  const preset: GuestBackgroundPreset =
    raw?.background_preset && raw.background_preset in GUEST_BACKGROUND_PRESETS
      ? raw.background_preset
      : DEFAULT_GUEST_PAGE_CONFIG.background_preset;
  const textOrder: GuestTextOrder =
    raw?.text_order && ['names_first', 'event_first', 'welcome_first', 'scan_first'].includes(raw.text_order)
      ? raw.text_order
      : DEFAULT_GUEST_PAGE_CONFIG.text_order;

  return {
    background_preset: preset,
    custom_background_url: raw?.custom_background_url ?? null,
    text_order: textOrder,
    welcome_heading: raw?.welcome_heading || DEFAULT_GUEST_PAGE_CONFIG.welcome_heading,
    welcome_body: raw?.welcome_body || DEFAULT_GUEST_PAGE_CONFIG.welcome_body,
    cta_label: raw?.cta_label || DEFAULT_GUEST_PAGE_CONFIG.cta_label,
    notice_enabled: raw?.notice_enabled ?? DEFAULT_GUEST_PAGE_CONFIG.notice_enabled,
    notice_mode: raw?.notice_mode === 'manual' ? 'manual' : 'auto',
    notice_manual_text: raw?.notice_manual_text || '',
  };
}

export function BannerStudioPage() {
  const {
    isAuthenticated,
    authenticating,
    selectedEvent,
    startDemoSession,
    openAuthModal,
    upsertEventInList,
  } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const bannerRef = useRef<BannerCanvasHandle>(null);

  const [activeTab, setActiveTab] = useState<StudioTab>('templates');
  const [previewMode, setPreviewMode] = useState<PreviewMode>('banner');
  const [title, setTitle] = useState('Gangotri & Sambasiva');
  const [config, setConfig] = useState<BannerConfigWithLayout>(() =>
    buildInitialBannerConfig(null, 'Wedding Reception')
  );
  const [guestConfig, setGuestConfig] = useState<GuestPageConfig>(() =>
    buildInitialGuestConfig(null)
  );
  const [saving, setSaving] = useState(false);
  const [exporting, setExporting] = useState<'png' | 'pdf' | 'svg' | 'poster_svg' | null>(null);
  const [dirty, setDirty] = useState(false);

  useEffect(() => {
    if (!selectedEvent) return;
    setTitle(selectedEvent.title);
    setConfig(
      buildInitialBannerConfig(
        selectedEvent.banner_config_json,
        selectedEvent.custom_function_label || selectedEvent.function_type
      )
    );
    setGuestConfig(buildInitialGuestConfig(selectedEvent.guest_page_config_json));
    setDirty(false);
  }, [selectedEvent]);

  const effectiveSlug = selectedEvent?.slug || 'demo-preview';
  const liveGuestUrl = useMemo(() => buildPublicEventUrl(effectiveSlug), [effectiveSlug]);
  const layoutState = useMemo(() => normalizeBannerLayout(config), [config]);
  const customLineInputs = config.custom_lines ?? [];

  function updateConfig(patch: Partial<BannerConfigWithLayout>) {
    setConfig((prev) => ({ ...prev, ...patch }));
    setDirty(true);
  }

  function stepQrScale(delta: number) {
    const next = Number(
      Math.min(
        BANNER_LAYOUT_LIMITS.qrScaleMax,
        Math.max(BANNER_LAYOUT_LIMITS.qrScaleMin, layoutState.qrScale + delta)
      ).toFixed(2)
    );
    updateConfig({ qr_scale: next });
    setPreviewMode('banner');
  }

  function stepQrOffset(axis: 'x' | 'y', delta: number) {
    if (axis === 'x') {
      const next = Math.round(
        Math.min(
          BANNER_LAYOUT_LIMITS.qrOffsetMax,
          Math.max(BANNER_LAYOUT_LIMITS.qrOffsetMin, layoutState.qrOffsetX + delta)
        )
      );
      updateConfig({ qr_offset_x: next });
    } else {
      const next = Math.round(
        Math.min(
          BANNER_LAYOUT_LIMITS.qrOffsetMax,
          Math.max(BANNER_LAYOUT_LIMITS.qrOffsetMin, layoutState.qrOffsetY + delta)
        )
      );
      updateConfig({ qr_offset_y: next });
    }
    setPreviewMode('banner');
  }

  function centerQr() {
    updateConfig({ qr_offset_x: 0, qr_offset_y: 0 });
    setPreviewMode('banner');
  }

  function stepTitleScale(delta: number) {
    const next = Number(
      Math.min(
        BANNER_LAYOUT_LIMITS.titleScaleMax,
        Math.max(BANNER_LAYOUT_LIMITS.titleScaleMin, layoutState.titleScale + delta)
      ).toFixed(2)
    );
    updateConfig({ title_scale: next });
    setPreviewMode('banner');
  }

  function addCustomLine() {
    if (customLineInputs.length >= BANNER_LAYOUT_LIMITS.maxCustomLines) return;
    updateConfig({ custom_lines: [...customLineInputs, ''] });
    setPreviewMode('banner');
  }

  function updateCustomLine(index: number, value: string) {
    const next = customLineInputs.map((line, i) => (i === index ? value : line));
    updateConfig({ custom_lines: next });
    setPreviewMode('banner');
  }

  function removeCustomLine(index: number) {
    const next = customLineInputs.filter((_, i) => i !== index);
    updateConfig({ custom_lines: next });
    setPreviewMode('banner');
  }

  function applyQuickPreset(preset: (typeof QUICK_EVENT_PRESETS)[number]) {
    updateConfig({
      event_label: preset.eventLabel,
      tagline: preset.tagline,
    });
  }

  function updateGuestConfig(patch: Partial<GuestPageConfig>) {
    setGuestConfig((prev) => ({ ...prev, ...patch }));
    setDirty(true);
  }

  function handleSelectTemplate(templateId: BannerTemplate) {
    const defaults = BANNER_DEFAULT_PALETTES[templateId];
    setConfig((prev) => ({
      ...prev,
      template: templateId,
      palette: { ...defaults },
    }));
    setDirty(true);
  }

  function handlePaletteColor(key: 'background' | 'primary' | 'accent' | 'text', hex: string) {
    setConfig((prev) => ({
      ...prev,
      palette: {
        ...prev.palette,
        [key]: hex,
      },
    }));
    setDirty(true);
  }

  async function handleSaveDesign(): Promise<boolean> {
    if (!isAuthenticated) {
      openAuthModal('signin');
      return false;
    }
    if (!selectedEvent) {
      navigate('/events/new');
      return false;
    }
    const normalized = normalizeBannerLayout(config);
    const payloadBanner: BannerConfigWithLayout = {
      ...config,
      qr_scale: normalized.qrScale,
      qr_offset_x: normalized.qrOffsetX,
      qr_offset_y: normalized.qrOffsetY,
      title_scale: normalized.titleScale,
      custom_lines: normalized.customLines,
    };
    setSaving(true);
    try {
      const res = await api.updateEvent(selectedEvent.id, {
        title: title.trim() || selectedEvent.title,
        banner_config_json: payloadBanner,
        guest_page_config_json: guestConfig,
      });
      const returnedBanner = res.event.banner_config_json as BannerConfigWithLayout;
      const mergedBanner: BannerConfigWithLayout = {
        ...returnedBanner,
        qr_scale: returnedBanner.qr_scale ?? payloadBanner.qr_scale,
        qr_offset_x: returnedBanner.qr_offset_x ?? payloadBanner.qr_offset_x,
        qr_offset_y: returnedBanner.qr_offset_y ?? payloadBanner.qr_offset_y,
        title_scale: returnedBanner.title_scale ?? payloadBanner.title_scale,
        custom_lines:
          returnedBanner.custom_lines !== undefined
            ? returnedBanner.custom_lines
            : payloadBanner.custom_lines,
      };
      upsertEventInList({ ...res.event, banner_config_json: mergedBanner });
      setDirty(false);
      toast.success('Studio design saved', `Updated banner and guest page for ${res.event.title}.`);
      return true;
    } catch (err) {
      const msg = err instanceof SnapSphereApiError ? err.message : 'Unable to save studio settings.';
      toast.error('Save failed', msg);
      return false;
    } finally {
      setSaving(false);
    }
  }

  async function handleExportPng() {
    setExporting('png');
    try {
      await bannerRef.current?.exportPng();
      toast.success('PNG exported', 'Saved high-resolution 1600×2400 print file.');
    } catch (err) {
      toast.error('PNG export failed', err instanceof Error ? err.message : 'Canvas export error.');
    } finally {
      setExporting(null);
    }
  }

  async function handleExportSvg() {
    setExporting('svg');
    try {
      await bannerRef.current?.exportQrSvg();
      toast.success('QR SVG exported', 'Vector QR ready for sign shops and layout tools.');
    } catch (err) {
      toast.error('SVG export failed', err instanceof Error ? err.message : 'SVG export error.');
    } finally {
      setExporting(null);
    }
  }

  async function handleExportPosterSvg() {
    setExporting('poster_svg');
    try {
      await bannerRef.current?.exportBannerSvg();
      toast.success('Poster SVG exported', 'Full 2:3 vector poster with QR layout saved.');
    } catch (err) {
      toast.error('Poster SVG failed', err instanceof Error ? err.message : 'SVG export error.');
    } finally {
      setExporting(null);
    }
  }

  async function handleExportPdf() {
    setExporting('pdf');
    try {
      if (hasCustomBannerLayout(config)) {
        await bannerRef.current?.exportClientPdf(config.paper_size ?? 'A3');
        toast.success(
          'Print PDF exported',
          `Generated ${config.paper_size ?? 'A3'} PDF matching your custom QR layout.`
        );
        return;
      }
      if (selectedEvent && isAuthenticated) {
        if (dirty) {
          await handleSaveDesign();
        }
        try {
          await api.downloadBannerPdf(selectedEvent.id, config.paper_size ?? 'A3', true);
          toast.success(
            'Print PDF downloaded',
            `Generated server print sheet (${config.paper_size ?? 'A3'}).`
          );
          return;
        } catch {
          // Graceful fallback to deterministic client jsPDF generator if backend PDF is unavailable
        }
      }
      await bannerRef.current?.exportClientPdf(config.paper_size ?? 'A3');
      toast.success('Print PDF exported', `Generated ${config.paper_size ?? 'A3'} PDF locally.`);
    } catch (err) {
      toast.error('PDF export failed', err instanceof Error ? err.message : 'PDF export error.');
    } finally {
      setExporting(null);
    }
  }

  // Derive preview effective notice mirroring API_CONTRACT.md Section 3.3
  const previewNotice = useMemo(() => {
    if (!guestConfig.notice_enabled) {
      return { enabled: false, text: null as string | null, tone: 'info' as const };
    }
    if (guestConfig.notice_mode === 'manual') {
      const txt = guestConfig.notice_manual_text.trim();
      return {
        enabled: Boolean(txt),
        text: txt || 'Enter a custom notice message to display here.',
        tone: 'info' as const,
      };
    }
    const pending = selectedEvent?.stats.processing_assets ?? 0;
    const ready =
      (selectedEvent?.stats.ready_photos ?? 0) + (selectedEvent?.stats.ready_videos ?? 0);
    if (pending > 0) {
      return {
        enabled: true,
        text: `More photos are being added and indexed (${ready} ready, ${pending} processing).`,
        tone: 'processing' as const,
      };
    }
    if (ready > 0) {
      return {
        enabled: true,
        text: 'Your gallery is ready — find your photos below.',
        tone: 'ready' as const,
      };
    }
    return {
      enabled: true,
      text: 'Photos are being prepared — check back shortly.',
      tone: 'info' as const,
    };
  }, [guestConfig, selectedEvent]);

  const guestTheme = GUEST_BACKGROUND_PRESETS[guestConfig.background_preset];

  return (
    <div className="space-y-7">
      <PageHeader
        breadcrumbs={[{ label: 'Workspace', to: '/' }, { label: 'Banner & page studio' }]}
        title="Banner & guest page studio"
        description="Design your printable 2:3 QR standee and configure the mobile guest page background, text hierarchy, and live update notices."
        actions={
          <>
            {selectedEvent && (
              <Button
                variant="secondary"
                onClick={() => navigate('/qr')}
                leftIcon={<QrCode className="h-4 w-4" aria-hidden="true" />}
              >
                QR & publish
              </Button>
            )}
            <Button
              variant="primary"
              loading={saving}
              onClick={() => void handleSaveDesign()}
              leftIcon={<Save className="h-4 w-4" aria-hidden="true" />}
            >
              {dirty ? 'Save changes' : 'Save design'}
            </Button>
          </>
        }
      />

      {!selectedEvent && (
        <Panel
          title={isAuthenticated ? 'Create or select an event first' : 'Previewing sample studio'}
          description={
            isAuthenticated
              ? 'Create an event project so your banner and guest page bind to a live event QR.'
              : 'Enter Demo Studio or sign in to save this design to an event project.'
          }
          action={
            isAuthenticated ? (
              <Button variant="primary" onClick={() => navigate('/events/new')}>
                Create event
              </Button>
            ) : (
              <div className="flex flex-wrap gap-2">
                <Button variant="secondary" onClick={() => openAuthModal('signin')}>
                  Sign in
                </Button>
                <Button
                  variant="gold"
                  loading={authenticating}
                  onClick={() => void startDemoSession()}
                  leftIcon={<Sparkles className="h-4 w-4" aria-hidden="true" />}
                >
                  Enter Demo Studio
                </Button>
              </div>
            )
          }
        >
          <p className="text-[14px] text-[#594B69]">
            You can preview templates, text-order layouts, mobile guest pages, and local exports now.
          </p>
        </Panel>
      )}

      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Left: Controls Panel */}
        <Panel className="xl:col-span-7">
          {/* Quick Customize Toolbar — Always Visible, No Subtab Hunting */}
          <div className="mb-6 rounded-[12px] border border-[#E0D6EA] bg-[#F8F5EF] p-4 sm:p-5">
            <div className="mb-3.5 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h2 className="font-serif-studio text-[19px] font-medium leading-tight text-[#241238]">
                  Quick Customize
                </h2>
                <p className="mt-0.5 text-[13px] text-[#594B69]">
                  Tap + or − to resize the QR, nudge its position, scale names, or add extra lines.
                </p>
              </div>
              {hasCustomBannerLayout(config) && (
                <button
                  type="button"
                  onClick={() => {
                    updateConfig({
                      qr_scale: 1,
                      qr_offset_x: 0,
                      qr_offset_y: 0,
                      title_scale: 1,
                      custom_lines: [],
                    });
                    setPreviewMode('banner');
                  }}
                  className="inline-flex min-h-[34px] cursor-pointer items-center gap-1.5 rounded-[8px] border border-[#C9BBD8] bg-white px-2.5 py-1 text-[12px] font-medium text-[#241238] hover:border-[#513078] hover:bg-[#F2ECF8]"
                >
                  <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Reset layout</span>
                </button>
              )}
            </div>

            {/* One-tap Quick Event Presets */}
            <div className="mb-4">
              <p className="mb-2 text-[12px] font-semibold uppercase tracking-[0.06em] text-[#594B69]">
                Quick event presets
              </p>
              <div className="flex flex-wrap gap-1.5">
                {QUICK_EVENT_PRESETS.map((preset) => {
                  const active =
                    config.event_label.trim().toLowerCase() === preset.eventLabel.toLowerCase();
                  return (
                    <button
                      key={preset.id}
                      type="button"
                      onClick={() => applyQuickPreset(preset)}
                      aria-pressed={active}
                      className={cn(
                        'min-h-[36px] cursor-pointer rounded-full border px-3 py-1 text-[12px] font-medium transition-colors',
                        active
                          ? 'border-[#513078] bg-[#513078] text-white'
                          : 'border-[#C9BBD8] bg-white text-[#241238] hover:border-[#513078] hover:bg-[#E9E0F1]'
                      )}
                    >
                      {preset.chip}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* + / - Stepper Controls Row */}
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
              {/* QR Size */}
              <div className="rounded-[8px] border border-[#E0D6EA] bg-white p-3">
                <span className="block text-[12px] font-semibold text-[#241238]">QR Size</span>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    aria-label="Decrease QR size"
                    disabled={layoutState.qrScale <= BANNER_LAYOUT_LIMITS.qrScaleMin}
                    onClick={() => stepQrScale(-BANNER_LAYOUT_LIMITS.qrScaleStep)}
                    className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[8px] border border-[#C9BBD8] bg-[#F8F5EF] text-[#241238] hover:border-[#513078] hover:bg-[#E9E0F1] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Minus className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <span className="font-mono-studio text-[14px] font-semibold text-[#241238]">
                    {Math.round(layoutState.qrScale * 100)}%
                  </span>
                  <button
                    type="button"
                    aria-label="Increase QR size"
                    disabled={layoutState.qrScale >= BANNER_LAYOUT_LIMITS.qrScaleMax}
                    onClick={() => stepQrScale(BANNER_LAYOUT_LIMITS.qrScaleStep)}
                    className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[8px] border border-[#C9BBD8] bg-[#F8F5EF] text-[#241238] hover:border-[#513078] hover:bg-[#E9E0F1] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* Names Size */}
              <div className="rounded-[8px] border border-[#E0D6EA] bg-white p-3">
                <span className="block text-[12px] font-semibold text-[#241238]">Names Size</span>
                <div className="mt-2 flex items-center justify-between gap-2">
                  <button
                    type="button"
                    aria-label="Decrease names size"
                    disabled={layoutState.titleScale <= BANNER_LAYOUT_LIMITS.titleScaleMin}
                    onClick={() => stepTitleScale(-BANNER_LAYOUT_LIMITS.titleScaleStep)}
                    className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[8px] border border-[#C9BBD8] bg-[#F8F5EF] text-[#241238] hover:border-[#513078] hover:bg-[#E9E0F1] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Minus className="h-4 w-4" aria-hidden="true" />
                  </button>
                  <span className="font-mono-studio text-[14px] font-semibold text-[#241238]">
                    {Math.round(layoutState.titleScale * 100)}%
                  </span>
                  <button
                    type="button"
                    aria-label="Increase names size"
                    disabled={layoutState.titleScale >= BANNER_LAYOUT_LIMITS.titleScaleMax}
                    onClick={() => stepTitleScale(BANNER_LAYOUT_LIMITS.titleScaleStep)}
                    className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[8px] border border-[#C9BBD8] bg-[#F8F5EF] text-[#241238] hover:border-[#513078] hover:bg-[#E9E0F1] disabled:cursor-not-allowed disabled:opacity-45"
                  >
                    <Plus className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              </div>

              {/* QR Position */}
              <div className="rounded-[8px] border border-[#E0D6EA] bg-white p-3 sm:col-span-2">
                <div className="flex items-center justify-between gap-1">
                  <span className="text-[12px] font-semibold text-[#241238]">QR Position</span>
                  <button
                    type="button"
                    onClick={centerQr}
                    className="inline-flex min-h-[26px] cursor-pointer items-center gap-1 rounded-[6px] border border-[#C8A45D] bg-[#C8A45D] px-2 py-0.5 text-[11px] font-semibold text-[#241238] hover:bg-[#B9944C]"
                  >
                    <Crosshair className="h-3 w-3" aria-hidden="true" />
                    <span>Center QR</span>
                  </button>
                </div>
                <div className="mt-2 flex items-center justify-between gap-1.5">
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label="Move QR left"
                      disabled={layoutState.qrOffsetX <= BANNER_LAYOUT_LIMITS.qrOffsetMin}
                      onClick={() => stepQrOffset('x', -BANNER_LAYOUT_LIMITS.qrOffsetStep)}
                      className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[8px] border border-[#C9BBD8] bg-[#F8F5EF] text-[#241238] hover:border-[#513078] hover:bg-[#E9E0F1] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label="Move QR right"
                      disabled={layoutState.qrOffsetX >= BANNER_LAYOUT_LIMITS.qrOffsetMax}
                      onClick={() => stepQrOffset('x', BANNER_LAYOUT_LIMITS.qrOffsetStep)}
                      className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[8px] border border-[#C9BBD8] bg-[#F8F5EF] text-[#241238] hover:border-[#513078] hover:bg-[#E9E0F1] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <ArrowRight className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      aria-label="Move QR up"
                      disabled={layoutState.qrOffsetY <= BANNER_LAYOUT_LIMITS.qrOffsetMin}
                      onClick={() => stepQrOffset('y', -BANNER_LAYOUT_LIMITS.qrOffsetStep)}
                      className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[8px] border border-[#C9BBD8] bg-[#F8F5EF] text-[#241238] hover:border-[#513078] hover:bg-[#E9E0F1] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <ArrowUp className="h-4 w-4" aria-hidden="true" />
                    </button>
                    <button
                      type="button"
                      aria-label="Move QR down"
                      disabled={layoutState.qrOffsetY >= BANNER_LAYOUT_LIMITS.qrOffsetMax}
                      onClick={() => stepQrOffset('y', BANNER_LAYOUT_LIMITS.qrOffsetStep)}
                      className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[8px] border border-[#C9BBD8] bg-[#F8F5EF] text-[#241238] hover:border-[#513078] hover:bg-[#E9E0F1] disabled:cursor-not-allowed disabled:opacity-45"
                    >
                      <ArrowDown className="h-4 w-4" aria-hidden="true" />
                    </button>
                  </div>
                </div>
                <p className="mt-1.5 text-center font-mono-studio text-[11px] text-[#594B69]">
                  X {layoutState.qrOffsetX >= 0 ? `+${layoutState.qrOffsetX}` : layoutState.qrOffsetX}
                  {' · '}Y{' '}
                  {layoutState.qrOffsetY >= 0 ? `+${layoutState.qrOffsetY}` : layoutState.qrOffsetY}
                </p>
              </div>
            </div>

            {/* Extra Text Lines */}
            <div className="mt-3 rounded-[8px] border border-[#E0D6EA] bg-white p-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <span className="text-[12px] font-semibold text-[#241238]">
                    Extra Text Lines ({customLineInputs.length}/{BANNER_LAYOUT_LIMITS.maxCustomLines})
                  </span>
                  <p className="text-[12px] text-[#594B69]">
                    Optional date, venue, dress code, or hashtag printed below your footer.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={addCustomLine}
                  disabled={customLineInputs.length >= BANNER_LAYOUT_LIMITS.maxCustomLines}
                  className="inline-flex min-h-[34px] cursor-pointer items-center gap-1 rounded-[8px] border border-[#513078] bg-[#513078] px-3 py-1 text-[12px] font-medium text-white hover:bg-[#422563] disabled:cursor-not-allowed disabled:opacity-45"
                >
                  <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Add Line</span>
                </button>
              </div>

              {customLineInputs.length > 0 && (
                <div className="mt-3 space-y-2">
                  {customLineInputs.map((line, index) => (
                    <div key={index} className="flex items-center gap-2">
                      <input
                        type="text"
                        maxLength={BANNER_LAYOUT_LIMITS.maxCustomLineLength}
                        value={line}
                        onChange={(e) => updateCustomLine(index, e.target.value)}
                        aria-label={`Extra text line ${index + 1}`}
                        placeholder={
                          index === 0
                            ? 'e.g. Saturday, 14 December · Grand Hall'
                            : index === 1
                              ? 'e.g. Share with #GangotriAndSambasiva'
                              : 'Add a short note'
                        }
                        className={cn(fieldInputClassName, 'min-h-[38px] py-1.5 text-[13px]')}
                      />
                      <button
                        type="button"
                        aria-label={`Remove line ${index + 1}`}
                        onClick={() => removeCustomLine(index)}
                        className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-[8px] border border-[#C9BBD8] bg-[#F8F5EF] text-[#241238] hover:border-[#8B2032] hover:bg-[#F9ECEF] hover:text-[#8B2032]"
                      >
                        <Minus className="h-4 w-4" aria-hidden="true" />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
          </div>

          {/* Studio Section Tabs */}
          <div className="mb-6 grid grid-cols-2 gap-1.5 rounded-[8px] border border-[#E0D6EA] bg-[#F2ECF8] p-1 sm:grid-cols-4">
            {(
              [
                { id: 'templates', label: 'Templates (8)' },
                { id: 'copy', label: 'Text & typography' },
                { id: 'palette', label: 'Palette & print' },
                { id: 'guest_page', label: 'Guest page & notices' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => {
                  setActiveTab(tab.id);
                  if (tab.id === 'guest_page') {
                    setPreviewMode('guest_mobile');
                  }
                }}
                className={cn(
                  'min-h-[38px] cursor-pointer rounded-[4px] px-2.5 py-2 text-[13px] font-medium transition-colors',
                  activeTab === tab.id
                    ? 'bg-white text-[#241238] shadow-xs'
                    : 'text-[#594B69] hover:text-[#241238]'
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {activeTab === 'templates' && (
            <div className="space-y-5">
              <div>
                <h2 className="font-serif-studio text-[22px] font-medium text-[#241238]">
                  Choose a visual direction
                </h2>
                <p className="mt-1 text-[14px] text-[#594B69]">
                  Royal Purple & Gold leads the studio collection alongside seven editorial and
                  optional floral directions.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                {BANNER_TEMPLATES.map((templateId) => {
                  const meta = BANNER_TEMPLATE_META[templateId];
                  const pal = BANNER_DEFAULT_PALETTES[templateId];
                  const active = config.template === templateId;
                  return (
                    <button
                      key={templateId}
                      type="button"
                      onClick={() => handleSelectTemplate(templateId)}
                      aria-pressed={active}
                      className={cn(
                        'group flex cursor-pointer flex-col overflow-hidden rounded-[8px] border text-left transition-colors duration-150',
                        active
                          ? 'border-[#513078] bg-[#E9E0F1]/50'
                          : 'border-[#E0D6EA] bg-white hover:border-[#C9BBD8]'
                      )}
                    >
                      <div
                        className="relative flex h-24 w-full flex-col items-center justify-center border-b border-[#E0D6EA] px-3 text-center"
                        style={{
                          background: `linear-gradient(180deg, ${pal.background} 0%, ${pal.primary} 100%)`,
                          color: pal.text || pal.accent,
                        }}
                      >
                        {(templateId === 'royal_purple_gold' || templateId === 'temple') && (
                          <span
                            className="mb-1 h-1 w-10 rounded-full"
                            style={{ backgroundColor: pal.accent }}
                          />
                        )}
                        <span
                          className="font-serif-studio text-[16px] font-medium leading-tight"
                          style={{ color: pal.text || pal.accent }}
                        >
                          {meta.name}
                        </span>
                        <div className="mt-2 flex items-center gap-1.5">
                          <span
                            className="h-3 w-3 rounded-full border border-black/20"
                            style={{ backgroundColor: pal.background }}
                          />
                          <span
                            className="h-3 w-3 rounded-full border border-black/20"
                            style={{ backgroundColor: pal.primary }}
                          />
                          <span
                            className="h-3 w-3 rounded-full border border-black/20"
                            style={{ backgroundColor: pal.accent }}
                          />
                        </div>
                        {active && (
                          <span className="absolute top-2 right-2 flex h-6 w-6 items-center justify-center rounded-full bg-[#C8A45D] text-[#241238]">
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          </span>
                        )}
                      </div>
                      <div className="px-3.5 py-2.5">
                        <p className="text-[13px] font-semibold text-[#241238]">{meta.name}</p>
                        <p className="text-[12px] text-[#594B69]">{meta.description}</p>
                      </div>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {activeTab === 'copy' && (
            <div className="space-y-5">
              <div>
                <h2 className="font-serif-studio text-[22px] font-medium text-[#241238]">
                  Text, composition & typography
                </h2>
                <p className="mt-1 text-[14px] text-[#594B69]">
                  Script stays reserved for event hero names; instructions and URLs remain crisp and
                  legible from a distance.
                </p>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Event hero title" htmlFor="bn-title">
                  <input
                    id="bn-title"
                    type="text"
                    maxLength={120}
                    value={title}
                    onChange={(e) => {
                      setTitle(e.target.value);
                      setDirty(true);
                    }}
                    className={fieldInputClassName}
                  />
                </Field>

                <Field label="Event category label" htmlFor="bn-event-label">
                  <input
                    id="bn-event-label"
                    type="text"
                    maxLength={60}
                    value={config.event_label}
                    onChange={(e) => updateConfig({ event_label: e.target.value })}
                    placeholder="Wedding Reception"
                    className={fieldInputClassName}
                  />
                </Field>

                <Field label="Scan instruction" htmlFor="bn-instruction">
                  <input
                    id="bn-instruction"
                    type="text"
                    maxLength={80}
                    value={config.instruction}
                    onChange={(e) => updateConfig({ instruction: e.target.value })}
                    placeholder="Scan here, get your photos"
                    className={fieldInputClassName}
                  />
                </Field>

                <Field label="Top header note (optional)" htmlFor="bn-kicker">
                  <input
                    id="bn-kicker"
                    type="text"
                    maxLength={60}
                    value={config.kicker || ''}
                    onChange={(e) => updateConfig({ kicker: e.target.value })}
                    placeholder="A celebration of love"
                    className={fieldInputClassName}
                  />
                </Field>

                <Field label="Tagline" htmlFor="bn-tagline">
                  <input
                    id="bn-tagline"
                    type="text"
                    maxLength={80}
                    value={config.tagline}
                    onChange={(e) => updateConfig({ tagline: e.target.value })}
                    placeholder="Capture · Cherish · Relive"
                    className={fieldInputClassName}
                  />
                </Field>

                <Field label="Footer subline" htmlFor="bn-footer-subline">
                  <input
                    id="bn-footer-subline"
                    type="text"
                    maxLength={80}
                    value={config.footer_subline || ''}
                    onChange={(e) => updateConfig({ footer_subline: e.target.value })}
                    placeholder="Your moments, gathered in one place"
                    className={fieldInputClassName}
                  />
                </Field>
              </div>

              <Divider />

              <div>
                <p className="mb-3 text-[13px] font-medium text-[#241238]">
                  Poster & hero text order
                </p>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {TEXT_ORDER_OPTIONS.map((orderOpt) => {
                    const selected = guestConfig.text_order === orderOpt.id;
                    return (
                      <button
                        key={orderOpt.id}
                        type="button"
                        onClick={() => updateGuestConfig({ text_order: orderOpt.id })}
                        className={cn(
                          'flex cursor-pointer items-start justify-between gap-2 rounded-[8px] border px-3.5 py-3 text-left transition-colors',
                          selected
                            ? 'border-[#513078] bg-[#E9E0F1]/70'
                            : 'border-[#E0D6EA] bg-white hover:bg-[#F8F5EF]'
                        )}
                      >
                        <div>
                          <p className="text-[13px] font-semibold text-[#241238]">{orderOpt.label}</p>
                          <p className="mt-0.5 text-[12px] text-[#594B69]">{orderOpt.description}</p>
                        </div>
                        {selected && <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#513078]" aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              <Divider />

              <div>
                <p className="mb-3 text-[13px] font-medium text-[#241238]">Hero title font style</p>
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                  {FONT_STYLE_OPTIONS.map((font) => {
                    const selected = config.font_style === font.id;
                    return (
                      <button
                        key={font.id}
                        type="button"
                        onClick={() => updateConfig({ font_style: font.id })}
                        className={cn(
                          'flex cursor-pointer items-center justify-between rounded-[8px] border px-4 py-3 text-left transition-colors',
                          selected
                            ? 'border-[#513078] bg-[#E9E0F1]/70'
                            : 'border-[#E0D6EA] bg-white hover:bg-[#F8F5EF]'
                        )}
                      >
                        <div>
                          <p className="text-[13px] font-medium text-[#241238]">{font.name}</p>
                          <p
                            className={cn(
                              'mt-0.5 text-[20px] leading-tight text-[#513078]',
                              font.id === 'classic' && 'text-[15px] tracking-[0.1em]'
                            )}
                            style={{ fontFamily: font.family }}
                          >
                            {font.sample}
                          </p>
                        </div>
                        {selected && <Check className="h-4 w-4 text-[#513078]" aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              <Divider />

              <Switch
                checked={config.show_short_url}
                onChange={(next) => updateConfig({ show_short_url: next })}
                label="Print readable short URL below QR"
                description="Recommended fallback in case a guest's payment-app scanner does not open HTTPS links."
              />
            </div>
          )}

          {activeTab === 'palette' && (
            <div className="space-y-5">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h2 className="font-serif-studio text-[22px] font-medium text-[#241238]">
                    Palette & print dimensions
                  </h2>
                  <p className="mt-1 text-[14px] text-[#594B69]">
                    Fine-tune surface and ink colors while keeping the white QR quiet zone locked.
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() =>
                    updateConfig({
                      palette: { ...BANNER_DEFAULT_PALETTES[config.template] },
                    })
                  }
                  leftIcon={<RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />}
                >
                  Reset palette
                </Button>
              </div>

              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                {(
                  [
                    { key: 'background', label: 'Outer background' },
                    { key: 'primary', label: 'Inner gradient / frame' },
                    { key: 'accent', label: 'Accent & keyline tone' },
                    { key: 'text', label: 'Typography ink' },
                  ] as const
                ).map((item) => {
                  const val =
                    config.palette[item.key] ||
                    BANNER_DEFAULT_PALETTES[config.template][item.key] ||
                    '#241238';
                  return (
                    <div
                      key={item.key}
                      className="flex items-center justify-between rounded-[8px] border border-[#E0D6EA] bg-[#F8F5EF] px-3.5 py-2.5"
                    >
                      <div>
                        <p className="text-[13px] font-medium text-[#241238]">{item.label}</p>
                        <p className="font-mono-studio text-[12px] text-[#594B69]">{val}</p>
                      </div>
                      <input
                        type="color"
                        aria-label={item.label}
                        value={val}
                        onChange={(e) => handlePaletteColor(item.key, e.target.value)}
                        className="h-9 w-12 cursor-pointer rounded-[4px] border border-[#C9BBD8] bg-white p-0.5"
                      />
                    </div>
                  );
                })}
              </div>

              <Divider />

              <div>
                <p className="mb-2.5 text-[13px] font-medium text-[#241238]">
                  Print board size preset
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {(Object.keys(PAPER_SIZE_DIMENSIONS_MM) as BannerPaperSize[]).map((sizeKey) => {
                    const selected = (config.paper_size ?? 'A3') === sizeKey;
                    return (
                      <button
                        key={sizeKey}
                        type="button"
                        onClick={() => updateConfig({ paper_size: sizeKey })}
                        className={cn(
                          'flex cursor-pointer items-center justify-between rounded-[8px] border px-3.5 py-2.5 text-left text-[13px] transition-colors',
                          selected
                            ? 'border-[#513078] bg-[#E9E0F1]/70 font-medium text-[#241238]'
                            : 'border-[#E0D6EA] bg-white text-[#594B69] hover:bg-[#F8F5EF] hover:text-[#241238]'
                        )}
                      >
                        <span>{PAPER_SIZE_DIMENSIONS_MM[sizeKey].label}</span>
                        {selected && <Check className="h-4 w-4 text-[#513078]" aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {activeTab === 'guest_page' && (
            <div className="space-y-5">
              <div>
                <h2 className="font-serif-studio text-[22px] font-medium text-[#241238]">
                  Guest landing page & automated notices
                </h2>
                <p className="mt-1 text-[14px] text-[#594B69]">
                  Customize what guests see right after scanning the QR. Enabled notices stay visible
                  on the published event page until you edit or disable them.
                </p>
              </div>

              {/* Background Presets */}
              <div>
                <p className="mb-2.5 text-[13px] font-medium text-[#241238]">
                  Guest page background theme
                </p>
                <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                  {(Object.keys(GUEST_BACKGROUND_PRESETS) as GuestBackgroundPreset[]).map(
                    (presetId) => {
                      const preset = GUEST_BACKGROUND_PRESETS[presetId];
                      const active = guestConfig.background_preset === presetId;
                      return (
                        <button
                          key={presetId}
                          type="button"
                          onClick={() => updateGuestConfig({ background_preset: presetId })}
                          aria-pressed={active}
                          className={cn(
                            'flex cursor-pointer flex-col items-start rounded-[8px] border p-2.5 text-left transition-colors',
                            active
                              ? 'border-[#513078] bg-[#E9E0F1]/60'
                              : 'border-[#E0D6EA] bg-white hover:border-[#C9BBD8]'
                          )}
                        >
                          <div className="flex w-full items-center justify-between">
                            <span
                              className="h-5 w-10 rounded-[4px] border border-black/15"
                              style={{ backgroundColor: preset.bg }}
                            />
                            {active && <Check className="h-3.5 w-3.5 text-[#513078]" aria-hidden="true" />}
                          </div>
                          <span className="mt-2 text-[12px] font-semibold text-[#241238]">
                            {preset.name}
                          </span>
                        </button>
                      );
                    }
                  )}
                </div>
              </div>

              <Field
                label="Custom background image URL (optional)"
                htmlFor="gp-custom-bg"
                hint="Leave blank to use the selected editorial preset above."
              >
                <input
                  id="gp-custom-bg"
                  type="url"
                  value={guestConfig.custom_background_url || ''}
                  onChange={(e) =>
                    updateGuestConfig({ custom_background_url: e.target.value || null })
                  }
                  placeholder="https://..."
                  className={fieldInputClassName}
                />
              </Field>

              <Divider />

              {/* Text Order Selector */}
              <div>
                <p className="mb-2.5 text-[13px] font-medium text-[#241238]">
                  Message hierarchy (text order)
                </p>
                <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                  {TEXT_ORDER_OPTIONS.map((orderOpt) => {
                    const active = guestConfig.text_order === orderOpt.id;
                    return (
                      <button
                        key={orderOpt.id}
                        type="button"
                        onClick={() => updateGuestConfig({ text_order: orderOpt.id })}
                        className={cn(
                          'flex cursor-pointer items-start justify-between gap-2 rounded-[8px] border px-3.5 py-2.5 text-left transition-colors',
                          active
                            ? 'border-[#513078] bg-[#E9E0F1]/70'
                            : 'border-[#E0D6EA] bg-white hover:bg-[#F8F5EF]'
                        )}
                      >
                        <div>
                          <p className="text-[13px] font-semibold text-[#241238]">
                            {orderOpt.label}
                          </p>
                          <p className="mt-0.5 text-[12px] text-[#594B69]">
                            {orderOpt.description}
                          </p>
                        </div>
                        {active && <Check className="mt-0.5 h-4 w-4 shrink-0 text-[#513078]" aria-hidden="true" />}
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Welcome Heading, Body & CTA */}
              <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Welcome heading" htmlFor="gp-heading">
                  <input
                    id="gp-heading"
                    type="text"
                    maxLength={80}
                    value={guestConfig.welcome_heading}
                    onChange={(e) => updateGuestConfig({ welcome_heading: e.target.value })}
                    className={fieldInputClassName}
                  />
                </Field>
                <Field label="Primary button label" htmlFor="gp-cta">
                  <input
                    id="gp-cta"
                    type="text"
                    maxLength={40}
                    value={guestConfig.cta_label}
                    onChange={(e) => updateGuestConfig({ cta_label: e.target.value })}
                    className={fieldInputClassName}
                  />
                </Field>
              </div>

              <Field label="Welcome description" htmlFor="gp-body">
                <textarea
                  id="gp-body"
                  rows={2}
                  maxLength={240}
                  value={guestConfig.welcome_body}
                  onChange={(e) => updateGuestConfig({ welcome_body: e.target.value })}
                  className={fieldTextareaClassName}
                />
              </Field>

              <Divider />

              {/* Persistent Guest Update Notice Controls */}
              <div className="space-y-4">
                <Switch
                  checked={guestConfig.notice_enabled}
                  onChange={(next) => updateGuestConfig({ notice_enabled: next })}
                  label="Show guest status notice strip"
                  description="Remains visible on the published guest page until you disable or edit it."
                />

                {guestConfig.notice_enabled && (
                  <div className="space-y-3">
                    <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
                      {(
                        [
                          {
                            id: 'auto',
                            title: 'Automatic from pipeline',
                            desc: 'Shows processing status while batches index; never claims ready early.',
                          },
                          {
                            id: 'manual',
                            title: 'Manual host message',
                            desc: 'Write a custom update for guests (e.g. stage photos added).',
                          },
                        ] as const
                      ).map((mode) => {
                        const active = guestConfig.notice_mode === mode.id;
                        return (
                          <button
                            key={mode.id}
                            type="button"
                            onClick={() => updateGuestConfig({ notice_mode: mode.id })}
                            className={cn(
                              'cursor-pointer rounded-[8px] border p-3 text-left transition-colors',
                              active
                                ? 'border-[#513078] bg-[#E9E0F1]/70'
                                : 'border-[#E0D6EA] bg-white hover:bg-[#F8F5EF]'
                            )}
                          >
                            <p className="text-[13px] font-semibold text-[#241238]">{mode.title}</p>
                            <p className="mt-0.5 text-[12px] text-[#594B69]">{mode.desc}</p>
                          </button>
                        );
                      })}
                    </div>

                    {guestConfig.notice_mode === 'manual' && (
                      <Field
                        label="Custom guest notice message"
                        htmlFor="gp-manual-notice"
                        hint="Displayed directly on the guest landing page banner."
                      >
                        <input
                          id="gp-manual-notice"
                          type="text"
                          maxLength={160}
                          value={guestConfig.notice_manual_text}
                          onChange={(e) =>
                            updateGuestConfig({ notice_manual_text: e.target.value })
                          }
                          placeholder="Evening reception photographs are being added now."
                          className={fieldInputClassName}
                        />
                      </Field>
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          <Divider />

          {/* Bottom Export Strip */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-2 text-[13px] text-[#594B69]">
              <Palette className="h-4 w-4 text-[#513078]" aria-hidden="true" />
              <span>H-level error correction · Pure white quiet zone verified</span>
            </div>
            <div className="flex flex-wrap gap-2.5">
              <Button
                variant="secondary"
                size="sm"
                loading={exporting === 'svg'}
                onClick={() => void handleExportSvg()}
                leftIcon={<FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />}
              >
                QR SVG
              </Button>
              <Button
                variant="secondary"
                size="sm"
                loading={exporting === 'poster_svg'}
                onClick={() => void handleExportPosterSvg()}
                leftIcon={<FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />}
              >
                Poster SVG
              </Button>
              <Button
                variant="secondary"
                size="sm"
                loading={exporting === 'pdf'}
                onClick={() => void handleExportPdf()}
                leftIcon={<FileText className="h-3.5 w-3.5" aria-hidden="true" />}
              >
                Print PDF
              </Button>
              <Button
                variant="primary"
                size="sm"
                loading={exporting === 'png'}
                onClick={() => void handleExportPng()}
                leftIcon={<Download className="h-3.5 w-3.5" aria-hidden="true" />}
              >
                Download PNG
              </Button>
            </div>
          </div>
        </Panel>

        {/* Right: Dual Live Preview (2:3 Poster OR Miniature Mobile Guest Landing) */}
        <Panel
          className="xl:col-span-5"
          title={previewMode === 'banner' ? 'Live 2:3 poster preview' : 'Mobile guest page preview'}
          description={
            previewMode === 'banner'
              ? `${PAPER_SIZE_DIMENSIONS_MM[config.paper_size ?? 'A3'].label} · ${
                  TEXT_ORDER_OPTIONS.find((t) => t.id === guestConfig.text_order)?.label
                }`
              : `${guestTheme.name} · ${
                  TEXT_ORDER_OPTIONS.find((t) => t.id === guestConfig.text_order)?.label
                }`
          }
          action={
            selectedEvent ? (
              <Link
                to={`/e/${selectedEvent.slug}`}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] border border-[#C9BBD8] bg-white px-3 py-1.5 text-[13px] font-medium text-[#241238] hover:border-[#513078] hover:bg-[#F2ECF8]"
              >
                <span>Open live</span>
                <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
              </Link>
            ) : undefined
          }
        >
          {/* Preview Mode Toggle */}
          <div className="mb-5 grid grid-cols-2 gap-1.5 rounded-[8px] border border-[#E0D6EA] bg-[#F2ECF8] p-1">
            <button
              type="button"
              onClick={() => setPreviewMode('banner')}
              className={cn(
                'flex min-h-[36px] cursor-pointer items-center justify-center gap-1.5 rounded-[4px] px-3 py-1.5 text-[13px] font-medium transition-colors',
                previewMode === 'banner'
                  ? 'bg-white text-[#241238] shadow-xs'
                  : 'text-[#594B69] hover:text-[#241238]'
              )}
            >
              <QrCode className="h-3.5 w-3.5" aria-hidden="true" />
              <span>2:3 Banner</span>
            </button>
            <button
              type="button"
              onClick={() => setPreviewMode('guest_mobile')}
              className={cn(
                'flex min-h-[36px] cursor-pointer items-center justify-center gap-1.5 rounded-[4px] px-3 py-1.5 text-[13px] font-medium transition-colors',
                previewMode === 'guest_mobile'
                  ? 'bg-white text-[#241238] shadow-xs'
                  : 'text-[#594B69] hover:text-[#241238]'
              )}
            >
              <Smartphone className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Mobile Guest Page</span>
            </button>
          </div>

          {previewMode === 'banner' ? (
            <div className="mx-auto max-w-[400px]">
              <BannerCanvas
                ref={bannerRef}
                title={title}
                slug={effectiveSlug}
                functionType={
                  selectedEvent?.custom_function_label ||
                  selectedEvent?.function_type ||
                  config.event_label
                }
                config={config}
                textOrder={guestConfig.text_order}
                guestUrl={liveGuestUrl}
              />
            </div>
          ) : (
            /* Live Miniature Phone Preview reflecting background, text_order, welcome & notice */
            <div className="mx-auto max-w-[340px] rounded-[24px] border-[6px] border-[#241238] bg-[#241238] p-2 shadow-lg">
              <div
                className="relative flex min-h-[520px] flex-col justify-between overflow-hidden rounded-[18px] p-5"
                style={{
                  backgroundColor: guestTheme.bg,
                  color: guestTheme.text,
                  backgroundImage: guestConfig.custom_background_url
                    ? `linear-gradient(180deg, rgba(248,245,239,0.88), rgba(248,245,239,0.92)), url(${guestConfig.custom_background_url})`
                    : undefined,
                  backgroundSize: 'cover',
                  backgroundPosition: 'center',
                }}
              >
                <div className="space-y-3 text-center">
                  {/* Top Bar */}
                  <div className="flex items-center justify-between text-[12px]" style={{ color: guestTheme.muted }}>
                    <span className="font-serif-studio font-medium">SnapSphere</span>
                    <span>{formatDate(selectedEvent?.event_date)}</span>
                  </div>

                  {/* Persistent Notice Strip Preview */}
                  {previewNotice.enabled && previewNotice.text && (
                    <div
                      className={cn(
                        'flex items-center gap-2 rounded-[8px] border px-3 py-2 text-left text-[12px] font-medium',
                        previewNotice.tone === 'ready'
                          ? 'border-[#B8D2C0] bg-[#E4F0E8] text-[#274A34]'
                          : previewNotice.tone === 'processing'
                            ? 'border-[#C9BBD8] bg-[#E9E0F1] text-[#513078]'
                            : 'border-[#E3C996] bg-[#F7ECDA] text-[#6C4712]'
                      )}
                    >
                      <Bell className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>{previewNotice.text}</span>
                    </div>
                  )}

                  {/* Reflowed Message Hierarchy per text_order */}
                  <div className="pt-3 space-y-2">
                    {guestConfig.text_order === 'names_first' && (
                      <>
                        <p className="font-script-banner text-[34px] leading-none" style={{ color: guestTheme.text }}>
                          {title || 'Gangotri & Sambasiva'}
                        </p>
                        <p className="text-[12px] font-semibold uppercase tracking-[0.14em]" style={{ color: guestTheme.accent }}>
                          {config.event_label || selectedEvent?.function_type || 'Celebration'}
                        </p>
                        <p className="pt-2 font-serif-studio text-[19px] font-medium" style={{ color: guestTheme.text }}>
                          {guestConfig.welcome_heading}
                        </p>
                        <p className="text-[13px] leading-[1.45]" style={{ color: guestTheme.muted }}>
                          {guestConfig.welcome_body}
                        </p>
                      </>
                    )}

                    {guestConfig.text_order === 'event_first' && (
                      <>
                        <p className="text-[12px] font-semibold uppercase tracking-[0.14em]" style={{ color: guestTheme.accent }}>
                          {config.event_label || selectedEvent?.function_type || 'Celebration'}
                        </p>
                        <p className="font-script-banner text-[32px] leading-none" style={{ color: guestTheme.text }}>
                          {title || 'Gangotri & Sambasiva'}
                        </p>
                        <p className="pt-2 font-serif-studio text-[18px] font-medium" style={{ color: guestTheme.text }}>
                          {guestConfig.welcome_heading}
                        </p>
                        <p className="text-[13px] leading-[1.45]" style={{ color: guestTheme.muted }}>
                          {guestConfig.welcome_body}
                        </p>
                      </>
                    )}

                    {guestConfig.text_order === 'welcome_first' && (
                      <>
                        <p className="font-serif-studio text-[21px] font-medium" style={{ color: guestTheme.text }}>
                          {guestConfig.welcome_heading}
                        </p>
                        <p className="text-[13px] leading-[1.45]" style={{ color: guestTheme.muted }}>
                          {guestConfig.welcome_body}
                        </p>
                        <p className="pt-2 font-script-banner text-[32px] leading-none" style={{ color: guestTheme.text }}>
                          {title || 'Gangotri & Sambasiva'}
                        </p>
                        <p className="text-[12px] font-semibold uppercase tracking-[0.14em]" style={{ color: guestTheme.accent }}>
                          {config.event_label || selectedEvent?.function_type || 'Celebration'}
                        </p>
                      </>
                    )}

                    {guestConfig.text_order === 'scan_first' && (
                      <>
                        <p className="font-serif-studio text-[19px] italic" style={{ color: guestTheme.text }}>
                          {config.instruction || 'Scan here, get your photos'}
                        </p>
                        <p className="pt-1 font-script-banner text-[32px] leading-none" style={{ color: guestTheme.text }}>
                          {title || 'Gangotri & Sambasiva'}
                        </p>
                        <p className="text-[12px] font-semibold uppercase tracking-[0.14em]" style={{ color: guestTheme.accent }}>
                          {config.event_label || selectedEvent?.function_type || 'Celebration'}
                        </p>
                        <p className="pt-1 text-[13px] leading-[1.45]" style={{ color: guestTheme.muted }}>
                          {guestConfig.welcome_body}
                        </p>
                      </>
                    )}
                  </div>
                </div>

                {/* Action Card Preview */}
                <div
                  className="mt-5 rounded-[12px] border p-4 text-center"
                  style={{
                    backgroundColor: guestTheme.surface,
                    borderColor: guestTheme.border,
                  }}
                >
                  <button
                    type="button"
                    className="flex w-full items-center justify-center gap-2 rounded-[8px] px-4 py-2.5 text-[14px] font-medium text-white"
                    style={{ backgroundColor: '#513078' }}
                  >
                    <ScanFace className="h-4 w-4" aria-hidden="true" />
                    <span>{guestConfig.cta_label || 'Find my photos'}</span>
                  </button>
                  <p className="mt-2.5 text-[12px]" style={{ color: guestTheme.muted }}>
                    Ephemeral selfie matching · Originals preserved
                  </p>
                </div>
              </div>
            </div>
          )}

          <p className="mt-4 text-center font-mono-studio text-[12px] text-[#594B69] break-all">
            {liveGuestUrl}
          </p>
        </Panel>
      </div>
    </div>
  );
}
