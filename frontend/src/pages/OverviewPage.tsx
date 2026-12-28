import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { QRCodeSVG } from 'qrcode.react';
import {
  Activity,
  Archive,
  ArrowUpRight,
  Calendar,
  Camera,
  Check,
  Copy,
  Cpu,
  FolderPlus,
  HardDrive,
  Link2,
  MapPin,
  Palette,
  Power,
  QrCode,
  RefreshCw,
  Sparkles,
  UploadCloud,
  Usb,
} from 'lucide-react';
import { api, SnapSphereApiError } from '../api/client';
import type { ActivityLogDTO, EventSummaryDTO } from '../types/snapsphere';
import {
  buildPublicEventUrl,
  Button,
  cn,
  formatBytes,
  formatDate,
  formatRelativeTime,
  PageHeader,
  Panel,
  StatusPill,
  useAuth,
  useToast,
} from '../components/ui';

function getGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 12) return 'Good morning';
  if (hour < 17) return 'Good afternoon';
  return 'Good evening';
}

function getEventMonogram(title: string): string {
  const parts = title
    .replace(/[&+·]/g, ' ')
    .split(/\s+/)
    .filter(Boolean);
  if (parts.length === 0) return 'EV';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0] ?? ''}${parts[1][0] ?? ''}`.toUpperCase();
}

function describeActivity(item: ActivityLogDTO): { title: string; detail: string } {
  const meta = item.metadata_json || {};
  switch (item.action) {
    case 'event.created':
      return { title: 'Event project created', detail: String(meta.title || 'New project ready for QR setup') };
    case 'event.updated':
      return { title: 'Event settings updated', detail: 'Banner, guest page, or privacy configuration saved' };
    case 'event.published':
      return { title: 'Event QR published', detail: 'Guests can open and search this event via QR' };
    case 'event.deactivated':
      return { title: 'Event QR deactivated', detail: 'Public guest access paused by host' };
    case 'event.qr_rotated':
      return { title: 'QR link rotated', detail: `Switched to QR version ${String(meta.qr_version ?? '')}`.trim() };
    case 'invite.created':
      return { title: 'Photographer invite issued', detail: String(meta.photographer_name || 'Event-scoped access token') };
    case 'invite.revoked':
      return { title: 'Photographer access revoked', detail: 'Upload permission closed' };
    case 'batch.created':
      return { title: 'Camera or USB batch started', detail: String(meta.label || 'Media upload batch queued') };
    case 'media.uploaded':
      return { title: 'Media file received', detail: String(meta.filename || 'Original stored unchanged') };
    case 'media.indexed':
      return { title: 'Face index updated', detail: `${String(meta.faces ?? 0)} face descriptors indexed` };
    case 'guest.face_search':
      return { title: 'Guest face search', detail: `${String(meta.match_count ?? 0)} matching moments returned` };
    case 'guest.archive_face_search':
      return { title: 'Archive face search', detail: `${String(meta.match_count ?? 0)} cross-event matches returned` };
    case 'guest.download_zip':
      return { title: 'ZIP archive downloaded', detail: `${String(meta.asset_count ?? 0)} original files packaged` };
    case 'guest.download_single':
      return { title: 'Original photo downloaded', detail: 'Single full-resolution asset delivered' };
    case 'backup.synced':
      return { title: 'Backup synced', detail: String(meta.drive_folder_name || meta.storage_provider || 'Archive updated') };
    default:
      return {
        title: item.action.replace(/\./g, ' '),
        detail: `${item.actor_role} action recorded`,
      };
  }
}

export function OverviewPage() {
  const {
    user,
    role,
    isAuthenticated,
    loading,
    authenticating,
    events,
    eventsLoading,
    selectedEvent,
    setSelectedEventId,
    upsertEventInList,
    refreshEvents,
    startDemoSession,
    openAuthModal,
  } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();

  const [activities, setActivities] = useState<ActivityLogDTO[]>([]);
  const [activityLoading, setActivityLoading] = useState(false);
  const [togglingPublishId, setTogglingPublishId] = useState<string | null>(null);
  const [cachedPhotographerUrls, setCachedPhotographerUrls] = useState<Record<string, string>>({});
  const [activeInviteCount, setActiveInviteCount] = useState<number>(0);
  const [copyingPhotographerLink, setCopyingPhotographerLink] = useState(false);
  const [copiedLinkKind, setCopiedLinkKind] = useState<'photographer' | 'guest' | null>(null);

  const selectedGuestUrl = useMemo(
    () => (selectedEvent ? buildPublicEventUrl(selectedEvent.slug) : ''),
    [selectedEvent]
  );

  const firstName = useMemo(() => {
    if (!user?.full_name) return 'Studio';
    return user.full_name.split(/\s+/)[0] || 'Studio';
  }, [user]);

  const liveAndUpcomingEvents = useMemo(
    () => events.filter((ev) => ev.event_state !== 'archived'),
    [events]
  );

  const archivedEvents = useMemo(
    () => events.filter((ev) => ev.event_state === 'archived'),
    [events]
  );

  const totals = useMemo(() => {
    let publishedCount = 0;
    let photosIndexed = 0;
    let facesIndexed = 0;
    let searches = 0;
    let downloads = 0;
    let totalBytes = 0;

    for (const ev of events) {
      if (ev.publish_state === 'published') publishedCount += 1;
      photosIndexed += ev.stats.ready_photos + ev.stats.ready_videos;
      facesIndexed += ev.stats.faces_indexed;
      searches += ev.stats.search_sessions_count;
      downloads += ev.stats.downloads_count;
      totalBytes += ev.stats.storage_used_bytes;
    }

    return { publishedCount, photosIndexed, facesIndexed, searches, downloads, totalBytes };
  }, [events]);

  useEffect(() => {
    let active = true;
    async function loadActivity() {
      if (!selectedEvent?.id || role === 'photographer') {
        setActivities([]);
        return;
      }
      setActivityLoading(true);
      try {
        const res = await api.getEventActivity(selectedEvent.id, { limit: 10 });
        if (active) setActivities(res.activities);
      } catch (err) {
        if (active && err instanceof SnapSphereApiError && err.status !== 401) {
          setActivities([]);
        }
      } finally {
        if (active) setActivityLoading(false);
      }
    }
    void loadActivity();
    return () => {
      active = false;
    };
  }, [selectedEvent?.id, role]);

  useEffect(() => {
    let active = true;
    async function loadInviteSummary() {
      if (!selectedEvent?.id || role === 'photographer' || !isAuthenticated) {
        setActiveInviteCount(0);
        return;
      }
      try {
        const res = await api.listInvites(selectedEvent.id);
        if (!active) return;
        const count = res.invites.filter((inv) => inv.status === 'active' || inv.status === 'pending').length;
        setActiveInviteCount(count);
      } catch {
        if (active) setActiveInviteCount(0);
      }
    }
    void loadInviteSummary();
    return () => {
      active = false;
    };
  }, [selectedEvent?.id, role, isAuthenticated]);

  async function handleCopyPhotographerLink() {
    if (!selectedEvent) return;
    setCopyingPhotographerLink(true);
    try {
      let shareUrl = cachedPhotographerUrls[selectedEvent.id];
      if (!shareUrl) {
        // Check existing invites first; raw tokens are only returned at creation time,
        // so create a fresh ready-to-share link once per session when none is cached.
        try {
          await api.listInvites(selectedEvent.id);
        } catch {
          // Proceed to create a fresh invite link
        }
        const created = await api.createInvite(selectedEvent.id, {
          photographer_name: 'Event Photographer',
          expires_in_hours: 72,
        });
        shareUrl = `${window.location.origin}/upload?event=${encodeURIComponent(selectedEvent.id)}&token=${encodeURIComponent(created.invite_token)}`;
        setCachedPhotographerUrls((prev) => ({ ...prev, [selectedEvent.id]: shareUrl }));
        setActiveInviteCount((count) => count + 1);
      }
      await navigator.clipboard.writeText(shareUrl);
      setCopiedLinkKind('photographer');
      toast.success('Photographer link copied', 'Send it to your photographer so they can start uploading.');
      window.setTimeout(
        () => setCopiedLinkKind((prev) => (prev === 'photographer' ? null : prev)),
        2200
      );
    } catch (err) {
      toast.error(
        'Could not copy photographer link',
        err instanceof SnapSphereApiError ? err.message : 'Try opening the uploader to create a link.'
      );
    } finally {
      setCopyingPhotographerLink(false);
    }
  }

  async function handleCopyGuestLink() {
    if (!selectedGuestUrl) return;
    try {
      await navigator.clipboard.writeText(selectedGuestUrl);
      setCopiedLinkKind('guest');
      toast.success('Guest link copied', 'Share it or print the QR banner for your venue.');
      window.setTimeout(
        () => setCopiedLinkKind((prev) => (prev === 'guest' ? null : prev)),
        2200
      );
    } catch {
      toast.error('Copy failed', 'Open Share / Print QR to copy the link manually.');
    }
  }

  async function handleRefresh() {
    await refreshEvents();
    if (selectedEvent?.id && role !== 'photographer') {
      try {
        const res = await api.getEventActivity(selectedEvent.id, { limit: 10 });
        setActivities(res.activities);
      } catch {
        // ignore
      }
    }
    toast.info('Workspace refreshed');
  }

  async function handleToggleArchivePublish(ev: EventSummaryDTO) {
    setTogglingPublishId(ev.id);
    try {
      const next =
        ev.publish_state === 'published'
          ? await api.deactivateEvent(ev.id)
          : await api.publishEvent(ev.id);
      upsertEventInList(next.event);
      toast.success(
        next.event.publish_state === 'published' ? 'Archive QR published' : 'Archive QR deactivated',
        `${next.event.title} is now ${next.event.publish_state}.`
      );
    } catch (err) {
      toast.error(
        'Status update failed',
        err instanceof SnapSphereApiError ? err.message : 'Unable to update publish state.'
      );
    } finally {
      setTogglingPublishId(null);
    }
  }

  if (!loading && !isAuthenticated) {
    return (
      <div className="space-y-8">
        <PageHeader
          title="SnapSphere Studio"
          description="Create an event, invite a photographer or bring back photos from a USB drive."
          actions={
            <>
              <Button variant="secondary" onClick={() => openAuthModal('signin')}>
                Sign in or register
              </Button>
              <Button
                variant="primary"
                loading={authenticating}
                onClick={() => void startDemoSession()}
                leftIcon={<Sparkles className="h-4 w-4" aria-hidden="true" />}
              >
                Enter Demo Studio
              </Button>
            </>
          }
        />

        <section className="rounded-[16px] border border-[#4D2F6E] bg-[#241238] px-6 py-8 text-[#F8F5EF] sm:px-9 sm:py-10">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-center lg:justify-between">
            <div className="max-w-2xl">
              <h2 className="font-serif-studio text-[26px] sm:text-[32px] font-medium leading-[1.2] text-[#F8F5EF]">
                One event QR. A personal gallery for each guest.
              </h2>
              <p className="mt-3 text-[15px] leading-[1.6] text-[#D7CCE3]">
                1. Create event → 2. Share photographer link &amp; print QR → 3. Guests scan face
                &amp; download photos.
              </p>
            </div>
            <div className="flex shrink-0 flex-wrap gap-3">
              <Button
                variant="gold"
                size="lg"
                loading={authenticating}
                onClick={() => void startDemoSession()}
              >
                Open Demo Workspace
              </Button>
              <Button
                variant="secondary"
                size="lg"
                className="border-[#4D2F6E] bg-[#31194A] text-[#F8F5EF] hover:border-[#C8A45D] hover:bg-[#3F235E]"
                onClick={() => openAuthModal('photographer')}
              >
                Photographer link
              </Button>
            </div>
          </div>
          <div className="mt-7 grid grid-cols-1 gap-3 border-t border-[#4D2F6E] pt-5 sm:grid-cols-3">
            {[
              { step: '1', label: 'Create your event', detail: 'Add your celebration name and date in seconds.' },
              { step: '2', label: 'Share link & print QR', detail: 'Send one upload link to your photographer and put the QR out.' },
              { step: '3', label: 'Guests get their photos', detail: 'They snap a quick selfie and download only their own moments.' },
            ].map((item) => (
              <div key={item.step} className="flex items-start gap-3">
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#C8A45D] text-[12px] font-semibold text-[#241238]">
                  {item.step}
                </span>
                <div>
                  <p className="text-[14px] font-semibold text-[#F8F5EF]">{item.label}</p>
                  <p className="mt-0.5 text-[13px] text-[#D7CCE3]">{item.detail}</p>
                </div>
              </div>
            ))}
          </div>
        </section>

        <Panel
          title="Live events and lifelong memory archives"
          description="Three clear journeys keep host ownership, camera uploads, and guest privacy cleanly separated."
        >
          <div className="grid grid-cols-1 divide-y divide-[#E0D6EA] md:grid-cols-3 md:divide-x md:divide-y-0">
            <div className="py-4 md:py-1 md:pr-6">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-[#241238]">
                <Palette className="h-4 w-4 text-[#513078]" aria-hidden="true" />
                <span>Host & page studio</span>
              </div>
              <p className="mt-1.5 text-[14px] leading-[1.55] text-[#594B69]">
                Create live events or import past USB folders, customize Royal Purple & Gold posters
                and guest notices, and publish persistent QRs.
              </p>
            </div>
            <div className="py-4 md:py-1 md:px-6">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-[#241238]">
                <UploadCloud className="h-4 w-4 text-[#513078]" aria-hidden="true" />
                <span>Photographer handoff</span>
              </div>
              <p className="mt-1.5 text-[14px] leading-[1.55] text-[#594B69]">
                Join using an event-scoped invite token, upload original JPEGs, PNGs, and MP4 clips
                with SHA-256 deduplication, and track face indexing.
              </p>
            </div>
            <div className="py-4 md:py-1 md:pl-6">
              <div className="flex items-center gap-2 text-[14px] font-semibold text-[#241238]">
                <Camera className="h-4 w-4 text-[#513078]" aria-hidden="true" />
                <span>Strict guest face match</span>
              </div>
              <p className="mt-1.5 text-[14px] leading-[1.55] text-[#594B69]">
                Selfies are processed strictly in volatile memory and discarded immediately. Guests
                receive only photos and video timestamps where they genuinely appear.
              </p>
            </div>
          </div>
        </Panel>
      </div>
    );
  }

  return (
    <div className="space-y-7">
      <PageHeader
        breadcrumbs={[{ label: 'Workspace' }, { label: 'Overview' }]}
        title={`${getGreeting()}, ${firstName}.`}
        description="Manage live events and photo archives."
        actions={
          <>
            <Button
              variant="secondary"
              onClick={() => void handleRefresh()}
              leftIcon={<RefreshCw className="h-4 w-4" aria-hidden="true" />}
            >
              Refresh
            </Button>
            {role !== 'photographer' && (
              <>
                <Button
                  variant="secondary"
                  onClick={() => navigate('/archive/import')}
                  leftIcon={<Usb className="h-4 w-4" aria-hidden="true" />}
                >
                  Import past event
                </Button>
                <Button
                  variant="primary"
                  onClick={() => navigate('/events/new')}
                  leftIcon={<FolderPlus className="h-4 w-4" aria-hidden="true" />}
                >
                  Create new event
                </Button>
              </>
            )}
          </>
        }
      />

      {/* 2 Links Ready for Your Event (front-and-center for hosts above analytics) */}
      {selectedEvent && role !== 'photographer' && (
        <Panel
          title="2 Links Ready for Your Event"
          description={`Everything ready for ${selectedEvent.title} — send one link to your photographer and put the QR out for your guests.`}
          action={<StatusPill status={selectedEvent.publish_state || selectedEvent.status} />}
          className="border-[#C9BBD8] bg-[#FFFFFF]"
        >
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
            {/* 1. Photographer Upload Link */}
            <div className="flex flex-col justify-between gap-4 rounded-[12px] border border-[#E0D6EA] bg-[#F8F5EF] p-5">
              <div className="space-y-2">
                <div className="flex items-center gap-2.5">
                  <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#513078] text-[13px] font-semibold text-white">
                    1
                  </span>
                  <h3 className="font-serif-studio text-[20px] font-medium text-[#241238]">
                    Photographer Upload Link
                  </h3>
                </div>
                <p className="text-[14px] leading-[1.55] text-[#594B69]">
                  Share this private link with your photographer so they can drop in event photos
                  and videos directly — no account or password needed.
                </p>
                {cachedPhotographerUrls[selectedEvent.id] ? (
                  <p className="inline-flex items-center gap-1.5 text-[12px] font-medium text-[#274A34]">
                    <Link2 className="h-3.5 w-3.5" aria-hidden="true" />
                    Ready to copy and send via WhatsApp or email
                  </p>
                ) : activeInviteCount > 0 ? (
                  <p className="text-[12px] text-[#594B69]">
                    {activeInviteCount} active upload {activeInviteCount === 1 ? 'link is' : 'links are'} set up. Click below to copy a ready-to-send link.
                  </p>
                ) : (
                  <p className="text-[12px] text-[#594B69]">
                    One click creates a private link and copies it to your clipboard.
                  </p>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <Button
                  variant="primary"
                  loading={copyingPhotographerLink}
                  onClick={() => void handleCopyPhotographerLink()}
                  leftIcon={
                    copiedLinkKind === 'photographer' ? (
                      <Check className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Copy className="h-4 w-4" aria-hidden="true" />
                    )
                  }
                >
                  {copiedLinkKind === 'photographer' ? 'Copied!' : 'Copy Photographer Link'}
                </Button>
                <Link
                  to="/upload"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] border border-[#C9BBD8] bg-white px-4 py-2 text-[14px] font-medium text-[#241238] transition-colors hover:border-[#513078] hover:bg-[#F2ECF8] sm:min-h-[40px]"
                >
                  <UploadCloud className="h-4 w-4" aria-hidden="true" />
                  <span>Open Uploader</span>
                </Link>
              </div>
            </div>

            {/* 2. Guest QR & Banner */}
            <div className="flex flex-col justify-between gap-4 rounded-[12px] border border-[#E0D6EA] bg-[#F8F5EF] p-5">
              <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                <div className="shrink-0 self-start rounded-[10px] border border-[#C9BBD8] bg-white p-2.5 shadow-xs">
                  <QRCodeSVG
                    value={selectedGuestUrl}
                    size={96}
                    level="M"
                    includeMargin={false}
                    bgColor="#FFFFFF"
                    fgColor="#241238"
                    title={`Guest QR code for ${selectedEvent.title}`}
                  />
                </div>
                <div className="min-w-0 space-y-2">
                  <div className="flex items-center gap-2.5">
                    <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-full bg-[#C8A45D] text-[13px] font-semibold text-[#241238]">
                      2
                    </span>
                    <h3 className="font-serif-studio text-[20px] font-medium text-[#241238]">
                      Guest QR &amp; Banner
                    </h3>
                  </div>
                  <p className="text-[14px] leading-[1.55] text-[#594B69]">
                    Place this QR at the venue. Guests scan it with their phone camera, take a
                    quick selfie, and download their own photos.
                  </p>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <Button
                  variant="gold"
                  onClick={() => void handleCopyGuestLink()}
                  leftIcon={
                    copiedLinkKind === 'guest' ? (
                      <Check className="h-4 w-4" aria-hidden="true" />
                    ) : (
                      <Copy className="h-4 w-4" aria-hidden="true" />
                    )
                  }
                >
                  {copiedLinkKind === 'guest' ? 'Copied!' : 'Copy Guest Link'}
                </Button>
                <Link
                  to="/banner"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] border border-[#C9BBD8] bg-white px-3.5 py-2 text-[14px] font-medium text-[#241238] transition-colors hover:border-[#513078] hover:bg-[#F2ECF8] sm:min-h-[40px]"
                >
                  <Palette className="h-4 w-4" aria-hidden="true" />
                  <span>Customize Banner (+/-)</span>
                </Link>
                <Link
                  to="/qr"
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[8px] border border-[#C9BBD8] bg-white px-3.5 py-2 text-[14px] font-medium text-[#241238] transition-colors hover:border-[#513078] hover:bg-[#F2ECF8] sm:min-h-[40px]"
                >
                  <QrCode className="h-4 w-4" aria-hidden="true" />
                  <span>Share / Print QR</span>
                </Link>
              </div>
            </div>
          </div>
        </Panel>
      )}

      {/* Royal Plum Hero Strip */}
      <section className="rounded-[16px] border border-[#4D2F6E] bg-[#241238] px-6 py-6 text-[#F8F5EF] sm:px-8 sm:py-7">
        <div className="flex flex-col gap-5 sm:flex-row sm:items-center sm:justify-between">
          <div className="max-w-2xl">
            <h2 className="font-serif-studio text-[24px] sm:text-[28px] font-medium leading-[1.2] text-[#F8F5EF]">
              Let every guest find their moment.
            </h2>
            <p className="mt-1.5 text-[14px] leading-[1.55] text-[#D7CCE3]">
              Create a QR code for a new event or import photos from a USB drive.
            </p>
          </div>
          {role !== 'photographer' && (
            <div className="flex shrink-0 flex-wrap gap-2.5">
              <Button
                variant="gold"
                onClick={() => navigate('/events/new')}
                rightIcon={<ArrowUpRight className="h-4 w-4" aria-hidden="true" />}
              >
                New live event
              </Button>
              <Button
                variant="secondary"
                className="border-[#4D2F6E] bg-[#31194A] text-[#F8F5EF] hover:border-[#C8A45D] hover:bg-[#3F235E]"
                onClick={() => navigate('/archive/import')}
                leftIcon={<Usb className="h-4 w-4" aria-hidden="true" />}
              >
                USB archive import
              </Button>
            </div>
          )}
        </div>
      </section>

      {/* Hairline-Divided Metric Summary Bar */}
      <Panel noPadding>
        <div className="grid grid-cols-2 divide-y divide-[#E0D6EA] lg:grid-cols-4 lg:divide-x lg:divide-y-0">
          <div className="p-5 sm:p-6">
            <p className="text-[13px] font-medium text-[#594B69]">Active & archived projects</p>
            <p className="font-serif-studio mt-2 text-[32px] font-medium leading-none text-[#241238]">
              {String(events.length).padStart(2, '0')}
            </p>
            <p className="mt-2 text-[12px] text-[#594B69]">
              {liveAndUpcomingEvents.length} live/upcoming · {archivedEvents.length} archive ·{' '}
              {totals.publishedCount} published
            </p>
          </div>

          <div className="border-l border-[#E0D6EA] p-5 sm:p-6 lg:border-l-0">
            <p className="text-[13px] font-medium text-[#594B69]">Media indexed</p>
            <p className="font-serif-studio mt-2 text-[32px] font-medium leading-none text-[#241238]">
              {totals.photosIndexed.toLocaleString()}
            </p>
            <p className="mt-2 text-[12px] text-[#594B69]">
              {totals.facesIndexed.toLocaleString()} face descriptors
            </p>
          </div>

          <div className="p-5 sm:p-6">
            <p className="text-[13px] font-medium text-[#594B69]">Guest face searches</p>
            <p className="font-serif-studio mt-2 text-[32px] font-medium leading-none text-[#241238]">
              {totals.searches.toLocaleString()}
            </p>
            <p className="mt-2 text-[12px] text-[#594B69]">Strictly face-isolated sessions</p>
          </div>

          <div className="border-l border-[#E0D6EA] p-5 sm:p-6 lg:border-l-0">
            <p className="text-[13px] font-medium text-[#594B69]">Originals downloaded</p>
            <p className="font-serif-studio mt-2 text-[32px] font-medium leading-none text-[#241238]">
              {totals.downloads.toLocaleString()}
            </p>
            <p className="mt-2 text-[12px] text-[#594B69]">
              {formatBytes(totals.totalBytes)} vaulted
            </p>
          </div>
        </div>
      </Panel>

      {/* Main Two-Column Area: Live/Upcoming + Past Archive on Left, Activity on Right */}
      <div className="grid grid-cols-1 gap-6 xl:grid-cols-12">
        <div className="space-y-6 xl:col-span-8">
          {/* SECTION 1: LIVE & UPCOMING EVENTS */}
          <Panel
            title="Live & upcoming events"
            description="Active celebrations currently accepting photographer batches, processing, or guest visits."
            action={
              role !== 'photographer' ? (
                <Link
                  to="/events/new"
                  className="inline-flex min-h-[36px] items-center rounded-[8px] border border-[#C9BBD8] bg-white px-3 py-1.5 text-[13px] font-medium text-[#241238] transition-colors hover:border-[#513078] hover:bg-[#F2ECF8]"
                >
                  + Create event
                </Link>
              ) : undefined
            }
            noPadding
          >
            {eventsLoading && events.length === 0 ? (
              <div className="px-6 py-10 text-center text-[14px] text-[#594B69]">
                Loading live events...
              </div>
            ) : liveAndUpcomingEvents.length === 0 ? (
              <div className="px-6 py-10 text-center">
                <p className="font-serif-studio text-[20px] font-medium text-[#241238]">
                  No live or upcoming events yet
                </p>
                <p className="mx-auto mt-1.5 max-w-md text-[14px] text-[#594B69]">
                  Create a new event project to generate a QR poster and invite your photographer.
                </p>
                {role !== 'photographer' && (
                  <div className="mt-5">
                    <Button variant="primary" onClick={() => navigate('/events/new')}>
                      Create event
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <ul className="divide-y divide-[#E0D6EA]">
                {liveAndUpcomingEvents.map((ev: EventSummaryDTO) => {
                  const isSelected = selectedEvent?.id === ev.id;
                  const totalMedia = ev.stats.ready_photos + ev.stats.ready_videos;
                  return (
                    <li
                      key={ev.id}
                      className={cn(
                        'px-5 py-4 transition-colors sm:px-6',
                        isSelected ? 'bg-[#F8F5EF]' : 'bg-white hover:bg-[#F8F5EF]/70'
                      )}
                    >
                      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                        <button
                          type="button"
                          onClick={() => setSelectedEventId(ev.id)}
                          className="flex min-w-0 flex-1 cursor-pointer items-start gap-3.5 text-left"
                        >
                          <span
                            className={cn(
                              'flex h-11 w-11 shrink-0 items-center justify-center rounded-[8px] border font-serif-studio text-[16px] font-medium',
                              isSelected
                                ? 'border-[#513078] bg-[#E9E0F1] text-[#241238]'
                                : 'border-[#E0D6EA] bg-[#F2ECF8] text-[#594B69]'
                            )}
                          >
                            {getEventMonogram(ev.title)}
                          </span>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-serif-studio text-[18px] font-medium leading-[1.25] text-[#241238]">
                                {ev.title}
                              </span>
                              <StatusPill status={ev.publish_state || ev.status} />
                              {ev.event_state === 'upcoming' && <StatusPill status="upcoming" />}
                            </div>

                            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-[#594B69]">
                              <span>{ev.custom_function_label || ev.function_type}</span>
                              {ev.venue && (
                                <span className="inline-flex items-center gap-1">
                                  <MapPin className="h-3.5 w-3.5" aria-hidden="true" />
                                  {ev.venue}
                                </span>
                              )}
                              <span className="inline-flex items-center gap-1">
                                <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                                {formatDate(ev.event_date)}
                              </span>
                            </div>

                            <p className="mt-1.5 text-[12px] text-[#594B69]">
                              {totalMedia} ready ({ev.stats.ready_photos} photos ·{' '}
                              {ev.stats.ready_videos} videos) · {ev.stats.faces_indexed} faces · QR v
                              {ev.qr_version}
                            </p>
                          </div>
                        </button>

                        <div className="flex shrink-0 flex-wrap items-center gap-2">
                          {role !== 'photographer' && (
                            <>
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => {
                                  setSelectedEventId(ev.id);
                                  navigate('/qr');
                                }}
                                leftIcon={<QrCode className="h-3.5 w-3.5" aria-hidden="true" />}
                              >
                                QR
                              </Button>
                              <Button
                                variant="secondary"
                                size="sm"
                                onClick={() => {
                                  setSelectedEventId(ev.id);
                                  navigate('/banner');
                                }}
                                leftIcon={<Palette className="h-3.5 w-3.5" aria-hidden="true" />}
                              >
                                Studio
                              </Button>
                            </>
                          )}
                          <Button
                            variant="secondary"
                            size="sm"
                            onClick={() => {
                              setSelectedEventId(ev.id);
                              navigate('/processing');
                            }}
                            leftIcon={<Cpu className="h-3.5 w-3.5" aria-hidden="true" />}
                          >
                            Processing
                          </Button>
                          <Button
                            variant={isSelected ? 'primary' : 'secondary'}
                            size="sm"
                            onClick={() => {
                              setSelectedEventId(ev.id);
                              navigate('/upload');
                            }}
                            leftIcon={<UploadCloud className="h-3.5 w-3.5" aria-hidden="true" />}
                          >
                            Invite / Upload
                          </Button>
                          <Link
                            to={`/e/${ev.slug}`}
                            className="inline-flex min-h-[36px] items-center gap-1 rounded-[8px] border border-[#C9BBD8] bg-white px-2.5 py-1.5 text-[13px] font-medium text-[#241238] hover:border-[#513078] hover:bg-[#F2ECF8]"
                          >
                            <span>Guest</span>
                            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
                          </Link>
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>

          {/* SECTION 2: PAST EVENTS / MEMORY ARCHIVE */}
          <Panel
            title="Past events & memory archive"
            description="Historic functions imported from pen drives or USB folders. Published archive QR links never expire automatically when an event date passes."
            action={
              role !== 'photographer' ? (
                <Button
                  variant="gold"
                  size="sm"
                  onClick={() => navigate('/archive/import')}
                  leftIcon={<Usb className="h-4 w-4" aria-hidden="true" />}
                >
                  Import past event (Pen Drive / USB)
                </Button>
              ) : undefined
            }
            noPadding
          >
            {archivedEvents.length === 0 ? (
              <div className="px-6 py-10 text-center">
                <Archive className="mx-auto mb-3 h-6 w-6 text-[#513078]" aria-hidden="true" />
                <p className="font-serif-studio text-[20px] font-medium text-[#241238]">
                  Bring past functions back into one searchable archive
                </p>
                <p className="mx-auto mt-1.5 max-w-lg text-[14px] text-[#594B69]">
                  Connect a USB pen drive or local archive folder to upload, deduplicate, index
                  faces, and generate a persistent QR code for older celebrations.
                </p>
                {role !== 'photographer' && (
                  <div className="mt-5">
                    <Button
                      variant="primary"
                      onClick={() => navigate('/archive/import')}
                      leftIcon={<Usb className="h-4 w-4" aria-hidden="true" />}
                    >
                      Import past event (Pen Drive / USB)
                    </Button>
                  </div>
                )}
              </div>
            ) : (
              <ul className="divide-y divide-[#E0D6EA]">
                {archivedEvents.map((ev: EventSummaryDTO) => {
                  const isSelected = selectedEvent?.id === ev.id;
                  const isPublished = ev.publish_state === 'published';
                  return (
                    <li
                      key={ev.id}
                      className={cn(
                        'px-5 py-4 transition-colors sm:px-6',
                        isSelected ? 'bg-[#F8F5EF]' : 'bg-white hover:bg-[#F8F5EF]/70'
                      )}
                    >
                      <div className="flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between">
                        <button
                          type="button"
                          onClick={() => setSelectedEventId(ev.id)}
                          className="flex min-w-0 flex-1 cursor-pointer items-start gap-3.5 text-left"
                        >
                          <span
                            className={cn(
                              'flex h-11 w-11 shrink-0 items-center justify-center rounded-[8px] border font-serif-studio text-[16px] font-medium',
                              isSelected
                                ? 'border-[#C8A45D] bg-[#241238] text-[#F8F5EF]'
                                : 'border-[#E0D6EA] bg-[#E9E0F1] text-[#513078]'
                            )}
                          >
                            {getEventMonogram(ev.title)}
                          </span>

                          <div className="min-w-0 flex-1">
                            <div className="flex flex-wrap items-center gap-2">
                              <span className="font-serif-studio text-[18px] font-medium leading-[1.25] text-[#241238]">
                                {ev.title}
                              </span>
                              <StatusPill status="archived" label="Memory archive" />
                              <StatusPill
                                status={ev.publish_state}
                                label={isPublished ? 'Archive QR published' : 'Archive QR deactivated'}
                              />
                            </div>

                            <div className="mt-1 flex flex-wrap items-center gap-x-3 gap-y-1 text-[13px] text-[#594B69]">
                              <span>{ev.custom_function_label || ev.function_type}</span>
                              <span className="inline-flex items-center gap-1">
                                <Calendar className="h-3.5 w-3.5" aria-hidden="true" />
                                {formatDate(ev.event_date)}
                              </span>
                              <span>{formatBytes(ev.stats.storage_used_bytes)}</span>
                            </div>

                            <p className="mt-1.5 text-[12px] text-[#594B69]">
                              {ev.stats.ready_photos} photos · {ev.stats.ready_videos} videos ·{' '}
                              {ev.stats.faces_indexed} faces indexed · QR v{ev.qr_version}
                            </p>
                          </div>
                        </button>

                        {role !== 'photographer' && (
                          <div className="flex shrink-0 flex-wrap items-center gap-2">
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => {
                                setSelectedEventId(ev.id);
                                navigate(`/archive/import?eventId=${encodeURIComponent(ev.id)}`);
                              }}
                              leftIcon={<Usb className="h-3.5 w-3.5" aria-hidden="true" />}
                            >
                              Add USB batch
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => {
                                setSelectedEventId(ev.id);
                                navigate('/qr');
                              }}
                              leftIcon={<QrCode className="h-3.5 w-3.5" aria-hidden="true" />}
                            >
                              QR
                            </Button>
                            <Button
                              variant={isPublished ? 'secondary' : 'primary'}
                              size="sm"
                              loading={togglingPublishId === ev.id}
                              onClick={() => void handleToggleArchivePublish(ev)}
                              leftIcon={<Power className="h-3.5 w-3.5" aria-hidden="true" />}
                            >
                              {isPublished ? 'Deactivate' : 'Publish'}
                            </Button>
                            <Button
                              variant="secondary"
                              size="sm"
                              onClick={() => {
                                setSelectedEventId(ev.id);
                                navigate('/storage');
                              }}
                              leftIcon={<HardDrive className="h-3.5 w-3.5" aria-hidden="true" />}
                            >
                              Backup
                            </Button>
                          </div>
                        )}
                      </div>
                    </li>
                  );
                })}
              </ul>
            )}
          </Panel>
        </div>

        {/* Right: Recent Activity */}
        <Panel
          className="xl:col-span-4"
          title="Recent activity"
          description={
            selectedEvent
              ? `Latest workflow logs for ${selectedEvent.title}.`
              : 'Select an event project to view its workflow logs.'
          }
          noPadding
        >
          {activityLoading ? (
            <div className="px-6 py-10 text-center text-[14px] text-[#594B69]">
              Loading recent logs...
            </div>
          ) : activities.length === 0 ? (
            <div className="px-6 py-10 text-center text-[14px] text-[#594B69]">
              <Activity className="mx-auto mb-2.5 h-5 w-5 text-[#594B69]" aria-hidden="true" />
              <p>No workflow activity recorded for this event yet.</p>
            </div>
          ) : (
            <ul className="divide-y divide-[#E0D6EA]">
              {activities.map((entry) => {
                const info = describeActivity(entry);
                return (
                  <li
                    key={entry.id}
                    className="flex items-start justify-between gap-3 px-5 py-3.5 sm:px-6"
                  >
                    <div className="min-w-0">
                      <p className="text-[14px] font-medium text-[#241238]">{info.title}</p>
                      <p className="mt-0.5 truncate text-[13px] text-[#594B69]">{info.detail}</p>
                    </div>
                    <span className="font-mono-studio shrink-0 text-[12px] text-[#594B69]">
                      {formatRelativeTime(entry.created_at)}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </Panel>
      </div>
    </div>
  );
}
