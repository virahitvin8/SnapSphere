import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import {
  AlertTriangle,
  CheckCircle2,
  Cloud,
  Database,
  Download,
  ExternalLink,
  FileSpreadsheet,
  FolderSync,
  HardDrive,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Trash2,
} from 'lucide-react';
import { api, SnapSphereApiError, triggerBlobDownload } from '../api/client';
import type { EventStorageBreakdownDTO, StorageOverviewResponse } from '../types/snapsphere';
import {
  Button,
  cn,
  Divider,
  Field,
  fieldInputClassName,
  formatBytes,
  formatDate,
  Modal,
  PageHeader,
  Panel,
  StatusPill,
  useAuth,
  useToast,
} from '../components/ui';

export function StorageBackupPage() {
  const {
    isAuthenticated,
    authenticating,
    selectedEvent,
    startDemoSession,
    openAuthModal,
    removeEventFromList,
    refreshEvents,
    refreshUser,
  } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  const [overview, setOverview] = useState<StorageOverviewResponse | null>(null);
  const [loadingOverview, setLoadingOverview] = useState(false);

  const [providerConfigGuide, setProviderConfigGuide] = useState<{
    provider: 'google_drive' | 'supabase' | 'r2';
    message: string;
    requiredEnv: string[];
  } | null>(null);
  const [connectingDrive, setConnectingDrive] = useState(false);

  const [syncingEventId, setSyncingEventId] = useState<string | null>(null);
  const [syncingSupabaseId, setSyncingSupabaseId] = useState<string | null>(null);
  const [manifestLoadingId, setManifestLoadingId] = useState<string | null>(null);
  const [csvLoadingId, setCsvLoadingId] = useState<string | null>(null);

  const [purgeTarget, setPurgeTarget] = useState<EventStorageBreakdownDTO | null>(null);
  const [purgeConfirmText, setPurgeConfirmText] = useState('');
  const [purging, setPurging] = useState(false);

  const [retentionModalEvent, setRetentionModalEvent] =
    useState<EventStorageBreakdownDTO | null>(null);
  const [retentionDaysDraft, setRetentionDaysDraft] = useState<number>(30);
  const [savingRetention, setSavingRetention] = useState(false);

  const loadOverview = useCallback(async () => {
    if (!isAuthenticated) return;
    setLoadingOverview(true);
    try {
      const data = await api.getStorageOverview();
      setOverview(data);
    } catch (err) {
      if (err instanceof SnapSphereApiError && err.status !== 401) {
        toast.error('Could not load storage overview', err.message);
      }
    } finally {
      setLoadingOverview(false);
    }
  }, [isAuthenticated, toast]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview]);

  // Handle Google Drive OAuth redirect callback (?code=...&state=...)
  useEffect(() => {
    const code = searchParams.get('code');
    const state = searchParams.get('state');
    if (!code || !state || !isAuthenticated) return;

    let active = true;
    async function completeOAuth() {
      try {
        const res = await api.googleDriveCallback({
          code: code!,
          state: state!,
          redirect_uri: `${window.location.origin}/storage`,
        });
        if (!active) return;
        toast.success('Google Drive connected', `Linked ${res.google_drive_email}`);
        setSearchParams({}, { replace: true });
        await Promise.all([loadOverview(), refreshUser()]);
      } catch (err) {
        if (!active) return;
        const msg =
          err instanceof SnapSphereApiError
            ? err.message
            : 'Google Drive OAuth callback failed.';
        toast.error('Drive connection failed', msg);
        setSearchParams({}, { replace: true });
      }
    }
    void completeOAuth();
    return () => {
      active = false;
    };
  }, [isAuthenticated, loadOverview, refreshUser, searchParams, setSearchParams, toast]);

  async function handleConnectDrive() {
    if (!isAuthenticated) {
      openAuthModal('signin');
      return;
    }
    setConnectingDrive(true);
    setProviderConfigGuide(null);
    try {
      const res = await api.getGoogleDriveAuthUrl({
        redirect_uri: `${window.location.origin}/storage`,
      });
      if (res.configured && res.auth_url) {
        window.location.assign(res.auth_url);
        return;
      }
      setProviderConfigGuide({
        provider: 'google_drive',
        message:
          'Google Drive OAuth credentials are not configured on this server environment yet.',
        requiredEnv: ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'],
      });
    } catch (err) {
      if (err instanceof SnapSphereApiError && err.status === 503) {
        const reqEnv = Array.isArray(err.details?.required_env)
          ? (err.details?.required_env as string[])
          : ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'];
        setProviderConfigGuide({
          provider: 'google_drive',
          message: err.message,
          requiredEnv: reqEnv,
        });
        toast.info('Drive OAuth not configured', 'See setup guidance below.');
      } else {
        const msg = err instanceof SnapSphereApiError ? err.message : 'Unable to start Drive OAuth.';
        toast.error('Drive connection error', msg);
      }
    } finally {
      setConnectingDrive(false);
    }
  }

  async function handleDownloadManifest(eventId: string, eventTitle: string) {
    setManifestLoadingId(eventId);
    try {
      const manifest = await api.getBackupManifest(eventId);
      const safeName = eventTitle
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/(^-|-$)/g, '');
      const blob = new Blob([JSON.stringify(manifest, null, 2)], {
        type: 'application/json',
      });
      triggerBlobDownload(blob, `snapsphere-manifest-${safeName || eventId.slice(0, 8)}.json`);
      toast.success(
        'Backup manifest exported',
        `${manifest.total_assets} assets (${formatBytes(manifest.total_bytes)})`
      );
    } catch (err) {
      const msg = err instanceof SnapSphereApiError ? err.message : 'Manifest export failed.';
      toast.error('Manifest export failed', msg);
    } finally {
      setManifestLoadingId(null);
    }
  }

  async function handleDownloadImportCsv(eventId: string) {
    setCsvLoadingId(eventId);
    try {
      const { filename } = await api.downloadImportReportCsv(eventId, true);
      toast.success('Import report downloaded', filename);
    } catch (err) {
      const msg = err instanceof SnapSphereApiError ? err.message : 'CSV export failed.';
      toast.error('CSV export failed', msg);
    } finally {
      setCsvLoadingId(null);
    }
  }

  async function handleSyncBackup(
    ev: EventStorageBreakdownDTO,
    explicitProvider?: 'google_drive' | 'local' | 'supabase'
  ) {
    const targetProvider =
      explicitProvider ?? (overview?.google_drive_connected ? 'google_drive' : 'local');
    if (targetProvider === 'supabase') {
      setSyncingSupabaseId(ev.event_id);
    } else {
      setSyncingEventId(ev.event_id);
    }
    try {
      const res = await api.syncBackup(ev.event_id, {
        target_provider: targetProvider,
        drive_folder_name: `SnapSphere - ${ev.title}`,
      });
      toast.success(
        'Backup synced',
        `${res.synced_count} files synced (${res.storage_provider})`
      );
      await loadOverview();
      await refreshEvents();
    } catch (err) {
      if (err instanceof SnapSphereApiError && err.status === 503) {
        const provider = String(err.details?.provider || targetProvider);
        const reqEnv = Array.isArray(err.details?.required_env)
          ? (err.details?.required_env as string[])
          : provider === 'supabase'
            ? ['SUPABASE_URL', 'SUPABASE_SECRET_KEY']
            : ['GOOGLE_CLIENT_ID', 'GOOGLE_CLIENT_SECRET'];
        setProviderConfigGuide({
          provider: provider === 'supabase' ? 'supabase' : provider === 'r2' ? 'r2' : 'google_drive',
          message: err.message,
          requiredEnv: reqEnv,
        });
        toast.info(
          provider === 'supabase' ? 'Supabase key needed' : 'Google Drive not configured',
          'See environment configuration guidance below.'
        );
      } else {
        const msg = err instanceof SnapSphereApiError ? err.message : 'Backup sync failed.';
        toast.error('Sync failed', msg);
      }
    } finally {
      setSyncingEventId(null);
      setSyncingSupabaseId(null);
    }
  }

  async function handleSaveRetention() {
    if (!retentionModalEvent) return;
    setSavingRetention(true);
    try {
      await api.updateEvent(retentionModalEvent.event_id, {
        retention_days: retentionDaysDraft,
      });
      toast.success(
        'Retention updated',
        `${retentionModalEvent.title} set to ${retentionDaysDraft} days.`
      );
      setRetentionModalEvent(null);
      await refreshEvents();
      await loadOverview();
    } catch (err) {
      toast.error(
        'Update failed',
        err instanceof SnapSphereApiError ? err.message : 'Could not update retention.'
      );
    } finally {
      setSavingRetention(false);
    }
  }

  async function handleConfirmPurge() {
    if (!purgeTarget) return;
    setPurging(true);
    try {
      const res = await api.deleteEvent(purgeTarget.event_id);
      removeEventFromList(purgeTarget.event_id);
      setPurgeTarget(null);
      setPurgeConfirmText('');
      toast.success(
        'Event purged',
        `Removed ${res.purged_media_count} files, ${res.purged_faces_count} face records, and ${res.purged_search_sessions_count} search sessions.`
      );
      await Promise.all([loadOverview(), refreshUser()]);
    } catch (err) {
      const msg = err instanceof SnapSphereApiError ? err.message : 'Failed to purge event.';
      toast.error('Purge failed', msg);
    } finally {
      setPurging(false);
    }
  }

  if (!isAuthenticated) {
    return (
      <div className="space-y-7">
        <PageHeader
          breadcrumbs={[{ label: 'Account', to: '/' }, { label: 'Storage & backup' }]}
          title="Your memories stay organised."
          description="Projects belong to your registered host account. Connect Google Drive or export verified manifests anytime."
        />
        <Panel
          title="Sign in to manage storage & backups"
          description="Access storage quota meters, Google Drive OAuth, JSON manifests, and event retention controls."
          action={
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
          }
        >
          <p className="text-[14px] text-[#594B69]">
            Originals are stored unchanged in private object storage or your connected Google Drive
            event folder.
          </p>
        </Panel>
      </div>
    );
  }

  const usedBytes = overview?.storage_used_bytes ?? 0;
  const quotaBytes = overview?.storage_quota_bytes ?? 10 * 1024 * 1024 * 1024;
  const usagePct = overview?.usage_percent ?? 0;

  return (
    <div className="space-y-7">
      <PageHeader
        breadcrumbs={[{ label: 'Account', to: '/' }, { label: 'Storage & backup' }]}
        title="Your memories stay organised."
        description="Projects belong to your host account. Originals live in private storage or your connected Google Drive event folder."
        actions={
          <>
            <Button
              variant="secondary"
              loading={loadingOverview}
              onClick={() => void loadOverview()}
              leftIcon={<RefreshCw className="h-4 w-4" aria-hidden="true" />}
            >
              Refresh stats
            </Button>
            {selectedEvent && (
              <Button
                variant="primary"
                loading={manifestLoadingId === selectedEvent.id}
                onClick={() => void handleDownloadManifest(selectedEvent.id, selectedEvent.title)}
                leftIcon={<Download className="h-4 w-4" aria-hidden="true" />}
              >
                Export active manifest
              </Button>
            )}
          </>
        }
      />

      {/* Top Storage Providers & Quota Panel (3 hairline-divided columns) */}
      <Panel noPadding>
        <div className="grid grid-cols-1 divide-y divide-[#E0D6EA] lg:grid-cols-3 lg:divide-x lg:divide-y-0">
          {/* 1. Google Drive OAuth */}
          <div className="flex flex-col justify-between p-6">
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[16px] font-semibold text-[#241238]">
                  <Cloud className="h-4 w-4 text-[#513078]" aria-hidden="true" />
                  <span>Google Drive</span>
                </div>
                <StatusPill
                  status={overview?.google_drive_connected ? 'connected' : 'pending'}
                  label={overview?.google_drive_connected ? 'Connected' : 'OAuth optional'}
                />
              </div>
              <p className="mt-2.5 text-[14px] leading-[1.55] text-[#594B69]">
                {overview?.google_drive_connected
                  ? `Linked to ${overview.google_drive_email}. Each backed-up event writes originals into a visible Drive folder.`
                  : "Connect your Google Drive using the narrow drive.file scope to create visible event folders for originals and archives."}
              </p>
            </div>
            <div className="mt-5">
              <Button
                variant={overview?.google_drive_connected ? 'secondary' : 'primary'}
                size="sm"
                loading={connectingDrive}
                onClick={() => void handleConnectDrive()}
                rightIcon={<ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />}
              >
                {overview?.google_drive_connected ? 'Reconnect Drive' : 'Connect Google Drive'}
              </Button>
            </div>
          </div>

          {/* 2. App Workspace / R2 Object Storage */}
          <div className="flex flex-col justify-between p-6">
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[16px] font-semibold text-[#241238]">
                  <Database className="h-4 w-4 text-[#513078]" aria-hidden="true" />
                  <span>Application storage</span>
                </div>
                <StatusPill
                  status={overview?.supabase_configured ? 'connected' : 'active'}
                  label={
                    overview?.default_provider === 'r2'
                      ? 'Cloudflare R2'
                      : overview?.supabase_configured || overview?.default_provider === 'supabase'
                        ? 'Supabase Cloud'
                        : 'Local private vault'
                  }
                />
              </div>
              <p className="mt-2.5 text-[14px] leading-[1.55] text-[#594B69]">
                Event metadata and 128-d pgvector face descriptors run on PostgreSQL. Originals stay
                private in local disk, Supabase Storage ({overview?.supabase_bucket || 'snapsphere-media'}),
                or R2.
              </p>
            </div>
            <div className="mt-5">
              <div className="flex items-center justify-between text-[13px] text-[#241238]">
                <span>Quota used ({usagePct.toFixed(1)}%)</span>
                <span className="font-mono-studio">
                  {formatBytes(usedBytes)} / {formatBytes(quotaBytes)}
                </span>
              </div>
              <div
                className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[#E9E0F1]"
                role="progressbar"
                aria-valuenow={Math.round(usagePct)}
                aria-valuemin={0}
                aria-valuemax={100}
              >
                <div
                  className={cn(
                    'h-full rounded-full transition-[width] duration-300',
                    overview?.quota_warning ? 'bg-[#8B2032]' : 'bg-[#513078]'
                  )}
                  style={{ width: `${Math.min(100, Math.max(usagePct, usedBytes > 0 ? 2 : 0))}%` }}
                />
              </div>
              {overview?.quota_warning && (
                <p className="mt-2 text-[12px] font-medium text-[#8B2032]">
                  Storage exceeds 80% of free tier allowance. Archive older events or sync to Drive.
                </p>
              )}
            </div>
          </div>

          {/* 3. Device Export & Manifests */}
          <div className="flex flex-col justify-between p-6">
            <div>
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-[16px] font-semibold text-[#241238]">
                  <HardDrive className="h-4 w-4 text-[#513078]" aria-hidden="true" />
                  <span>Manifest & import reports</span>
                </div>
                <StatusPill status="ready" label="Zero lock-in" />
              </div>
              <p className="mt-2.5 text-[14px] leading-[1.55] text-[#594B69]">
                Export a signed JSON manifest containing every media checksum and storage reference,
                or download a CSV batch import audit report.
              </p>
            </div>
            <div className="mt-5 flex flex-wrap gap-2">
              {selectedEvent ? (
                <>
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={manifestLoadingId === selectedEvent.id}
                    onClick={() => void handleDownloadManifest(selectedEvent.id, selectedEvent.title)}
                    leftIcon={<Download className="h-3.5 w-3.5" aria-hidden="true" />}
                  >
                    Manifest JSON
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={csvLoadingId === selectedEvent.id}
                    onClick={() => void handleDownloadImportCsv(selectedEvent.id)}
                    leftIcon={<FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />}
                  >
                    Report CSV
                  </Button>
                </>
              ) : (
                <Button variant="secondary" size="sm" onClick={() => navigate('/events/new')}>
                  Create an event
                </Button>
              )}
            </div>
          </div>
        </div>
      </Panel>

      {/* Cloud Provider 503 Setup Guidance Callout */}
      {providerConfigGuide && (
        <div
          role="region"
          aria-label="Storage provider configuration guide"
          className="rounded-[12px] border border-[#E3C996] bg-[#F7ECDA] p-5 text-[#241238]"
        >
          <div className="flex items-start gap-3">
            <ShieldAlert className="mt-0.5 h-5 w-5 shrink-0 text-[#6C4712]" aria-hidden="true" />
            <div className="min-w-0 flex-1 space-y-2">
              <h2 className="font-serif-studio text-[20px] font-medium text-[#241238]">
                {providerConfigGuide.provider === 'supabase'
                  ? 'Supabase Storage secret key required on server'
                  : 'Google Drive OAuth setup required on server'}
              </h2>
              <p className="text-[14px] leading-[1.55] text-[#6C4712]">
                {providerConfigGuide.message}
              </p>
              <div className="text-[13px] text-[#241238]">
                <p className="font-medium">
                  {providerConfigGuide.provider === 'supabase'
                    ? 'To enable free Supabase Storage cloud sync in backend/.env:'
                    : 'To enable Drive event folders in this environment:'}
                </p>
                <ul className="mt-1.5 list-disc space-y-1 pl-5 text-[#6C4712]">
                  {providerConfigGuide.provider === 'supabase' ? (
                    <>
                      <li>
                        Open Supabase API Keys settings, copy your secret key (`sb_secret_...`), and
                        set `SUPABASE_SECRET_KEY` in `backend/.env`.
                      </li>
                      <li>
                        Required server environment variables:{' '}
                        <code className="font-mono-studio rounded bg-white/75 px-1.5 py-0.5 text-[12px] text-[#241238]">
                          {providerConfigGuide.requiredEnv.join(', ')}
                        </code>
                        .
                      </li>
                      <li>
                        Originals sync into private bucket{' '}
                        <code className="font-mono-studio rounded bg-white/75 px-1.5 py-0.5 text-[12px] text-[#241238]">
                          {overview?.supabase_bucket || 'snapsphere-media'}
                        </code>{' '}
                        (zero public bucket browsing).
                      </li>
                    </>
                  ) : (
                    <>
                      <li>
                        Create OAuth 2.0 Web credentials in Google Cloud Console with authorized
                        redirect URI{' '}
                        <code className="font-mono-studio rounded bg-white/75 px-1.5 py-0.5 text-[12px] text-[#241238]">
                          {window.location.origin}/storage
                        </code>
                        .
                      </li>
                      <li>
                        Set server environment variables:{' '}
                        <code className="font-mono-studio rounded bg-white/75 px-1.5 py-0.5 text-[12px] text-[#241238]">
                          {providerConfigGuide.requiredEnv.join(', ')}
                        </code>
                        .
                      </li>
                      <li>
                        SnapSphere requests only{' '}
                        <code className="font-mono-studio rounded bg-white/75 px-1.5 py-0.5 text-[12px] text-[#241238]">
                          https://www.googleapis.com/auth/drive.file
                        </code>{' '}
                        (visible event folders; never hidden appDataFolder).
                      </li>
                    </>
                  )}
                </ul>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Per-Event Storage, Backup & Retention Controls */}
      <Panel
        title="Per-event storage & retention"
        description="Sync event folders, export manifests or CSV import reports, update retention days, or permanently purge expired projects."
        noPadding
      >
        {!overview || overview.events.length === 0 ? (
          <div className="px-6 py-10 text-center text-[14px] text-[#594B69]">
            No events stored under this account yet.
          </div>
        ) : (
          <div className="divide-y divide-[#E0D6EA]">
            {overview.events.map((ev) => (
              <div
                key={ev.event_id}
                className="flex flex-col gap-4 px-5 py-4 sm:px-6 lg:flex-row lg:items-center lg:justify-between"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2.5">
                    <span className="font-serif-studio text-[19px] font-medium text-[#241238]">
                      {ev.title}
                    </span>
                    <StatusPill
                      status={ev.storage_provider === 'google_drive' ? 'connected' : 'neutral'}
                      label={
                        ev.storage_provider === 'google_drive'
                          ? 'Google Drive'
                          : ev.storage_provider === 'supabase'
                            ? 'Supabase Cloud'
                            : ev.storage_provider === 'r2'
                              ? 'Cloudflare R2'
                              : 'Local storage'
                      }
                    />
                  </div>
                  <p className="text-[13px] text-[#594B69]">
                    <span className="font-mono-studio text-[#241238]">{ev.media_count}</span> assets ·{' '}
                    <span className="font-mono-studio text-[#241238]">
                      {formatBytes(ev.storage_used_bytes)}
                    </span>{' '}
                    · Last backup:{' '}
                    {ev.last_backup_at ? formatDate(ev.last_backup_at) : 'Not synced yet'}
                  </p>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  <Button
                    variant="secondary"
                    size="sm"
                    onClick={() => {
                      setRetentionModalEvent(ev);
                      setRetentionDaysDraft(
                        selectedEvent?.id === ev.event_id ? selectedEvent.retention_days : 30
                      );
                    }}
                  >
                    Retention
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={csvLoadingId === ev.event_id}
                    onClick={() => void handleDownloadImportCsv(ev.event_id)}
                    leftIcon={<FileSpreadsheet className="h-3.5 w-3.5" aria-hidden="true" />}
                  >
                    Report CSV
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={manifestLoadingId === ev.event_id}
                    onClick={() => void handleDownloadManifest(ev.event_id, ev.title)}
                    leftIcon={<Download className="h-3.5 w-3.5" aria-hidden="true" />}
                  >
                    Manifest
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={syncingSupabaseId === ev.event_id}
                    onClick={() => void handleSyncBackup(ev, 'supabase')}
                    leftIcon={<Cloud className="h-3.5 w-3.5" aria-hidden="true" />}
                  >
                    Sync Supabase
                  </Button>
                  <Button
                    variant="secondary"
                    size="sm"
                    loading={syncingEventId === ev.event_id}
                    onClick={() => void handleSyncBackup(ev)}
                    leftIcon={<FolderSync className="h-3.5 w-3.5" aria-hidden="true" />}
                  >
                    Sync
                  </Button>
                  <Button
                    variant="danger"
                    size="sm"
                    onClick={() => {
                      setPurgeTarget(ev);
                      setPurgeConfirmText('');
                    }}
                    leftIcon={<Trash2 className="h-3.5 w-3.5" aria-hidden="true" />}
                  >
                    Purge
                  </Button>
                </div>
              </div>
            ))}
          </div>
        )}
      </Panel>

      {/* Architecture Clarity Footer Note */}
      <Panel title="Storage & privacy separation">
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#274A34]" aria-hidden="true" />
            <div>
              <p className="text-[14px] font-medium text-[#241238]">Email vs Google Drive</p>
              <p className="mt-0.5 text-[13px] text-[#594B69]">
                Your registered email is for authentication only, never a photo bucket. Drive
                backups require explicit OAuth consent and write into visible event folders.
              </p>
            </div>
          </div>
          <div className="flex items-start gap-3">
            <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-[#274A34]" aria-hidden="true" />
            <div>
              <p className="text-[14px] font-medium text-[#241238]">Complete cascade purge</p>
              <p className="mt-0.5 text-[13px] text-[#594B69]">
                Purging an event deletes all original files, thumbnails, 128-d face vectors,
                photographer invites, and guest search tokens together.
              </p>
            </div>
          </div>
        </div>
      </Panel>

      {/* Retention Update Modal */}
      <Modal
        open={Boolean(retentionModalEvent)}
        onClose={() => setRetentionModalEvent(null)}
        title="Update retention policy"
        description={
          retentionModalEvent
            ? `Configure automatic retention window for ${retentionModalEvent.title}.`
            : undefined
        }
        footer={
          <>
            <Button variant="secondary" onClick={() => setRetentionModalEvent(null)}>
              Cancel
            </Button>
            <Button variant="primary" loading={savingRetention} onClick={() => void handleSaveRetention()}>
              Save retention
            </Button>
          </>
        }
      >
        <Field
          label="Retention period (days)"
          htmlFor="retention-days-input"
          hint="Valid range: 1 to 3650 days."
        >
          <input
            id="retention-days-input"
            type="number"
            min={1}
            max={3650}
            value={retentionDaysDraft}
            onChange={(e) =>
              setRetentionDaysDraft(Math.max(1, Math.min(3650, Number(e.target.value) || 30)))
            }
            className={fieldInputClassName}
          />
        </Field>
      </Modal>

      {/* Permanent Purge Confirmation Modal */}
      <Modal
        open={Boolean(purgeTarget)}
        onClose={() => setPurgeTarget(null)}
        title="Permanently purge event & media?"
        description="This action cannot be undone."
        footer={
          <>
            <Button variant="secondary" onClick={() => setPurgeTarget(null)}>
              Cancel
            </Button>
            <Button
              variant="danger"
              loading={purging}
              disabled={!purgeTarget || purgeConfirmText.trim() !== purgeTarget.title}
              onClick={() => void handleConfirmPurge()}
              leftIcon={<AlertTriangle className="h-4 w-4" aria-hidden="true" />}
            >
              Purge event permanently
            </Button>
          </>
        }
      >
        {purgeTarget && (
          <div className="space-y-4">
            <p className="text-[14px] leading-[1.55] text-[#594B69]">
              Deleting <strong className="text-[#241238]">{purgeTarget.title}</strong> permanently
              removes all{' '}
              <strong className="text-[#241238]">{purgeTarget.media_count} media files</strong> (
              {formatBytes(purgeTarget.storage_used_bytes)}), all indexed face embeddings, active
              guest search sessions, and disables its QR link immediately.
            </p>
            <Divider />
            <Field
              label={`Type "${purgeTarget.title}" to confirm purge`}
              htmlFor="purge-confirm-input"
            >
              <input
                id="purge-confirm-input"
                type="text"
                value={purgeConfirmText}
                onChange={(e) => setPurgeConfirmText(e.target.value)}
                placeholder={purgeTarget.title}
                className={fieldInputClassName}
              />
            </Field>
          </div>
        )}
      </Modal>
    </div>
  );
}
