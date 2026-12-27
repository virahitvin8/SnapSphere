import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { getDroppedFiles } from '@uppy/core/utils';
import {
  AlertTriangle,
  Archive,
  CheckCircle2,
  Download,
  FileSpreadsheet,
  FolderOpen,
  HardDrive,
  Pause,
  Play,
  QrCode,
  RefreshCw,
  RotateCcw,
  Sparkles,
  UploadCloud,
  Usb,
} from 'lucide-react';
import { api, SnapSphereApiError, triggerBlobDownload } from '../api/client';
import {
  BANNER_DEFAULT_PALETTES,
  PRESET_FUNCTION_TYPES,
  type EventProcessingStatusResponse,
  type FunctionType,
  type ImportReportResponse,
} from '../types/snapsphere';
import {
  classifyMediaFiles,
  type LocalMediaScanResult,
  uploadFileViaChunkPipeline,
} from './PhotographerUploadPage';
import {
  Button,
  cn,
  Divider,
  Field,
  fieldInputClassName,
  fieldSelectClassName,
  formatBytes,
  formatDate,
  formatRelativeTime,
  PageHeader,
  Panel,
  StatusPill,
  Switch,
  useAuth,
  useToast,
} from '../components/ui';

type ArchiveItemState = 'queued' | 'uploading' | 'uploaded' | 'duplicate' | 'paused' | 'failed';

interface ArchiveUploadItem {
  id: string;
  file: File;
  relativePath: string;
  mimeType: 'image/jpeg' | 'image/png' | 'video/mp4';
  state: ArchiveItemState;
  progressPct: number;
  error?: string;
}

const ACTIVE_PROCESSING_STAGES = new Set([
  'created',
  'uploading',
  'uploaded',
  'verified',
  'deduplicated',
  'preview_generated',
  'face_indexing',
  'retry_wait',
]);

export function ArchiveImportPage() {
  const {
    user,
    role,
    isAuthenticated,
    authenticating,
    events,
    selectedEvent,
    setSelectedEventId,
    upsertEventInList,
    refreshEvents,
    startDemoSession,
    openAuthModal,
  } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();

  // Step 1: Select existing or create Past Event
  const [eventMode, setEventMode] = useState<'existing' | 'create'>(() =>
    events.length > 0 ? 'existing' : 'create'
  );
  const [targetEventId, setTargetEventId] = useState<string>(selectedEvent?.id ?? '');

  const [newTitle, setNewTitle] = useState('');
  const [newFunctionType, setNewFunctionType] = useState<FunctionType>('Wedding');
  const [newCustomLabel, setNewCustomLabel] = useState('');
  const [newHostName, setNewHostName] = useState('');
  const [newEventDate, setNewEventDate] = useState('');
  const [newVenue, setNewVenue] = useState('');
  const [newCrossEventArchive, setNewCrossEventArchive] = useState(true);
  const [creatingEvent, setCreatingEvent] = useState(false);

  // Step 2: USB folder pre-scan
  const [scanResult, setScanResult] = useState<LocalMediaScanResult | null>(null);
  const [uploadItems, setUploadItems] = useState<ArchiveUploadItem[]>([]);
  const [isDragging, setIsDragging] = useState(false);
  const [showUnsupportedList, setShowUnsupportedList] = useState(false);
  const [batchLabel, setBatchLabel] = useState('Pen drive memory archive');

  // Step 3: Upload state
  const [uploading, setUploading] = useState(false);
  const [isPaused, setIsPaused] = useState(false);
  const pausedRef = useRef(false);
  const currentBatchIdRef = useRef<string | null>(null);
  const usbFolderInputRef = useRef<HTMLInputElement | null>(null);
  const usbFilesInputRef = useRef<HTMLInputElement | null>(null);

  // Step 4: Live processing, import report, publish
  const [processing, setProcessing] = useState<EventProcessingStatusResponse | null>(null);
  const [reportData, setReportData] = useState<ImportReportResponse | null>(null);
  const [loadingReport, setLoadingReport] = useState(false);
  const [downloadingCsv, setDownloadingCsv] = useState(false);
  const [publishing, setPublishing] = useState(false);

  useEffect(() => {
    if (selectedEvent?.id && !targetEventId) {
      setTargetEventId(selectedEvent.id);
    }
  }, [selectedEvent?.id, targetEventId]);

  useEffect(() => {
    if (usbFolderInputRef.current) {
      usbFolderInputRef.current.setAttribute('webkitdirectory', '');
      usbFolderInputRef.current.setAttribute('directory', '');
    }
  }, [isAuthenticated, eventMode]);

  const activeArchiveEvent = useMemo(
    () => events.find((e) => e.id === targetEventId) ?? selectedEvent ?? null,
    [events, selectedEvent, targetEventId]
  );

  const loadProcessing = useCallback(async (eventId: string) => {
    try {
      const data = await api.getProcessing(eventId, { limit: 50 });
      setProcessing(data);
    } catch {
      // ignore transient polling failure
    }
  }, []);

  useEffect(() => {
    if (!isAuthenticated || !activeArchiveEvent?.id) {
      setProcessing(null);
      return;
    }
    void loadProcessing(activeArchiveEvent.id);
  }, [activeArchiveEvent?.id, isAuthenticated, loadProcessing]);

  const hasActiveJobs = useMemo(() => {
    if (!processing) return false;
    return (
      processing.counts.created +
        processing.counts.uploading +
        processing.counts.uploaded +
        processing.counts.verified +
        processing.counts.deduplicated +
        processing.counts.preview_generated +
        processing.counts.face_indexing +
        processing.counts.retry_wait >
      0 || processing.assets.some((a) => ACTIVE_PROCESSING_STAGES.has(a.processing_status))
    );
  }, [processing]);

  useEffect(() => {
    if (!isAuthenticated || !activeArchiveEvent?.id || (!hasActiveJobs && !uploading)) return;
    const timer = window.setInterval(() => {
      void loadProcessing(activeArchiveEvent.id);
    }, 3000);
    return () => window.clearInterval(timer);
  }, [activeArchiveEvent?.id, hasActiveJobs, isAuthenticated, loadProcessing, uploading]);

  async function handleCreatePastEvent(e: React.FormEvent) {
    e.preventDefault();
    if (!isAuthenticated) {
      openAuthModal('signin');
      return;
    }
    const cleanTitle = newTitle.trim();
    const cleanHost = newHostName.trim();
    if (!cleanTitle || !cleanHost) {
      toast.error('Missing fields', 'Enter both event title and host/family name.');
      return;
    }

    setCreatingEvent(true);
    try {
      const effectiveLabel =
        newFunctionType === 'Other' && newCustomLabel.trim()
          ? newCustomLabel.trim()
          : newCustomLabel.trim() || newFunctionType;

      const res = await api.createEvent({
        title: cleanTitle,
        function_type: newFunctionType,
        custom_function_label: newCustomLabel.trim() || null,
        host_name: cleanHost,
        event_date: newEventDate || null,
        venue: newVenue.trim() || null,
        welcome_line: 'Past memories preserved, ready whenever you scan.',
        event_state: 'archived',
        publish_state: 'published',
        cross_event_archive_enabled: newCrossEventArchive,
        public_link_enabled: true,
        face_search_enabled: true,
        gallery_browse_enabled: false,
        strict_face_isolation: true,
        banner_config_json: {
          template: 'royal_purple_gold',
          palette: BANNER_DEFAULT_PALETTES.royal_purple_gold,
          instruction: 'Scan here, relive these memories',
          tagline: 'Capture · Cherish · Relive',
          event_label: effectiveLabel,
          font_style: 'script',
          show_short_url: true,
        },
      });
      upsertEventInList(res.event);
      setTargetEventId(res.event.id);
      setSelectedEventId(res.event.id);
      setEventMode('existing');
      toast.success('Past archive event created', `${res.event.title} is ready for USB import.`);
    } catch (err) {
      toast.error(
        'Could not create archive event',
        err instanceof SnapSphereApiError ? err.message : 'Creation failed.'
      );
    } finally {
      setCreatingEvent(false);
    }
  }

  function applyScannedFiles(rawFiles: File[]) {
    if (rawFiles.length === 0) return;
    const scan = classifyMediaFiles(rawFiles);
    setScanResult(scan);
    currentBatchIdRef.current = null;
    if (scan.folderHint) {
      setBatchLabel(`USB archive — ${scan.folderHint}`);
    }
    setUploadItems(
      scan.accepted.map((cand, index) => ({
        id: `${cand.file.name}-${cand.file.size}-${index}`,
        file: cand.file,
        relativePath: cand.relativePath,
        mimeType: cand.mimeType,
        state: 'queued',
        progressPct: 0,
      }))
    );
    toast.success(
      'Local USB pre-scan complete',
      `${scan.accepted.length} valid media files (${formatBytes(scan.totalAcceptedBytes)})`
    );
  }

  async function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);
    try {
      const files = await getDroppedFiles(e.dataTransfer);
      applyScannedFiles(files);
    } catch {
      applyScannedFiles(Array.from(e.dataTransfer.files || []));
    }
  }

  function handlePickerChange(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    applyScannedFiles(files);
  }

  async function runArchiveImport(onlyStates: ArchiveItemState[]) {
    if (!activeArchiveEvent) {
      toast.error('Select or create a Past Event first');
      return;
    }

    const targets = uploadItems.filter((item) => onlyStates.includes(item.state));
    if (targets.length === 0) return;

    setUploading(true);
    pausedRef.current = false;
    setIsPaused(false);

    try {
      let batchId = currentBatchIdRef.current;
      if (!batchId) {
        const totalBytes = targets.reduce((acc, t) => acc + t.file.size, 0);
        const batchRes = await api.createUploadBatch(activeArchiveEvent.id, {
          label: batchLabel.trim() || 'Pen drive memory archive',
          source_type: 'web_uppy',
          source_path_hint: scanResult?.folderHint || 'USB_DRIVE',
          total_files: targets.length,
          total_bytes: totalBytes,
        });
        batchId = batchRes.batch.id;
        currentBatchIdRef.current = batchId;
      }

      const queue = [...targets];
      const worker = async () => {
        while (queue.length > 0) {
          if (pausedRef.current) return;
          const item = queue.shift();
          if (!item) continue;

          setUploadItems((prev) =>
            prev.map((row) =>
              row.id === item.id ? { ...row, state: 'uploading', error: undefined } : row
            )
          );

          try {
            const res = await uploadFileViaChunkPipeline(
              activeArchiveEvent.id,
              batchId!,
              item.file,
              item.mimeType,
              {
                isPaused: () => pausedRef.current,
                onProgress: (uploadedBytes, totalBytes) => {
                  const pct = totalBytes > 0 ? Math.round((uploadedBytes / totalBytes) * 100) : 0;
                  setUploadItems((prev) =>
                    prev.map((row) => (row.id === item.id ? { ...row, progressPct: pct } : row))
                  );
                },
              }
            );

            setUploadItems((prev) =>
              prev.map((row) =>
                row.id === item.id
                  ? {
                      ...row,
                      state:
                        res.status === 'paused'
                          ? 'paused'
                          : res.status === 'duplicate'
                            ? 'duplicate'
                            : 'uploaded',
                      progressPct: res.status === 'paused' ? row.progressPct : 100,
                    }
                  : row
              )
            );
          } catch (err) {
            const msg =
              err instanceof SnapSphereApiError
                ? err.message
                : err instanceof Error
                  ? err.message
                  : 'Upload failed.';
            setUploadItems((prev) =>
              prev.map((row) =>
                row.id === item.id ? { ...row, state: 'failed', error: msg } : row
              )
            );
          }
        }
      };

      await Promise.all([worker(), worker()]);
      await Promise.all([loadProcessing(activeArchiveEvent.id), refreshEvents()]);
    } finally {
      setUploading(false);
    }
  }

  function handlePauseImport() {
    pausedRef.current = true;
    setIsPaused(true);
    toast.info('Archive import paused', 'Uploaded chunks stay saved for resuming.');
  }

  async function handleDownloadJsonReport() {
    if (!activeArchiveEvent) return;
    setLoadingReport(true);
    try {
      const report = await api.getImportReport(activeArchiveEvent.id);
      setReportData(report);
      const blob = new Blob([JSON.stringify(report, null, 2)], { type: 'application/json' });
      triggerBlobDownload(blob, `snapsphere-import-report-${activeArchiveEvent.slug}.json`);
      toast.success('Import report downloaded (JSON)');
    } catch (err) {
      toast.error(
        'Report download failed',
        err instanceof SnapSphereApiError ? err.message : 'Unable to fetch import report.'
      );
    } finally {
      setLoadingReport(false);
    }
  }

  async function handleDownloadCsvReport() {
    if (!activeArchiveEvent) return;
    setDownloadingCsv(true);
    try {
      await api.downloadImportReportCsv(activeArchiveEvent.id);
      toast.success('Import report downloaded (CSV)');
    } catch (err) {
      toast.error(
        'CSV download failed',
        err instanceof SnapSphereApiError ? err.message : 'Unable to export CSV.'
      );
    } finally {
      setDownloadingCsv(false);
    }
  }

  async function handlePublishAndOpenQr() {
    if (!activeArchiveEvent) return;
    setPublishing(true);
    try {
      const res = await api.publishEvent(activeArchiveEvent.id);
      upsertEventInList(res.event);
      setSelectedEventId(res.event.id);
      toast.success('Archive published', 'Guest QR link is live for past and new searches.');
      navigate('/qr');
    } catch (err) {
      toast.error(
        'Publish failed',
        err instanceof SnapSphereApiError ? err.message : 'Could not publish archive.'
      );
    } finally {
      setPublishing(false);
    }
  }

  const remainingQuotaBytes = user
    ? Math.max(0, user.storage_quota_bytes - user.storage_used_bytes)
    : null;
  const exceedsRemainingQuota =
    scanResult !== null &&
    remainingQuotaBytes !== null &&
    scanResult.totalAcceptedBytes > remainingQuotaBytes;

  const itemCounts = useMemo(() => {
    let queued = 0;
    let active = 0;
    let uploaded = 0;
    let duplicate = 0;
    let paused = 0;
    let failed = 0;
    for (const item of uploadItems) {
      if (item.state === 'queued') queued += 1;
      else if (item.state === 'uploading') active += 1;
      else if (item.state === 'uploaded') uploaded += 1;
      else if (item.state === 'duplicate') duplicate += 1;
      else if (item.state === 'paused') paused += 1;
      else if (item.state === 'failed') failed += 1;
    }
    return { queued, active, uploaded, duplicate, paused, failed };
  }, [uploadItems]);

  if (!isAuthenticated) {
    return (
      <div className="space-y-6">
        <PageHeader
          breadcrumbs={[{ label: 'Production', to: '/' }, { label: 'Memory Archive USB Import' }]}
          title="Import past events from a pen drive"
          description="Turn old wedding albums, birthday folders, and hard-drive archives into a searchable QR gallery."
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
            Sign in as a host to create archived events, pre-scan USB folders locally before
            uploading, and publish permanent QR galleries.
          </p>
        </Panel>
      </div>
    );
  }

  if (role === 'photographer') {
    return (
      <div className="space-y-6">
        <PageHeader
          breadcrumbs={[{ label: 'Production', to: '/upload' }, { label: 'Memory Archive USB Import' }]}
          title="Memory Archive import"
          description="Creating archived events and publishing QR archives requires a host account."
        />
        <Panel
          action={
            <Button variant="primary" onClick={() => navigate('/upload')}>
              Return to photographer upload
            </Button>
          }
        >
          <p className="text-[14px] text-[#5f566b]">
            Your active session is a photographer invite scoped to upload media for{' '}
            <strong className="text-[#251d31]">{selectedEvent?.title || 'your event'}</strong>.
          </p>
        </Panel>
      </div>
    );
  }

  return (
    <div className="space-y-7">
      <PageHeader
        breadcrumbs={[{ label: 'Production', to: '/' }, { label: 'Pen Drive / USB Archive Import' }]}
        title="Memory Archive: Pen Drive & USB Import"
        description="Import historical celebration photos from a USB pen drive or backup folder, verify every checksum, index faces, and publish a permanent QR."
        actions={
          activeArchiveEvent && (
            <Button
              variant="gold"
              loading={publishing}
              onClick={() => void handlePublishAndOpenQr()}
              leftIcon={<QrCode className="h-4 w-4" aria-hidden="true" />}
            >
              Publish Archive & Open QR
            </Button>
          )
        }
      />

      {/* Step 1: Select or Create Past Event */}
      <Panel
        title="Step 1 · Select or create a Past Event"
        description="Past events stay searchable forever once published, even when the event date was years ago."
        action={
          <div className="inline-flex rounded-[8px] border border-[#e5dde8] bg-[#f4eff3] p-1">
            <button
              type="button"
              onClick={() => setEventMode('existing')}
              className={cn(
                'min-h-[34px] cursor-pointer rounded-[6px] px-3 py-1 text-[13px] font-medium transition-colors',
                eventMode === 'existing' ? 'bg-white text-[#251d31] shadow-xs' : 'text-[#5f566b]'
              )}
            >
              Existing event
            </button>
            <button
              type="button"
              onClick={() => setEventMode('create')}
              className={cn(
                'min-h-[34px] cursor-pointer rounded-[6px] px-3 py-1 text-[13px] font-medium transition-colors',
                eventMode === 'create' ? 'bg-white text-[#251d31] shadow-xs' : 'text-[#5f566b]'
              )}
            >
              Create Past Event
            </button>
          </div>
        }
      >
        {eventMode === 'existing' ? (
          events.length === 0 ? (
            <div className="flex flex-col items-start gap-3 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-[14px] text-[#5f566b]">
                You have no events yet. Create a Past Event to start importing from your pen drive.
              </p>
              <Button variant="primary" size="sm" onClick={() => setEventMode('create')}>
                Create Past Event
              </Button>
            </div>
          ) : (
            <div className="grid grid-cols-1 gap-4 md:grid-cols-12 md:items-end">
              <div className="md:col-span-7">
                <Field label="Target archive event" htmlFor="archive-event-select">
                  <select
                    id="archive-event-select"
                    value={activeArchiveEvent?.id ?? ''}
                    onChange={(e) => {
                      setTargetEventId(e.target.value);
                      setSelectedEventId(e.target.value);
                    }}
                    className={fieldSelectClassName}
                  >
                    {events.map((ev) => (
                      <option key={ev.id} value={ev.id}>
                        {ev.title} — {ev.custom_function_label || ev.function_type} ({ev.event_state} ·{' '}
                        {formatDate(ev.event_date)})
                      </option>
                    ))}
                  </select>
                </Field>
              </div>
              {activeArchiveEvent && (
                <div className="flex flex-wrap items-center gap-2.5 md:col-span-5 md:pb-1">
                  <StatusPill
                    status={activeArchiveEvent.event_state === 'archived' ? 'neutral' : activeArchiveEvent.event_state}
                    label={`State: ${activeArchiveEvent.event_state}`}
                  />
                  <StatusPill
                    status={activeArchiveEvent.publish_state === 'published' ? 'ready' : 'pending'}
                    label={
                      activeArchiveEvent.publish_state === 'published'
                        ? 'Published'
                        : activeArchiveEvent.publish_state
                    }
                  />
                </div>
              )}
            </div>
          )
        ) : (
          <form onSubmit={handleCreatePastEvent} className="space-y-4">
            <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
              <Field label="Event or celebration title" htmlFor="past-title" required>
                <input
                  id="past-title"
                  type="text"
                  value={newTitle}
                  onChange={(e) => setNewTitle(e.target.value)}
                  placeholder="Suresh & Kavya 2022"
                  required
                  className={fieldInputClassName}
                />
              </Field>

              <Field label="Function type" htmlFor="past-type" required>
                <select
                  id="past-type"
                  value={newFunctionType}
                  onChange={(e) => setNewFunctionType(e.target.value as FunctionType)}
                  className={fieldSelectClassName}
                >
                  {PRESET_FUNCTION_TYPES.map((ft) => (
                    <option key={ft} value={ft}>
                      {ft}
                    </option>
                  ))}
                </select>
              </Field>

              <Field label="Host or family name" htmlFor="past-host" required>
                <input
                  id="past-host"
                  type="text"
                  value={newHostName}
                  onChange={(e) => setNewHostName(e.target.value)}
                  placeholder="The Reddy Family"
                  required
                  className={fieldInputClassName}
                />
              </Field>

              {newFunctionType === 'Other' && (
                <Field label="Custom function label" htmlFor="past-custom-type">
                  <input
                    id="past-custom-type"
                    type="text"
                    value={newCustomLabel}
                    onChange={(e) => setNewCustomLabel(e.target.value)}
                    placeholder="Silver Jubilee Reunion"
                    className={fieldInputClassName}
                  />
                </Field>
              )}

              <Field label="Historical event date" htmlFor="past-date">
                <input
                  id="past-date"
                  type="date"
                  value={newEventDate}
                  onChange={(e) => setNewEventDate(e.target.value)}
                  className={fieldInputClassName}
                />
              </Field>

              <Field label="Venue or city" htmlFor="past-venue">
                <input
                  id="past-venue"
                  type="text"
                  value={newVenue}
                  onChange={(e) => setNewVenue(e.target.value)}
                  placeholder="Mysore Palace Courtyard"
                  className={fieldInputClassName}
                />
              </Field>
            </div>

            <Switch
              checked={newCrossEventArchive}
              onChange={setNewCrossEventArchive}
              label="Allow cross-event Memory Archive matching"
              description="When enabled, guests scanning another published archive event from your studio can opt in to locate their photos here too."
            />

            <Button
              type="submit"
              variant="primary"
              loading={creatingEvent}
              leftIcon={<Archive className="h-4 w-4" aria-hidden="true" />}
            >
              Create Past Event & continue
            </Button>
          </form>
        )}
      </Panel>

      {/* Step 2: Connect Pen Drive & Local Pre-Scan */}
      <Panel
        title="Step 2 · Connect pen drive & scan USB folder locally"
        description="Your browser reads directly from the plugged-in USB pen drive while it stays connected to this computer."
      >
        <div className="space-y-5">
          <div className="flex items-start gap-3 border-y border-[#e5dde8] bg-[#f4eff3] px-4 py-3 text-[13px] text-[#251d31]">
            <Usb className="mt-0.5 h-4 w-4 shrink-0 text-[#593c76]" aria-hidden="true" />
            <p className="leading-[1.5]">
              Keep your pen drive or external drive plugged in until the upload step finishes.
              Nothing leaves your computer during the pre-scan—you can review accepted media,
              unsupported files, duplicate filenames, and storage impact before uploading.
            </p>
          </div>

          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => void handleDrop(e)}
            className={cn(
              'rounded-[12px] border border-dashed px-6 py-8 text-center transition-colors',
              isDragging ? 'border-[#593c76] bg-[#eee7f3]' : 'border-[#cdc1d3] bg-[#fbf9f7]'
            )}
          >
            <HardDrive className="mx-auto mb-3 h-7 w-7 text-[#593c76]" aria-hidden="true" />
            <p className="font-serif-studio text-[20px] font-medium text-[#251d31]">
              Select your USB photo folder or drop folders here
            </p>
            <p className="mx-auto mt-1.5 max-w-[56ch] text-[14px] text-[#5f566b]">
              Reads nested subfolders automatically (for example{' '}
              <span className="font-mono-studio text-[#251d31]">E:\Wedding_2022\Reception</span>)
              and filters for <span className="font-mono-studio text-[#251d31]">.jpg</span>,{' '}
              <span className="font-mono-studio text-[#251d31]">.jpeg</span>,{' '}
              <span className="font-mono-studio text-[#251d31]">.png</span>, and{' '}
              <span className="font-mono-studio text-[#251d31]">.mp4</span>.
            </p>

            <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
              <Button
                variant="primary"
                onClick={() => usbFolderInputRef.current?.click()}
                leftIcon={<FolderOpen className="h-4 w-4" aria-hidden="true" />}
              >
                Select USB photo folder
              </Button>
              <Button
                variant="secondary"
                onClick={() => usbFilesInputRef.current?.click()}
                leftIcon={<UploadCloud className="h-4 w-4" aria-hidden="true" />}
              >
                Select individual files
              </Button>
            </div>

            <input
              ref={usbFolderInputRef}
              type="file"
              multiple
              onChange={handlePickerChange}
              className="sr-only"
              aria-label="Select USB photo folder"
            />
            <input
              ref={usbFilesInputRef}
              type="file"
              multiple
              accept=".jpg,.jpeg,.png,.mp4,image/jpeg,image/png,video/mp4"
              onChange={handlePickerChange}
              className="sr-only"
              aria-label="Select individual archive files"
            />
          </div>

          {/* Local Pre-Scan Summary */}
          {scanResult && (
            <div className="space-y-4 border-t border-[#e5dde8] pt-5">
              <div className="grid grid-cols-2 divide-y divide-[#e5dde8] border-y border-[#e5dde8] bg-[#fbf9f7] sm:grid-cols-5 sm:divide-x sm:divide-y-0">
                <div className="p-4">
                  <p className="text-[12px] font-medium text-[#5f566b]">Files scanned</p>
                  <p className="font-mono-studio mt-1 text-[20px] font-semibold text-[#251d31]">
                    {scanResult.totalScanned}
                  </p>
                </div>
                <div className="border-l border-[#e5dde8] p-4 sm:border-l-0">
                  <p className="text-[12px] font-medium text-[#5f566b]">Accepted media</p>
                  <p className="font-mono-studio mt-1 text-[20px] font-semibold text-[#2d4a37]">
                    {scanResult.accepted.length}
                  </p>
                </div>
                <div className="p-4">
                  <p className="text-[12px] font-medium text-[#5f566b]">Unsupported</p>
                  <p className="font-mono-studio mt-1 text-[20px] font-semibold text-[#6e4814]">
                    {scanResult.unsupported.length}
                  </p>
                </div>
                <div className="border-l border-[#e5dde8] p-4 sm:border-l-0">
                  <p className="text-[12px] font-medium text-[#5f566b]">Total media size</p>
                  <p className="font-mono-studio mt-1 text-[20px] font-semibold text-[#251d31]">
                    {formatBytes(scanResult.totalAcceptedBytes)}
                  </p>
                </div>
                <div className="col-span-2 p-4 sm:col-span-1">
                  <p className="text-[12px] font-medium text-[#5f566b]">Duplicate filename preview</p>
                  <p className="font-mono-studio mt-1 text-[20px] font-semibold text-[#593c76]">
                    {scanResult.duplicateCandidates.length}
                  </p>
                </div>
              </div>

              {remainingQuotaBytes !== null && (
                <div
                  className={cn(
                    'flex items-start gap-2.5 border-y px-4 py-3 text-[13px]',
                    exceedsRemainingQuota
                      ? 'border-[#ecc4ca] bg-[#fbecee] text-[#8e2334]'
                      : 'border-[#bfd5c6] bg-[#e7f0ea] text-[#2d4a37]'
                  )}
                >
                  {exceedsRemainingQuota ? (
                    <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  ) : (
                    <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
                  )}
                  <p>
                    Estimated storage impact:{' '}
                    <strong className="font-mono-studio">
                      {formatBytes(scanResult.totalAcceptedBytes)}
                    </strong>{' '}
                    · Remaining workspace quota:{' '}
                    <strong className="font-mono-studio">{formatBytes(remainingQuotaBytes)}</strong>
                    {exceedsRemainingQuota
                      ? ' — selection exceeds remaining quota; sync older events to Drive or free space before importing.'
                      : ' — fits cleanly inside your available storage quota.'}
                  </p>
                </div>
              )}

              {scanResult.duplicateCandidates.length > 0 && (
                <div className="border-y border-[#e6cf9f] bg-[#f8eedc] px-4 py-3 text-[13px] text-[#6e4814]">
                  <p className="font-semibold">
                    Local duplicate filename/size preview ({scanResult.duplicateCandidates.length}{' '}
                    group{scanResult.duplicateCandidates.length === 1 ? '' : 's'})
                  </p>
                  <p className="mt-1">
                    Exact SHA-256 duplicates are skipped automatically during upload:{' '}
                    {scanResult.duplicateCandidates
                      .slice(0, 4)
                      .map((d) => `${d.name} (×${d.count})`)
                      .join(', ')}
                    {scanResult.duplicateCandidates.length > 4
                      ? ` +${scanResult.duplicateCandidates.length - 4} more`
                      : ''}
                  </p>
                </div>
              )}

              {scanResult.unsupported.length > 0 && (
                <div className="border-y border-[#e5dde8] bg-[#fbf9f7] px-4 py-3 text-[13px] text-[#5f566b]">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-[#251d31]">
                      {scanResult.unsupported.length} unsupported file
                      {scanResult.unsupported.length === 1 ? '' : 's'} excluded from import
                    </span>
                    <button
                      type="button"
                      onClick={() => setShowUnsupportedList((prev) => !prev)}
                      className="cursor-pointer text-[13px] font-medium text-[#593c76] hover:underline"
                    >
                      {showUnsupportedList ? 'Hide file list' : 'Inspect skipped files'}
                    </button>
                  </div>
                  {showUnsupportedList && (
                    <ul className="mt-2.5 max-h-40 divide-y divide-[#e5dde8] overflow-y-auto border-t border-[#e5dde8]">
                      {scanResult.unsupported.map((item, i) => (
                        <li key={`${item.relativePath}-${i}`} className="flex justify-between gap-3 py-1.5 text-[12px]">
                          <span className="truncate font-mono-studio text-[#251d31]">
                            {item.relativePath}
                          </span>
                          <span className="shrink-0 text-[#5f566b]">{item.reason}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}
            </div>
          )}
        </div>
      </Panel>

      {/* Step 3: Upload & Verify */}
      <Panel
        title="Step 3 · Upload & verify checksums"
        description="Uploads accepted media in resumable 2 MB chunks with automatic SHA-256 verification and deduplication."
      >
        <div className="space-y-5">
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-12 sm:items-end">
            <div className="sm:col-span-6">
              <Field label="Import batch label" htmlFor="archive-batch-label">
                <input
                  id="archive-batch-label"
                  type="text"
                  value={batchLabel}
                  onChange={(e) => setBatchLabel(e.target.value)}
                  className={fieldInputClassName}
                />
              </Field>
            </div>
            <div className="flex flex-wrap items-center gap-2.5 sm:col-span-6 sm:justify-end">
              {!uploading ? (
                isPaused || itemCounts.paused > 0 ? (
                  <Button
                    variant="primary"
                    disabled={!activeArchiveEvent || itemCounts.paused + itemCounts.queued === 0}
                    onClick={() => void runArchiveImport(['paused', 'queued'])}
                    leftIcon={<Play className="h-4 w-4" aria-hidden="true" />}
                  >
                    Resume import
                  </Button>
                ) : (
                  <Button
                    variant="primary"
                    disabled={!activeArchiveEvent || itemCounts.queued === 0}
                    onClick={() => void runArchiveImport(['queued'])}
                    leftIcon={<UploadCloud className="h-4 w-4" aria-hidden="true" />}
                  >
                    Upload {itemCounts.queued} accepted files
                  </Button>
                )
              ) : (
                <Button
                  variant="secondary"
                  onClick={handlePauseImport}
                  leftIcon={<Pause className="h-4 w-4" aria-hidden="true" />}
                >
                  Pause
                </Button>
              )}

              {itemCounts.failed > 0 && !uploading && (
                <Button
                  variant="danger"
                  onClick={() => void runArchiveImport(['failed'])}
                  leftIcon={<RotateCcw className="h-4 w-4" aria-hidden="true" />}
                >
                  Retry failed ({itemCounts.failed})
                </Button>
              )}
            </div>
          </div>

          {uploadItems.length > 0 && (
            <>
              <div className="flex flex-wrap items-center gap-4 text-[13px] text-[#5f566b]">
                <span>
                  Queued: <strong className="font-mono-studio text-[#251d31]">{itemCounts.queued}</strong>
                </span>
                <span>
                  Uploading: <strong className="font-mono-studio text-[#593c76]">{itemCounts.active}</strong>
                </span>
                <span>
                  Uploaded: <strong className="font-mono-studio text-[#2d4a37]">{itemCounts.uploaded}</strong>
                </span>
                <span>
                  Duplicates skipped:{' '}
                  <strong className="font-mono-studio text-[#6e4814]">{itemCounts.duplicate}</strong>
                </span>
                <span>
                  Failed: <strong className="font-mono-studio text-[#8e2334]">{itemCounts.failed}</strong>
                </span>
              </div>

              <ul className="max-h-72 divide-y divide-[#e5dde8] overflow-y-auto border-t border-[#e5dde8]">
                {uploadItems.slice(0, 100).map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-3 py-2.5">
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[13px] font-medium text-[#251d31]">
                          {item.relativePath}
                        </span>
                        <StatusPill
                          status={
                            item.state === 'uploaded'
                              ? 'ready'
                              : item.state === 'duplicate'
                                ? 'pending'
                                : item.state
                          }
                          label={
                            item.state === 'duplicate'
                              ? 'Duplicate skipped'
                              : item.state === 'uploading'
                                ? `${item.progressPct}%`
                                : item.state
                          }
                          live={item.state === 'uploading'}
                        />
                      </div>
                      {item.error && (
                        <p className="mt-0.5 text-[12px] text-[#8e2334]">{item.error}</p>
                      )}
                    </div>
                    <span className="font-mono-studio shrink-0 text-[12px] text-[#5f566b]">
                      {formatBytes(item.file.size)}
                    </span>
                  </li>
                ))}
              </ul>
              {uploadItems.length > 100 && (
                <p className="text-[12px] text-[#5f566b]">
                  Showing first 100 files in preview list ({uploadItems.length} total queued).
                </p>
              )}
            </>
          )}

          {/* Persistent Batch History */}
          {processing && processing.batches.length > 0 && (
            <>
              <Divider />
              <div>
                <h3 className="font-serif-studio text-[18px] font-medium text-[#251d31]">
                  Batch history for {activeArchiveEvent?.title}
                </h3>
                <ul className="mt-3 divide-y divide-[#e5dde8] border-t border-[#e5dde8]">
                  {processing.batches.map((b) => (
                    <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                      <div className="min-w-0">
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="text-[14px] font-medium text-[#251d31]">{b.label}</span>
                          <StatusPill status={b.status} />
                        </div>
                        <p className="mt-0.5 text-[12px] text-[#5f566b]">
                          {b.indexed_files} indexed · {b.duplicate_files} duplicates · {b.failed_files}{' '}
                          failed · {formatBytes(b.total_bytes)}
                        </p>
                      </div>
                      <span className="font-mono-studio text-[12px] text-[#5f566b]">
                        {formatRelativeTime(b.created_at)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            </>
          )}
        </div>
      </Panel>

      {/* Step 4: Live Face Indexing Summary, Import Report & Publish */}
      <Panel
        title="Step 4 · Face indexing, import report & publish"
        description="Verify face indexing totals, export an audit report, and publish the permanent QR gallery."
        action={
          activeArchiveEvent && (
            <Button
              variant="ghost"
              size="sm"
              onClick={() => void loadProcessing(activeArchiveEvent.id)}
              leftIcon={<RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />}
            >
              Refresh counts
            </Button>
          )
        }
      >
        {!activeArchiveEvent ? (
          <p className="text-[14px] text-[#5f566b]">
            Select or create a Past Event in Step 1 to view indexing summary and publish controls.
          </p>
        ) : (
          <div className="space-y-5">
            <div className="grid grid-cols-2 divide-y divide-[#e5dde8] border-y border-[#e5dde8] bg-[#fbf9f7] sm:grid-cols-4 sm:divide-x sm:divide-y-0">
              <div className="p-4">
                <p className="text-[12px] font-medium text-[#5f566b]">Indexed & ready</p>
                <p className="font-mono-studio mt-1 text-[24px] font-semibold text-[#2d4a37]">
                  {processing?.counts.ready ?? activeArchiveEvent.stats.ready_photos + activeArchiveEvent.stats.ready_videos}
                </p>
              </div>
              <div className="border-l border-[#e5dde8] p-4 sm:border-l-0">
                <p className="text-[12px] font-medium text-[#5f566b]">Faces indexed</p>
                <p className="font-mono-studio mt-1 text-[24px] font-semibold text-[#251d31]">
                  {processing?.counts.faces_detected_total ?? activeArchiveEvent.stats.faces_indexed}
                </p>
              </div>
              <div className="p-4">
                <p className="text-[12px] font-medium text-[#5f566b]">Duplicates skipped</p>
                <p className="font-mono-studio mt-1 text-[24px] font-semibold text-[#6e4814]">
                  {processing?.counts.duplicates_skipped ?? 0}
                </p>
              </div>
              <div className="border-l border-[#e5dde8] p-4 sm:border-l-0">
                <p className="text-[12px] font-medium text-[#5f566b]">Failed files</p>
                <p className="font-mono-studio mt-1 text-[24px] font-semibold text-[#8e2334]">
                  {processing?.counts.failed ?? activeArchiveEvent.stats.failed_assets}
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              <div className="flex flex-wrap items-center gap-2.5">
                <Button
                  variant="secondary"
                  loading={loadingReport}
                  onClick={() => void handleDownloadJsonReport()}
                  leftIcon={<Download className="h-4 w-4" aria-hidden="true" />}
                >
                  Download import report (JSON)
                </Button>
                <Button
                  variant="secondary"
                  loading={downloadingCsv}
                  onClick={() => void handleDownloadCsvReport()}
                  leftIcon={<FileSpreadsheet className="h-4 w-4" aria-hidden="true" />}
                >
                  Download report (CSV)
                </Button>
              </div>

              <Button
                variant="gold"
                loading={publishing}
                onClick={() => void handlePublishAndOpenQr()}
                leftIcon={<QrCode className="h-4 w-4" aria-hidden="true" />}
              >
                Publish Archive & Open QR
              </Button>
            </div>

            {reportData && (
              <div className="border-y border-[#e5dde8] bg-[#fbf9f7] p-4 text-[13px]">
                <p className="font-semibold text-[#251d31]">
                  Report summary for {reportData.title}
                </p>
                <p className="mt-1 text-[#5f566b]">
                  {reportData.total_batches} batch(es) · {reportData.accepted_media} accepted media ·{' '}
                  {reportData.duplicates_skipped} duplicates skipped · {reportData.faces_indexed} faces
                  indexed · {formatBytes(reportData.storage_used_bytes)} stored.
                </p>
              </div>
            )}
          </div>
        )}
      </Panel>
    </div>
  );
}
