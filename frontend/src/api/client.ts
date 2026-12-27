import type {
  ApiErrorCode,
  ApiErrorResponse,
  ArchiveFaceSearchResponse,
  AuthMeResponse,
  AuthResponse,
  BackupManifestResponse,
  BackupSyncRequest,
  BackupSyncResponse,
  BannerPaperSize,
  CompleteChunkedUploadRequest,
  CompleteChunkedUploadResponse,
  CreateEventRequest,
  CreateInviteRequest,
  CreateInviteResponse,
  CreateUploadBatchRequest,
  CreateUploadBatchResponse,
  DeleteEventResponse,
  DeleteSearchSessionResponse,
  DemoAuthResponse,
  DemoSessionRequest,
  DirectUploadResponse,
  EventActivityResponse,
  EventDetailResponse,
  EventProcessingStatusResponse,
  GoogleDriveAuthUrlRequest,
  GoogleDriveAuthUrlResponse,
  GoogleDriveCallbackRequest,
  GoogleDriveCallbackResponse,
  GuestDownloadZipRequest,
  GuestEventLandingResponse,
  GuestFaceSearchResponse,
  GuestGalleryResponse,
  HealthResponse,
  ImportReportResponse,
  InitChunkedUploadRequest,
  InitChunkedUploadResponse,
  ListEventsQuery,
  ListEventsResponse,
  ListInvitesResponse,
  LoginRequest,
  PrecisionMode,
  ProcessingStatus,
  RegisterRequest,
  RetryProcessingRequest,
  RetryProcessingResponse,
  RevokeInviteResponse,
  RotateQrResponse,
  StorageOverviewResponse,
  UpdateEventRequest,
  UploadChunkResponse,
  UploadSourceType,
  VerifyGuestPinResponse,
  VerifyPhotographerTokenRequest,
  VerifyPhotographerTokenResponse,
} from '../types/snapsphere';

export const HOST_TOKEN_KEY = 'snapsphere_host_token';
export const PHOTOGRAPHER_TOKEN_KEY = 'snapsphere_photographer_token';
const GUEST_PIN_PREFIX = 'snapsphere_guest_pin_';
const GUEST_SEARCH_PREFIX = 'snapsphere_guest_search_';

const API_BASE = (import.meta.env.VITE_API_BASE_URL as string | undefined)?.replace(/\/+$/, '') ?? '';

export type AuthTokenMode = 'host' | 'photographer' | 'auto' | 'none';

export class SnapSphereApiError extends Error {
  status: number;
  code: ApiErrorCode | string;
  details?: Record<string, unknown>;

  constructor(
    status: number,
    code: ApiErrorCode | string,
    message: string,
    details?: Record<string, unknown>
  ) {
    super(message);
    this.name = 'SnapSphereApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

function safeGetStorage(key: string): string | null {
  try {
    return window.localStorage.getItem(key);
  } catch {
    return null;
  }
}

function safeSetStorage(key: string, value: string): void {
  try {
    window.localStorage.setItem(key, value);
  } catch {
    // Ignore storage quota / privacy mode restrictions
  }
}

function safeRemoveStorage(key: string): void {
  try {
    window.localStorage.removeItem(key);
  } catch {
    // Ignore storage restrictions
  }
}

export const tokenStorage = {
  getHostToken: (): string | null => safeGetStorage(HOST_TOKEN_KEY),
  setHostToken: (token: string): void => safeSetStorage(HOST_TOKEN_KEY, token),
  clearHostToken: (): void => safeRemoveStorage(HOST_TOKEN_KEY),

  getPhotographerToken: (): string | null => safeGetStorage(PHOTOGRAPHER_TOKEN_KEY),
  setPhotographerToken: (token: string): void => safeSetStorage(PHOTOGRAPHER_TOKEN_KEY, token),
  clearPhotographerToken: (): void => safeRemoveStorage(PHOTOGRAPHER_TOKEN_KEY),

  getGuestPinToken: (slug: string): string | null => safeGetStorage(`${GUEST_PIN_PREFIX}${slug}`),
  setGuestPinToken: (slug: string, token: string): void =>
    safeSetStorage(`${GUEST_PIN_PREFIX}${slug}`, token),
  clearGuestPinToken: (slug: string): void => safeRemoveStorage(`${GUEST_PIN_PREFIX}${slug}`),

  getGuestSearchToken: (slug: string): string | null =>
    safeGetStorage(`${GUEST_SEARCH_PREFIX}${slug}`),
  setGuestSearchToken: (slug: string, token: string): void =>
    safeSetStorage(`${GUEST_SEARCH_PREFIX}${slug}`, token),
  clearGuestSearchToken: (slug: string): void => safeRemoveStorage(`${GUEST_SEARCH_PREFIX}${slug}`),

  clearAllAuthTokens: (): void => {
    safeRemoveStorage(HOST_TOKEN_KEY);
    safeRemoveStorage(PHOTOGRAPHER_TOKEN_KEY);
  },
};

export function resolveAuthToken(mode: AuthTokenMode = 'auto'): string | null {
  if (mode === 'none') return null;
  if (mode === 'host') return tokenStorage.getHostToken();
  if (mode === 'photographer') return tokenStorage.getPhotographerToken();
  return tokenStorage.getHostToken() || tokenStorage.getPhotographerToken();
}

function buildUrl(path: string, query?: Record<string, string | number | boolean | undefined | null>): string {
  const base = `${API_BASE}${path}`;
  if (!query) return base;
  const params = new URLSearchParams();
  for (const [key, val] of Object.entries(query)) {
    if (val !== undefined && val !== null && val !== '') {
      params.set(key, String(val));
    }
  }
  const qs = params.toString();
  return qs ? `${base}?${qs}` : base;
}

async function parseErrorResponse(response: Response): Promise<SnapSphereApiError> {
  let payload: unknown = null;
  const contentType = response.headers.get('content-type') || '';
  try {
    if (contentType.includes('application/json')) {
      payload = await response.json();
    } else {
      const text = await response.text();
      if (text) {
        try {
          payload = JSON.parse(text);
        } catch {
          return new SnapSphereApiError(response.status, 'INTERNAL_ERROR', text);
        }
      }
    }
  } catch {
    // Fall through to status message
  }

  if (payload && typeof payload === 'object') {
    const record = payload as Partial<ApiErrorResponse> & { detail?: unknown };
    if (record.error && typeof record.error === 'object') {
      return new SnapSphereApiError(
        response.status,
        record.error.code || 'INTERNAL_ERROR',
        record.error.message || `Request failed (${response.status})`,
        record.error.details
      );
    }
    if (typeof record.detail === 'string') {
      return new SnapSphereApiError(response.status, 'INTERNAL_ERROR', record.detail);
    }
  }

  return new SnapSphereApiError(
    response.status,
    response.status === 401 ? 'UNAUTHORIZED' : 'INTERNAL_ERROR',
    response.statusText || `HTTP ${response.status}`
  );
}

interface RequestOptions {
  method?: string;
  body?: unknown;
  headers?: Record<string, string>;
  authMode?: AuthTokenMode;
  query?: Record<string, string | number | boolean | undefined | null>;
  signal?: AbortSignal;
}

async function requestJson<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, headers = {}, authMode = 'auto', query, signal } = options;
  const finalHeaders: Record<string, string> = { ...headers };

  const token = resolveAuthToken(authMode);
  if (token && !finalHeaders.Authorization) {
    finalHeaders.Authorization = `Bearer ${token}`;
  }

  let fetchBody: BodyInit | undefined;
  if (body instanceof FormData || body instanceof Blob || body instanceof ArrayBuffer) {
    fetchBody = body;
  } else if (body !== undefined) {
    if (!finalHeaders['Content-Type']) {
      finalHeaders['Content-Type'] = 'application/json';
    }
    fetchBody = JSON.stringify(body);
  }

  const response = await fetch(buildUrl(path, query), {
    method,
    headers: finalHeaders,
    body: fetchBody,
    signal,
  });

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return (await response.json()) as T;
}

function parseFilenameFromDisposition(header: string | null, fallback: string): string {
  if (!header) return fallback;
  const utf8Match = header.match(/filename\*=UTF-8''([^;]+)/i);
  if (utf8Match?.[1]) {
    try {
      return decodeURIComponent(utf8Match[1].replace(/["']/g, ''));
    } catch {
      return utf8Match[1].replace(/["']/g, '');
    }
  }
  const simpleMatch = header.match(/filename=([^;]+)/i);
  if (simpleMatch?.[1]) {
    return simpleMatch[1].trim().replace(/^["']|["']$/g, '');
  }
  return fallback;
}

export function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

// ---------------------------------------------------------------------------
// 1. Health & Auth
// ---------------------------------------------------------------------------

export function health(): Promise<HealthResponse> {
  return requestJson<HealthResponse>('/api/health', { authMode: 'none' });
}

export async function demoSession(body: DemoSessionRequest = {}): Promise<DemoAuthResponse> {
  const data = await requestJson<DemoAuthResponse>('/api/auth/demo-session', {
    method: 'POST',
    body,
    authMode: 'none',
  });
  tokenStorage.setHostToken(data.access_token);
  return data;
}

export async function register(body: RegisterRequest): Promise<AuthResponse> {
  const data = await requestJson<AuthResponse>('/api/auth/register', {
    method: 'POST',
    body,
    authMode: 'none',
  });
  tokenStorage.setHostToken(data.access_token);
  return data;
}

export async function login(body: LoginRequest): Promise<AuthResponse> {
  const data = await requestJson<AuthResponse>('/api/auth/login', {
    method: 'POST',
    body,
    authMode: 'none',
  });
  tokenStorage.setHostToken(data.access_token);
  return data;
}

export function getMe(authMode: AuthTokenMode = 'auto'): Promise<AuthMeResponse> {
  return requestJson<AuthMeResponse>('/api/auth/me', { authMode });
}

// ---------------------------------------------------------------------------
// 2. Events
// ---------------------------------------------------------------------------

export function listEvents(
  query?: ListEventsQuery,
  authMode: AuthTokenMode = 'auto'
): Promise<ListEventsResponse> {
  return requestJson<ListEventsResponse>('/api/events', {
    authMode,
    query: query
      ? {
          status: query.status,
          event_state: query.event_state,
          publish_state: query.publish_state,
          limit: query.limit,
          offset: query.offset,
        }
      : undefined,
  });
}

export function createEvent(body: CreateEventRequest): Promise<EventDetailResponse> {
  return requestJson<EventDetailResponse>('/api/events', {
    method: 'POST',
    body,
    authMode: 'host',
  });
}

export function getEvent(
  eventId: string,
  authMode: AuthTokenMode = 'auto'
): Promise<EventDetailResponse> {
  return requestJson<EventDetailResponse>(`/api/events/${encodeURIComponent(eventId)}`, {
    authMode,
  });
}

export function updateEvent(
  eventId: string,
  body: UpdateEventRequest
): Promise<EventDetailResponse> {
  return requestJson<EventDetailResponse>(`/api/events/${encodeURIComponent(eventId)}`, {
    method: 'PATCH',
    body,
    authMode: 'host',
  });
}

export function deleteEvent(eventId: string): Promise<DeleteEventResponse> {
  return requestJson<DeleteEventResponse>(`/api/events/${encodeURIComponent(eventId)}`, {
    method: 'DELETE',
    authMode: 'host',
  });
}

export function publishEvent(eventId: string): Promise<EventDetailResponse> {
  return requestJson<EventDetailResponse>(`/api/events/${encodeURIComponent(eventId)}/publish`, {
    method: 'POST',
    authMode: 'host',
  });
}

export function deactivateEvent(eventId: string): Promise<EventDetailResponse> {
  return requestJson<EventDetailResponse>(
    `/api/events/${encodeURIComponent(eventId)}/deactivate`,
    {
      method: 'POST',
      authMode: 'host',
    }
  );
}

export function getImportReport(
  eventId: string,
  authMode: AuthTokenMode = 'auto'
): Promise<ImportReportResponse> {
  return requestJson<ImportReportResponse>(
    `/api/events/${encodeURIComponent(eventId)}/import-report`,
    {
      authMode,
      query: { format: 'json' },
    }
  );
}

export async function downloadImportReportCsv(
  eventId: string,
  autoDownload = true,
  authMode: AuthTokenMode = 'auto'
): Promise<{ blob: Blob; filename: string }> {
  const token = resolveAuthToken(authMode);
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const response = await fetch(
    buildUrl(`/api/events/${encodeURIComponent(eventId)}/import-report`, { format: 'csv' }),
    { method: 'GET', headers }
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  const blob = await response.blob();
  const filename = parseFilenameFromDisposition(
    response.headers.get('content-disposition'),
    `snapsphere-import-report-${eventId.slice(0, 8)}.csv`
  );
  if (autoDownload) {
    triggerBlobDownload(blob, filename);
  }
  return { blob, filename };
}

export function rotateQr(eventId: string): Promise<RotateQrResponse> {
  return requestJson<RotateQrResponse>(`/api/events/${encodeURIComponent(eventId)}/rotate-qr`, {
    method: 'POST',
    authMode: 'host',
  });
}

export function getEventActivity(
  eventId: string,
  params?: { limit?: number; offset?: number }
): Promise<EventActivityResponse> {
  return requestJson<EventActivityResponse>(
    `/api/events/${encodeURIComponent(eventId)}/activity`,
    {
      authMode: 'host',
      query: params,
    }
  );
}

export async function downloadBannerPdf(
  eventId: string,
  paperSize?: BannerPaperSize,
  autoDownload = true
): Promise<{ blob: Blob; filename: string }> {
  const token = resolveAuthToken('host');
  const headers: Record<string, string> = {};
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const response = await fetch(
    buildUrl(`/api/events/${encodeURIComponent(eventId)}/banner/pdf`, {
      paper_size: paperSize,
    }),
    { method: 'GET', headers }
  );

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  const blob = await response.blob();
  const filename = parseFilenameFromDisposition(
    response.headers.get('content-disposition'),
    `snapsphere-banner-${eventId.slice(0, 8)}.pdf`
  );
  if (autoDownload) {
    triggerBlobDownload(blob, filename);
  }
  return { blob, filename };
}

// ---------------------------------------------------------------------------
// 3. Photographer Invites
// ---------------------------------------------------------------------------

export function createInvite(
  eventId: string,
  body: CreateInviteRequest
): Promise<CreateInviteResponse> {
  return requestJson<CreateInviteResponse>(
    `/api/events/${encodeURIComponent(eventId)}/invites`,
    {
      method: 'POST',
      body,
      authMode: 'host',
    }
  );
}

export function listInvites(eventId: string): Promise<ListInvitesResponse> {
  return requestJson<ListInvitesResponse>(
    `/api/events/${encodeURIComponent(eventId)}/invites`,
    {
      authMode: 'host',
    }
  );
}

export function revokeInvite(eventId: string, inviteId: string): Promise<RevokeInviteResponse> {
  return requestJson<RevokeInviteResponse>(
    `/api/events/${encodeURIComponent(eventId)}/invites/${encodeURIComponent(inviteId)}`,
    {
      method: 'DELETE',
      authMode: 'host',
    }
  );
}

export async function verifyPhotographerToken(
  input: string | VerifyPhotographerTokenRequest
): Promise<VerifyPhotographerTokenResponse> {
  const payload: VerifyPhotographerTokenRequest =
    typeof input === 'string' ? { invite_token: input } : input;
  const data = await requestJson<VerifyPhotographerTokenResponse>('/api/photographer/verify-token', {
    method: 'POST',
    body: payload,
    authMode: 'none',
  });
  tokenStorage.setPhotographerToken(data.access_token);
  return data;
}

// ---------------------------------------------------------------------------
// 4. Uploads & Processing
// ---------------------------------------------------------------------------

export function createUploadBatch(
  eventId: string,
  body: CreateUploadBatchRequest,
  authMode: AuthTokenMode = 'auto'
): Promise<CreateUploadBatchResponse> {
  return requestJson<CreateUploadBatchResponse>(
    `/api/uploads/${encodeURIComponent(eventId)}/batch`,
    {
      method: 'POST',
      body,
      authMode,
    }
  );
}

export function initUpload(
  eventId: string,
  body: InitChunkedUploadRequest,
  authMode: AuthTokenMode = 'auto'
): Promise<InitChunkedUploadResponse> {
  return requestJson<InitChunkedUploadResponse>(
    `/api/uploads/${encodeURIComponent(eventId)}/init`,
    {
      method: 'POST',
      body,
      authMode,
    }
  );
}

export function uploadChunk(
  eventId: string,
  uploadId: string,
  chunkIndex: number,
  chunk: Blob | ArrayBuffer,
  authMode: AuthTokenMode = 'auto'
): Promise<UploadChunkResponse> {
  return requestJson<UploadChunkResponse>(
    `/api/uploads/${encodeURIComponent(eventId)}/chunk/${encodeURIComponent(uploadId)}`,
    {
      method: 'PUT',
      query: { chunk_index: chunkIndex },
      headers: { 'Content-Type': 'application/octet-stream' },
      body: chunk,
      authMode,
    }
  );
}

export function completeUpload(
  eventId: string,
  uploadId: string,
  body: CompleteChunkedUploadRequest = {},
  authMode: AuthTokenMode = 'auto'
): Promise<CompleteChunkedUploadResponse> {
  return requestJson<CompleteChunkedUploadResponse>(
    `/api/uploads/${encodeURIComponent(eventId)}/complete/${encodeURIComponent(uploadId)}`,
    {
      method: 'POST',
      body,
      authMode,
    }
  );
}

export interface DirectUploadParams {
  file: File | Blob;
  filename?: string;
  batch_id?: string;
  label?: string;
  source_type?: UploadSourceType;
  sha256_checksum?: string;
}

export function directUpload(
  eventId: string,
  input: FormData | DirectUploadParams,
  authMode: AuthTokenMode = 'auto'
): Promise<DirectUploadResponse> {
  let form: FormData;
  if (input instanceof FormData) {
    form = input;
  } else {
    form = new FormData();
    if (input.filename) {
      form.append('file', input.file, input.filename);
    } else {
      form.append('file', input.file);
    }
    if (input.batch_id) form.append('batch_id', input.batch_id);
    if (input.label) form.append('label', input.label);
    if (input.source_type) form.append('source_type', input.source_type);
    if (input.sha256_checksum) form.append('sha256_checksum', input.sha256_checksum);
  }

  return requestJson<DirectUploadResponse>(
    `/api/uploads/${encodeURIComponent(eventId)}/direct`,
    {
      method: 'POST',
      body: form,
      authMode,
    }
  );
}

export function getProcessing(
  eventId: string,
  params?: {
    batch_id?: string;
    status?: ProcessingStatus;
    limit?: number;
    offset?: number;
  },
  authMode: AuthTokenMode = 'auto'
): Promise<EventProcessingStatusResponse> {
  return requestJson<EventProcessingStatusResponse>(
    `/api/events/${encodeURIComponent(eventId)}/processing`,
    {
      authMode,
      query: params,
    }
  );
}

export function retryProcessing(
  eventId: string,
  body: RetryProcessingRequest = {},
  authMode: AuthTokenMode = 'auto'
): Promise<RetryProcessingResponse> {
  return requestJson<RetryProcessingResponse>(
    `/api/events/${encodeURIComponent(eventId)}/processing/retry`,
    {
      method: 'POST',
      body,
      authMode,
    }
  );
}

// ---------------------------------------------------------------------------
// 5. Guest Experience (Strictly Event-Scoped & Face-Isolated)
// ---------------------------------------------------------------------------

function buildGuestHeaders(
  slug: string,
  opts?: { pin_token?: string | null; search_token?: string | null }
): Record<string, string> {
  const headers: Record<string, string> = {};
  const pinToken = opts?.pin_token ?? tokenStorage.getGuestPinToken(slug);
  const searchToken = opts?.search_token ?? tokenStorage.getGuestSearchToken(slug);
  if (pinToken) headers['X-Pin-Token'] = pinToken;
  if (searchToken) headers['X-Search-Token'] = searchToken;
  return headers;
}

export function getGuestEvent(
  slug: string,
  pinToken?: string | null
): Promise<GuestEventLandingResponse> {
  const headers = buildGuestHeaders(slug, { pin_token: pinToken, search_token: null });
  return requestJson<GuestEventLandingResponse>(`/api/guest/e/${encodeURIComponent(slug)}`, {
    headers,
    authMode: 'none',
  });
}

export async function verifyGuestPin(slug: string, pin: string): Promise<VerifyGuestPinResponse> {
  const data = await requestJson<VerifyGuestPinResponse>(
    `/api/guest/e/${encodeURIComponent(slug)}/verify-pin`,
    {
      method: 'POST',
      body: { pin },
      authMode: 'none',
    }
  );
  if (data.pin_token) {
    tokenStorage.setGuestPinToken(slug, data.pin_token);
  }
  return data;
}

export interface FaceSearchParams {
  selfie: File | Blob;
  consent_given: boolean;
  precision_mode?: PrecisionMode;
  pin_token?: string | null;
}

export async function faceSearch(
  slug: string,
  input: FormData | FaceSearchParams
): Promise<GuestFaceSearchResponse> {
  let form: FormData;
  let pinToken: string | null | undefined;
  if (input instanceof FormData) {
    form = input;
  } else {
    form = new FormData();
    form.append('selfie', input.selfie, input.selfie instanceof File ? input.selfie.name : 'selfie.jpg');
    form.append('consent_given', input.consent_given ? 'true' : 'false');
    if (input.precision_mode) {
      form.append('precision_mode', input.precision_mode);
    }
    pinToken = input.pin_token;
  }

  const headers = buildGuestHeaders(slug, { pin_token: pinToken, search_token: null });
  const data = await requestJson<GuestFaceSearchResponse>(
    `/api/guest/e/${encodeURIComponent(slug)}/face-search`,
    {
      method: 'POST',
      body: form,
      headers,
      authMode: 'none',
    }
  );
  if (data.search_token) {
    tokenStorage.setGuestSearchToken(slug, data.search_token);
  }
  return data;
}

export async function archiveFaceSearch(
  slug: string,
  input: FormData | (FaceSearchParams & { archive_opt_in: boolean })
): Promise<ArchiveFaceSearchResponse> {
  let form: FormData;
  let pinToken: string | null | undefined;
  if (input instanceof FormData) {
    form = input;
  } else {
    form = new FormData();
    form.append(
      'selfie',
      input.selfie,
      input.selfie instanceof File ? input.selfie.name : 'selfie.jpg'
    );
    form.append('consent_given', input.consent_given ? 'true' : 'false');
    form.append('archive_opt_in', input.archive_opt_in ? 'true' : 'false');
    if (input.precision_mode) {
      form.append('precision_mode', input.precision_mode);
    }
    pinToken = input.pin_token;
  }

  const headers = buildGuestHeaders(slug, { pin_token: pinToken, search_token: null });
  const data = await requestJson<ArchiveFaceSearchResponse>(
    `/api/guest/e/${encodeURIComponent(slug)}/archive-face-search`,
    {
      method: 'POST',
      body: form,
      headers,
      authMode: 'none',
    }
  );
  for (const group of data.groups) {
    if (group.search_token && group.event?.slug) {
      tokenStorage.setGuestSearchToken(group.event.slug, group.search_token);
    }
  }
  return data;
}

export function getGuestGallery(
  slug: string,
  params?: {
    search_token?: string | null;
    pin_token?: string | null;
    media_type?: 'all' | 'photo' | 'video';
    browse?: boolean;
  }
): Promise<GuestGalleryResponse> {
  const effectiveSearchToken =
    params?.browse && !params?.search_token ? null : params?.search_token;
  const headers = buildGuestHeaders(slug, {
    pin_token: params?.pin_token,
    search_token: params?.browse && params?.search_token === undefined ? null : effectiveSearchToken,
  });

  return requestJson<GuestGalleryResponse>(`/api/guest/e/${encodeURIComponent(slug)}/gallery`, {
    headers,
    authMode: 'none',
    query: {
      media_type: params?.media_type,
      browse: params?.browse ? 'true' : undefined,
      search_token: effectiveSearchToken ?? undefined,
    },
  });
}

export function getGuestThumbnailUrl(
  slug: string,
  mediaId: string,
  params?: { search_token?: string | null; pin_token?: string | null }
): string {
  const searchToken =
    params?.search_token !== undefined
      ? params.search_token
      : tokenStorage.getGuestSearchToken(slug);
  const pinToken =
    params?.pin_token !== undefined ? params.pin_token : tokenStorage.getGuestPinToken(slug);
  return buildUrl(
    `/api/guest/e/${encodeURIComponent(slug)}/media/${encodeURIComponent(mediaId)}/thumbnail`,
    {
      search_token: searchToken ?? undefined,
      pin_token: pinToken ?? undefined,
    }
  );
}

export function getGuestDownloadUrl(
  slug: string,
  mediaId: string,
  params?: { search_token?: string | null; pin_token?: string | null }
): string {
  const searchToken =
    params?.search_token !== undefined
      ? params.search_token
      : tokenStorage.getGuestSearchToken(slug);
  const pinToken =
    params?.pin_token !== undefined ? params.pin_token : tokenStorage.getGuestPinToken(slug);
  return buildUrl(
    `/api/guest/e/${encodeURIComponent(slug)}/media/${encodeURIComponent(mediaId)}/download`,
    {
      search_token: searchToken ?? undefined,
      pin_token: pinToken ?? undefined,
    }
  );
}

export async function downloadGuestZip(
  slug: string,
  body: GuestDownloadZipRequest & { pin_token?: string | null } = {},
  autoDownload = true
): Promise<{ blob: Blob; filename: string }> {
  const searchToken =
    body.search_token !== undefined
      ? body.search_token
      : tokenStorage.getGuestSearchToken(slug);
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...buildGuestHeaders(slug, {
      pin_token: body.pin_token,
      search_token: searchToken,
    }),
  };

  const payload: GuestDownloadZipRequest = {
    search_token: searchToken ?? undefined,
    media_ids: body.media_ids,
  };

  const response = await fetch(buildUrl(`/api/guest/e/${encodeURIComponent(slug)}/download-zip`), {
    method: 'POST',
    headers,
    body: JSON.stringify(payload),
  });

  if (!response.ok) {
    throw await parseErrorResponse(response);
  }

  const blob = await response.blob();
  const filename = parseFilenameFromDisposition(
    response.headers.get('content-disposition'),
    `snapsphere-${slug}-photos.zip`
  );
  if (autoDownload) {
    triggerBlobDownload(blob, filename);
  }
  return { blob, filename };
}

export async function deleteSearchSession(
  slug: string,
  searchToken?: string | null,
  pinToken?: string | null
): Promise<DeleteSearchSessionResponse> {
  const effectiveToken = searchToken ?? tokenStorage.getGuestSearchToken(slug);
  if (!effectiveToken) {
    throw new SnapSphereApiError(403, 'INVALID_SEARCH_SESSION', 'No active face search session.');
  }
  const headers = buildGuestHeaders(slug, {
    pin_token: pinToken,
    search_token: effectiveToken,
  });
  const result = await requestJson<DeleteSearchSessionResponse>(
    `/api/guest/e/${encodeURIComponent(slug)}/search-session/${encodeURIComponent(effectiveToken)}`,
    {
      method: 'DELETE',
      headers,
      authMode: 'none',
    }
  );
  tokenStorage.clearGuestSearchToken(slug);
  return result;
}

// ---------------------------------------------------------------------------
// 6. Storage & Backup
// ---------------------------------------------------------------------------

export function getStorageOverview(): Promise<StorageOverviewResponse> {
  return requestJson<StorageOverviewResponse>('/api/storage/overview', { authMode: 'host' });
}

export function getGoogleDriveAuthUrl(
  body: GoogleDriveAuthUrlRequest = {}
): Promise<GoogleDriveAuthUrlResponse> {
  return requestJson<GoogleDriveAuthUrlResponse>('/api/storage/google-drive/auth-url', {
    method: 'POST',
    body,
    authMode: 'host',
  });
}

export function googleDriveCallback(
  body: GoogleDriveCallbackRequest
): Promise<GoogleDriveCallbackResponse> {
  return requestJson<GoogleDriveCallbackResponse>('/api/storage/google-drive/callback', {
    method: 'POST',
    body,
    authMode: 'host',
  });
}

export function syncBackup(
  eventId: string,
  body: BackupSyncRequest = {}
): Promise<BackupSyncResponse> {
  return requestJson<BackupSyncResponse>(
    `/api/events/${encodeURIComponent(eventId)}/backup/sync`,
    {
      method: 'POST',
      body,
      authMode: 'host',
    }
  );
}

export function getBackupManifest(eventId: string): Promise<BackupManifestResponse> {
  return requestJson<BackupManifestResponse>(
    `/api/events/${encodeURIComponent(eventId)}/backup/manifest`,
    { authMode: 'host' }
  );
}

export const api = {
  health,
  demoSession,
  register,
  login,
  getMe,
  listEvents,
  createEvent,
  getEvent,
  updateEvent,
  deleteEvent,
  publishEvent,
  deactivateEvent,
  getImportReport,
  downloadImportReportCsv,
  rotateQr,
  getEventActivity,
  downloadBannerPdf,
  createInvite,
  listInvites,
  revokeInvite,
  verifyPhotographerToken,
  createUploadBatch,
  initUpload,
  uploadChunk,
  completeUpload,
  directUpload,
  getProcessing,
  retryProcessing,
  getGuestEvent,
  verifyGuestPin,
  faceSearch,
  archiveFaceSearch,
  getGuestGallery,
  getGuestThumbnailUrl,
  getGuestDownloadUrl,
  downloadGuestZip,
  deleteSearchSession,
  getStorageOverview,
  getGoogleDriveAuthUrl,
  googleDriveCallback,
  syncBackup,
  getBackupManifest,
};

export default api;
