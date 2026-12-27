import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useLocation, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import {
  Archive,
  ArrowLeft,
  Check,
  CheckSquare,
  Download,
  Film,
  Image as ImageIcon,
  ScanFace,
  Square,
  Trash2,
  XCircle,
} from 'lucide-react';
import { api, SnapSphereApiError, tokenStorage } from '../api/client';
import type {
  ArchiveFaceSearchGroupDTO,
  GuestEventLandingResponse,
  GuestGalleryResponse,
  GuestMediaItemDTO,
} from '../types/snapsphere';
import {
  Button,
  cn,
  formatBytes,
  formatDate,
  Modal,
  useToast,
} from '../components/ui';
import {
  GUEST_PRESET_THEMES,
  GuestCanvasShell,
  GuestPinGate,
  GuestUnavailableCard,
  resolveGuestConfig,
  resolveGuestTheme,
} from './GuestLandingPage';
import { ARCHIVE_STORAGE_PREFIX } from './FaceMatchPage';

type MediaTab = 'all' | 'photo' | 'video';

function formatTimestampMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const mins = Math.floor(totalSec / 60);
  const secs = totalSec % 60;
  return `${mins}:${String(secs).padStart(2, '0')}`;
}

function formatDurationMs(ms: number | null): string {
  if (!ms || ms <= 0) return 'Video';
  return formatTimestampMs(ms);
}

function computeConfidencePct(similarity: number): number {
  // Maps SFace cosine range [0.35, 0.80] safely onto readable [72%, 99%] confidence display
  const normalized = (similarity - 0.35) / 0.45;
  return Math.min(99, Math.max(72, Math.round(72 + normalized * 27)));
}

function readStoredArchiveGroups(
  slug: string,
  locationState: unknown
): ArchiveFaceSearchGroupDTO[] | null {
  const stateObj = locationState as { archiveGroups?: ArchiveFaceSearchGroupDTO[] } | null;
  if (stateObj?.archiveGroups && stateObj.archiveGroups.length > 0) {
    return stateObj.archiveGroups;
  }
  try {
    const raw = window.sessionStorage.getItem(`${ARCHIVE_STORAGE_PREFIX}${slug}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as ArchiveFaceSearchGroupDTO[];
    return Array.isArray(parsed) && parsed.length > 0 ? parsed : null;
  } catch {
    return null;
  }
}

export function MyPhotosGalleryPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const [searchParams] = useSearchParams();
  const location = useLocation();
  const navigate = useNavigate();
  const toast = useToast();

  const [landing, setLanding] = useState<GuestEventLandingResponse | null>(null);
  const [loadingLanding, setLoadingLanding] = useState(true);
  const [loadError, setLoadError] = useState<{ code: string; message: string } | null>(null);

  const [activeTab, setActiveTab] = useState<MediaTab>('all');
  const [gallery, setGallery] = useState<GuestGalleryResponse | null>(null);
  const [loadingGallery, setLoadingGallery] = useState(false);

  const [selectedKeys, setSelectedKeys] = useState<Set<string>>(() => new Set());
  const [downloadingZip, setDownloadingZip] = useState(false);
  const [deletingSession, setDeletingSession] = useState(false);
  const [previewItem, setPreviewItem] = useState<{
    item: GuestMediaItemDTO;
    eventSlug: string;
    eventTitle: string;
    searchToken?: string;
  } | null>(null);

  const urlSearchToken = searchParams.get('search_token')?.trim() || null;
  if (urlSearchToken && slug) {
    tokenStorage.setGuestSearchToken(slug, urlSearchToken);
  }

  const isArchiveParam = searchParams.get('archive') === '1';
  const archiveGroups = useMemo(
    () => (isArchiveParam && slug ? readStoredArchiveGroups(slug, location.state) : null),
    [isArchiveParam, location.state, slug]
  );

  const isArchiveMode = Boolean(archiveGroups && archiveGroups.length > 0);
  const wantsBrowse = searchParams.get('browse') === 'true';

  const fetchLanding = useCallback(async () => {
    if (!slug) return;
    setLoadingLanding(true);
    setLoadError(null);
    try {
      const res = await api.getGuestEvent(slug);
      setLanding(res);
    } catch (err) {
      if (err instanceof SnapSphereApiError) {
        setLoadError({ code: err.code, message: err.message });
      } else {
        setLoadError({ code: 'NETWORK_ERROR', message: 'Unable to load gallery right now.' });
      }
    } finally {
      setLoadingLanding(false);
    }
  }, [slug]);

  useEffect(() => {
    void fetchLanding();
  }, [fetchLanding]);

  const effectiveSearchToken = urlSearchToken || (slug ? tokenStorage.getGuestSearchToken(slug) : null);

  // Strict search_token enforcement when gallery_browse_enabled = false
  useEffect(() => {
    if (loadingLanding || loadError || !landing || !slug) return;
    const ev = landing.event;
    if (ev.pin_required && !ev.pin_verified) return;
    if (isArchiveMode) return;

    const allowedBrowse = wantsBrowse && ev.gallery_browse_enabled;
    if (!effectiveSearchToken && !allowedBrowse) {
      navigate(`/e/${slug}/scan`, { replace: true });
    }
  }, [
    effectiveSearchToken,
    isArchiveMode,
    landing,
    loadError,
    loadingLanding,
    navigate,
    slug,
    wantsBrowse,
  ]);

  // Fetch single-event gallery items
  const loadSingleGallery = useCallback(async () => {
    if (!slug || !landing || isArchiveMode) return;
    const ev = landing.event;
    if (ev.pin_required && !ev.pin_verified) return;

    const allowedBrowse = wantsBrowse && ev.gallery_browse_enabled;
    if (!effectiveSearchToken && !allowedBrowse) return;

    setLoadingGallery(true);
    try {
      const res = await api.getGuestGallery(slug, {
        media_type: activeTab,
        browse: allowedBrowse && !effectiveSearchToken,
        search_token: effectiveSearchToken ?? undefined,
      });
      setGallery(res);
    } catch (err) {
      if (err instanceof SnapSphereApiError) {
        if (err.code === 'SEARCH_TOKEN_REQUIRED' || err.code === 'INVALID_SEARCH_SESSION') {
          tokenStorage.clearGuestSearchToken(slug);
          toast.info('Face search required', err.message);
          navigate(`/e/${slug}/scan`, { replace: true });
          return;
        }
        if (err.code === 'PIN_REQUIRED' || err.code === 'PIN_INVALID') {
          tokenStorage.clearGuestPinToken(slug);
          await fetchLanding();
          return;
        }
        toast.error('Could not load photos', err.message);
      }
    } finally {
      setLoadingGallery(false);
    }
  }, [
    activeTab,
    effectiveSearchToken,
    fetchLanding,
    isArchiveMode,
    landing,
    navigate,
    slug,
    toast,
    wantsBrowse,
  ]);

  useEffect(() => {
    void loadSingleGallery();
  }, [loadSingleGallery]);

  const theme = useMemo(() => resolveGuestTheme(landing?.event), [landing?.event]);
  const config = useMemo(() => resolveGuestConfig(landing?.event), [landing?.event]);

  // Unified filtered sections for rendering both Single-Event and Cross-Event Archive cleanly
  const sections = useMemo(() => {
    if (isArchiveMode && archiveGroups) {
      return archiveGroups
        .map((group) => {
          const filtered = group.matches.filter((item) =>
            activeTab === 'all' ? true : item.media_type === activeTab
          );
          return {
            eventId: group.event.id,
            eventSlug: group.event.slug,
            eventTitle: group.event.title,
            functionLabel: group.event.custom_function_label || group.event.function_type,
            eventDate: group.event.event_date,
            searchToken: group.search_token,
            items: filtered,
            allItems: group.matches,
          };
        })
        .filter((sec) => sec.items.length > 0);
    }

    if (!landing || !gallery) return [];
    return [
      {
        eventId: landing.event.id,
        eventSlug: landing.event.slug,
        eventTitle: landing.event.title,
        functionLabel: landing.event.custom_function_label || landing.event.function_type,
        eventDate: landing.event.event_date,
        searchToken: effectiveSearchToken || undefined,
        items: gallery.items,
        allItems: gallery.items,
      },
    ];
  }, [activeTab, archiveGroups, effectiveSearchToken, gallery, isArchiveMode, landing]);

  const tabCounts = useMemo(() => {
    if (isArchiveMode && archiveGroups) {
      const all = archiveGroups.flatMap((g) => g.matches);
      return {
        all: all.length,
        photo: all.filter((i) => i.media_type === 'photo').length,
        video: all.filter((i) => i.media_type === 'video').length,
      };
    }
    return {
      all: (gallery?.photos_count ?? 0) + (gallery?.videos_count ?? 0),
      photo: gallery?.photos_count ?? 0,
      video: gallery?.videos_count ?? 0,
    };
  }, [archiveGroups, gallery, isArchiveMode]);

  const visibleItemsWithKeys = useMemo(() => {
    const rows: Array<{
      key: string;
      item: GuestMediaItemDTO;
      eventSlug: string;
      searchToken?: string;
    }> = [];
    for (const sec of sections) {
      for (const item of sec.items) {
        rows.push({
          key: `${sec.eventId}:${item.id}`,
          item,
          eventSlug: sec.eventSlug,
          searchToken: sec.searchToken,
        });
      }
    }
    return rows;
  }, [sections]);

  function toggleSelection(key: string) {
    setSelectedKeys((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }

  function handleSelectAll() {
    setSelectedKeys(new Set(visibleItemsWithKeys.map((r) => r.key)));
  }

  function handleClearSelection() {
    setSelectedKeys(new Set());
  }

  function resolveThumbnailSrc(
    item: GuestMediaItemDTO,
    eventSlug: string,
    searchToken?: string
  ): string {
    if (item.thumbnail_url) return item.thumbnail_url;
    return api.getGuestThumbnailUrl(eventSlug, item.id, {
      search_token: searchToken ?? null,
    });
  }

  function resolveDownloadHref(
    item: GuestMediaItemDTO,
    eventSlug: string,
    searchToken?: string
  ): string {
    if (item.download_url) return item.download_url;
    return api.getGuestDownloadUrl(eventSlug, item.id, {
      search_token: searchToken ?? null,
    });
  }

  async function handleDownloadZip() {
    if (visibleItemsWithKeys.length === 0) return;
    setDownloadingZip(true);

    try {
      const targetRows =
        selectedKeys.size > 0
          ? visibleItemsWithKeys.filter((r) => selectedKeys.has(r.key))
          : visibleItemsWithKeys;

      const byEvent = new Map<
        string,
        { eventSlug: string; searchToken?: string; mediaIds: string[] }
      >();

      for (const row of targetRows) {
        const mapKey = `${row.eventSlug}::${row.searchToken ?? ''}`;
        const existing = byEvent.get(mapKey);
        if (existing) {
          existing.mediaIds.push(row.item.id);
        } else {
          byEvent.set(mapKey, {
            eventSlug: row.eventSlug,
            searchToken: row.searchToken,
            mediaIds: [row.item.id],
          });
        }
      }

      for (const group of byEvent.values()) {
        await api.downloadGuestZip(
          group.eventSlug,
          {
            search_token: group.searchToken,
            media_ids: group.mediaIds,
          },
          true
        );
      }

      toast.success(
        'ZIP download started',
        `${targetRows.length} original file${targetRows.length === 1 ? '' : 's'} packaged.`
      );
    } catch (err) {
      toast.error(
        'ZIP download failed',
        err instanceof SnapSphereApiError ? err.message : 'Could not build ZIP archive.'
      );
    } finally {
      setDownloadingZip(false);
    }
  }

  async function handleDeleteSearchSession() {
    if (!slug) return;
    setDeletingSession(true);
    try {
      if (isArchiveMode && archiveGroups) {
        await Promise.allSettled(
          archiveGroups.map((g) => api.deleteSearchSession(g.event.slug, g.search_token))
        );
        try {
          window.sessionStorage.removeItem(`${ARCHIVE_STORAGE_PREFIX}${slug}`);
        } catch {
          // ignore
        }
      } else if (effectiveSearchToken) {
        await api.deleteSearchSession(slug, effectiveSearchToken);
      }

      tokenStorage.clearGuestSearchToken(slug);
      toast.success('Selfie search deleted', 'Your temporary match session has been cleared.');
      navigate(`/e/${slug}`, { replace: true });
    } catch (err) {
      tokenStorage.clearGuestSearchToken(slug);
      toast.error(
        'Session cleared locally',
        err instanceof SnapSphereApiError ? err.message : 'Session expired or already deleted.'
      );
      navigate(`/e/${slug}`, { replace: true });
    } finally {
      setDeletingSession(false);
    }
  }

  if (loadingLanding) {
    return (
      <GuestCanvasShell theme={GUEST_PRESET_THEMES.royal_purple_gold} slug={slug}>
        <section className="rounded-[16px] border border-[#e5dde8] bg-white p-8 text-center">
          <p className="font-serif-studio text-[22px] font-medium text-[#251d31]">
            Loading your matched gallery...
          </p>
        </section>
      </GuestCanvasShell>
    );
  }

  if (loadError || !landing) {
    return (
      <GuestCanvasShell theme={GUEST_PRESET_THEMES.royal_purple_gold} slug={slug}>
        <GuestUnavailableCard
          theme={GUEST_PRESET_THEMES.royal_purple_gold}
          title="Gallery unavailable"
          message={loadError?.message || 'This event gallery is unavailable.'}
        />
      </GuestCanvasShell>
    );
  }

  const { event } = landing;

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

  const hasSearchSession = isArchiveMode || Boolean(effectiveSearchToken);
  const selectedCount = selectedKeys.size;

  return (
    <GuestCanvasShell
      theme={theme}
      customBackgroundUrl={config.custom_background_url}
      slug={slug}
      maxWidthClass="max-w-[1160px]"
    >
      <div className="space-y-6">
        {/* Top Back + Privacy Action Row */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-4">
            <Link
              to={`/e/${slug}`}
              className="inline-flex items-center gap-1.5 text-[14px] font-medium hover:underline"
              style={{ color: theme.isDarkCanvas ? theme.accent : '#513078' }}
            >
              <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              <span>{event.title}</span>
            </Link>

            {event.face_search_enabled && (
              <Link
                to={`/e/${slug}/scan`}
                className="inline-flex items-center gap-1.5 text-[14px] font-medium hover:underline"
                style={{ color: theme.muted }}
              >
                <ScanFace className="h-4 w-4" aria-hidden="true" />
                <span>New selfie search</span>
              </Link>
            )}
          </div>

          {hasSearchSession && (
            <Button
              variant="secondary"
              size="sm"
              loading={deletingSession}
              onClick={() => void handleDeleteSearchSession()}
              leftIcon={<Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
            >
              Delete my selfie search
            </Button>
          )}
        </div>

        {/* Title & Summary Header */}
        <header className="flex flex-col gap-4 border-b pb-5 sm:flex-row sm:items-end sm:justify-between" style={{ borderColor: theme.cardBorder }}>
          <div>
            <h1
              className="font-serif-studio text-[28px] sm:text-[34px] font-medium leading-[1.18]"
              style={{ color: theme.text }}
            >
              {isArchiveMode
                ? 'Your Memory Archive matches'
                : gallery?.mode === 'event_browse'
                  ? `${event.title} gallery`
                  : 'Your matched moments'}
            </h1>
            <p className="mt-1.5 text-[15px]" style={{ color: theme.muted }}>
              {isArchiveMode
                ? `${tabCounts.all} matched moment${tabCounts.all === 1 ? '' : 's'} across ${archiveGroups?.length ?? 0} published celebration${archiveGroups?.length === 1 ? '' : 's'}.`
                : gallery?.mode === 'event_browse'
                  ? `Showing ${tabCounts.all} ready event photos and videos.`
                  : `Showing only photos and videos where your face matched (${tabCounts.all} found).`}
            </p>
          </div>

          {/* Primary Bulk ZIP Download */}
          {visibleItemsWithKeys.length > 0 && (
            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                variant="primary"
                loading={downloadingZip}
                onClick={() => void handleDownloadZip()}
                leftIcon={<Download className="h-4 w-4" aria-hidden="true" />}
              >
                {selectedCount > 0
                  ? `Download selected ZIP (${selectedCount})`
                  : `Download all as ZIP (${visibleItemsWithKeys.length})`}
              </Button>
            </div>
          )}
        </header>

        {/* Filter Tabs + Select All / Clear Toolbar */}
        <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
          <div
            role="tablist"
            aria-label="Filter media type"
            className="inline-flex w-fit rounded-[8px] border p-1"
            style={{
              backgroundColor: theme.isDarkCanvas ? '#2E1F42' : '#eee7f3',
              borderColor: theme.cardBorder,
            }}
          >
            {(
              [
                { id: 'all' as const, label: `All (${tabCounts.all})` },
                { id: 'photo' as const, label: `Photos (${tabCounts.photo})` },
                { id: 'video' as const, label: `Videos (${tabCounts.video})` },
              ] as const
            ).map((tab) => {
              const active = activeTab === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  role="tab"
                  aria-selected={active}
                  onClick={() => setActiveTab(tab.id)}
                  className={cn(
                    'min-h-[36px] cursor-pointer rounded-[6px] px-3.5 py-1.5 text-[13px] font-medium transition-colors',
                    active
                      ? 'bg-white text-[#251d31] shadow-xs'
                      : theme.isDarkCanvas
                        ? 'text-[#cec4da] hover:text-white'
                        : 'text-[#5f566b] hover:text-[#251d31]'
                  )}
                >
                  {tab.label}
                </button>
              );
            })}
          </div>

          {visibleItemsWithKeys.length > 0 && (
            <div className="flex flex-wrap items-center gap-2.5">
              <Button
                variant="secondary"
                size="sm"
                onClick={handleSelectAll}
                leftIcon={<CheckSquare className="h-3.5 w-3.5" aria-hidden="true" />}
              >
                Select all
              </Button>
              {selectedCount > 0 && (
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={handleClearSelection}
                  leftIcon={<XCircle className="h-3.5 w-3.5" aria-hidden="true" />}
                >
                  Clear ({selectedCount})
                </Button>
              )}
            </div>
          )}
        </div>

        {/* Gallery Grid (Grouped by Event in Archive Mode) */}
        {loadingGallery ? (
          <div
            className="rounded-[12px] border p-10 text-center text-[15px]"
            style={{
              backgroundColor: theme.cardBg,
              borderColor: theme.cardBorder,
              color: theme.muted,
            }}
          >
            Loading your photos...
          </div>
        ) : sections.length === 0 ? (
          <div
            className="rounded-[12px] border p-10 text-center"
            style={{
              backgroundColor: theme.cardBg,
              borderColor: theme.cardBorder,
              color: theme.text,
            }}
          >
            <ImageIcon
              className="mx-auto mb-3 h-7 w-7"
              style={{ color: theme.muted }}
              aria-hidden="true"
            />
            <h2 className="font-serif-studio text-[22px] font-medium">
              No {activeTab === 'all' ? 'matching media' : `${activeTab}s`} in this view
            </h2>
            <p className="mx-auto mt-1.5 max-w-[44ch] text-[14px]" style={{ color: theme.muted }}>
              {activeTab !== 'all'
                ? 'Switch to All to see other matched media types.'
                : 'Try taking a fresh selfie in even lighting to locate your photos.'}
            </p>
            {event.face_search_enabled && (
              <div className="mt-5">
                <Button variant="primary" onClick={() => navigate(`/e/${slug}/scan`)}>
                  Try another selfie
                </Button>
              </div>
            )}
          </div>
        ) : (
          <div className="space-y-9">
            {sections.map((section) => (
              <section key={section.eventId} className="space-y-4">
                {(isArchiveMode || sections.length > 1) && (
                  <div
                    className="flex flex-wrap items-baseline justify-between gap-2 border-b pb-2.5"
                    style={{ borderColor: theme.cardBorder }}
                  >
                    <div className="flex flex-wrap items-center gap-2.5">
                      <Archive
                        className="h-4 w-4 shrink-0"
                        style={{ color: theme.isDarkCanvas ? theme.accent : '#513078' }}
                        aria-hidden="true"
                      />
                      <h2
                        className="font-serif-studio text-[22px] font-medium"
                        style={{ color: theme.text }}
                      >
                        {section.eventTitle}
                      </h2>
                      <span className="text-[13px]" style={{ color: theme.muted }}>
                        {section.functionLabel}
                        {section.eventDate ? ` · ${formatDate(section.eventDate)}` : ''}
                      </span>
                    </div>
                    <span className="font-mono-studio text-[12px]" style={{ color: theme.muted }}>
                      {section.items.length} item{section.items.length === 1 ? '' : 's'}
                    </span>
                  </div>
                )}

                <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
                  {section.items.map((item) => {
                    const key = `${section.eventId}:${item.id}`;
                    const isSelected = selectedKeys.has(key);
                    const thumbSrc = resolveThumbnailSrc(
                      item,
                      section.eventSlug,
                      section.searchToken
                    );
                    const downloadHref = resolveDownloadHref(
                      item,
                      section.eventSlug,
                      section.searchToken
                    );

                    return (
                      <article
                        key={key}
                        className={cn(
                          'overflow-hidden rounded-[12px] border transition-colors',
                          isSelected ? 'ring-2 ring-[#593c76]' : ''
                        )}
                        style={{
                          backgroundColor: theme.cardBg,
                          borderColor: isSelected ? '#593c76' : theme.cardBorder,
                        }}
                      >
                        {/* Media Thumbnail */}
                        <div className="relative aspect-[4/3] w-full bg-[#191423]">
                          <button
                            type="button"
                            onClick={() =>
                              setPreviewItem({
                                item,
                                eventSlug: section.eventSlug,
                                eventTitle: section.eventTitle,
                                searchToken: section.searchToken,
                              })
                            }
                            className="h-full w-full cursor-pointer focus-visible:outline-2 focus-visible:outline-[#C8A45D]"
                            aria-label={`Preview ${item.original_filename}`}
                          >
                            <img
                              src={thumbSrc}
                              alt={item.original_filename}
                              loading="lazy"
                              className="h-full w-full object-cover"
                            />
                          </button>

                          {/* Top-left Select Toggle */}
                          <button
                            type="button"
                            onClick={() => toggleSelection(key)}
                            aria-label={
                              isSelected
                                ? `Deselect ${item.original_filename}`
                                : `Select ${item.original_filename}`
                            }
                            aria-pressed={isSelected}
                            className={cn(
                              'absolute top-3 left-3 inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[8px] border transition-colors',
                              isSelected
                                ? 'border-[#593c76] bg-[#593c76] text-white'
                                : 'border-white/60 bg-[#251d31]/75 text-white hover:bg-[#251d31]'
                            )}
                          >
                            {isSelected ? (
                              <Check className="h-4 w-4" aria-hidden="true" />
                            ) : (
                              <Square className="h-4 w-4" aria-hidden="true" />
                            )}
                          </button>

                          {/* Top-right Confidence / Video Badge */}
                          <div className="pointer-events-none absolute top-3 right-3 flex flex-wrap items-center gap-1.5">
                            {item.media_type === 'video' && (
                              <span className="inline-flex items-center gap-1 rounded-full bg-[#241238]/90 px-2.5 py-1 font-mono-studio text-[12px] font-medium text-[#F8F5EF]">
                                <Film className="h-3.5 w-3.5 text-[#C8A45D]" aria-hidden="true" />
                                {formatDurationMs(item.duration_ms)}
                              </span>
                            )}
                            {item.similarity_score !== null && (
                              <span
                                title={`Similarity score: ${item.similarity_score.toFixed(3)}`}
                                className="rounded-full bg-[#e7f0ea] px-2.5 py-1 text-[12px] font-semibold text-[#2d4a37]"
                              >
                                {computeConfidencePct(item.similarity_score)}% match
                              </span>
                            )}
                          </div>
                        </div>

                        {/* Metadata & Direct Original Download */}
                        <div className="space-y-3 p-4">
                          <div className="flex items-start justify-between gap-2">
                            <div className="min-w-0">
                              <p
                                className="truncate text-[14px] font-semibold"
                                style={{ color: theme.text }}
                              >
                                {item.original_filename}
                              </p>
                              <p
                                className="mt-0.5 font-mono-studio text-[12px]"
                                style={{ color: theme.muted }}
                              >
                                {formatBytes(item.file_size_bytes)}
                                {item.width && item.height ? ` · ${item.width}×${item.height}` : ''}
                              </p>
                            </div>

                            <a
                              href={downloadHref}
                              download={item.original_filename}
                              className="inline-flex min-h-[36px] shrink-0 items-center gap-1.5 rounded-[8px] border border-[#cdc1d3] bg-white px-3 py-1.5 text-[13px] font-medium text-[#251d31] transition-colors hover:border-[#593c76] hover:bg-[#f4eff3]"
                            >
                              <Download className="h-3.5 w-3.5" aria-hidden="true" />
                              <span>{item.media_type === 'video' ? 'MP4' : 'JPG'}</span>
                            </a>
                          </div>

                          {/* Video Matched Frame Timestamp Pills */}
                          {item.media_type === 'video' && item.matched_frames_ms.length > 0 && (
                            <div className="flex flex-wrap items-center gap-1.5 pt-0.5">
                              <span className="text-[12px]" style={{ color: theme.muted }}>
                                Appears at:
                              </span>
                              {item.matched_frames_ms.slice(0, 6).map((ms) => (
                                <span
                                  key={ms}
                                  className="rounded-full bg-[#eee7f3] px-2.5 py-0.5 font-mono-studio text-[12px] font-medium text-[#493062]"
                                >
                                  {formatTimestampMs(ms)}
                                </span>
                              ))}
                            </div>
                          )}
                        </div>
                      </article>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}
      </div>

      {/* Media Lightbox Preview Modal */}
      <Modal
        open={Boolean(previewItem)}
        onClose={() => setPreviewItem(null)}
        title={previewItem?.item.original_filename || 'Media preview'}
        description={
          previewItem
            ? `${previewItem.eventTitle} · ${formatBytes(previewItem.item.file_size_bytes)}`
            : undefined
        }
        size="lg"
        footer={
          previewItem ? (
            <>
              <Button variant="secondary" onClick={() => setPreviewItem(null)}>
                Close
              </Button>
              <a
                href={resolveDownloadHref(
                  previewItem.item,
                  previewItem.eventSlug,
                  previewItem.searchToken
                )}
                download={previewItem.item.original_filename}
                className="inline-flex min-h-[40px] items-center gap-2 rounded-[8px] border border-[#593c76] bg-[#593c76] px-4 py-2 text-[14px] font-medium text-white hover:border-[#493062] hover:bg-[#493062]"
              >
                <Download className="h-4 w-4" aria-hidden="true" />
                <span>
                  Download original {previewItem.item.media_type === 'video' ? 'MP4' : 'file'}
                </span>
              </a>
            </>
          ) : undefined
        }
      >
        {previewItem && (
          <div className="space-y-4">
            <div className="overflow-hidden rounded-[8px] bg-[#191423]">
              <img
                src={resolveThumbnailSrc(
                  previewItem.item,
                  previewItem.eventSlug,
                  previewItem.searchToken
                )}
                alt={previewItem.item.original_filename}
                className="max-h-[60vh] w-full object-contain"
              />
            </div>
            {previewItem.item.media_type === 'video' &&
              previewItem.item.matched_frames_ms.length > 0 && (
                <div className="flex flex-wrap items-center gap-2 text-[13px] text-[#5f566b]">
                  <span>Matched frames in video:</span>
                  {previewItem.item.matched_frames_ms.map((ms) => (
                    <span
                      key={ms}
                      className="rounded-full bg-[#eee7f3] px-2.5 py-0.5 font-mono-studio text-[12px] font-medium text-[#493062]"
                    >
                      {formatTimestampMs(ms)}
                    </span>
                  ))}
                </div>
              )}
          </div>
        )}
      </Modal>
    </GuestCanvasShell>
  );
}
