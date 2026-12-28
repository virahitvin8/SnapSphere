import { useCallback, useEffect, useState } from 'react';
import { RefreshCw, X } from 'lucide-react';
import { cn } from './ui';

export const APP_OTA_VERSION = '0.4.0-beta';

interface OtaManifest {
  version?: string;
  notes?: string;
}

export interface OtaUpdateBannerProps {
  compact?: boolean;
}

/**
 * Live Over-The-Air (OTA) update monitor for Host, Photographer, and Guest PWA/webview sessions.
 * Watches both Service Worker waiting workers and /ota-manifest.json version bumps.
 */
export function OtaUpdateBanner({ compact = false }: OtaUpdateBannerProps) {
  const [updateAvailable, setUpdateAvailable] = useState(false);
  const [nextVersion, setNextVersion] = useState<string | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [applying, setApplying] = useState(false);

  const checkForUpdate = useCallback(async () => {
    try {
      if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg) {
          if (reg.waiting) {
            setUpdateAvailable(true);
          }
          reg.addEventListener('updatefound', () => {
            const worker = reg.installing;
            if (!worker) return;
            worker.addEventListener('statechange', () => {
              if (worker.state === 'installed' && navigator.serviceWorker.controller) {
                setUpdateAvailable(true);
              }
            });
          });
          await reg.update().catch(() => undefined);
        }
      }

      const resp = await fetch(`/ota-manifest.json?t=${Date.now()}`, { cache: 'no-store' });
      if (resp.ok) {
        const data = (await resp.json()) as OtaManifest;
        if (data.version && data.version !== APP_OTA_VERSION) {
          setNextVersion(data.version);
          setUpdateAvailable(true);
        }
      }
    } catch {
      // Offline or test environment without SW/manifest
    }
  }, []);

  useEffect(() => {
    void checkForUpdate();
    const timer = window.setInterval(() => {
      void checkForUpdate();
    }, 5 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [checkForUpdate]);

  async function handleApplyUpdate() {
    setApplying(true);
    try {
      if ('serviceWorker' in navigator) {
        const reg = await navigator.serviceWorker.getRegistration();
        if (reg?.waiting) {
          reg.waiting.postMessage({ type: 'SKIP_WAITING' });
        }
      }
    } finally {
      window.location.reload();
    }
  }

  if (!updateAvailable || dismissed) return null;

  return (
    <div
      role="status"
      aria-live="polite"
      className={cn(
        'flex flex-wrap items-center justify-between gap-3 border border-[#C8A45D] bg-[#241238] text-[#F8F5EF]',
        compact ? 'mx-auto max-w-md rounded-[12px] px-4 py-2.5' : 'mb-5 rounded-[12px] px-4 py-3'
      )}
    >
      <div className="flex items-center gap-2.5 text-[13px]">
        <RefreshCw className="h-4 w-4 shrink-0 text-[#C8A45D]" aria-hidden="true" />
        <span>
          SnapSphere update {nextVersion ? `v${nextVersion} ` : ''}is ready — apply immediately
          without reinstalling.
        </span>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={() => void handleApplyUpdate()}
          disabled={applying}
          className="min-h-[34px] cursor-pointer rounded-[8px] bg-[#C8A45D] px-3 py-1 text-[12px] font-semibold text-[#241238] hover:bg-[#B9944C]"
        >
          {applying ? 'Updating…' : 'Update now'}
        </button>
        <button
          type="button"
          onClick={() => setDismissed(true)}
          aria-label="Dismiss update notice"
          className="inline-flex h-8 w-8 cursor-pointer items-center justify-center rounded-[8px] text-[#D7CCE3] hover:bg-[#31194A]"
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}
