import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import Uppy, { type UppyFile } from '@uppy/core';
import { getDroppedFiles } from '@uppy/core/utils';
import { useUppyState } from '@uppy/react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  Copy,
  Cpu,
  FolderOpen,
  HardDriveDownload,
  KeyRound,
  Pause,
  Play,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  Sparkles,
  Terminal,
  Trash2,
  UploadCloud,
  UserPlus,
} from 'lucide-react';
import { api, SnapSphereApiError } from '../api/client';
import type {
  AllowedMimeType,
  EventMemberDTO,
  MediaAssetDTO,
} from '../types/snapsphere';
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
  useAuth,
  useToast,
} from '../components/ui';

export const CHUNK_SIZE_BYTES = 2 * 1024 * 1024; // 2 MB chunk size
const MAX_UPLOAD_ATTEMPTS_PER_CHUNK = 3;

const IGNORED_SYSTEM_FILES = new Set([
  '.ds_store',
  'thumbs.db',
  'desktop.ini',
  '.nomedia',
  'indexervolumeGuid'.toLowerCase(),
]);

const IGNORED_SYSTEM_DIRS = new Set([
  '.trashes',
  '.spotlight-v100',
  '.fseventsd',
  '.temporaryitems',
  '__macosx',
  '$recycle.bin',
  'system volume information',
]);

export function resolveAllowedMime(file: File): AllowedMimeType | null {
  const nameLower = file.name.toLowerCase();
  if (nameLower.endsWith('.jpg') || nameLower.endsWith('.jpeg')) return 'image/jpeg';
  if (nameLower.endsWith('.png')) return 'image/png';
  if (nameLower.endsWith('.mp4')) return 'video/mp4';

  const mimeLower = (file.type || '').toLowerCase();
  if (mimeLower === 'image/jpeg' || mimeLower === 'image/jpg') return 'image/jpeg';
  if (mimeLower === 'image/png') return 'image/png';
  if (mimeLower === 'video/mp4') return 'video/mp4';
  return null;
}

export function isSystemJunkFile(name: string, relativePath: string): boolean {
  const lowerName = name.toLowerCase();
  if (!name || lowerName.startsWith('._') || lowerName.startsWith('.')) {
    return true;
  }
  if (IGNORED_SYSTEM_FILES.has(lowerName)) {
    return true;
  }
  const segments = relativePath.replace(/\\/g, '/').split('/').filter(Boolean);
  for (let i = 0; i < segments.length - 1; i += 1) {
    const seg = segments[i].toLowerCase();
    if (seg.startsWith('.') || IGNORED_SYSTEM_DIRS.has(seg)) {
      return true;
    }
  }
  return false;
}

export interface AcceptedMediaCandidate {
  file: File;
  relativePath: string;
  mimeType: AllowedMimeType;
}

export interface UnsupportedFileItem {
  name: string;
  relativePath: string;
  size: number;
  reason: string;
}

export interface DuplicatePreviewItem {
  name: string;
  size: number;
  count: number;
}

export interface LocalMediaScanResult {
  totalScanned: number;
  accepted: AcceptedMediaCandidate[];
  unsupported: UnsupportedFileItem[];
  ignoredSystemCount: number;
  totalAcceptedBytes: number;
  duplicateCandidates: DuplicatePreviewItem[];
  folderHint: string | null;
}

function getFileRelativePath(file: File): string {
  const withRel = file as File & { webkitRelativePath?: string; relativePath?: string };
  const raw = withRel.webkitRelativePath || withRel.relativePath || file.name;
  return raw.replace(/^\/+/, '');
}

export function classifyMediaFiles(files: File[]): LocalMediaScanResult {
  const accepted: AcceptedMediaCandidate[] = [];
  const unsupported: UnsupportedFileItem[] = [];
  let ignoredSystemCount = 0;
  let totalAcceptedBytes = 0;
  const sigCount = new Map<string, { name: string; size: number; count: number }>();
  const topFolders = new Set<string>();

  for (const file of files) {
    const relativePath = getFileRelativePath(file);
    if (isSystemJunkFile(file.name, relativePath)) {
      ignoredSystemCount += 1;
      continue;
    }

    const parts = relativePath.replace(/\\/g, '/').split('/').filter(Boolean);
    if (parts.length > 1) {
      topFolders.add(parts[0]);
    }

    const mime = resolveAllowedMime(file);
    if (!mime) {
      const ext = file.name.includes('.') ? `.${file.name.split('.').pop()?.toLowerCase()}` : 'unknown';
      unsupported.push({
        name: file.name,
        relativePath,
        size: file.size,
        reason: `Unsupported format (${ext}). Allowed: JPG, PNG, MP4.`,
      });
      continue;
    }

    if (file.size <= 0) {
      unsupported.push({
        name: file.name,
        relativePath,
        size: file.size,
        reason: 'Empty file (0 bytes).',
      });
      continue;
    }

    accepted.push({ file, relativePath, mimeType: mime });
    totalAcceptedBytes += file.size;

    const sigKey = `${file.name.toLowerCase()}::${file.size}`;
    const existing = sigCount.get(sigKey);
    if (existing) {
      existing.count += 1;
    } else {
      sigCount.set(sigKey, { name: file.name, size: file.size, count: 1 });
    }
  }

  const duplicateCandidates: DuplicatePreviewItem[] = [];
  for (const entry of sigCount.values()) {
    if (entry.count > 1) {
      duplicateCandidates.push(entry);
    }
  }

  return {
    totalScanned: files.length - ignoredSystemCount,
    accepted,
    unsupported,
    ignoredSystemCount,
    totalAcceptedBytes,
    duplicateCandidates,
    folderHint: Array.from(topFolders)[0] ?? null,
  };
}

export async function computeFileSha256(file: File): Promise<string> {
  const buffer = await file.arrayBuffer();
  const digest = await crypto.subtle.digest('SHA-256', buffer);
  const bytes = new Uint8Array(digest);
  let hex = '';
  for (let i = 0; i < bytes.length; i += 1) {
    hex += bytes[i].toString(16).padStart(2, '0');
  }
  return hex;
}

function isRetryableUploadError(err: unknown): boolean {
  if (err instanceof SnapSphereApiError) {
    return err.status >= 500 || err.status === 429 || err.status === 408;
  }
  return err instanceof TypeError;
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

export interface ChunkUploadCallbacks {
  onProgress?: (uploadedBytes: number, totalBytes: number) => void;
  isPaused?: () => boolean;
}

export async function uploadFileViaChunkPipeline(
  eventId: string,
  batchId: string,
  file: File,
  mimeType: AllowedMimeType,
  callbacks?: ChunkUploadCallbacks
): Promise<{
  status: 'uploaded' | 'duplicate' | 'paused';
  sha256: string;
  media?: MediaAssetDTO;
}> {
  const sha256 = await computeFileSha256(file);
  const totalChunks = Math.max(1, Math.ceil(file.size / CHUNK_SIZE_BYTES));

  const initRes = await api.initUpload(eventId, {
    batch_id: batchId,
    original_filename: file.name,
    mime_type: mimeType,
    file_size_bytes: file.size,
    sha256_checksum: sha256,
    total_chunks: totalChunks,
    chunk_size_bytes: CHUNK_SIZE_BYTES,
  });

  if (initRes.duplicate || !initRes.upload_required || !initRes.upload_id) {
    callbacks?.onProgress?.(file.size, file.size);
    return { status: 'duplicate', sha256, media: initRes.media };
  }

  const receivedSet = new Set<number>(initRes.received_chunks ?? []);
  let bytesSent = 0;
  for (const idx of receivedSet) {
    const start = idx * CHUNK_SIZE_BYTES;
    const end = Math.min(file.size, start + CHUNK_SIZE_BYTES);
    bytesSent += Math.max(0, end - start);
  }
  callbacks?.onProgress?.(bytesSent, file.size);

  for (let chunkIndex = 0; chunkIndex < totalChunks; chunkIndex += 1) {
    if (callbacks?.isPaused?.()) {
      return { status: 'paused', sha256 };
    }
    if (receivedSet.has(chunkIndex)) {
      continue;
    }

    const start = chunkIndex * CHUNK_SIZE_BYTES;
    const end = Math.min(file.size, start + CHUNK_SIZE_BYTES);
    const chunkBlob = file.slice(start, end);

    let lastErr: unknown = null;
    for (let attempt = 0; attempt < MAX_UPLOAD_ATTEMPTS_PER_CHUNK; attempt += 1) {
      if (callbacks?.isPaused?.()) {
        return { status: 'paused', sha256 };
      }
      try {
        await api.uploadChunk(eventId, initRes.upload_id, chunkIndex, chunkBlob);
        lastErr = null;
        break;
      } catch (err) {
        lastErr = err;
        if (!isRetryableUploadError(err) || attempt === MAX_UPLOAD_ATTEMPTS_PER_CHUNK - 1) {
          throw err;
        }
        await sleep(500 * Math.pow(2, attempt));
      }
    }
    if (lastErr) throw lastErr;

    bytesSent += end - start;
    callbacks?.onProgress?.(Math.min(bytesSent, file.size), file.size);
  }

  const completeRes = await api.completeUpload(eventId, initRes.upload_id, {
    sha256_checksum: sha256,
  });

  callbacks?.onProgress?.(file.size, file.size);
  return { status: 'uploaded', sha256, media: completeRes.media };
}

type FileOutcomeState = 'queued' | 'uploading' | 'uploaded' | 'duplicate' | 'paused' | 'failed';

interface UploadUppyMeta extends Record<string, unknown> {
  relativePath: string;
  mimeType: AllowedMimeType;
}

type UploadUppyFile = UppyFile<UploadUppyMeta, Record<string, unknown>>;

export function PhotographerUploadPage() {
  const {
    role,
    isAuthenticated,
    loading,
    authenticating,
    selectedEvent,
    loginAsPhotographer,
    startDemoSession,
    openAuthModal,
    refreshEvents,
  } = useAuth();
  const toast = useToast();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();

  // Photographer token auto-verification from ?token=ss_inv_...
  const [tokenVerifying, setTokenVerifying] = useState(false);
  const [tokenError, setTokenError] = useState<string | null>(null);
  const [manualTokenInput, setManualTokenInput] = useState('');

  // Host invite issuance & list
  const [invites, setInvites] = useState<EventMemberDTO[]>([]);
  const [invitesLoading, setInvitesLoading] = useState(false);
  const [inviteName, setInviteName] = useState('');
  const [inviteEmail, setInviteEmail] = useState('');
  const [inviteHours, setInviteHours] = useState(72);
  const [issuingInvite, setIssuingInvite] = useState(false);
  const [newlyIssuedInvite, setNewlyIssuedInvite] = useState<{
    token: string;
    url: string;
    name: string;
  } | null>(null);
  const [copiedField, setCopiedField] = useState<string | null>(null);
  const [revokingId, setRevokingId] = useState<string | null>(null);

  // Upload queue & Uppy Core
  const [batchLabel, setBatchLabel] = useState('Stage camera 1');
  const [isDragging, setIsDragging] = useState(false);
  const [watcherOs, setWatcherOs] = useState<'windows' | 'unix'>('windows');
  const [outcomes, setOutcomes] = useState<Record<string, FileOutcomeState>>({});
  const [errorMessages, setErrorMessages] = useState<Record<string, string>>({});
  const [checksumPrefixes, setChecksumPrefixes] = useState<Record<string, string>>({});
  const [skippedReport, setSkippedReport] = useState<{
    unsupported: UnsupportedFileItem[];
    ignoredSystemCount: number;
  }>({ unsupported: [], ignoredSystemCount: 0 });
  const [uploadingActive, setUploadingActive] = useState(false);
  const [isPaused, setIsPaused] = useState(false);

  const pausedRef = useRef(false);
  const activeBatchIdRef = useRef<string | null>(null);
  const selectedEventIdRef = useRef<string | null>(null);
  const batchLabelRef = useRef(batchLabel);
  const folderInputRef = useRef<HTMLInputElement | null>(null);
  const filesInputRef = useRef<HTMLInputElement | null>(null);

  selectedEventIdRef.current = selectedEvent?.id ?? null;
  batchLabelRef.current = batchLabel;

  const [uppy] = useState(
    () =>
      new Uppy<UploadUppyMeta, Record<string, unknown>>({
        id: 'snapsphere-photographer-uploader',
        autoProceed: false,
        allowMultipleUploadBatches: true,
        restrictions: {
          allowedFileTypes: ['.jpg', '.jpeg', '.png', '.mp4', 'image/jpeg', 'image/png', 'video/mp4'],
        },
      })
  );

  const uppyFilesMap = useUppyState(uppy, (state) => state.files);
  const uppyFiles = useMemo(
    () => Object.values(uppyFilesMap) as UploadUppyFile[],
    [uppyFilesMap]
  );

  // Auto-verify ?token=ss_inv_... query param
  useEffect(() => {
    const queryToken = searchParams.get('token')?.trim();
    if (!queryToken) return;

    let active = true;
    async function verifyFromUrl() {
      setTokenVerifying(true);
      setTokenError(null);
      try {
        await loginAsPhotographer(queryToken!);
        if (!active) return;
        setSearchParams({}, { replace: true });
      } catch (err) {
        if (!active) return;
        const msg =
          err instanceof SnapSphereApiError
            ? err.message
            : 'Unable to verify photographer invite link.';
        setTokenError(msg);
        toast.error('Invite token rejected', msg);
      } finally {
        if (active) setTokenVerifying(false);
      }
    }
    void verifyFromUrl();
    return () => {
      active = false;
    };
  }, [loginAsPhotographer, searchParams, setSearchParams, toast]);

  // Configure webkitdirectory attribute safely for React/TS
  useEffect(() => {
    if (folderInputRef.current) {
      folderInputRef.current.setAttribute('webkitdirectory', '');
      folderInputRef.current.setAttribute('directory', '');
    }
  }, [isAuthenticated, selectedEvent?.id]);

  // Load invites for hosts
  const loadInvites = useCallback(async () => {
    if (!selectedEvent?.id || role === 'photographer' || !isAuthenticated) {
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
  }, [isAuthenticated, role, selectedEvent?.id]);

  useEffect(() => {
    void loadInvites();
    setNewlyIssuedInvite(null);
  }, [loadInvites]);

  // Register custom chunked uploader on Uppy Core
  useEffect(() => {
    const uploader = async (fileIDs: string[]) => {
      const eventId = selectedEventIdRef.current;
      if (!eventId || fileIDs.length === 0) return;

      setUploadingActive(true);
      pausedRef.current = false;
      setIsPaused(false);

      try {
        const targetFiles = fileIDs
          .map((id) => uppy.getFile(id) as UploadUppyFile | undefined)
          .filter((f): f is UploadUppyFile => Boolean(f && f.data instanceof File));

        let batchId = activeBatchIdRef.current;
        if (!batchId) {
          const totalBytes = targetFiles.reduce((acc, f) => acc + (f.size ?? 0), 0);
          const firstRel = targetFiles[0]?.meta.relativePath || '';
          const folderHint = firstRel.includes('/') ? firstRel.split('/')[0] : null;
          const batchRes = await api.createUploadBatch(eventId, {
            label: batchLabelRef.current.trim() || 'Camera upload batch',
            source_type: 'web_uppy',
            source_path_hint: folderHint,
            total_files: targetFiles.length,
            total_bytes: totalBytes,
          });
          batchId = batchRes.batch.id;
          activeBatchIdRef.current = batchId;
        }

        const queue = [...targetFiles];
        const concurrency = Math.min(2, queue.length);

        const runWorker = async () => {
          while (queue.length > 0) {
            if (pausedRef.current) return;
            const item = queue.shift();
            if (!item || !(item.data instanceof File)) continue;

            setOutcomes((prev) => ({ ...prev, [item.id]: 'uploading' }));
            setErrorMessages((prev) => {
              const copy = { ...prev };
              delete copy[item.id];
              return copy;
            });

            uppy.setFileState(item.id, {
              error: null,
              progress: {
                uploadStarted: Date.now(),
                bytesUploaded: 0,
                bytesTotal: item.size ?? item.data.size,
                percentage: 0,
              },
            });

            try {
              const res = await uploadFileViaChunkPipeline(
                eventId,
                batchId!,
                item.data,
                item.meta.mimeType || 'image/jpeg',
                {
                  isPaused: () => pausedRef.current,
                  onProgress: (uploadedBytes, totalBytes) => {
                    const pct = totalBytes > 0 ? Math.round((uploadedBytes / totalBytes) * 100) : 0;
                    uppy.setFileState(item.id, {
                      progress: {
                        uploadStarted: Date.now(),
                        bytesUploaded: uploadedBytes,
                        bytesTotal: totalBytes,
                        percentage: pct,
                      },
                    });
                  },
                }
              );

              setChecksumPrefixes((prev) => ({ ...prev, [item.id]: res.sha256.slice(0, 12) }));

              if (res.status === 'paused') {
                setOutcomes((prev) => ({ ...prev, [item.id]: 'paused' }));
                uppy.setFileState(item.id, { isPaused: true });
                return;
              }

              if (res.status === 'duplicate') {
                setOutcomes((prev) => ({ ...prev, [item.id]: 'duplicate' }));
              } else {
                setOutcomes((prev) => ({ ...prev, [item.id]: 'uploaded' }));
              }

              uppy.setFileState(item.id, {
                isPaused: false,
                progress: {
                  uploadStarted: Date.now(),
                  bytesUploaded: item.size ?? item.data.size,
                  bytesTotal: item.size ?? item.data.size,
                  percentage: 100,
                  uploadComplete: true,
                  complete: true,
                },
              });
            } catch (err) {
              const msg =
                err instanceof SnapSphereApiError
                  ? err.message
                  : err instanceof Error
                    ? err.message
                    : 'Upload failed.';
              setOutcomes((prev) => ({ ...prev, [item.id]: 'failed' }));
              setErrorMessages((prev) => ({ ...prev, [item.id]: msg }));
              uppy.setFileState(item.id, { error: msg });
            }
          }
        };

        await Promise.all(Array.from({ length: concurrency }, () => runWorker()));
        await refreshEvents();
      } finally {
        setUploadingActive(false);
      }
    };

    uppy.addUploader(uploader);
    return () => {
      uppy.removeUploader(uploader);
    };
  }, [refreshEvents, uppy]);

  const queueFilesIntoUppy = useCallback(
    (incomingFiles: File[]) => {
      if (incomingFiles.length === 0) return;
      const scan = classifyMediaFiles(incomingFiles);
      setSkippedReport({
        unsupported: scan.unsupported,
        ignoredSystemCount: scan.ignoredSystemCount,
      });

      if (scan.accepted.length > 0) {
        activeBatchIdRef.current = null;
        if (scan.folderHint && batchLabel === 'Stage camera 1') {
          setBatchLabel(scan.folderHint);
        }

        const existingKeys = new Set(
          uppy.getFiles().map((f) => `${f.name}::${f.size ?? 0}`)
        );

        const toAdd = scan.accepted.filter((cand) => {
          const key = `${cand.file.name}::${cand.file.size}`;
          return !existingKeys.has(key);
        });

        if (toAdd.length > 0) {
          uppy.addFiles(
            toAdd.map((cand) => ({
              name: cand.file.name,
              type: cand.mimeType,
              data: cand.file,
              source: 'local',
              meta: {
                relativePath: cand.relativePath,
                mimeType: cand.mimeType,
              },
            }))
          );
          setOutcomes((prev) => {
            const next = { ...prev };
            for (const f of uppy.getFiles()) {
              if (!next[f.id]) next[f.id] = 'queued';
            }
            return next;
          });
          toast.success(
            `Added ${toAdd.length} media file${toAdd.length === 1 ? '' : 's'}`,
            `${formatBytes(scan.totalAcceptedBytes)} ready for SHA-256 verification and upload.`
          );
        }
      }

      if (scan.unsupported.length > 0) {
        toast.info(
          `Skipped ${scan.unsupported.length} unsupported file${scan.unsupported.length === 1 ? '' : 's'}`,
          'Only JPG, PNG, and MP4 camera media are accepted.'
        );
      }
    },
    [batchLabel, toast, uppy]
  );

  async function handleDrop(e: React.DragEvent<HTMLDivElement>) {
    e.preventDefault();
    e.stopPropagation();
    setIsDragging(false);

    try {
      const files = await getDroppedFiles(e.dataTransfer);
      queueFilesIntoUppy(files);
    } catch {
      const fallback = Array.from(e.dataTransfer.files || []);
      queueFilesIntoUppy(fallback);
    }
  }

  function handleInputFiles(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    e.target.value = '';
    queueFilesIntoUppy(files);
  }

  async function handleStartUpload() {
    if (!selectedEvent) return;
    if (uppyFiles.length === 0) {
      toast.info('Select photos or a DCIM folder first');
      return;
    }
    pausedRef.current = false;
    setIsPaused(false);
    await uppy.upload();
  }

  function handlePauseUpload() {
    pausedRef.current = true;
    setIsPaused(true);
    uppy.pauseAll();
    toast.info('Upload paused', 'Completed chunks are saved on the server for resuming.');
  }

  async function handleResumeUpload() {
    pausedRef.current = false;
    setIsPaused(false);
    uppy.resumeAll();
    const pendingIds = uppyFiles
      .filter((f) => {
        const st = outcomes[f.id] ?? 'queued';
        return st === 'paused' || st === 'queued';
      })
      .map((f) => f.id);
    if (pendingIds.length > 0) {
      // Reset paused files back to queued so Uppy runs upload
      for (const id of pendingIds) {
        uppy.setFileState(id, { isPaused: false });
      }
      await uppy.upload();
    }
  }

  async function handleRetryFailed() {
    const failedIds = uppyFiles
      .filter((f) => outcomes[f.id] === 'failed')
      .map((f) => f.id);
    if (failedIds.length === 0) return;

    pausedRef.current = false;
    setIsPaused(false);
    for (const id of failedIds) {
      setOutcomes((prev) => ({ ...prev, [id]: 'queued' }));
      setErrorMessages((prev) => {
        const next = { ...prev };
        delete next[id];
        return next;
      });
      uppy.setFileState(id, { error: null });
    }
    await uppy.retryAll();
  }

  function handleClearCompleted() {
    const doneIds = uppyFiles
      .filter((f) => outcomes[f.id] === 'uploaded' || outcomes[f.id] === 'duplicate')
      .map((f) => f.id);
    if (doneIds.length === 0) return;
    uppy.removeFiles(doneIds);
    setOutcomes((prev) => {
      const next = { ...prev };
      for (const id of doneIds) delete next[id];
      return next;
    });
    activeBatchIdRef.current = null;
  }

  async function handleManualTokenSubmit(e: React.FormEvent) {
    e.preventDefault();
    const cleaned = manualTokenInput.trim();
    if (!cleaned) return;
    setTokenError(null);
    setTokenVerifying(true);
    try {
      await loginAsPhotographer(cleaned);
      setManualTokenInput('');
    } catch (err) {
      setTokenError(
        err instanceof SnapSphereApiError ? err.message : 'Invalid or expired invite token.'
      );
    } finally {
      setTokenVerifying(false);
    }
  }

  async function handleCreateInvite(e: React.FormEvent) {
    e.preventDefault();
    if (!selectedEvent) return;
    const cleanName = inviteName.trim();
    if (!cleanName) return;

    setIssuingInvite(true);
    try {
      const res = await api.createInvite(selectedEvent.id, {
        photographer_name: cleanName,
        photographer_email: inviteEmail.trim() || null,
        expires_in_hours: inviteHours,
      });
      setNewlyIssuedInvite({
        token: res.invite_token,
        url: res.invite_url,
        name: cleanName,
      });
      setInviteName('');
      setInviteEmail('');
      await loadInvites();
      toast.success('Photographer invite created', `Copy the token or invite URL for ${cleanName}.`);
    } catch (err) {
      toast.error(
        'Could not create invite',
        err instanceof SnapSphereApiError ? err.message : 'Invite creation failed.'
      );
    } finally {
      setIssuingInvite(false);
    }
  }

  async function handleRevokeInvite(inviteId: string) {
    if (!selectedEvent) return;
    setRevokingId(inviteId);
    try {
      await api.revokeInvite(selectedEvent.id, inviteId);
      await loadInvites();
      toast.success('Invite revoked', 'The photographer token can no longer upload to this event.');
    } catch (err) {
      toast.error(
        'Revoke failed',
        err instanceof SnapSphereApiError ? err.message : 'Unable to revoke invite.'
      );
    } finally {
      setRevokingId(null);
    }
  }

  async function copyText(key: string, value: string, label: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopiedField(key);
      toast.success(`${label} copied`);
      window.setTimeout(() => setCopiedField((prev) => (prev === key ? null : prev)), 2000);
    } catch {
      toast.error('Copy failed', 'Select and copy the text manually.');
    }
  }

  const queueCounts = useMemo(() => {
    let queued = 0;
    let uploading = 0;
    let uploaded = 0;
    let duplicate = 0;
    let failed = 0;
    let paused = 0;

    for (const f of uppyFiles) {
      const st = outcomes[f.id] ?? 'queued';
      if (st === 'queued') queued += 1;
      else if (st === 'uploading') uploading += 1;
      else if (st === 'uploaded') uploaded += 1;
      else if (st === 'duplicate') duplicate += 1;
      else if (st === 'failed') failed += 1;
      else if (st === 'paused') paused += 1;
    }

    return { queued, uploading, uploaded, duplicate, failed, paused };
  }, [outcomes, uppyFiles]);

  const apiOrigin =
    (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '') ||
    (typeof window !== 'undefined' ? window.location.origin : 'http://127.0.0.1:8000');
  const watcherTokenExample = newlyIssuedInvite?.token || 'ss_inv_your_token_here';
  const windowsWatcherCmd = `python snapsphere/watcher/card_watcher.py --api-url ${apiOrigin} --token ${watcherTokenExample} --watch-dir D:\\DCIM`;
  const unixWatcherCmd = `python3 snapsphere/watcher/card_watcher.py --api-url ${apiOrigin} --token ${watcherTokenExample} --watch-dir "/Volumes/EOS_DIGITAL/DCIM"`;

  // Verifying invite token loading view
  if (tokenVerifying) {
    return (
      <div className="space-y-6">
        <PageHeader
          breadcrumbs={[{ label: 'Production', to: '/' }, { label: 'Photographer upload' }]}
          title="Verifying photographer invite..."
          description="Checking your event-scoped upload token with the studio server."
        />
        <Panel>
          <div className="flex items-center gap-3 py-6 text-[15px] text-[#5f566b]">
            <RefreshCw className="h-5 w-5 animate-spin text-[#593c76]" aria-hidden="true" />
            <span>Confirming event access...</span>
          </div>
        </Panel>
      </div>
    );
  }

  // Unauthenticated or token error view
  if (!loading && !isAuthenticated) {
    return (
      <div className="space-y-7">
        <PageHeader
          breadcrumbs={[{ label: 'Production', to: '/' }, { label: 'Photographer upload' }]}
          title="Photographer upload studio"
          description="Enter your event-scoped invite token shared by the host, or sign in as the event host to upload and issue invites."
          actions={
            <>
              <Button variant="secondary" onClick={() => openAuthModal('signin')}>
                Host sign in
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

        <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
          <Panel
            className="lg:col-span-7"
            title="Join with photographer invite token"
            description="Tokens are scoped strictly to a single event and can be revoked anytime by the host."
          >
            <form onSubmit={handleManualTokenSubmit} className="space-y-4">
              <Field
                label="Photographer invite token"
                htmlFor="photographer-token-input"
                hint="Example format: ss_inv_..."
                error={tokenError}
                required
              >
                <input
                  id="photographer-token-input"
                  type="text"
                  value={manualTokenInput}
                  onChange={(e) => setManualTokenInput(e.target.value)}
                  placeholder="ss_inv_..."
                  required
                  className={cn(fieldInputClassName, 'font-mono-studio')}
                />
              </Field>
              <Button
                type="submit"
                variant="primary"
                loading={tokenVerifying || authenticating}
                leftIcon={<KeyRound className="h-4 w-4" aria-hidden="true" />}
              >
                Verify token & open upload workspace
              </Button>
            </form>
          </Panel>

          <Panel
            className="lg:col-span-5"
            title="Automatic SD card watcher"
            description="Uploading from an SD card automatically requires a laptop connected to both the card reader and network."
          >
            <p className="text-[14px] leading-[1.55] text-[#5f566b]">
              Once verified, run <code className="font-mono-studio text-[#251d31]">card_watcher.py</code>{' '}
              against <code className="font-mono-studio text-[#251d31]">D:\DCIM</code> to upload new
              shots as cards swap.
            </p>
          </Panel>
        </div>
      </div>
    );
  }

  if (!selectedEvent) {
    return (
      <div className="space-y-6">
        <PageHeader
          breadcrumbs={[{ label: 'Production', to: '/' }, { label: 'Photographer upload' }]}
          title="Photographer upload"
          description="Select or create an event project before uploading camera files."
        />
        <Panel
          title="No active event selected"
          description="Create an event first so uploaded photos and videos are indexed inside that event's private vault."
          action={
            <Button variant="primary" onClick={() => navigate('/events/new')}>
              Create new event
            </Button>
          }
        >
          <p className="text-[14px] text-[#5f566b]">
            Every upload batch is encrypted in transit, checksummed with SHA-256, and deduplicated per
            event.
          </p>
        </Panel>
      </div>
    );
  }

  const isHost = role !== 'photographer';

  return (
    <div className="space-y-7">
      <PageHeader
        breadcrumbs={[{ label: 'Production', to: '/' }, { label: 'Photographer upload' }]}
        title={`Upload media for ${selectedEvent.title}`}
        description="Original JPG, PNG, and MP4 files are preserved byte-for-byte in 2 MB resumable chunks with automatic SHA-256 deduplication."
        actions={
          <>
            <Button
              variant="secondary"
              onClick={() => navigate('/processing')}
              leftIcon={<Cpu className="h-4 w-4" aria-hidden="true" />}
            >
              View processing ({selectedEvent.stats.processing_assets + selectedEvent.stats.ready_photos + selectedEvent.stats.ready_videos})
            </Button>
            {isHost && (
              <Button
                variant="secondary"
                onClick={() => navigate('/archive/import')}
                leftIcon={<HardDriveDownload className="h-4 w-4" aria-hidden="true" />}
              >
                Pen drive archive import
              </Button>
            )}
          </>
        }
      />

      {/* Active Queue Counts Strip */}
      <Panel noPadding>
        <div className="grid grid-cols-2 divide-y divide-[#e5dde8] sm:grid-cols-5 sm:divide-x sm:divide-y-0">
          <div className="p-4 sm:p-5">
            <p className="text-[12px] font-medium text-[#5f566b]">Queued</p>
            <p className="font-mono-studio mt-1.5 text-[24px] font-semibold leading-none text-[#251d31]">
              {queueCounts.queued + queueCounts.paused}
            </p>
          </div>
          <div className="border-l border-[#e5dde8] p-4 sm:border-l-0 sm:p-5">
            <p className="text-[12px] font-medium text-[#5f566b]">Uploading</p>
            <p className="font-mono-studio mt-1.5 text-[24px] font-semibold leading-none text-[#593c76]">
              {queueCounts.uploading}
            </p>
          </div>
          <div className="p-4 sm:p-5">
            <p className="text-[12px] font-medium text-[#5f566b]">Uploaded</p>
            <p className="font-mono-studio mt-1.5 text-[24px] font-semibold leading-none text-[#2d4a37]">
              {queueCounts.uploaded}
            </p>
          </div>
          <div className="border-l border-[#e5dde8] p-4 sm:border-l-0 sm:p-5">
            <p className="text-[12px] font-medium text-[#5f566b]">Duplicates skipped</p>
            <p className="font-mono-studio mt-1.5 text-[24px] font-semibold leading-none text-[#6e4814]">
              {queueCounts.duplicate}
            </p>
          </div>
          <div className="col-span-2 p-4 sm:col-span-1 sm:p-5">
            <p className="text-[12px] font-medium text-[#5f566b]">Failed</p>
            <p className="font-mono-studio mt-1.5 text-[24px] font-semibold leading-none text-[#8e2334]">
              {queueCounts.failed}
            </p>
          </div>
        </div>
      </Panel>

      <div className="grid grid-cols-1 gap-6 lg:grid-cols-12">
        {/* Left: Uppy Chunked Upload Workspace */}
        <div className="space-y-6 lg:col-span-7">
          <Panel
            title="Select camera files or DCIM folder"
            description="Drag folders or media files below, or pick an entire camera card folder."
          >
            <div className="space-y-5">
              <Field
                label="Batch label"
                htmlFor="upload-batch-label"
                hint="Shown in the processing monitor to group this upload session."
              >
                <input
                  id="upload-batch-label"
                  type="text"
                  value={batchLabel}
                  onChange={(e) => setBatchLabel(e.target.value)}
                  placeholder="Stage camera 1 — evening"
                  className={fieldInputClassName}
                />
              </Field>

              {/* Dropzone */}
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={(e) => void handleDrop(e)}
                className={cn(
                  'rounded-[12px] border border-dashed px-6 py-8 text-center transition-colors',
                  isDragging
                    ? 'border-[#593c76] bg-[#eee7f3]'
                    : 'border-[#cdc1d3] bg-[#fbf9f7]'
                )}
              >
                <UploadCloud className="mx-auto mb-3 h-7 w-7 text-[#593c76]" aria-hidden="true" />
                <p className="font-serif-studio text-[20px] font-medium text-[#251d31]">
                  Drop photos, videos, or a DCIM folder here
                </p>
                <p className="mx-auto mt-1.5 max-w-[52ch] text-[14px] text-[#5f566b]">
                  Accepts original <span className="font-mono-studio text-[#251d31]">.jpg</span>,{' '}
                  <span className="font-mono-studio text-[#251d31]">.jpeg</span>,{' '}
                  <span className="font-mono-studio text-[#251d31]">.png</span>, and{' '}
                  <span className="font-mono-studio text-[#251d31]">.mp4</span>. Checksums are
                  computed locally before any chunk leaves your browser.
                </p>

                <div className="mt-5 flex flex-wrap items-center justify-center gap-3">
                  <Button
                    variant="primary"
                    onClick={() => filesInputRef.current?.click()}
                    leftIcon={<UploadCloud className="h-4 w-4" aria-hidden="true" />}
                  >
                    Select files
                  </Button>
                  <Button
                    variant="secondary"
                    onClick={() => folderInputRef.current?.click()}
                    leftIcon={<FolderOpen className="h-4 w-4" aria-hidden="true" />}
                  >
                    Select camera folder
                  </Button>
                </div>

                <input
                  ref={filesInputRef}
                  type="file"
                  multiple
                  accept=".jpg,.jpeg,.png,.mp4,image/jpeg,image/png,video/mp4"
                  onChange={handleInputFiles}
                  className="sr-only"
                  aria-label="Select camera media files"
                />
                <input
                  ref={folderInputRef}
                  type="file"
                  multiple
                  onChange={handleInputFiles}
                  className="sr-only"
                  aria-label="Select camera folder"
                />
              </div>

              {skippedReport.unsupported.length > 0 && (
                <div className="border-y border-[#e6cf9f] bg-[#f8eedc] px-4 py-3 text-[13px] text-[#6e4814]">
                  <p className="font-semibold">
                    {skippedReport.unsupported.length} unsupported file
                    {skippedReport.unsupported.length === 1 ? '' : 's'} skipped
                    {skippedReport.ignoredSystemCount > 0
                      ? ` (${skippedReport.ignoredSystemCount} OS metadata files ignored)`
                      : ''}
                  </p>
                  <p className="mt-1 truncate">
                    {skippedReport.unsupported
                      .slice(0, 5)
                      .map((item) => item.name)
                      .join(', ')}
                    {skippedReport.unsupported.length > 5
                      ? ` +${skippedReport.unsupported.length - 5} more`
                      : ''}
                  </p>
                </div>
              )}

              {/* Upload Controls */}
              {uppyFiles.length > 0 && (
                <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[#e5dde8] pt-4">
                  <div className="flex flex-wrap items-center gap-2.5">
                    {!uploadingActive ? (
                      isPaused ? (
                        <Button
                          variant="primary"
                          onClick={() => void handleResumeUpload()}
                          leftIcon={<Play className="h-4 w-4" aria-hidden="true" />}
                        >
                          Resume upload
                        </Button>
                      ) : (
                        <Button
                          variant="primary"
                          disabled={queueCounts.queued + queueCounts.paused === 0}
                          onClick={() => void handleStartUpload()}
                          leftIcon={<UploadCloud className="h-4 w-4" aria-hidden="true" />}
                        >
                          Upload {queueCounts.queued + queueCounts.paused} queued
                        </Button>
                      )
                    ) : (
                      <Button
                        variant="secondary"
                        onClick={handlePauseUpload}
                        leftIcon={<Pause className="h-4 w-4" aria-hidden="true" />}
                      >
                        Pause
                      </Button>
                    )}

                    {queueCounts.failed > 0 && (
                      <Button
                        variant="danger"
                        disabled={uploadingActive}
                        onClick={() => void handleRetryFailed()}
                        leftIcon={<RotateCcw className="h-4 w-4" aria-hidden="true" />}
                      >
                        Retry failed ({queueCounts.failed})
                      </Button>
                    )}
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    {(queueCounts.uploaded > 0 || queueCounts.duplicate > 0) && (
                      <Button variant="ghost" size="sm" onClick={handleClearCompleted}>
                        Clear finished
                      </Button>
                    )}
                    <Link
                      to="/processing"
                      className="inline-flex min-h-[36px] items-center rounded-[8px] border border-[#cdc1d3] bg-white px-3 py-1.5 text-[13px] font-medium text-[#251d31] hover:border-[#593c76]"
                    >
                      Open processing monitor
                    </Link>
                  </div>
                </div>
              )}
            </div>
          </Panel>

          {/* Uppy Queue List */}
          {uppyFiles.length > 0 && (
            <Panel
              title="Upload queue"
              description={`${uppyFiles.length} file${uppyFiles.length === 1 ? '' : 's'} tracked in this session.`}
              noPadding
            >
              <ul className="max-h-[420px] divide-y divide-[#e5dde8] overflow-y-auto">
                {uppyFiles.map((file) => {
                  const st = outcomes[file.id] ?? 'queued';
                  const pct = file.progress?.percentage ?? 0;
                  const errText = errorMessages[file.id] || file.error;
                  const hashPrefix = checksumPrefixes[file.id];

                  return (
                    <li key={file.id} className="px-5 py-3.5 sm:px-6">
                      <div className="flex flex-col gap-2 sm:flex-row sm:items-center sm:justify-between">
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-[14px] font-medium text-[#251d31]">
                              {file.name}
                            </span>
                            <StatusPill
                              status={st === 'uploaded' ? 'ready' : st === 'duplicate' ? 'pending' : st}
                              label={
                                st === 'uploaded'
                                  ? 'Uploaded'
                                  : st === 'duplicate'
                                    ? 'Duplicate skipped'
                                    : st === 'uploading'
                                      ? `Uploading ${pct}%`
                                      : st === 'paused'
                                        ? 'Paused'
                                        : st === 'failed'
                                          ? 'Failed'
                                          : 'Queued'
                              }
                              live={st === 'uploading'}
                            />
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-3 text-[12px] text-[#5f566b]">
                            <span className="font-mono-studio">{formatBytes(file.size)}</span>
                            {file.meta.relativePath && file.meta.relativePath !== file.name && (
                              <span className="truncate">{file.meta.relativePath}</span>
                            )}
                            {hashPrefix && (
                              <span className="font-mono-studio">SHA {hashPrefix}...</span>
                            )}
                          </div>
                          {errText && (
                            <p className="mt-1 text-[12px] font-medium text-[#8e2334]">{errText}</p>
                          )}
                        </div>

                        <div className="flex shrink-0 items-center gap-2">
                          <div className="h-1.5 w-24 overflow-hidden rounded-full bg-[#eee7f3]">
                            <div
                              className={cn(
                                'h-full rounded-full transition-[width] duration-200',
                                st === 'failed'
                                  ? 'bg-[#8e2334]'
                                  : st === 'duplicate'
                                    ? 'bg-[#6e4814]'
                                    : st === 'uploaded'
                                      ? 'bg-[#2d4a37]'
                                      : 'bg-[#593c76]'
                              )}
                              style={{ width: `${st === 'duplicate' ? 100 : pct}%` }}
                            />
                          </div>
                          {st !== 'uploading' && (
                            <button
                              type="button"
                              aria-label={`Remove ${file.name} from queue`}
                              onClick={() => uppy.removeFile(file.id)}
                              className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[6px] text-[#5f566b] hover:bg-[#f4eff3] hover:text-[#8e2334]"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          )}
                        </div>
                      </div>
                    </li>
                  );
                })}
              </ul>
            </Panel>
          )}
        </div>

        {/* Right: Host Invites (Host only) + Card-Watcher CLI Card */}
        <div className="space-y-6 lg:col-span-5">
          {isHost && (
            <Panel
              title="Photographer invite links"
              description="Issue revocable upload tokens scoped strictly to this event. Photographers cannot see your other events or delete albums."
            >
              <form onSubmit={handleCreateInvite} className="space-y-3.5">
                <Field label="Photographer name" htmlFor="invite-name" required>
                  <input
                    id="invite-name"
                    type="text"
                    value={inviteName}
                    onChange={(e) => setInviteName(e.target.value)}
                    placeholder="Kiran Rao"
                    required
                    className={fieldInputClassName}
                  />
                </Field>

                <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                  <Field label="Email (optional)" htmlFor="invite-email">
                    <input
                      id="invite-email"
                      type="email"
                      value={inviteEmail}
                      onChange={(e) => setInviteEmail(e.target.value)}
                      placeholder="kiran@studio.example"
                      className={fieldInputClassName}
                    />
                  </Field>
                  <Field label="Valid for" htmlFor="invite-hours">
                    <select
                      id="invite-hours"
                      value={inviteHours}
                      onChange={(e) => setInviteHours(Number(e.target.value))}
                      className={fieldSelectClassName}
                    >
                      <option value={24}>24 hours</option>
                      <option value={72}>72 hours (3 days)</option>
                      <option value={168}>7 days</option>
                    </select>
                  </Field>
                </div>

                <Button
                  type="submit"
                  variant="primary"
                  loading={issuingInvite}
                  leftIcon={<UserPlus className="h-4 w-4" aria-hidden="true" />}
                >
                  Issue upload invite
                </Button>
              </form>

              {newlyIssuedInvite && (
                <div className="mt-5 space-y-3 border-y border-[#bfd5c6] bg-[#e7f0ea] p-4 text-[#251d31]">
                  <div className="flex items-center gap-2 text-[13px] font-semibold text-[#2d4a37]">
                    <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                    <span>Invite ready for {newlyIssuedInvite.name} — copy now (shown once)</span>
                  </div>
                  <div className="space-y-2">
                    <div className="flex items-center gap-2">
                      <code className="font-mono-studio min-w-0 flex-1 truncate rounded bg-white px-2.5 py-1.5 text-[12px] text-[#251d31]">
                        {newlyIssuedInvite.url}
                      </code>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() =>
                          void copyText('invite-url', newlyIssuedInvite.url, 'Invite URL')
                        }
                        leftIcon={
                          copiedField === 'invite-url' ? (
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          )
                        }
                      >
                        URL
                      </Button>
                    </div>
                    <div className="flex items-center gap-2">
                      <code className="font-mono-studio min-w-0 flex-1 truncate rounded bg-white px-2.5 py-1.5 text-[12px] text-[#251d31]">
                        {newlyIssuedInvite.token}
                      </code>
                      <Button
                        variant="secondary"
                        size="sm"
                        onClick={() =>
                          void copyText('invite-token', newlyIssuedInvite.token, 'Invite token')
                        }
                        leftIcon={
                          copiedField === 'invite-token' ? (
                            <Check className="h-3.5 w-3.5" aria-hidden="true" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                          )
                        }
                      >
                        Token
                      </Button>
                    </div>
                  </div>
                </div>
              )}

              <Divider />

              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <h3 className="font-serif-studio text-[18px] font-medium text-[#251d31]">
                    Issued invites ({invites.length})
                  </h3>
                  <Button variant="ghost" size="sm" loading={invitesLoading} onClick={() => void loadInvites()}>
                    Refresh
                  </Button>
                </div>

                {invites.length === 0 ? (
                  <p className="text-[13px] text-[#5f566b]">
                    No photographer invites issued for this event yet.
                  </p>
                ) : (
                  <ul className="divide-y divide-[#e5dde8] border-t border-[#e5dde8]">
                    {invites.map((inv) => (
                      <li key={inv.id} className="flex items-center justify-between gap-3 py-3">
                        <div className="min-w-0">
                          <div className="flex flex-wrap items-center gap-2">
                            <span className="truncate text-[14px] font-medium text-[#251d31]">
                              {inv.photographer_name || 'Photographer'}
                            </span>
                            <StatusPill status={inv.status} />
                          </div>
                          <p className="mt-0.5 text-[12px] text-[#5f566b]">
                            <span className="font-mono-studio">***{inv.invite_token_hint || '----'}</span>
                            {' · '}
                            {inv.last_used_at
                              ? `Used ${formatRelativeTime(inv.last_used_at)}`
                              : inv.expires_at
                                ? `Expires ${formatDate(inv.expires_at)}`
                                : 'Active'}
                          </p>
                        </div>

                        {inv.status !== 'revoked' && inv.status !== 'expired' && (
                          <Button
                            variant="secondary"
                            size="sm"
                            loading={revokingId === inv.id}
                            onClick={() => void handleRevokeInvite(inv.id)}
                          >
                            Revoke
                          </Button>
                        )}
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </Panel>
          )}

          {/* Card-Watcher CLI Setup Card */}
          <section className="rounded-[12px] bg-[#282032] p-6 text-[#fbf9f7]">
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2 text-[16px] font-semibold text-[#fbf9f7]">
                <Terminal className="h-4 w-4 text-[#c7a86a]" aria-hidden="true" />
                <span>Automatic SD card watcher CLI</span>
              </div>
              <span className="rounded-full bg-[#342a41] px-2.5 py-1 font-mono-studio text-[12px] text-[#c7a86a]">
                Python 3 stdlib
              </span>
            </div>

            <p className="mt-2.5 text-[14px] leading-[1.55] text-[#cec4da]">
              Point the zero-dependency card watcher at a mounted card reader or tethered Lightroom
              folder to sync new JPG, PNG, and MP4 files continuously with local SQLite deduplication.
            </p>

            {/* Physical Card Requirement Notice */}
            <div className="mt-4 flex items-start gap-2.5 rounded-[8px] border border-[#4a3c5c] bg-[#342a41] px-3.5 py-3 text-[13px] text-[#fbf9f7]">
              <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#c7a86a]" aria-hidden="true" />
              <p className="leading-[1.5] text-[#cec4da]">
                <strong className="text-[#fbf9f7]">Hardware note:</strong> An unplugged SD card
                cannot upload on its own. Insert the card into a connected laptop/reader with
                network access (or shoot tethered into a local folder).
              </p>
            </div>

            <div className="mt-4 flex items-center gap-2">
              <button
                type="button"
                onClick={() => setWatcherOs('windows')}
                className={cn(
                  'min-h-[34px] cursor-pointer rounded-[6px] border px-3 py-1 text-[13px] font-medium transition-colors',
                  watcherOs === 'windows'
                    ? 'border-[#c7a86a] bg-[#413451] text-[#fbf9f7]'
                    : 'border-[#4a3c5c] bg-[#342a41] text-[#cec4da]'
                )}
              >
                Windows (D:\DCIM)
              </button>
              <button
                type="button"
                onClick={() => setWatcherOs('unix')}
                className={cn(
                  'min-h-[34px] cursor-pointer rounded-[6px] border px-3 py-1 text-[13px] font-medium transition-colors',
                  watcherOs === 'unix'
                    ? 'border-[#c7a86a] bg-[#413451] text-[#fbf9f7]'
                    : 'border-[#4a3c5c] bg-[#342a41] text-[#cec4da]'
                )}
              >
                macOS / Linux
              </button>
            </div>

            <pre className="font-mono-studio mt-3 overflow-x-auto rounded-[8px] border border-[#4a3c5c] bg-[#191423] p-3.5 text-[12px] leading-[1.55] text-[#fbf9f7]">
              {watcherOs === 'windows' ? windowsWatcherCmd : unixWatcherCmd}
            </pre>

            <div className="mt-3 flex items-center justify-between gap-3">
              <span className="text-[12px] text-[#cec4da]">
                2 MB chunks · exponential backoff · resumes partial files
              </span>
              <Button
                variant="gold"
                size="sm"
                onClick={() =>
                  void copyText(
                    'watcher-cmd',
                    watcherOs === 'windows' ? windowsWatcherCmd : unixWatcherCmd,
                    'Watcher command'
                  )
                }
                leftIcon={
                  copiedField === 'watcher-cmd' ? (
                    <Check className="h-3.5 w-3.5" aria-hidden="true" />
                  ) : (
                    <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                  )
                }
              >
                Copy CLI
              </Button>
            </div>
          </section>

          {/* Active Scoped Event Note for Photographers */}
          {!isHost && (
            <div className="flex items-start gap-2.5 rounded-[12px] border border-[#e5dde8] bg-white p-4 text-[13px] text-[#5f566b]">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-[#593c76]" aria-hidden="true" />
              <p className="leading-[1.5]">
                Your session is scoped strictly to{' '}
                <strong className="text-[#251d31]">{selectedEvent.title}</strong>. You can upload
                media and monitor processing, while event settings and deletion stay with the host.
              </p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
