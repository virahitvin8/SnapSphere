import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import {
  AlertTriangle,
  Archive,
  Camera,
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
  UploadCloud,
} from 'lucide-react';
import { api, SnapSphereApiError } from '../api/client';
import {
  BANNER_DEFAULT_PALETTES,
  DEFAULT_BANNER_TEMPLATE,
  type EventMemberDTO,
} from '../types/snapsphere';
import {
  type BannerConfigWithLayout,
  exportBannerPdfClientFallback,
  exportBannerPng,
  exportQrSvg,
  hasCustomBannerLayout,
} from '../components/BannerCanvas';
import {
  buildPublicEventUrl,
  Button,
  Divider,
  Field,
  fieldInputClassName,
  fieldSelectClassName,
  formatDate,
  formatRelativeTime,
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
    role,
    selectedEvent,
    startDemoSession,
    openAuthModal,
    upsertEventInList,
  } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const isHost = role === 'host' || role === 'admin';

  const [copied, setCopied] = useState(false);
  const [copiedInvite, setCopiedInvite] = useState(false);
  const [rotateModalOpen, setRotateModalOpen] = useState(false);
  const [rotating, setRotating] = useState(false);
  const [exporting, setExporting] = useState<'png' | 'pdf' | 'svg' | null>(null);
  const [savingAccess, setSavingAccess] = useState(false);
  const [togglingPublish, setTogglingPublish] = useState(false);

  // Link 1: Photographer Upload Link state
  const [invites, setInvites] = useState<EventMemberDTO[]>([]);
  const [invitesLoading, setInvitesLoading] = useState(false);
  const [photographerName, setPhotographerName] = useState('');
  const [inviteHours, setInviteHours] = useState(72);
  const [creatingInvite, setCreatingInvite] = useState(false);
  const [revokingInviteId, setRevokingInviteId] = useState<string | null>(null);
  const [freshInvite, setFreshInvite] = useState<{
    name: string;
    url: string;
    token: string;
  } | null>(null);

  const loadInvites = useCallback(async () => {
    if (!selectedEvent || !isAuthenticated || !isHost) {
      setInvites([]);
      return;
    }
    setInvitesLoading(true);
    try {
      const res = await api.listInvites(selectedEvent.id);
      setInvites(res.invites);
    } catch {
      setInvites([]);
    } finally {
      setInvitesLoading(false);
    }
  }, [selectedEvent, isAuthenticated, isHost]);

  useEffect(() => {
    setFreshInvite(null);
    setPhotographerName('');
    void loadInvites();
  }, [loadInvites]);

  const guestUrl = useMemo(
    () => (selectedEvent ? buildPublicEventUrl(selectedEvent.slug) : ''),
    [selectedEvent]
  );

  const bannerConfig: BannerConfigWithLayout = useMemo(() => {
    const raw = selectedEvent?.banner_config_json as Partial<BannerConfigWithLayout> | undefined;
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
      qr_scale: raw?.qr_scale ?? 1,
      qr_offset_x: raw?.qr_offset_x ?? 0,
      qr_offset_y: raw?.qr_offset_y ?? 0,
      title_scale: raw?.title_scale ?? 1,
      custom_lines: raw?.custom_lines ?? [],
    };
  }, [selectedEvent]);

  const textOrder = selectedEvent?.guest_page_config_json?.text_order || 'scan_first';

  const activeInvites = useMemo(
    () => invites.filter((inv) => inv.status === 'pending' || inv.status === 'active'),
    [invites]
  );

  async function handleCreateUploadLink(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedEvent) return;
    const label = photographerName.trim() || 'Event Photographer';
    setCreatingInvite(true);
    try {
      const res = await api.createInvite(selectedEvent.id, {
        photographer_name: label,
        expires_in_hours: inviteHours,
      });
      setFreshInvite({
        name: label,
        url: res.invite_url,
        token: res.invite_token,
      });
      setPhotographerName('');
      await loadInvites();
      toast.success('Photographer link ready', `Copy and send this private upload link to ${label}.`);
    } catch (err) {
      toast.error(
        'Could not create link',
        err instanceof SnapSphereApiError ? err.message : 'Unable to issue upload link.'
      );
    } finally {
      setCreatingInvite(false);
    }
  }

  async function handleCopyInviteUrl(url: string) {
    try {
      await navigator.clipboard.writeText(url);
      setCopiedInvite(true);
      toast.success('Photographer link copied', 'Ready to paste into WhatsApp or email.');
      window.setTimeout(() => setCopiedInvite(false), 2200);
    } catch {
      toast.error('Copy failed', 'Select and copy the upload link directly.');
    }
  }

  async function handleShareInviteUrl(url: string, name: string) {
    if (!selectedEvent) return;
    if (navigator.share) {
      try {
        await navigator.share({
          title: `Upload photos — ${selectedEvent.title}`,
          text: `Hi ${name}, use this private link to upload photos and videos for ${selectedEvent.title}.`,
          url,
        });
        return;
      } catch {
        // cancelled or unavailable
      }
    }
    await handleCopyInviteUrl(url);
  }

  async function handleRevokeInvite(inviteId: string) {
    if (!selectedEvent) return;
    setRevokingInviteId(inviteId);
    try {
      await api.revokeInvite(selectedEvent.id, inviteId);
      await loadInvites();
      toast.success('Upload link revoked', 'That cameraman link can no longer upload files.');
    } catch (err) {
      toast.error(
        'Revoke failed',
        err instanceof SnapSphereApiError ? err.message : 'Could not revoke upload link.'
      );
    } finally {
      setRevokingInviteId(null);
    }
  }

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
        await exportQrSvg(selectedEvent.slug, guestUrl, bannerConfig);
        toast.success('QR SVG downloaded');
      } else {
        if (hasCustomBannerLayout(bannerConfig)) {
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
          return;
        }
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

      {/* Both Links Side-by-Side: Link 1 (Photographer Upload) + Link 2 (Guest QR & Banner) */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        {/* Link 1: Photographer Upload Link Card */}
        <section className="flex flex-col justify-between rounded-[16px] border border-[#C8A45D] bg-[#F8F5EF] p-6 text-[#241238] xl:col-span-5">
          <div className="space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="inline-flex items-center gap-1.5 rounded-full bg-[#C8A45D] px-3 py-1 font-mono-studio text-[12px] font-semibold leading-none text-[#241238]">
                <Camera className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Link 1 · Photographer</span>
              </span>
              {isHost && activeInvites.length > 0 && (
                <span className="text-[12px] font-medium text-[#513078]">
                  {activeInvites.length} active
                </span>
              )}
            </div>

            <div>
              <h2 className="font-serif-studio text-[24px] font-medium leading-[1.2] text-[#241238]">
                Photographer Upload Link
              </h2>
              <p className="mt-1.5 text-[14px] leading-[1.5] text-[#594B69]">
                Share this private link with your cameraman or studio so they can send event photos
                straight into this album — no account needed.
              </p>
            </div>

            {isHost ? (
              <form onSubmit={handleCreateUploadLink} className="space-y-3">
                <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
                  <div className="sm:col-span-2">
                    <Field label="Cameraman or studio name" htmlFor="qr-invite-name">
                      <input
                        id="qr-invite-name"
                        type="text"
                        value={photographerName}
                        onChange={(e) => setPhotographerName(e.target.value)}
                        placeholder="e.g. Main Cameraman"
                        className={fieldInputClassName}
                      />
                    </Field>
                  </div>
                  <div>
                    <Field label="Link expires" htmlFor="qr-invite-hours">
                      <select
                        id="qr-invite-hours"
                        value={inviteHours}
                        onChange={(e) => setInviteHours(Number(e.target.value))}
                        className={fieldSelectClassName}
                      >
                        <option value={24}>24 hrs</option>
                        <option value={72}>3 days</option>
                        <option value={168}>7 days</option>
                      </select>
                    </Field>
                  </div>
                </div>

                <Button
                  type="submit"
                  variant="primary"
                  loading={creatingInvite}
                  className="w-full"
                  leftIcon={<UploadCloud className="h-4 w-4" aria-hidden="true" />}
                >
                  Create upload link
                </Button>
              </form>
            ) : (
              <div className="rounded-[8px] border border-[#E0D6EA] bg-white p-4 text-[13px] text-[#594B69]">
                You are signed in as a photographer for this event. Only the event host can create
                or stop upload links.
              </div>
            )}

            {freshInvite && (
              <div className="space-y-2.5 rounded-[10px] border border-[#B8D2C0] bg-[#E4F0E8] p-3.5 text-[#241238]">
                <p className="text-[12px] font-semibold text-[#274A34]">
                  Private link for {freshInvite.name} — copy now (shown once)
                </p>
                <code className="block truncate rounded-[6px] border border-[#B8D2C0] bg-white px-2.5 py-2 font-mono-studio text-[12px] text-[#241238]">
                  {freshInvite.url}
                </code>
                <div className="flex flex-wrap gap-2">
                  <Button
                    variant="gold"
                    size="sm"
                    onClick={() => void handleCopyInviteUrl(freshInvite.url)}
                    leftIcon={
                      copiedInvite ? (
                        <Check className="h-3.5 w-3.5" aria-hidden="true" />
                      ) : (
                        <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      )
                    }
                  >
                    {copiedInvite ? 'Copied' : 'Copy link'}
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => void handleShareInviteUrl(freshInvite.url, freshInvite.name)}
                    leftIcon={<Share2 className="h-3.5 w-3.5" aria-hidden="true" />}
                  >
                    Share
                  </Button>
                </div>
              </div>
            )}

            {isHost && (
              <div className="border-t border-[#E0D6EA] pt-3">
                <div className="flex items-center justify-between">
                  <p className="text-[12px] font-semibold uppercase tracking-[0.05em] text-[#594B69]">
                    Active links ({activeInvites.length})
                  </p>
                  <button
                    type="button"
                    onClick={() => void loadInvites()}
                    disabled={invitesLoading}
                    className="cursor-pointer text-[12px] font-medium text-[#513078] hover:underline disabled:opacity-50"
                  >
                    {invitesLoading ? 'Refreshing…' : 'Refresh'}
                  </button>
                </div>

                {activeInvites.length === 0 ? (
                  <p className="mt-2 text-[13px] text-[#594B69]">
                    No cameraman link created yet. Make one above whenever your photographer is ready.
                  </p>
                ) : (
                  <ul className="mt-2 max-h-[148px] divide-y divide-[#E0D6EA] overflow-y-auto rounded-[8px] border border-[#E0D6EA] bg-white">
                    {activeInvites.map((inv) => (
                      <li
                        key={inv.id}
                        className="flex items-center justify-between gap-2 px-3 py-2.5"
                      >
                        <div className="min-w-0">
                          <p className="truncate text-[13px] font-medium text-[#241238]">
                            {inv.photographer_name || 'Photographer'}
                          </p>
                          <p className="text-[12px] text-[#594B69]">
                            {inv.last_used_at
                              ? `Used ${formatRelativeTime(inv.last_used_at)}`
                              : inv.expires_at
                                ? `Expires ${formatDate(inv.expires_at)}`
                                : 'Active'}
                          </p>
                        </div>
                        <Button
                          variant="secondary"
                          size="sm"
                          loading={revokingInviteId === inv.id}
                          onClick={() => void handleRevokeInvite(inv.id)}
                        >
                          Stop
                        </Button>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            )}
          </div>

          <div className="mt-4 flex items-center justify-between border-t border-[#E0D6EA] pt-3">
            <span className="text-[12px] text-[#594B69]">Only uploads to this event</span>
            <Link
              to="/photographer"
              className="inline-flex items-center gap-1 text-[13px] font-medium text-[#513078] hover:underline"
            >
              <span>Open upload page</span>
              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
            </Link>
          </div>
        </section>

        {/* Link 2: Royal Plum Guest QR & Banner Hero Card */}
        <section className="flex flex-col justify-center rounded-[16px] border border-[#4D2F6E] bg-[#241238] p-6 text-[#F8F5EF] sm:p-8 xl:col-span-7">
          <div className="flex flex-col gap-6 md:flex-row md:items-center md:justify-between">
            <div className="min-w-0 flex-1 space-y-4">
              <div className="flex flex-wrap items-center gap-2.5">
                <span className="rounded-full bg-[#C8A45D] px-3 py-1 font-mono-studio text-[12px] font-semibold leading-none text-[#241238]">
                  Link 2 · Guests
                </span>
                <span className="rounded-full border border-[#C8A45D] px-2.5 py-1 font-mono-studio text-[12px] font-medium leading-none text-[#F8F5EF]">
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
              <div className="flex flex-col gap-2 rounded-[8px] border border-[#4D2F6E] bg-[#31194A] p-2.5">
                <code className="font-mono-studio min-w-0 truncate px-1 text-[13px] text-[#F8F5EF]">
                  {guestUrl}
                </code>
                <div className="flex flex-wrap gap-2">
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
                Print this QR for guests or share the link — no app install needed. Past event dates
                never switch off a published link.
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
      </div>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Print Files & Access Controls */}
        <div className="space-y-6 lg:col-span-8">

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
