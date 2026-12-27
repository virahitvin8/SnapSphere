import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  AlertCircle,
  CheckCircle2,
  Cpu,
  Eye,
  EyeOff,
  Globe,
  RefreshCw,
  RotateCcw,
  Sparkles,
  UploadCloud,
} from 'lucide-react';
import { api, SnapSphereApiError } from '../api/client';
import type {
  EffectiveGuestNoticeDTO,
  EventProcessingStatusResponse,
  MediaAssetDTO,
  ProcessingStatus,
} from '../types/snapsphere';
import {
  Button,
  cn,
  formatBytes,
  formatRelativeTime,
  PageHeader,
  Panel,
  StatusPill,
  useAuth,
  useToast,
} from '../components/ui';

type AssetFilter = 'all' | 'ready' | 'active' | 'failed';

const ACTIVE_STAGES = new Set<ProcessingStatus>([
  'created',
  'uploading',
  'uploaded',
  'verified',
  'deduplicated',
  'preview_generated',
  'face_indexing',
  'retry_wait',
]);

function deriveGuestNoticePreview(
  processing: EventProcessingStatusResponse | null,
  guestPageConfig?: {
    notice_enabled?: boolean;
    notice_mode?: 'auto' | 'manual';
    notice_manual_text?: string;
  } | null
): EffectiveGuestNoticeDTO {
  const enabled = guestPageConfig?.notice_enabled ?? true;
  const mode = guestPageConfig?.notice_mode ?? 'auto';
  if (!enabled) {
    return { enabled: false, text: null, tone: 'info', source: mode };
  }
  if (mode === 'manual') {
    const manual = (guestPageConfig?.notice_manual_text || '').trim();
    return { enabled: Boolean(manual), text: manual || null, tone: 'info', source: 'manual' };
  }

  const counts = processing?.counts;
  const pending =
    (counts?.created ?? 0) +
    (counts?.uploading ?? 0) +
    (counts?.uploaded ?? 0) +
    (counts?.verified ?? 0) +
    (counts?.deduplicated ?? 0) +
    (counts?.preview_generated ?? 0) +
    (counts?.face_indexing ?? 0) +
    (counts?.retry_wait ?? 0);
  const ready = counts?.ready ?? 0;

  if (pending > 0) {
    return {
      enabled: true,
      text: `Photos are still uploading and indexing (${pending} in progress) — check back shortly for the full set.`,
      tone: 'processing',
      source: 'auto',
    };
  }
  if (ready > 0) {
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
}

export function ProcessingPage() {
  const {
    role,
    isAuthenticated,
    loading,
    authenticating,
    selectedEvent,
    upsertEventInList,
    refreshEvents,
    startDemoSession,
    openAuthModal,
  } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();

  const [data, setData] = useState<EventProcessingStatusResponse | null>(null);
  const [guestNotice, setGuestNotice] = useState<EffectiveGuestNoticeDTO | null>(null);
  const [fetching, setFetching] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const [retryingAssetId, setRetryingAssetId] = useState<string | null>(null);
  const [publishingAction, setPublishingAction] = useState<'publish' | 'deactivate' | null>(null);
  const [assetFilter, setAssetFilter] = useState<AssetFilter>('all');

  const fetchStatus = useCallback(
    async (silent = false) => {
      if (!selectedEvent?.id || !isAuthenticated) return;
      if (!silent) setFetching(true);
      try {
        const res = await api.getProcessing(selectedEvent.id, { limit: 100 });
        setData(res);
        if (selectedEvent.public_link_enabled && selectedEvent.publish_state !== 'deactivated') {
          try {
            const guestRes = await api.getGuestEvent(selectedEvent.slug);
            setGuestNotice(guestRes.effective_notice ?? null);
          } catch {
            setGuestNotice(null);
          }
        } else {
          setGuestNotice(null);
        }
      } catch (err) {
        if (!silent && err instanceof SnapSphereApiError && err.status !== 401) {
          toast.error('Failed to load processing status', err.message);
        }
      } finally {
        if (!silent) setFetching(false);
      }
    },
    [
      isAuthenticated,
      selectedEvent?.id,
      selectedEvent?.public_link_enabled,
      selectedEvent?.publish_state,
      selectedEvent?.slug,
      toast,
    ]
  );

  useEffect(() => {
    void fetchStatus(false);
  }, [fetchStatus]);

  const activeJobsCount = useMemo(() => {
    if (!data) return 0;
    const c = data.counts;
    return (
      c.created +
      c.uploading +
      c.uploaded +
      c.verified +
      c.deduplicated +
      c.preview_generated +
      c.face_indexing +
      c.retry_wait
    );
  }, [data]);

  // Poll every 3s while active jobs remain
  useEffect(() => {
    if (!isAuthenticated || !selectedEvent?.id || activeJobsCount === 0) return;
    const id = window.setInterval(() => {
      void fetchStatus(true);
    }, 3000);
    return () => window.clearInterval(id);
  }, [activeJobsCount, fetchStatus, isAuthenticated, selectedEvent?.id]);

  async function handleRetryAllFailed() {
    if (!selectedEvent) return;
    setRetrying(true);
    try {
      const res = await api.retryProcessing(selectedEvent.id, {});
      toast.success(
        'Requeued failed jobs',
        `${res.requeued_count} item${res.requeued_count === 1 ? '' : 's'} queued for processing.`
      );
      await Promise.all([fetchStatus(true), refreshEvents()]);
    } catch (err) {
      toast.error(
        'Retry failed',
        err instanceof SnapSphereApiError ? err.message : 'Unable to requeue failed assets.'
      );
    } finally {
      setRetrying(false);
    }
  }

  async function handleRetrySingleAsset(assetId: string) {
    if (!selectedEvent) return;
    setRetryingAssetId(assetId);
    try {
      const res = await api.retryProcessing(selectedEvent.id, { media_ids: [assetId] });
      toast.success('Requeued asset', `${res.requeued_count} file sent back to pipeline.`);
      await fetchStatus(true);
    } catch (err) {
      toast.error(
        'Retry failed',
        err instanceof SnapSphereApiError ? err.message : 'Unable to retry file.'
      );
    } finally {
      setRetryingAssetId(null);
    }
  }

  async function handlePublishToggle(action: 'publish' | 'deactivate') {
    if (!selectedEvent) return;
    setPublishingAction(action);
    try {
      const res =
        action === 'publish'
          ? await api.publishEvent(selectedEvent.id)
          : await api.deactivateEvent(selectedEvent.id);
      upsertEventInList(res.event);
      toast.success(
        action === 'publish' ? 'Event published' : 'Guest link deactivated',
        action === 'publish'
          ? 'Guests can now open the QR link and search their faces.'
          : 'Public guest QR scans are paused.'
      );
      await fetchStatus(true);
    } catch (err) {
      toast.error(
        'Status update failed',
        err instanceof SnapSphereApiError ? err.message : 'Could not update publish state.'
      );
    } finally {
      setPublishingAction(null);
    }
  }

  const filteredAssets = useMemo(() => {
    const all = data?.assets ?? [];
    if (assetFilter === 'all') return all;
    if (assetFilter === 'ready') return all.filter((a) => a.processing_status === 'ready');
    if (assetFilter === 'failed') {
      return all.filter((a) => a.processing_status === 'failed' || a.processing_status === 'retry_wait');
    }
    return all.filter((a) => ACTIVE_STAGES.has(a.processing_status));
  }, [assetFilter, data?.assets]);

  const counts = data?.counts;
  const verifiedOrBeyondCount = counts
    ? counts.verified +
      counts.deduplicated +
      counts.preview_generated +
      counts.face_indexing +
      counts.ready
    : 0;
  const effectiveNotice =
    guestNotice ?? deriveGuestNoticePreview(data, selectedEvent?.guest_page_config_json);

  if (!loading && !isAuthenticated) {
    return (
      <div className="space-y-6">
        <PageHeader
          breadcrumbs={[{ label: 'Production', to: '/' }, { label: 'Photo processing' }]}
          title="Photo processing monitor"
          description="Track chunk verification, deduplication, preview generation, and YuNet + SFace face indexing."
          actions={
            <>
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
            </>
          }
        />
        <Panel>
          <p className="text-[14px] text-[#5f566b]">
            Sign in as an event host or invited photographer to inspect processing status and retry
            failed items.
          </p>
        </Panel>
      </div>
    );
  }

  if (!selectedEvent) {
    return (
      <div className="space-y-6">
        <PageHeader
          breadcrumbs={[{ label: 'Production', to: '/' }, { label: 'Photo processing' }]}
          title="Photo processing"
          description="Select an event project to view its media indexing pipeline."
        />
        <Panel
          action={
            <Button variant="primary" onClick={() => navigate('/events/new')}>
              Create event
            </Button>
          }
        >
          <p className="text-[14px] text-[#5f566b]">No active event selected.</p>
        </Panel>
      </div>
    );
  }

  const isHost = role !== 'photographer';
  const isPublished =
    selectedEvent.publish_state === 'published' && selectedEvent.public_link_enabled;

  return (
    <div className="space-y-7">
      <PageHeader
        breadcrumbs={[{ label: 'Production', to: '/' }, { label: 'Photo processing' }]}
        title={`Processing · ${selectedEvent.title}`}
        description="Live status of chunk verification, SHA-256 deduplication, stripped-EXIF thumbnails, and face indexing."
        actions={
          <>
            <Button
              variant="secondary"
              loading={fetching}
              onClick={() => void fetchStatus(false)}
              leftIcon={<RefreshCw className="h-4 w-4" aria-hidden="true" />}
            >
              Refresh
            </Button>
            {(counts?.failed ?? 0) + (counts?.retry_wait ?? 0) > 0 && (
              <Button
                variant="danger"
                loading={retrying}
                onClick={() => void handleRetryAllFailed()}
                leftIcon={<RotateCcw className="h-4 w-4" aria-hidden="true" />}
              >
                Retry failed ({(counts?.failed ?? 0) + (counts?.retry_wait ?? 0)})
              </Button>
            )}
            <Button
              variant="primary"
              onClick={() => navigate('/upload')}
              leftIcon={<UploadCloud className="h-4 w-4" aria-hidden="true" />}
            >
              Upload more
            </Button>
          </>
        }
      />

      {/* Live Pipeline Metrics Strip */}
      <Panel noPadding>
        <div className="grid grid-cols-2 divide-y divide-[#e5dde8] sm:grid-cols-3 lg:grid-cols-6 lg:divide-x lg:divide-y-0">
          <div className="p-5">
            <p className="text-[12px] font-medium text-[#5f566b]">Received</p>
            <p className="font-mono-studio mt-1.5 text-[26px] font-semibold leading-none text-[#251d31]">
              {counts?.total ?? 0}
            </p>
            <p className="mt-1.5 text-[12px] text-[#5f566b]">Total files in event</p>
          </div>

          <div className="border-l border-[#e5dde8] p-5 lg:border-l-0">
            <p className="text-[12px] font-medium text-[#5f566b]">Verified</p>
            <p className="font-mono-studio mt-1.5 text-[26px] font-semibold leading-none text-[#251d31]">
              {verifiedOrBeyondCount}
            </p>
            <p className="mt-1.5 text-[12px] text-[#5f566b]">SHA-256 &amp; magic OK</p>
          </div>

          <div className="p-5">
            <p className="text-[12px] font-medium text-[#5f566b]">Indexed (ready)</p>
            <p className="font-mono-studio mt-1.5 text-[26px] font-semibold leading-none text-[#2d4a37]">
              {counts?.ready ?? 0}
            </p>
            <p className="mt-1.5 text-[12px] text-[#5f566b]">
              {activeJobsCount > 0 ? `${activeJobsCount} active now` : 'Searchable by guests'}
            </p>
          </div>

          <div className="border-l border-[#e5dde8] p-5 lg:border-l-0">
            <p className="text-[12px] font-medium text-[#5f566b]">Duplicates skipped</p>
            <p className="font-mono-studio mt-1.5 text-[26px] font-semibold leading-none text-[#6e4814]">
              {counts?.duplicates_skipped ?? 0}
            </p>
            <p className="mt-1.5 text-[12px] text-[#5f566b]">SHA-256 matches</p>
          </div>

          <div className="p-5">
            <p className="text-[12px] font-medium text-[#5f566b]">Failed</p>
            <p className="font-mono-studio mt-1.5 text-[26px] font-semibold leading-none text-[#8e2334]">
              {(counts?.failed ?? 0) + (counts?.retry_wait ?? 0)}
            </p>
            <p className="mt-1.5 text-[12px] text-[#5f566b]">Retryable from table</p>
          </div>

          <div className="border-l border-[#e5dde8] p-5 lg:border-l-0">
            <p className="text-[12px] font-medium text-[#5f566b]">Faces detected</p>
            <p className="font-mono-studio mt-1.5 text-[26px] font-semibold leading-none text-[#593c76]">
              {counts?.faces_detected_total ?? 0}
            </p>
            <p className="mt-1.5 text-[12px] text-[#5f566b]">YuNet + SFace 128-d</p>
          </div>
        </div>
      </Panel>

      {/* Automated Guest Notice + Publish Controls */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        <Panel
          className="lg:col-span-7"
          title="Live guest page notice"
          description="What visitors see automatically when they scan your event QR right now."
          action={
            activeJobsCount > 0 ? (
              <StatusPill status="processing" label="Polling every 3s" live />
            ) : (
              <StatusPill status="ready" label="Pipeline idle" />
            )
          }
        >
          {effectiveNotice.enabled && effectiveNotice.text ? (
            <div
              className={cn(
                'flex items-start gap-3 border-y px-4 py-3.5 text-[14px]',
                effectiveNotice.tone === 'ready'
                  ? 'border-[#bfd5c6] bg-[#e7f0ea] text-[#2d4a37]'
                  : effectiveNotice.tone === 'processing'
                    ? 'border-[#cdc1d3] bg-[#eee7f3] text-[#493062]'
                    : 'border-[#e5dde8] bg-[#fbf9f7] text-[#251d31]'
              )}
            >
              {effectiveNotice.tone === 'ready' ? (
                <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              ) : (
                <Cpu className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              )}
              <div className="min-w-0 flex-1">
                <p className="font-medium">{effectiveNotice.text}</p>
                <p className="mt-1 text-[12px] opacity-85">
                  Source: {effectiveNotice.source === 'manual' ? 'Host custom notice' : 'Automated pipeline status'}
                  {activeJobsCount > 0
                    ? ` · Stages active: ${counts?.preview_generated ?? 0} preview, ${counts?.face_indexing ?? 0} face indexing`
                    : ''}
                </p>
              </div>
            </div>
          ) : (
            <p className="text-[14px] text-[#5f566b]">
              Guest page notice banner is currently disabled in Banner &amp; Guest Studio.
            </p>
          )}
        </Panel>

        <Panel
          className="lg:col-span-5"
          title="Guest link & publish state"
          description="Control whether guests scanning the QR can search and view matched photos."
        >
          <div className="space-y-4">
            <div className="flex flex-wrap items-center gap-2.5">
              <StatusPill
                status={isPublished ? 'ready' : 'error'}
                label={isPublished ? 'Published · QR active' : 'Deactivated · QR paused'}
              />
              <StatusPill
                status={selectedEvent.event_state === 'archived' ? 'neutral' : selectedEvent.event_state}
                label={`Lifecycle: ${selectedEvent.event_state}`}
              />
            </div>

            {isHost ? (
              <div className="flex flex-wrap items-center gap-2.5 pt-1">
                {isPublished ? (
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={publishingAction === 'deactivate'}
                    onClick={() => void handlePublishToggle('deactivate')}
                    leftIcon={<EyeOff className="h-4 w-4" aria-hidden="true" />}
                  >
                    Pause guest access
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    size="sm"
                    loading={publishingAction === 'publish'}
                    onClick={() => void handlePublishToggle('publish')}
                    leftIcon={<Globe className="h-4 w-4" aria-hidden="true" />}
                  >
                    Publish gallery
                  </Button>
                )}
                <Link
                  to={`/e/${selectedEvent.slug}`}
                  className="inline-flex min-h-[36px] items-center gap-1.5 rounded-[8px] border border-[#cdc1d3] bg-white px-3 py-1.5 text-[13px] font-medium text-[#251d31] hover:border-[#593c76]"
                >
                  <Eye className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Preview guest page</span>
                </Link>
              </div>
            ) : (
              <p className="text-[13px] text-[#5f566b]">
                Publishing and link visibility are managed by the event host.
              </p>
            )}
          </div>
        </Panel>
      </div>

      {/* Upload Batches */}
      <Panel
        title="Upload batches"
        description="Grouped camera card, web folder, and USB archive imports for this event."
        noPadding
      >
        {!data || data.batches.length === 0 ? (
          <div className="px-6 py-8 text-center text-[14px] text-[#5f566b]">
            No upload batches recorded yet. Start by uploading photos from the Photographer Upload
            page.
          </div>
        ) : (
          <ul className="divide-y divide-[#e5dde8]">
            {data.batches.map((batch) => (
              <li
                key={batch.id}
                className="flex flex-col gap-3 px-5 py-4 sm:flex-row sm:items-center sm:justify-between sm:px-6"
              >
                <div className="min-w-0">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="text-[15px] font-semibold text-[#251d31]">{batch.label}</span>
                    <StatusPill status={batch.status} live={batch.status === 'processing' || batch.status === 'uploading'} />
                    <span className="font-mono-studio text-[12px] text-[#5f566b]">
                      {batch.source_type}
                    </span>
                  </div>
                  <p className="mt-1 text-[13px] text-[#5f566b]">
                    {batch.indexed_files} indexed · {batch.verified_files} verified ·{' '}
                    {batch.duplicate_files} duplicates · {batch.failed_files} failed ·{' '}
                    {formatBytes(batch.total_bytes)}
                  </p>
                </div>
                <span className="font-mono-studio shrink-0 text-[12px] text-[#5f566b]">
                  {formatRelativeTime(batch.created_at)}
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {/* Per-Asset Status Table */}
      <Panel
        title="Media pipeline status"
        description="Original files remain untouched while derived thumbnails and 128-d face vectors are indexed."
        action={
          <div className="inline-flex rounded-[8px] border border-[#e5dde8] bg-[#f4eff3] p-1">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'ready', label: 'Ready' },
                { id: 'active', label: 'In progress' },
                { id: 'failed', label: 'Failed' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setAssetFilter(tab.id)}
                className={cn(
                  'min-h-[32px] cursor-pointer rounded-[6px] px-3 py-1 text-[12px] font-medium transition-colors',
                  assetFilter === tab.id ? 'bg-white text-[#251d31] shadow-xs' : 'text-[#5f566b]'
                )}
              >
                {tab.label}
              </button>
            ))}
          </div>
        }
        noPadding
      >
        {filteredAssets.length === 0 ? (
          <div className="px-6 py-8 text-center text-[14px] text-[#5f566b]">
            No media items match this filter.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full border-collapse text-left">
              <thead>
                <tr className="border-b border-[#e5dde8] bg-[#fbf9f7] text-[12px] font-semibold text-[#5f566b]">
                  <th className="px-5 py-3 sm:px-6">Filename</th>
                  <th className="px-4 py-3">Type</th>
                  <th className="px-4 py-3">Size</th>
                  <th className="px-4 py-3">Stage</th>
                  <th className="px-4 py-3">Faces</th>
                  <th className="px-5 py-3 text-right sm:px-6">Action</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#e5dde8] text-[13px]">
                {filteredAssets.map((asset: MediaAssetDTO) => {
                  const isActive = ACTIVE_STAGES.has(asset.processing_status);
                  const canRetry =
                    asset.processing_status === 'failed' || asset.processing_status === 'retry_wait';
                  return (
                    <tr key={asset.id} className="hover:bg-[#fbf9f7]/70">
                      <td className="px-5 py-3 sm:px-6">
                        <div className="max-w-[260px] truncate font-medium text-[#251d31]">
                          {asset.original_filename}
                        </div>
                        {asset.processing_error && (
                          <p className="mt-0.5 flex items-center gap-1 text-[12px] text-[#8e2334]">
                            <AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                            <span className="truncate">{asset.processing_error}</span>
                          </p>
                        )}
                      </td>
                      <td className="px-4 py-3 uppercase text-[12px] text-[#5f566b]">
                        {asset.media_type}
                      </td>
                      <td className="font-mono-studio px-4 py-3 text-[12px] text-[#251d31]">
                        {formatBytes(asset.file_size_bytes)}
                      </td>
                      <td className="px-4 py-3">
                        <StatusPill status={asset.processing_status} live={isActive} />
                      </td>
                      <td className="font-mono-studio px-4 py-3 text-[13px] text-[#251d31]">
                        {asset.face_count}
                      </td>
                      <td className="px-5 py-3 text-right sm:px-6">
                        {canRetry ? (
                          <Button
                            variant="secondary"
                            size="sm"
                            loading={retryingAssetId === asset.id}
                            onClick={() => void handleRetrySingleAsset(asset.id)}
                            leftIcon={<RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />}
                          >
                            Retry
                          </Button>
                        ) : (
                          <span className="font-mono-studio text-[12px] text-[#5f566b]">
                            {asset.indexed_at ? formatRelativeTime(asset.indexed_at) : '—'}
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
