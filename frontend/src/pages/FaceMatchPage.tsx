import { useCallback, useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Info, SearchX } from 'lucide-react';
import { api, SnapSphereApiError, tokenStorage } from '../api/client';
import type {
  ArchiveFaceSearchGroupDTO,
  GuestEventLandingResponse,
  PrecisionMode,
} from '../types/snapsphere';
import {
  FaceLivenessCapture,
  type FaceCaptureSubmission,
} from '../components/FaceLivenessCapture';
import { Button } from '../components/ui';
import {
  GUEST_PRESET_THEMES,
  GuestCanvasShell,
  GuestPinGate,
  GuestUnavailableCard,
  resolveGuestConfig,
  resolveGuestTheme,
} from './GuestLandingPage';

export const ARCHIVE_STORAGE_PREFIX = 'snapsphere_archive_groups_';

export function FaceMatchPage() {
  const { slug = '' } = useParams<{ slug: string }>();
  const navigate = useNavigate();

  const [landing, setLanding] = useState<GuestEventLandingResponse | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<{ code: string; message: string } | null>(null);

  const [submitting, setSubmitting] = useState(false);
  const [searchError, setSearchError] = useState<{ code: string; message: string } | null>(null);
  const [zeroMatchInfo, setZeroMatchInfo] = useState<{
    precisionUsed: PrecisionMode;
    isArchive: boolean;
    pendingCount: number;
  } | null>(null);

  const fetchLanding = useCallback(async () => {
    if (!slug) return;
    setLoading(true);
    setLoadError(null);
    try {
      const res = await api.getGuestEvent(slug);
      setLanding(res);
    } catch (err) {
      if (err instanceof SnapSphereApiError) {
        setLoadError({ code: err.code, message: err.message });
      } else {
        setLoadError({
          code: 'NETWORK_ERROR',
          message: 'Unable to load this event right now.',
        });
      }
    } finally {
      setLoading(false);
    }
  }, [slug]);

  useEffect(() => {
    void fetchLanding();
  }, [fetchLanding]);

  const theme = useMemo(() => resolveGuestTheme(landing?.event), [landing?.event]);
  const config = useMemo(() => resolveGuestConfig(landing?.event), [landing?.event]);

  async function handleFaceSubmit(payload: FaceCaptureSubmission) {
    if (!slug || !landing) return;

    setSubmitting(true);
    setSearchError(null);
    setZeroMatchInfo(null);

    const pinToken = tokenStorage.getGuestPinToken(slug);

    try {
      if (payload.archiveOptIn && landing.event.cross_event_archive_enabled) {
        const res = await api.archiveFaceSearch(slug, {
          selfie: payload.selfie,
          consent_given: true,
          archive_opt_in: true,
          precision_mode: payload.precisionMode,
          pin_token: pinToken,
        });

        const nonEmptyGroups: ArchiveFaceSearchGroupDTO[] = (res.groups || []).filter(
          (g) => g.matches.length > 0
        );

        if (res.total_matches === 0 || nonEmptyGroups.length === 0) {
          setZeroMatchInfo({
            precisionUsed: payload.precisionMode,
            isArchive: true,
            pendingCount: landing.processing_summary.pending_media_count,
          });
          return;
        }

        const originGroup = nonEmptyGroups.find((g) => g.event.slug === slug);
        if (originGroup?.search_token) {
          tokenStorage.setGuestSearchToken(slug, originGroup.search_token);
        } else if (nonEmptyGroups[0]?.search_token) {
          tokenStorage.setGuestSearchToken(
            nonEmptyGroups[0].event.slug,
            nonEmptyGroups[0].search_token
          );
        }

        try {
          window.sessionStorage.setItem(
            `${ARCHIVE_STORAGE_PREFIX}${slug}`,
            JSON.stringify(nonEmptyGroups)
          );
        } catch {
          // router state still delivers groups
        }

        navigate(`/e/${slug}/gallery?archive=1`, {
          state: { archiveGroups: nonEmptyGroups },
        });
        return;
      }

      const res = await api.faceSearch(slug, {
        selfie: payload.selfie,
        consent_given: true,
        precision_mode: payload.precisionMode,
        pin_token: pinToken,
      });

      try {
        window.sessionStorage.removeItem(`${ARCHIVE_STORAGE_PREFIX}${slug}`);
      } catch {
        // ignore
      }

      if (res.session.match_count === 0 || res.matches.length === 0) {
        setZeroMatchInfo({
          precisionUsed: payload.precisionMode,
          isArchive: false,
          pendingCount: landing.processing_summary.pending_media_count,
        });
        return;
      }

      navigate(`/e/${slug}/gallery`);
    } catch (err) {
      if (err instanceof SnapSphereApiError) {
        if (err.code === 'PIN_REQUIRED' || err.code === 'PIN_INVALID') {
          tokenStorage.clearGuestPinToken(slug);
          await fetchLanding();
          return;
        }
        setSearchError({ code: err.code, message: err.message });
      } else {
        setSearchError({
          code: 'NETWORK_ERROR',
          message: 'Face search failed due to a connection issue. Please try again.',
        });
      }
    } finally {
      setSubmitting(false);
    }
  }

  if (loading) {
    return (
      <GuestCanvasShell theme={GUEST_PRESET_THEMES.royal_purple_gold} slug={slug}>
        <section className="rounded-[16px] border border-[#e5dde8] bg-white p-8 text-center">
          <p className="font-serif-studio text-[22px] font-medium text-[#251d31]">
            Preparing face match...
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
          title="Event unavailable"
          message={loadError?.message || 'This event link is unavailable.'}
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

  if (!event.face_search_enabled) {
    return (
      <GuestCanvasShell
        theme={theme}
        customBackgroundUrl={config.custom_background_url}
        slug={slug}
      >
        <section
          className="rounded-[16px] border p-6 text-center sm:p-8"
          style={{
            backgroundColor: theme.cardBg,
            borderColor: theme.cardBorder,
            color: theme.text,
          }}
        >
          <h1 className="font-serif-studio text-[26px] font-medium">Face search is disabled</h1>
          <p className="mt-2 text-[14px]" style={{ color: theme.muted }}>
            The host has disabled selfie face matching for {event.title}.
          </p>
          <div className="mt-5 flex flex-wrap justify-center gap-3">
            <Button variant="secondary" onClick={() => navigate(`/e/${slug}`)}>
              Back to event page
            </Button>
            {event.gallery_browse_enabled && (
              <Button variant="primary" onClick={() => navigate(`/e/${slug}/gallery?browse=true`)}>
                Browse event gallery
              </Button>
            )}
          </div>
        </section>
      </GuestCanvasShell>
    );
  }

  return (
    <GuestCanvasShell
      theme={theme}
      customBackgroundUrl={config.custom_background_url}
      slug={slug}
      maxWidthClass="max-w-[600px]"
    >
      <div className="space-y-5">
        <div className="flex items-center justify-between gap-3">
          <Link
            to={`/e/${slug}`}
            className="inline-flex items-center gap-1.5 text-[14px] font-medium hover:underline"
            style={{ color: theme.isDarkCanvas ? theme.accent : '#513078' }}
          >
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
            <span>Back to {event.title}</span>
          </Link>
        </div>

        <header className="space-y-1.5">
          <h1
            className="font-serif-studio text-[28px] sm:text-[32px] font-medium leading-[1.18]"
            style={{ color: theme.text }}
          >
            Find your photos in {event.title}
          </h1>
          <p className="text-[15px] leading-[1.55]" style={{ color: theme.muted }}>
            Take a quick live selfie or upload a clear solo portrait photo. Only photos and videos
            matching your face are shown.
          </p>
        </header>

        {/* Zero Confident Matches Panel (never falls back to unrelated photos) */}
        {zeroMatchInfo && (
          <section
            role="status"
            className="rounded-[12px] border border-[#e6cf9f] bg-[#f8eedc] p-5 text-[#251d31]"
          >
            <div className="flex items-start gap-3">
              <SearchX className="mt-0.5 h-5 w-5 shrink-0 text-[#6e4814]" aria-hidden="true" />
              <div className="space-y-2">
                <h2 className="font-serif-studio text-[20px] font-medium text-[#251d31]">
                  No confident matches yet
                </h2>
                <p className="text-[14px] leading-[1.55] text-[#6e4814]">
                  {zeroMatchInfo.isArchive
                    ? 'We did not find a high-confidence face match across this event or published archive events yet.'
                    : 'We did not find a high-confidence match for this selfie in this event yet.'}{' '}
                  For your privacy, unrelated photos from the event are kept hidden.
                </p>
                <ul className="list-disc space-y-1 pl-5 text-[13px] text-[#6e4814]">
                  <li>Try facing bright, even light without harsh shadows across your face.</li>
                  <li>Remove sunglasses, caps, or anything covering your eyes or mouth.</li>
                  {zeroMatchInfo.precisionUsed === 'strict' && (
                    <li>
                      Switch Match precision to <strong>Balanced</strong> below and search again if
                      you were photographed from an angle.
                    </li>
                  )}
                  {zeroMatchInfo.pendingCount > 0 && (
                    <li>
                      {zeroMatchInfo.pendingCount} media item
                      {zeroMatchInfo.pendingCount === 1 ? ' is' : 's are'} still uploading or face
                      indexing — check back in a few minutes.
                    </li>
                  )}
                </ul>
              </div>
            </div>
          </section>
        )}

        {/* Helpful Info if Photos Are Still Indexing */}
        {!zeroMatchInfo && landing.processing_summary.pending_media_count > 0 && (
          <div className="flex items-start gap-2.5 rounded-[12px] border border-[#cdc1d3] bg-[#eee7f3] px-4 py-3 text-[13px] text-[#493062]">
            <Info className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            <p className="leading-[1.5]">
              New photos are still uploading and indexing ({landing.processing_summary.ready_media_count}{' '}
              ready so far). Check back shortly if some moments aren&apos;t indexed yet.
            </p>
          </div>
        )}

        <FaceLivenessCapture
          crossEventArchiveEnabled={event.cross_event_archive_enabled}
          submitting={submitting}
          errorBanner={searchError?.message ?? null}
          errorCode={searchError?.code ?? null}
          onClearError={() => setSearchError(null)}
          onSubmit={handleFaceSubmit}
          darkSurface={theme.isDarkCanvas}
        />
      </div>
    </GuestCanvasShell>
  );
}
