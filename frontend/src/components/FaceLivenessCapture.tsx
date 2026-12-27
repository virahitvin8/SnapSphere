import { useCallback, useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  CheckCircle2,
  FolderOpen,
  RefreshCw,
  ShieldCheck,
  Sparkles,
  Upload,
} from 'lucide-react';
import type { PrecisionMode } from '../types/snapsphere';
import { Button, cn, formatBytes, Switch } from './ui';

export interface FaceCaptureSubmission {
  selfie: Blob;
  consentGiven: boolean;
  precisionMode: PrecisionMode;
  archiveOptIn: boolean;
}

export interface FaceLivenessCaptureProps {
  crossEventArchiveEnabled?: boolean;
  initialPrecisionMode?: PrecisionMode;
  submitting?: boolean;
  errorBanner?: string | null;
  errorCode?: string | null;
  onSubmit: (payload: FaceCaptureSubmission) => Promise<void> | void;
  onClearError?: () => void;
  darkSurface?: boolean;
}

type CameraStatus = 'idle' | 'starting' | 'streaming' | 'captured' | 'error';

export function FaceLivenessCapture({
  crossEventArchiveEnabled = false,
  initialPrecisionMode = 'strict',
  submitting = false,
  errorBanner = null,
  errorCode = null,
  onSubmit,
  onClearError,
  darkSurface = false,
}: FaceLivenessCaptureProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  const [cameraStatus, setCameraStatus] = useState<CameraStatus>('idle');
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [selfieBlob, setSelfieBlob] = useState<Blob | null>(null);
  const [selfieFilename, setSelfieFilename] = useState<string | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);

  const [consentGiven, setConsentGiven] = useState<boolean>(false);
  const [precisionMode, setPrecisionMode] = useState<PrecisionMode>(initialPrecisionMode);
  const [archiveOptIn, setArchiveOptIn] = useState<boolean>(false);
  const [localError, setLocalError] = useState<string | null>(null);

  const stopStream = useCallback(() => {
    if (streamRef.current) {
      for (const track of streamRef.current.getTracks()) {
        track.stop();
      }
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
  }, []);

  useEffect(() => {
    return () => {
      stopStream();
    };
  }, [stopStream]);

  useEffect(() => {
    return () => {
      if (previewUrl) {
        URL.revokeObjectURL(previewUrl);
      }
    };
  }, [previewUrl]);

  useEffect(() => {
    if (cameraStatus === 'streaming' && videoRef.current && streamRef.current) {
      const videoEl = videoRef.current;
      if (videoEl.srcObject !== streamRef.current) {
        videoEl.srcObject = streamRef.current;
      }
      void videoEl.play().catch(() => {
        // Auto-play may resolve once metadata loads
      });
    }
  }, [cameraStatus]);

  const startCamera = useCallback(async () => {
    setLocalError(null);
    setCameraError(null);
    onClearError?.();

    if (typeof navigator === 'undefined' || !navigator.mediaDevices?.getUserMedia) {
      setCameraStatus('error');
      setCameraError(
        'Live camera access is unavailable in this browser or context. Use the photo upload option below.'
      );
      return;
    }

    stopStream();
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    setSelfieBlob(null);
    setSelfieFilename(null);
    setCameraStatus('starting');

    try {
      const stream = await navigator.mediaDevices.getUserMedia({
        video: {
          facingMode: 'user',
          width: { ideal: 960 },
          height: { ideal: 720 },
        },
        audio: false,
      });
      streamRef.current = stream;
      setCameraStatus('streaming');
    } catch (err) {
      stopStream();
      setCameraStatus('error');
      const errName = err instanceof DOMException ? err.name : '';
      if (errName === 'NotAllowedError' || errName === 'PermissionDeniedError') {
        setCameraError(
          'Camera permission was declined. Allow camera access in browser settings or upload a portrait photo below.'
        );
      } else if (errName === 'NotFoundError' || errName === 'DevicesNotFoundError') {
        setCameraError(
          'No front-facing camera was detected on this device. Upload a clear selfie photo below.'
        );
      } else if (errName === 'NotReadableError') {
        setCameraError(
          'Your camera is in use by another app. Close the other app or upload a selfie photo below.'
        );
      } else {
        setCameraError(
          'Unable to start live camera preview. You can upload or take a selfie photo using the fallback below.'
        );
      }
    }
  }, [onClearError, previewUrl, stopStream]);

  const captureSnapshot = useCallback(() => {
    const video = videoRef.current;
    if (!video || !video.videoWidth || !video.videoHeight) {
      setLocalError('Camera frame is still initializing. Wait a moment and tap Capture again.');
      return;
    }
    setLocalError(null);
    onClearError?.();

    const maxDim = 960;
    const scale = Math.min(1, maxDim / Math.max(video.videoWidth, video.videoHeight));
    const width = Math.max(320, Math.round(video.videoWidth * scale));
    const height = Math.max(240, Math.round(video.videoHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      setLocalError('Unable to read camera frame. Try uploading a selfie photo instead.');
      return;
    }

    ctx.drawImage(video, 0, 0, width, height);
    canvas.toBlob(
      (blob) => {
        if (!blob) {
          setLocalError('Failed to capture selfie snapshot. Please try again.');
          return;
        }
        stopStream();
        if (previewUrl) URL.revokeObjectURL(previewUrl);
        const objectUrl = URL.createObjectURL(blob);
        setSelfieBlob(blob);
        setSelfieFilename('camera-selfie.jpg');
        setPreviewUrl(objectUrl);
        setCameraStatus('captured');
      },
      'image/jpeg',
      0.92
    );
  }, [onClearError, previewUrl, stopStream]);

  function handleFileChange(event: React.ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setLocalError(null);
    setCameraError(null);
    onClearError?.();

    if (!file.type.startsWith('image/')) {
      setLocalError('Please choose a JPEG, PNG, or WebP portrait image.');
      return;
    }
    if (file.size > 10 * 1024 * 1024) {
      setLocalError('Selfie photo must be under 10 MB.');
      return;
    }

    stopStream();
    if (previewUrl) URL.revokeObjectURL(previewUrl);
    const objectUrl = URL.createObjectURL(file);
    setSelfieBlob(file);
    setSelfieFilename(file.name);
    setPreviewUrl(objectUrl);
    setCameraStatus('captured');
  }

  function handleRetake() {
    setLocalError(null);
    onClearError?.();
    if (previewUrl) {
      URL.revokeObjectURL(previewUrl);
      setPreviewUrl(null);
    }
    setSelfieBlob(null);
    setSelfieFilename(null);
    setCameraStatus('idle');
  }

  async function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLocalError(null);

    if (!selfieBlob) {
      setLocalError('Capture a live selfie or choose a clear portrait photo first.');
      return;
    }
    if (!consentGiven) {
      setLocalError('Please confirm explicit consent before matching your face.');
      return;
    }

    await onSubmit({
      selfie: selfieBlob,
      consentGiven: true,
      precisionMode,
      archiveOptIn: crossEventArchiveEnabled ? archiveOptIn : false,
    });
  }

  const cardBg = darkSurface
    ? 'border-[#4a3c5c] bg-[#282032] text-[#fbf9f7]'
    : 'border-[#e5dde8] bg-white text-[#251d31]';
  const mutedText = darkSurface ? 'text-[#cec4da]' : 'text-[#5f566b]';
  const subtleSurface = darkSurface
    ? 'border-[#4a3c5c] bg-[#342a41] text-[#fbf9f7]'
    : 'border-[#e5dde8] bg-[#fbf9f7] text-[#251d31]';

  const activeError = localError || errorBanner;

  return (
    <form onSubmit={handleFormSubmit} className={cn('rounded-[16px] border p-5 sm:p-7', cardBg)}>
      {/* Camera / Preview Viewport */}
      <div className="space-y-4">
        <div className="relative overflow-hidden rounded-[12px] border border-[#3f324f] bg-[#191423] aspect-[4/3] w-full">
          {cameraStatus === 'streaming' && (
            <>
              <video
                ref={videoRef}
                autoPlay
                playsInline
                muted
                className="h-full w-full -scale-x-100 object-cover"
              />
              {/* Soft Oval Pose Guide (non-intrusive framing guide) */}
              <svg
                viewBox="0 0 400 300"
                className="pointer-events-none absolute inset-0 h-full w-full"
                aria-hidden="true"
              >
                <defs>
                  <mask id="snapsphere-oval-mask">
                    <rect width="400" height="300" fill="white" />
                    <ellipse cx="200" cy="144" rx="84" ry="108" fill="black" />
                  </mask>
                </defs>
                <rect
                  width="400"
                  height="300"
                  fill="rgba(25, 20, 35, 0.36)"
                  mask="url(#snapsphere-oval-mask)"
                />
                <ellipse
                  cx="200"
                  cy="144"
                  rx="84"
                  ry="108"
                  fill="none"
                  stroke="#C8A45D"
                  strokeWidth="2.5"
                  strokeDasharray="8 6"
                />
              </svg>
            </>
          )}

          {cameraStatus === 'captured' && previewUrl && (
            <img
              src={previewUrl}
              alt="Captured selfie preview"
              className="h-full w-full object-cover"
            />
          )}

          {(cameraStatus === 'idle' || cameraStatus === 'starting' || cameraStatus === 'error') && (
            <div className="flex h-full w-full flex-col items-center justify-center px-6 text-center text-[#fbf9f7]">
              <Camera className="mb-3 h-8 w-8 text-[#C8A45D]" aria-hidden="true" />
              <p className="font-serif-studio text-[20px] font-medium leading-[1.25] text-[#fbf9f7]">
                {cameraStatus === 'starting'
                  ? 'Opening your front camera...'
                  : cameraStatus === 'error'
                    ? 'Camera unavailable'
                    : 'Ready for a quick selfie'}
              </p>
              <p className="mt-2 max-w-[38ch] text-[14px] leading-[1.5] text-[#cec4da]">
                {cameraStatus === 'error' && cameraError
                  ? cameraError
                  : 'Center one face in even lighting, look straight ahead, and blink naturally before tapping Capture.'}
              </p>
            </div>
          )}
        </div>

        {/* Gentle Pose & Lighting Tip */}
        {cameraStatus === 'streaming' && (
          <p className={cn('text-center text-[13px] leading-[1.5]', mutedText)}>
            Look straight into the lens, blink naturally, and avoid heavy backlight or sunglasses.
          </p>
        )}

        {/* Camera & Upload Controls */}
        <div className="flex flex-wrap items-center justify-center gap-3">
          {cameraStatus === 'streaming' ? (
            <>
              <Button
                type="button"
                variant="primary"
                size="lg"
                onClick={captureSnapshot}
                leftIcon={<Camera className="h-4 w-4" aria-hidden="true" />}
              >
                Capture selfie
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="md"
                onClick={() => {
                  stopStream();
                  setCameraStatus('idle');
                }}
              >
                Cancel camera
              </Button>
            </>
          ) : cameraStatus === 'captured' ? (
            <>
              <Button
                type="button"
                variant="secondary"
                onClick={handleRetake}
                leftIcon={<RefreshCw className="h-4 w-4" aria-hidden="true" />}
              >
                Retake
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => void startCamera()}
                leftIcon={<Camera className="h-4 w-4" aria-hidden="true" />}
              >
                Use live camera
              </Button>
              <Button
                type="button"
                variant="secondary"
                onClick={() => fileInputRef.current?.click()}
                leftIcon={<Upload className="h-4 w-4" aria-hidden="true" />}
              >
                Choose another photo
              </Button>
            </>
          ) : (
            <>
              <Button
                type="button"
                variant="primary"
                size="lg"
                loading={cameraStatus === 'starting'}
                onClick={() => void startCamera()}
                leftIcon={<Camera className="h-4 w-4" aria-hidden="true" />}
              >
                Open live camera
              </Button>
              <Button
                type="button"
                variant="secondary"
                size="lg"
                onClick={() => fileInputRef.current?.click()}
                leftIcon={<FolderOpen className="h-4 w-4" aria-hidden="true" />}
              >
                Upload selfie photo
              </Button>
            </>
          )}

          <input
            ref={fileInputRef}
            type="file"
            accept="image/*"
            capture="user"
            onChange={handleFileChange}
            className="sr-only"
            aria-label="Upload selfie photo"
          />
        </div>

        {cameraStatus === 'captured' && selfieBlob && (
          <div
            className={cn(
              'flex items-center justify-between gap-3 border-y px-3.5 py-2.5 text-[13px]',
              subtleSurface
            )}
          >
            <span className="inline-flex items-center gap-2 font-medium">
              <CheckCircle2 className="h-4 w-4 shrink-0 text-[#2d4a37]" aria-hidden="true" />
              <span className="truncate">{selfieFilename || 'Selfie captured'}</span>
            </span>
            <span className="font-mono-studio shrink-0 text-[12px] opacity-80">
              {formatBytes(selfieBlob.size)}
            </span>
          </div>
        )}
      </div>

      {/* Divider */}
      <hr
        className={cn('my-6 border-0 border-t', darkSurface ? 'border-[#4a3c5c]' : 'border-[#e5dde8]')}
      />

      {/* Precision Mode Choice */}
      <div className="space-y-2.5">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="text-[14px] font-medium">Match precision</span>
          <span className={cn('text-[12px]', mutedText)}>
            Strict avoids false positives; Balanced catches side angles
          </span>
        </div>
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {(
            [
              {
                id: 'strict' as const,
                title: 'Strict (recommended)',
                detail: 'High confidence only — avoids showing look-alikes or crowd faces.',
              },
              {
                id: 'balanced' as const,
                title: 'Balanced',
                detail: 'Includes softer matches from dim lighting or angled poses.',
              },
            ] as const
          ).map((opt) => {
            const active = precisionMode === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                role="radio"
                aria-checked={active}
                onClick={() => setPrecisionMode(opt.id)}
                className={cn(
                  'cursor-pointer rounded-[8px] border px-3.5 py-3 text-left transition-colors duration-150',
                  active
                    ? darkSurface
                      ? 'border-[#C8A45D] bg-[#413451] text-[#fbf9f7]'
                      : 'border-[#593c76] bg-[#eee7f3] text-[#251d31]'
                    : darkSurface
                      ? 'border-[#4a3c5c] bg-[#342a41] text-[#cec4da] hover:border-[#C8A45D]/60'
                      : 'border-[#e5dde8] bg-[#fbf9f7] text-[#5f566b] hover:border-[#cdc1d3]'
                )}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[14px] font-semibold">{opt.title}</span>
                  <span
                    className={cn(
                      'h-4 w-4 rounded-full border-2 flex items-center justify-center',
                      active
                        ? darkSurface
                          ? 'border-[#C8A45D]'
                          : 'border-[#593c76]'
                        : 'border-[#cdc1d3]'
                    )}
                    aria-hidden="true"
                  >
                    {active && (
                      <span
                        className={cn(
                          'h-2 w-2 rounded-full',
                          darkSurface ? 'bg-[#C8A45D]' : 'bg-[#593c76]'
                        )}
                      />
                    )}
                  </span>
                </div>
                <p className="mt-1 text-[13px] leading-[1.45] opacity-90">{opt.detail}</p>
              </button>
            );
          })}
        </div>
      </div>

      {/* Explicit Biometric Consent + Optional Cross-Event Archive Opt-In */}
      <div
        className={cn(
          'mt-5 divide-y border-y',
          darkSurface ? 'divide-[#4a3c5c] border-[#4a3c5c]' : 'divide-[#e5dde8] border-[#e5dde8]'
        )}
      >
        <div className={cn('px-3 py-3', darkSurface ? 'bg-[#342a41]' : 'bg-[#fbf9f7]')}>
          <Switch
            checked={consentGiven}
            onChange={(next) => {
              setConsentGiven(next);
              if (next) setLocalError(null);
            }}
            label="I give explicit consent to match my face"
            description="Your selfie is converted to a temporary mathematical vector in RAM and discarded immediately."
          />
        </div>

        {crossEventArchiveEnabled && (
          <div className={cn('px-3 py-3', darkSurface ? 'bg-[#342a41]' : 'bg-[#fbf9f7]')}>
            <Switch
              checked={archiveOptIn}
              onChange={setArchiveOptIn}
              label="Also search across published Memory Archive events"
              description="Optional: locate your photos across other published celebrations by this same host where you appear."
            />
          </div>
        )}
      </div>

      {/* Instant Raw-Selfie Disposal Notice */}
      <div
        className={cn(
          'mt-4 flex items-start gap-2.5 px-3.5 py-2.5 text-[13px]',
          darkSurface ? 'bg-[#342a41] text-[#cec4da]' : 'bg-[#f4eff3] text-[#5f566b]'
        )}
      >
        <ShieldCheck
          className={cn('mt-0.5 h-4 w-4 shrink-0', darkSurface ? 'text-[#C8A45D]' : 'text-[#593c76]')}
          aria-hidden="true"
        />
        <p className="leading-[1.5]">
          Processed in memory and deleted immediately after matching. No selfie image is saved to
          storage or shared with hosts or other guests.
        </p>
      </div>

      {/* Validation / Retake Error Banner */}
      {activeError && (
        <div
          role="alert"
          className="mt-4 flex items-start gap-2.5 rounded-[8px] border border-[#ecc4ca] bg-[#fbecee] px-4 py-3 text-[13px] text-[#8e2334]"
        >
          <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <div className="space-y-1">
            <p className="font-semibold">{activeError}</p>
            {(errorCode === 'NO_FACE_DETECTED' ||
              errorCode === 'MULTIPLE_FACES_DETECTED' ||
              errorCode === 'LOW_QUALITY_SELFIE') && (
              <p className="text-[13px] leading-[1.45] text-[#8e2334]">
                Tip: Frame only your face in bright front light, remove sunglasses, and hold steady
                before capturing again.
              </p>
            )}
          </div>
        </div>
      )}

      {/* Submit */}
      <div className="mt-6">
        <Button
          type="submit"
          variant="primary"
          size="lg"
          loading={submitting}
          disabled={!selfieBlob || !consentGiven || submitting}
          className="w-full"
          leftIcon={<Sparkles className="h-4 w-4" aria-hidden="true" />}
        >
          {archiveOptIn ? 'Search this event & archive' : 'Find my photos'}
        </Button>
      </div>
    </form>
  );
}
