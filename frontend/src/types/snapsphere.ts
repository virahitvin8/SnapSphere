/**
 * SnapSphere Canonical TypeScript Contracts (v1.1.0)
 *
 * Source of truth aligned with:
 * - snapsphere/docs/API_CONTRACT.md
 * - snapsphere/backend/sql/postgres_pgvector.sql
 *
 * Conventions:
 * - All wire/DTO properties use snake_case matching FastAPI & database schemas.
 * - Never embed storage keys, OAuth secrets, pin_hash, or biometric vectors in guest DTOs.
 */

// ----------------------------------------------------------------------------
// 1. Canonical Enums, Constants & Calibration Defaults
// ----------------------------------------------------------------------------

export type UserRole = 'host' | 'photographer' | 'guest' | 'admin';

export type AccountRole = 'host' | 'photographer' | 'admin';

export type EventMemberRole = 'host' | 'photographer';

export type ActorRole = 'host' | 'photographer' | 'guest' | 'admin' | 'system';

export type EventStatus =
  | 'draft'
  | 'qr_ready'
  | 'awaiting_upload'
  | 'uploading'
  | 'processing'
  | 'ready'
  | 'archived'
  | 'expired';

export type EventState = 'upcoming' | 'live' | 'completed' | 'archived';

export type PublishState = 'draft' | 'published' | 'deactivated';

export type GuestTextOrder = 'names_first' | 'event_first' | 'welcome_first' | 'scan_first';

export type NoticeMode = 'auto' | 'manual';

export type GuestNoticeTone = 'info' | 'processing' | 'ready' | 'warning';

export type GuestBackgroundPreset =
  | 'royal_purple_gold'
  | 'ivory_editorial'
  | 'midnight_velvet'
  | 'rose_atelier'
  | 'olive_botanical'
  | 'wisteria_bloom'
  | 'temple_arch'
  | 'modern_frame';

export const PRESET_FUNCTION_TYPES = [
  'Wedding reception',
  'Wedding',
  'Engagement',
  'Haldi',
  'Mehendi',
  'Sangeet',
  'Birthday',
  'Anniversary',
  'Baby shower',
  'Memorial / Remembrance',
  'Corporate event',
  'Conference',
  'Festival',
  'Other',
] as const;

export type PresetFunctionType = (typeof PRESET_FUNCTION_TYPES)[number];

/** Supports any canonical preset or host-supplied custom celebration/event label. */
export type FunctionType = PresetFunctionType | (string & {});

export const BANNER_TEMPLATES = [
  'royal_purple_gold',
  'wisteria',
  'olive',
  'midnight',
  'rose',
  'ivory',
  'modern',
  'temple',
] as const;

export type BannerTemplate = (typeof BANNER_TEMPLATES)[number];

export const DEFAULT_BANNER_TEMPLATE: BannerTemplate = 'royal_purple_gold';

export type BannerFontStyle = 'script' | 'editorial' | 'modern' | 'classic';

export type BannerPaperSize = 'A3' | 'A2' | 'A1' | 'tabletop' | 'portrait_2x3';

export type StorageProvider = 'local' | 'r2' | 'google_drive' | 'supabase';

export type MediaType = 'photo' | 'video';

export type AllowedMimeType = 'image/jpeg' | 'image/png' | 'video/mp4';

export type ProcessingStatus =
  | 'created'
  | 'uploading'
  | 'uploaded'
  | 'verified'
  | 'deduplicated'
  | 'preview_generated'
  | 'face_indexing'
  | 'ready'
  | 'retry_wait'
  | 'failed';

export type PrecisionMode = 'strict' | 'balanced';

export type InviteStatus = 'pending' | 'active' | 'revoked' | 'expired';

export type UploadBatchStatus =
  | 'created'
  | 'uploading'
  | 'processing'
  | 'completed'
  | 'partial_failure'
  | 'failed'
  | 'paused';

export type UploadSourceType = 'web_uppy' | 'folder_watcher' | 'direct_api';

export type DownloadType = 'single_original' | 'zip_bundle';

export type DownloadStatus = 'pending' | 'streaming' | 'completed' | 'expired' | 'failed';

export const CV_MODEL_VERSION = 'yunet_2023mar+sface_2021dec' as const;

export const CV_DEFAULT_THRESHOLDS: Record<PrecisionMode, number> = {
  strict: 0.42,
  balanced: 0.363,
};

export interface BannerPalette {
  background: string;
  primary: string;
  accent: string;
  text?: string;
  border?: string;
}

export const BANNER_DEFAULT_PALETTES: Record<BannerTemplate, BannerPalette> = {
  royal_purple_gold: {
    background: '#241238',
    primary: '#513078',
    accent: '#C8A45D',
    text: '#F8F5EF',
    border: '#C8A45D',
  },
  wisteria: {
    background: '#e5e5ee',
    primary: '#f5e4eb',
    accent: '#3f354e',
    text: '#2e2940',
    border: '#8a7c98',
  },
  olive: {
    background: '#dce2d4',
    primary: '#eef0e8',
    accent: '#3d4a3a',
    text: '#2f3a2d',
    border: '#7d8c77',
  },
  midnight: {
    background: '#393046',
    primary: '#635274',
    accent: '#f1e8d7',
    text: '#f5eee0',
    border: '#c7a86a',
  },
  rose: {
    background: '#f3dce0',
    primary: '#fbede8',
    accent: '#684b58',
    text: '#4c3440',
    border: '#b58d99',
  },
  ivory: {
    background: '#efe7d6',
    primary: '#fbf8f0',
    accent: '#665239',
    text: '#453624',
    border: '#b39b71',
  },
  modern: {
    background: '#e6e2ed',
    primary: '#f7f4f7',
    accent: '#40364f',
    text: '#292234',
    border: '#7f7293',
  },
  temple: {
    background: '#fbf6ee',
    primary: '#5a1f42',
    accent: '#c6933c',
    text: '#3a1530',
    border: '#c6933c',
  },
};

export interface GuestPageConfig {
  background_preset: GuestBackgroundPreset;
  custom_background_url?: string | null;
  text_order: GuestTextOrder;
  welcome_heading: string;
  welcome_body: string;
  cta_label: string;
  notice_enabled: boolean;
  notice_mode: NoticeMode;
  notice_manual_text: string;
}

export const DEFAULT_GUEST_PAGE_CONFIG: GuestPageConfig = {
  background_preset: 'royal_purple_gold',
  custom_background_url: null,
  text_order: 'names_first',
  welcome_heading: 'Find your moments',
  welcome_body: 'Take a quick selfie with explicit consent to see every photo and video you appear in.',
  cta_label: 'Find my photos',
  notice_enabled: true,
  notice_mode: 'auto',
  notice_manual_text: '',
};

// ----------------------------------------------------------------------------
// 2. Canonical Error Contracts
// ----------------------------------------------------------------------------

export type ApiErrorCode =
  | 'VALIDATION_ERROR'
  | 'CONSENT_REQUIRED'
  | 'UNSUPPORTED_MEDIA_TYPE'
  | 'CHECKSUM_MISMATCH'
  | 'UNAUTHORIZED'
  | 'PIN_REQUIRED'
  | 'FORBIDDEN'
  | 'PIN_INVALID'
  | 'EVENT_LINK_DISABLED'
  | 'FACE_SEARCH_DISABLED'
  | 'CROSS_EVENT_ARCHIVE_DISABLED'
  | 'ARCHIVE_OPT_IN_REQUIRED'
  | 'SEARCH_TOKEN_REQUIRED'
  | 'INVALID_SEARCH_SESSION'
  | 'MEDIA_ACCESS_DENIED'
  | 'INVITE_REVOKED_OR_EXPIRED'
  | 'EVENT_NOT_FOUND'
  | 'MEDIA_NOT_FOUND'
  | 'RESOURCE_NOT_FOUND'
  | 'CONFLICT'
  | 'EVENT_EXPIRED'
  | 'PAYLOAD_TOO_LARGE'
  | 'NO_FACE_DETECTED'
  | 'MULTIPLE_FACES_DETECTED'
  | 'LOW_QUALITY_SELFIE'
  | 'RATE_LIMITED'
  | 'STORAGE_PROVIDER_NOT_CONFIGURED'
  | 'INTERNAL_ERROR';

export interface ApiErrorDetail {
  code: ApiErrorCode;
  message: string;
  details?: Record<string, unknown>;
}

export interface ApiErrorResponse {
  error: ApiErrorDetail;
}

// ----------------------------------------------------------------------------
// 3. Domain DTOs
// ----------------------------------------------------------------------------

export interface UserDTO {
  id: string;
  email: string;
  full_name: string;
  role: AccountRole;
  is_demo: boolean;
  google_drive_connected: boolean;
  google_drive_email: string | null;
  storage_quota_bytes: number;
  storage_used_bytes: number;
  created_at: string;
  updated_at?: string;
}

export interface BannerConfig {
  template: BannerTemplate;
  palette: BannerPalette;
  instruction: string;
  tagline: string;
  event_label: string;
  font_style: BannerFontStyle;
  show_short_url: boolean;
  kicker?: string;
  footer_subline?: string;
  border_intensity?: 'soft' | 'medium' | 'bold';
  paper_size?: BannerPaperSize;
  qr_scale?: number;
  qr_offset_x?: number;
  qr_offset_y?: number;
  title_scale?: number;
  custom_lines?: string[];
}

export interface EventStatsDTO {
  total_assets: number;
  ready_photos: number;
  ready_videos: number;
  processing_assets: number;
  failed_assets: number;
  faces_indexed: number;
  search_sessions_count: number;
  downloads_count: number;
  storage_used_bytes: number;
}

export interface EventSummaryDTO {
  id: string;
  owner_user_id: string;
  slug: string;
  title: string;
  function_type: FunctionType;
  custom_function_label: string | null;
  host_name: string;
  event_date: string | null;
  venue: string | null;
  welcome_line: string | null;
  status: EventStatus;
  event_state: EventState;
  publish_state: PublishState;
  cross_event_archive_enabled: boolean;
  banner_config_json: BannerConfig;
  guest_page_config_json: GuestPageConfig;
  public_link_enabled: boolean;
  face_search_enabled: boolean;
  gallery_browse_enabled: boolean;
  strict_face_isolation: boolean;
  pin_required: boolean;
  storage_provider: StorageProvider;
  drive_folder_id: string | null;
  drive_folder_name: string | null;
  retention_days: number;
  expires_at: string | null;
  qr_version: number;
  qr_rotated_at: string | null;
  guest_url: string;
  stats: EventStatsDTO;
  created_at: string;
  updated_at: string;
}

export interface EventDetailDTO extends EventSummaryDTO {
  qr_svg: string;
}

export interface EventMemberDTO {
  id: string;
  event_id: string;
  user_id?: string | null;
  role: EventMemberRole;
  photographer_name: string | null;
  photographer_email: string | null;
  invite_token_hint: string | null;
  status: InviteStatus;
  expires_at: string | null;
  accepted_at: string | null;
  last_used_at: string | null;
  revoked_at: string | null;
  created_at: string;
}

export interface UploadBatchDTO {
  id: string;
  event_id: string;
  uploaded_by_user_id: string | null;
  event_member_id: string | null;
  label: string;
  source_type: UploadSourceType;
  source_path_hint: string | null;
  status: UploadBatchStatus;
  total_files: number;
  uploaded_files: number;
  verified_files: number;
  indexed_files: number;
  duplicate_files: number;
  failed_files: number;
  total_bytes: number;
  created_at: string;
  updated_at: string;
  completed_at: string | null;
}

export interface MediaAssetDTO {
  id: string;
  event_id: string;
  batch_id: string | null;
  media_type: MediaType;
  original_filename: string;
  mime_type: AllowedMimeType | string;
  file_size_bytes: number;
  sha256_checksum: string;
  storage_provider: StorageProvider;
  drive_file_id: string | null;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  captured_at: string | null;
  processing_status: ProcessingStatus;
  processing_error: string | null;
  retry_count: number;
  face_count: number;
  indexed_at: string | null;
  created_at: string;
  updated_at: string;
}

export interface FaceBBox {
  x: number;
  y: number;
  width: number;
  height: number;
  img_width?: number;
  img_height?: number;
  landmarks?: number[][];
}

export interface FaceOccurrenceMetaDTO {
  id: string;
  event_id: string;
  media_id: string;
  face_index: number;
  bbox_json: FaceBBox;
  det_score: number;
  quality_score: number;
  frame_timestamp_ms: number;
  model_version: string;
  created_at: string;
}

export interface SearchScoreEntry {
  max_similarity: number;
  matched_frames_ms: number[];
  face_count: number;
}

export interface SearchSessionSummaryDTO {
  id: string;
  event_id: string;
  precision_mode: PrecisionMode;
  similarity_threshold_used: number;
  match_count: number;
  expires_at: string;
  created_at: string;
}

/** Sanitized media item returned to guests. Never contains storage paths or biometric embeddings. */
export interface GuestMediaItemDTO {
  id: string;
  event_id: string;
  media_type: MediaType;
  original_filename: string;
  mime_type: AllowedMimeType | string;
  file_size_bytes: number;
  width: number | null;
  height: number | null;
  duration_ms: number | null;
  captured_at: string | null;
  similarity_score: number | null;
  matched_frames_ms: number[];
  thumbnail_url: string;
  download_url: string;
}

export interface DownloadRecordDTO {
  id: string;
  event_id: string;
  search_session_id: string | null;
  download_type: DownloadType;
  media_ids_json: string[];
  asset_count: number;
  total_bytes: number;
  status: DownloadStatus;
  expires_at: string | null;
  created_at: string;
}

export interface ActivityLogDTO {
  id: string;
  event_id: string | null;
  actor_user_id: string | null;
  actor_role: ActorRole;
  action: string;
  resource_type: string | null;
  resource_id: string | null;
  metadata_json: Record<string, unknown>;
  created_at: string;
}

// ----------------------------------------------------------------------------
// 4. Endpoint Request & Response Contracts
// ----------------------------------------------------------------------------

// --- 4.1 Health & Auth ---

export interface HealthResponse {
  status: 'ok' | 'degraded';
  service: string;
  database: 'sqlite' | 'postgres';
  cv_model_version: string;
  timestamp: string;
}

export interface RegisterRequest {
  email: string;
  password: string;
  full_name: string;
}

export interface LoginRequest {
  email: string;
  password: string;
}

export interface DemoSessionRequest {
  preset?: 'bhargav-divya';
}

export interface AuthResponse {
  access_token: string;
  token_type: 'bearer';
  expires_in: number;
  user: UserDTO;
}

export interface DemoAuthResponse extends AuthResponse {
  demo_event_id: string;
  demo_event_slug: string;
}

export interface AuthMeResponse {
  user: UserDTO | null;
  role: AccountRole;
  scoped_event_id: string | null;
  member_id: string | null;
}

// --- 4.2 Events ---

export interface ListEventsQuery {
  status?: EventStatus;
  event_state?: EventState;
  publish_state?: PublishState;
  limit?: number;
  offset?: number;
}

export interface ListEventsResponse {
  events: EventSummaryDTO[];
  total: number;
  limit: number;
  offset: number;
}

export interface CreateEventRequest {
  title: string;
  function_type: FunctionType;
  custom_function_label?: string | null;
  host_name: string;
  event_date?: string | null;
  venue?: string | null;
  welcome_line?: string | null;
  event_state?: EventState;
  publish_state?: PublishState;
  cross_event_archive_enabled?: boolean;
  banner_config_json?: Partial<BannerConfig>;
  guest_page_config_json?: Partial<GuestPageConfig>;
  public_link_enabled?: boolean;
  face_search_enabled?: boolean;
  gallery_browse_enabled?: boolean;
  strict_face_isolation?: boolean;
  pin?: string | null;
  storage_provider?: StorageProvider;
  retention_days?: number;
}

export interface UpdateEventRequest {
  title?: string;
  function_type?: FunctionType;
  custom_function_label?: string | null;
  host_name?: string;
  event_date?: string | null;
  venue?: string | null;
  welcome_line?: string | null;
  status?: EventStatus;
  event_state?: EventState;
  publish_state?: PublishState;
  cross_event_archive_enabled?: boolean;
  banner_config_json?: Partial<BannerConfig>;
  guest_page_config_json?: Partial<GuestPageConfig>;
  public_link_enabled?: boolean;
  face_search_enabled?: boolean;
  gallery_browse_enabled?: boolean;
  strict_face_isolation?: boolean;
  /** Provide 4 digits to set/update PIN, or empty string / null to clear PIN. */
  pin?: string | null;
  storage_provider?: StorageProvider;
  drive_folder_id?: string | null;
  retention_days?: number;
}

export interface EventDetailResponse {
  event: EventDetailDTO;
}

export interface DeleteEventResponse {
  deleted: boolean;
  event_id: string;
  purged_media_count: number;
  purged_faces_count: number;
  purged_search_sessions_count: number;
}

export interface RotateQrResponse {
  event_id: string;
  slug: string;
  qr_version: number;
  qr_rotated_at: string;
  guest_url: string;
  qr_svg: string;
}

export interface EventActivityResponse {
  event_id: string;
  activities: ActivityLogDTO[];
  total: number;
}

export interface ImportReportResponse {
  event_id: string;
  title: string;
  event_state: EventState;
  publish_state: PublishState;
  qr_url: string;
  total_batches: number;
  total_files_attempted: number;
  accepted_media: number;
  duplicates_skipped: number;
  failed_files: number;
  faces_indexed: number;
  storage_used_bytes: number;
  batches: UploadBatchDTO[];
}

// --- 4.3 Photographer Invites ---

export interface CreateInviteRequest {
  photographer_name: string;
  photographer_email?: string | null;
  expires_in_hours?: number;
}

export interface CreateInviteResponse {
  invite: EventMemberDTO;
  invite_token: string;
  invite_url: string;
}

export interface ListInvitesResponse {
  invites: EventMemberDTO[];
}

export interface RevokeInviteResponse {
  revoked: boolean;
  invite_id: string;
  status: 'revoked';
  revoked_at: string;
}

export interface VerifyPhotographerTokenRequest {
  invite_token: string;
}

export interface VerifyPhotographerTokenResponse {
  access_token: string;
  token_type: 'bearer';
  expires_in: number;
  role: 'photographer';
  event: EventSummaryDTO;
  member: EventMemberDTO;
}

// --- 4.4 Uploads & Processing ---

export interface CreateUploadBatchRequest {
  label: string;
  source_type?: UploadSourceType;
  source_path_hint?: string | null;
  total_files?: number;
  total_bytes?: number;
}

export interface CreateUploadBatchResponse {
  batch: UploadBatchDTO;
}

export interface InitChunkedUploadRequest {
  batch_id?: string | null;
  original_filename: string;
  mime_type: AllowedMimeType | string;
  file_size_bytes: number;
  sha256_checksum: string;
  total_chunks: number;
  chunk_size_bytes?: number;
}

export interface InitChunkedUploadResponse {
  upload_required: boolean;
  duplicate: boolean;
  resumed: boolean;
  upload_id: string | null;
  media_id: string;
  received_chunks: number[];
  media: MediaAssetDTO;
}

export interface UploadChunkResponse {
  upload_id: string;
  media_id: string;
  chunk_index: number;
  uploaded_chunks: number;
  total_chunks: number;
  bytes_received: number;
}

export interface CompleteChunkedUploadRequest {
  sha256_checksum?: string;
}

export interface CompleteChunkedUploadResponse {
  media: MediaAssetDTO;
}

export interface DirectUploadResponse {
  duplicate: boolean;
  batch_id: string;
  media: MediaAssetDTO;
}

export interface ProcessingCountsDTO {
  total: number;
  created: number;
  uploading: number;
  uploaded: number;
  verified: number;
  deduplicated: number;
  preview_generated: number;
  face_indexing: number;
  ready: number;
  retry_wait: number;
  failed: number;
  duplicates_skipped: number;
  faces_detected_total: number;
}

export interface EventProcessingStatusResponse {
  event_id: string;
  counts: ProcessingCountsDTO;
  batches: UploadBatchDTO[];
  assets: MediaAssetDTO[];
}

export interface RetryProcessingRequest {
  media_ids?: string[];
  batch_id?: string;
}

export interface RetryProcessingResponse {
  event_id: string;
  requeued_count: number;
  requeued_media_ids: string[];
}

// --- 4.5 Guest Experience (Event-Scoped & Face-Isolated) ---

export interface GuestEventInfoDTO {
  id: string;
  slug: string;
  title: string;
  function_type: FunctionType;
  custom_function_label: string | null;
  host_name: string;
  event_date: string | null;
  venue: string | null;
  welcome_line: string | null;
  status: EventStatus;
  event_state: EventState;
  publish_state: PublishState;
  cross_event_archive_enabled: boolean;
  banner_config_json: BannerConfig;
  guest_page_config_json: GuestPageConfig;
  face_search_enabled: boolean;
  gallery_browse_enabled: boolean;
  strict_face_isolation: boolean;
  pin_required: boolean;
  pin_verified: boolean;
}

export interface GuestProcessingSummaryDTO {
  ready_media_count: number;
  pending_media_count: number;
  photos_are_ready: boolean;
}

export interface EffectiveGuestNoticeDTO {
  enabled: boolean;
  text: string | null;
  tone: GuestNoticeTone;
  source: NoticeMode;
}

export interface GuestEventLandingResponse {
  event: GuestEventInfoDTO;
  processing_summary: GuestProcessingSummaryDTO;
  effective_notice: EffectiveGuestNoticeDTO;
}

export interface VerifyGuestPinRequest {
  pin: string;
}

export interface VerifyGuestPinResponse {
  verified: boolean;
  pin_token: string;
  expires_in: number;
}

export interface GuestFaceSearchResponse {
  search_token: string;
  session: SearchSessionSummaryDTO;
  matches: GuestMediaItemDTO[];
  message: string;
}

export interface ArchiveFaceSearchGroupDTO {
  event: GuestEventInfoDTO;
  search_token: string;
  matches: GuestMediaItemDTO[];
}

export interface ArchiveFaceSearchResponse {
  groups: ArchiveFaceSearchGroupDTO[];
  total_matches: number;
  message?: string;
}

export interface GuestGalleryResponse {
  event_id: string;
  mode: 'face_matched' | 'event_browse';
  total: number;
  photos_count: number;
  videos_count: number;
  items: GuestMediaItemDTO[];
}

export interface GuestDownloadZipRequest {
  search_token?: string | null;
  media_ids?: string[];
}

export interface DeleteSearchSessionResponse {
  deleted: boolean;
  event_id: string;
  deleted_at: string;
}

// --- 4.6 Storage & Backup ---

export interface EventStorageBreakdownDTO {
  event_id: string;
  title: string;
  storage_provider: StorageProvider;
  drive_folder_id: string | null;
  media_count: number;
  storage_used_bytes: number;
  last_backup_at: string | null;
}

export interface StorageOverviewResponse {
  storage_used_bytes: number;
  storage_quota_bytes: number;
  usage_percent: number;
  quota_warning: boolean;
  default_provider: StorageProvider;
  supabase_configured?: boolean;
  supabase_bucket?: string;
  google_drive_connected: boolean;
  google_drive_email: string | null;
  events: EventStorageBreakdownDTO[];
}

export interface GoogleDriveAuthUrlRequest {
  redirect_uri?: string;
}

export interface GoogleDriveAuthUrlResponse {
  configured: boolean;
  auth_url: string | null;
  scopes: string[];
  state: string | null;
}

export interface GoogleDriveCallbackRequest {
  code: string;
  state: string;
  redirect_uri?: string;
}

export interface GoogleDriveCallbackResponse {
  connected: boolean;
  google_drive_email: string;
  scopes: string[];
}

export interface BackupSyncRequest {
  target_provider?: 'google_drive' | 'local' | 'supabase';
  drive_folder_name?: string;
}

export interface BackupSyncResponse {
  event_id: string;
  storage_provider: StorageProvider;
  drive_folder_id: string | null;
  drive_folder_name: string | null;
  synced_count: number;
  skipped_count: number;
  failed_count: number;
  synced_at: string;
}

export interface BackupManifestAssetDTO {
  media_id: string;
  original_filename: string;
  media_type: MediaType;
  mime_type: string;
  file_size_bytes: number;
  sha256_checksum: string;
  captured_at: string | null;
  face_count: number;
  storage_provider: StorageProvider;
  drive_file_id: string | null;
}

export interface BackupManifestResponse {
  manifest_version: string;
  exported_at: string;
  event: EventSummaryDTO;
  total_assets: number;
  total_bytes: number;
  assets: BackupManifestAssetDTO[];
}
