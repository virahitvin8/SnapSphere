import { useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import {
  AlertTriangle,
  Archive,
  Check,
  Copy,
  Download,
  ExternalLink,
  FileCode2,
  FileText,
  Palette,
  Power,
  RefreshCw,
  Share2,
  Smartphone,
  Sparkles,
} from 'lucide-react';
import { api, SnapSphereApiError } from '../api/client';
import {
  BANNER_DEFAULT_PALETTES,
  DEFAULT_BANNER_TEMPLATE,
  type BannerConfig,
} from '../types/snapsphere';
import {
  exportBannerPdfClientFallback,
  exportBannerPng,
  exportQrSvg,
} from '../components/BannerCanvas';
import {
  buildPublicEventUrl,
  Button,
  Divider,
  formatDate,
  Modal,
  PageHeader,
  Panel,
  StatusPill,
  Switch,
  useAuth,
  useToast,
} from '../components/ui';

export function QrSharingPage() {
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

  const [copied, setCopied] = useState(false);
  const [rotateModalOpen, setRotateModalOpen] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [exporting, setExporting] = useState<'png' | 'pdf' | 'svg' | null>(null);
  const [savingAccess, setSavingAccess] = useState(false);
  const [togglingPublish, setTogglingPublish] = useState(false);

  const guestUrl = useMemo(
    () => (selectedEvent ? buildPublicEventUrl(selectedEvent.slug) : ''),
    [selectedEvent]
  );

  const bannerConfig: BannerConfig = useMemo(() => {
    const raw = selectedEvent?.banner_config_json;
    const template = raw?.template || DEFAULT_BANNER_TEMPLATE;
    return {
      template,
      palette: raw?.palette || BANNER_DEFAULT_PALETTES[template],
      instruction: raw?.instruction || 'Scan here, get your photos',
      tagline: raw?.tagline || 'Capture · Cherish · Relive',
      event_label:
        raw?.event_label ||
        selectedEvent?.custom_function_label ||
        selectedEvent?.function_type ||
        'Celebration',
      font_style: raw?.font_style || 'script',
      show_short_url: raw?.show_short_url ?? true,
      kicker: raw?.kicker,
      footer_subline: raw?.footer_subline,
      paper_size: raw?.paper_size || 'A3',
    };
  }, [selectedEvent]);

  const textOrder = selectedEvent?.guest_page_config_json?.text_order || 'scan_first';

  async function handleCopyLink() {
    if (!guestUrl) return;
    try {
      await navigator.clipboard.writeText(guestUrl);
      setCopied(true);
      toast.success('Event link copied', guestUrl);
      window.setTimeout(() => setCopied(false), 2200);
    } catch {
      toast.error('Copy failed', 'Select and copy the URL directly.');
    }
  }

  async function handleShareLink() {
    if (!selectedEvent || !guestUrl) return;
    if (navigator.share) {
      try {
        await navigator.share({
          title: `${selectedEvent.title} — SnapSphere Photos`,
          text: selectedEvent.welcome_line || 'Scan or open this link to view your event photos.',
          url: guestUrl,
        });
        return;
      } catch {
        // User cancelled or share unsupported, fall back to copy
      }
    }
    await handleCopyLink();
  }

  async function handleRotateQr() {
    if (!selectedEvent) return;
    setRotating(true);
    try {
      const res = await api.rotateQr(selectedEvent.id);
      const refreshed = await api.getEvent(selectedEvent.id);
      upsertEventInList(refreshed.event);
      setRotateModalOpen(false);
      toast.success(
        'QR link rotated',
        `New slug ${res.slug} (QR v${res.qr_version}). Old posters are now deactivated.`
      );
    } catch (err) {
      const msg = err instanceof SnapSphereApiError ? err.message : 'Unable to rotate QR.';
      toast.error('Rotation failed', msg);
    } finally {
      setRotating(false);
    }
  }

  async function handlePublishToggle() {
    if (!selectedEvent) return;
    setTogglingPublish(true);
    try {
      const res =
        selectedEvent.publish_state === 'published'
          ? await api.deactivateEvent(selectedEvent.id)
          : await api.publishEvent(selectedEvent.id);
      upsertEventInList(res.event);
      toast.success(
        res.event.publish_state === 'published' ? 'Event QR published' : 'Event QR deactivated',
        res.event.publish_state === 'published'
          ? 'Guests can now open and search this event.'
          : 'Public scans are blocked until you publish again.'
      );
    } catch (err) {
      toast.error(
        'Publish update failed',
        err instanceof SnapSphereApiError ? err.message : 'Could not update publish state.'
      );
    } finally {
      setTogglingPublish(false);
    }
  }

  async function handleTogglePublicLink(next: boolean) {
    if (!selectedEvent) return;
    setSavingAccess(true);
    try {
      const res = await api.updateEvent(selectedEvent.id, { public_link_enabled: next });
      upsertEventInList(res.event);
      toast.success(
        next ? 'Public QR link enabled' : 'Public QR link paused',
        next ? 'Guests can open the event page.' : 'Scans now show link paused.'
      );
    } catch (err) {
      toast.error(
        'Update failed',
        err instanceof SnapSphereApiError ? err.message : 'Could not update link state.'
      );
    } finally {
      setSavingAccess(false);
    }
  }

  async function handleExport(kind: 'png' | 'pdf' | 'svg') {
    if (!selectedEvent) return;
    setExporting(kind);
    try {
      if (kind === 'png') {
        await exportBannerPng({
          title: selectedEvent.title,
          slug: selectedEvent.slug,
          functionType: selectedEvent.custom_function_label || selectedEvent.function_type,
          config: bannerConfig,
          textOrder,
          guestUrl,
        });
        toast.success('Poster PNG downloaded');
      } else if (kind === 'svg') {
        await exportQrSvg(selectedEvent.slug, guestUrl);
        toast.success('QR SVG downloaded');
      } else {
        try {
          await api.downloadBannerPdf(selectedEvent.id, bannerConfig.paper_size ?? 'A3', true);
          toast.success('Print PDF downloaded');
        } catch {
          await exportBannerPdfClientFallback(
            {
              title: selectedEvent.title,
              slug: selectedEvent.slug,
              functionType: selectedEvent.custom_function_label || selectedEvent.function_type,
              config: bannerConfig,
              textOrder,
              guestUrl,
            },
            bannerConfig.paper_size ?? 'A3'
          );
          toast.success('Print PDF downloaded');
        }
      }
    } catch (err) {
      toast.error('Export failed', err instanceof Error ? err.message : 'Download error.');
    } finally {
      setExporting(null);
    }
  }

  if (!isAuthenticated || !selectedEvent) {
    return (
      <div className="space-y-7">
        <PageHeader
          breadcrumbs={[{ label: 'Workspace', to: '/' }, { label: 'QR & publish' }]}
          title="QR and publish"
          description="Generate, publish, share, and rotate one clean HTTPS event link for guests."
        />
        <Panel
          title={isAuthenticated ? 'No active event selected' : 'Sign in to manage event QR links'}
          description="Select or create an event project to view its live scannable QR code and publish state."
          action={
            isAuthenticated ? (
              <Button variant="primary" onClick={() => navigate('/events/new')}>
                Create new event
              </Button>
            ) : (
              <div className="flex flex-wrap gap-2.5">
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
            Every QR code points strictly to your event slug with zero guest data or storage keys
            embedded inside the barcode.
          </p>
        </Panel>
      </div>
    );
  }

  const isPublished = selectedEvent.publish_state === 'published';

  return (
    <div className="space-y-7">
      <PageHeader
        breadcrumbs={[{ label: 'Workspace', to: '/' }, { label: 'QR & publish' }]}
        title="QR & publish controls"
        description="Publish your event QR when ready or pause access anytime. Past event dates never deactivate a published archive link automatically."
        actions={
          <>
            <Button
              variant="secondary"
              onClick={() => navigate('/banner')}
              leftIcon={<Palette className="h-4 w-4" aria-hidden="true" />}
            >
              Banner & page studio
            </Button>
            <Button
              variant={isPublished ? 'secondary' : 'gold'}
              loading={togglingPublish}
              onClick={() => void handlePublishToggle()}
              leftIcon={<Power className="h-4 w-4" aria-hidden="true" />}
            >
              {isPublished ? 'Deactivate QR' : 'Publish QR'}
            </Button>
            <Button
              variant="primary"
              loading={exporting === 'png'}
              onClick={() => void handleExport('png')}
              leftIcon={<Download className="h-4 w-4" aria-hidden="true" />}
            >
              Download PNG
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Hero QR Card + Print Files */}
        <div className="space-y-6 lg:col-span-8">
          {/* Royal Plum Live QR Hero */}
          <section className="rounded-[16px] border border-[#4D2F6E] bg-[#241238] p-6 text-[#F8F5EF] sm:p-8">
            <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
              <div className="min-w-0 flex-1 space-y-4">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="rounded-full bg-[#C8A45D] px-3 py-1 font-mono-studio text-[12px] font-semibold leading-none text-[#241238]">
                    QR v{selectedEvent.qr_version}
                  </span>
                  <StatusPill
                    status={selectedEvent.publish_state}
                    label={
                      selectedEvent.publish_state === 'published'
                        ? 'Published'
                        : selectedEvent.publish_state === 'deactivated'
                          ? 'Deactivated'
                          : 'Draft'
                    }
                  />
                  {selectedEvent.event_state === 'archived' && (
                    <StatusPill status="archived" label="Memory archive" />
                  )}
                </div>

                <div>
                  <h2 className="font-serif-studio text-[28px] sm:text-[32px] font-medium leading-[1.15] text-[#F8F5EF]">
                    {selectedEvent.title}
                  </h2>
                  <p className="mt-1 text-[14px] text-[#D7CCE3]">
                    {selectedEvent.custom_function_label || selectedEvent.function_type} ·{' '}
                    {formatDate(selectedEvent.event_date)}
                  </p>
                </div>

                {/* Live URL Copy Bar */}
                <div className="flex flex-col gap-2 rounded-[8px] border border-[#4D2F6E] bg-[#31194A] p-2 sm:flex-row sm:items-center">
                  <code className="font-mono-studio min-w-0 flex-1 truncate px-2 py-1 text-[13px] text-[#F8F5EF]">
                    {guestUrl}
                  </code>
                  <div className="flex shrink-0 gap-2">
                    <Button
                      variant="gold"
                      size="sm"
                      onClick={() => void handleCopyLink()}
                      leftIcon={
                        copied ? (
                          <Check className="h-3.5 w-3.5" aria-hidden="true" />
                        ) : (
                          <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                        )
                      }
                    >
                      {copied ? 'Copied' : 'Copy link'}
                    </Button>
                    <Link
                      to={`/e/${selectedEvent.slug}`}
                      className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] border border-[#4D2F6E] bg-[#241238] px-3 py-1.5 text-[13px] font-medium text-[#F8F5EF] hover:border-[#C8A45D]"
                    >
                      <span>Open</span>
                      <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    </Link>
                  </div>
                </div>

                <p className="text-[13px] text-[#D7CCE3]">
                  Universal HTTPS route · No app install required · Past event dates never expire
                  published links.
                </p>
              </div>

              {/* Pure White Unobstructed Quiet Zone QR */}
              <div className="flex shrink-0 flex-col items-center">
                <div className="rounded-[12px] border border-[#C8A45D] bg-[#FFFFFF] p-4 shadow-md">
                  <QRCodeSVG
                    value={guestUrl}
                    size={168}
                    level="H"
                    includeMargin={false}
                    bgColor="#FFFFFF"
                    fgColor="#191423"
                    title={`Live QR code for ${selectedEvent.title}`}
                  />
                </div>
                <span className="mt-2.5 font-mono-studio text-[12px] text-[#D7CCE3]">
                  /e/{selectedEvent.slug}
                </span>
              </div>
            </div>
          </section>

          {/* Print-Ready Files & Access Controls */}
          <Panel
            title="Print files & link lifecycle"
            description="Download print-ready poster packages, publish or deactivate access, or rotate the event slug."
          >
            <div className="grid grid-cols-1 divide-y divide-[#E0D6EA] border-y border-[#E0D6EA] sm:grid-cols-2 sm:divide-x">
              <div className="flex items-center justify-between gap-3 py-4 sm:pr-5">
                <div>
                  <p className="text-[14px] font-medium text-[#241238]">Poster PNG (1600×2400)</p>
                  <p className="text-[13px] text-[#594B69]">High-resolution image for print shops</p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={exporting === 'png'}
                  onClick={() => void handleExport('png')}
                  leftIcon={<Download className="h-3.5 w-3.5" aria-hidden="true" />}
                >
                  PNG
                </Button>
              </div>

              <div className="flex items-center justify-between gap-3 py-4 sm:pl-5">
                <div>
                  <p className="text-[14px] font-medium text-[#241238]">Printable PDF</p>
                  <p className="text-[13px] text-[#594B69]">
                    Sized for {bannerConfig.paper_size ?? 'A3'} board export
                  </p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={exporting === 'pdf'}
                  onClick={() => void handleExport('pdf')}
                  leftIcon={<FileText className="h-3.5 w-3.5" aria-hidden="true" />}
                >
                  PDF
                </Button>
              </div>

              <div className="flex items-center justify-between gap-3 py-4 sm:border-t sm:border-[#E0D6EA] sm:pr-5">
                <div>
                  <p className="text-[14px] font-medium text-[#241238]">Standalone QR SVG</p>
                  <p className="text-[13px] text-[#594B69]">Crisp vector for custom signage</p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  loading={exporting === 'svg'}
                  onClick={() => void handleExport('svg')}
                  leftIcon={<FileCode2 className="h-3.5 w-3.5" aria-hidden="true" />}
                >
                  SVG
                </Button>
              </div>

              <div className="flex items-center justify-between gap-3 py-4 sm:border-t sm:border-[#E0D6EA] sm:pl-5">
                <div>
                  <p className="text-[14px] font-medium text-[#241238]">Share guest link</p>
                  <p className="text-[13px] text-[#594B69]">Send via WhatsApp, SMS, or email</p>
                </div>
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => void handleShareLink()}
                  leftIcon={<Share2 className="h-3.5 w-3.5" aria-hidden="true" />}
                >
                  Share
                </Button>
              </div>
            </div>

            <div className="mt-5 space-y-4">
              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-[14px] font-medium text-[#241238]">
                    Publish state: {isPublished ? 'Published (Live for guests)' : 'Deactivated'}
                  </p>
                  <p className="mt-0.5 text-[13px] text-[#594B69]">
                    Published links stay active indefinitely — even years after the event date —
                    until you explicitly deactivate them.
                  </p>
                </div>
                <Button
                  variant={isPublished ? 'secondary' : 'primary'}
                  size="sm"
                  loading={togglingPublish}
                  onClick={() => void handlePublishToggle()}
                  leftIcon={<Power className="h-3.5 w-3.5" aria-hidden="true" />}
                >
                  {isPublished ? 'Deactivate QR' : 'Publish QR'}
                </Button>
              </div>

              <Divider />

              <Switch
                checked={selectedEvent.public_link_enabled}
                disabled={savingAccess}
                onChange={(next) => void handleTogglePublicLink(next)}
                label="Public event link enabled"
                description="Quick switch to pause guest access without changing publish status or rotating the slug."
              />

              <Divider />

              <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
                <div>
                  <p className="text-[14px] font-medium text-[#241238]">Rotate event QR slug</p>
                  <p className="mt-0.5 text-[13px] text-[#594B69]">
                    Generates a brand-new URL slug (v{selectedEvent.qr_version + 1}) and
                    immediately invalidates old QR posters.
                  </p>
                </div>
                <Button
                  variant="danger"
                  size="sm"
                  onClick={() => setRotateModalOpen(true)}
                  leftIcon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
                >
                  Rotate QR
                </Button>
              </div>
            </div>
          </Panel>
        </div>

        {/* Right: Placement Guide, Archive Persistence & Scanner Warning */}
        <div className="space-y-6 lg:col-span-4">
          <Panel
            title="Where to place it"
            description="One A3 sign near the photo area is usually enough; keep a tabletop copy near the exit."
          >
            <ol className="space-y-4">
              <li className="flex items-start gap-3">
                <span className="font-mono-studio flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#E9E0F1] text-[12px] font-semibold text-[#513078]">
                  1
                </span>
                <div>
                  <p className="text-[14px] font-medium text-[#241238]">Stage or photo corner</p>
                  <p className="mt-0.5 text-[13px] text-[#594B69]">
                    Place at eye level right where guests step off after taking stage photos.
                  </p>
                </div>
              </li>
              <li className="flex items-start gap-3">
                <span className="font-mono-studio flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#E9E0F1] text-[12px] font-semibold text-[#513078]">
                  2
                </span>
                <div>
                  <p className="text-[14px] font-medium text-[#241238]">Welcome entrance easel</p>
                  <p className="mt-0.5 text-[13px] text-[#594B69]">
                    Guests can scan on arrival or bookmark the event page before dinner.
                  </p>
                </div>
              </li>
              <li className="flex items-start gap-3">
                <span className="font-mono-studio flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#E9E0F1] text-[12px] font-semibold text-[#513078]">
                  3
                </span>
                <div>
                  <p className="text-[14px] font-medium text-[#241238]">Reception or gift desk</p>
                  <p className="mt-0.5 text-[13px] text-[#594B69]">
                    A 5 × 7 inch tabletop standee catches guests on their way out.
                  </p>
                </div>
              </li>
            </ol>
          </Panel>

          <aside className="rounded-[12px] border border-[#E0D6EA] bg-[#E9E0F1]/60 p-5 text-[#241238]">
            <div className="flex items-center gap-2 text-[14px] font-semibold text-[#241238]">
              <Archive className="h-4 w-4 shrink-0 text-[#513078]" aria-hidden="true" />
              <span>Published dates never auto-expire</span>
            </div>
            <p className="mt-1.5 text-[13px] leading-[1.55] text-[#594B69]">
              Even if the event date is in the past or the event is marked as a Memory Archive, a
              published QR stays scannable until you explicitly click Deactivate QR.
            </p>
          </aside>

          {/* Explicit UPI / Payment Scanner Compatibility Warning */}
          <aside className="rounded-[12px] border border-[#E3C996] bg-[#F7ECDA] p-5 text-[#241238]">
            <div className="flex items-center gap-2 text-[14px] font-semibold text-[#6C4712]">
              <Smartphone className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span>Scanner compatibility notice</span>
            </div>
            <p className="mt-1.5 text-[13px] leading-[1.55] text-[#6C4712]">
              Use your phone&apos;s built-in Camera app, Google Lens, or a standard QR reader.
              Payment apps such as PhonePe, GPay, and Paytm prioritise UPI merchant codes and may
              not open regular website links. Always keep the short fallback URL visible under
              the QR code.
            </p>
          </aside>
        </div>
      </div>

      {/* Rotate QR Confirmation Modal */}
      <Modal
        open={rotateModalOpen}
        onClose={() => setRotateModalOpen(false)}
        title="Rotate event QR link?"
        description="This immediately replaces the active slug and invalidates every previously printed QR code."
        footer={
          <>
            <Button variant="secondary" onClick={() => setRotateModalOpen(false)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={rotating}
              onClick={() => void handleRotateQr()}
              leftIcon={<AlertTriangle className="h-4 w-4" aria-hidden="true" />}
            >
              Confirm rotation
            </Button>
          </>
        }
      >
        <div className="space-y-3 text-[14px] leading-[1.55] text-[#594B69]">
          <p>
            Current link:{' '}
            <code className="font-mono-studio rounded bg-[#F2ECF8] px-1.5 py-0.5 text-[13px] text-[#241238]">
              /e/{selectedEvent.slug}
            </code>
          </p>
          <p>
            After rotation, anyone scanning old printed banners will see an event-not-found screen.
            Remember to re-download and reprint your poster from Banner & page studio.
          </p>
        </div>
      </Modal>
    </div>
  );
}
