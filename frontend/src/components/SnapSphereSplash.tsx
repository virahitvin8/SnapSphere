import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'motion/react';

const SPLASH_SESSION_KEY = 'snapsphere_splash_seen';
const SPLASH_DURATION_MS = 1050;

function shouldShowSplash(): boolean {
  if (typeof window === 'undefined') return false;
  if (window.location.pathname.startsWith('/e/')) return false;

  try {
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      return false;
    }
  } catch {
    // Ignore matchMedia errors in restricted environments
  }

  try {
    return window.sessionStorage.getItem(SPLASH_SESSION_KEY) !== '1';
  } catch {
    return false;
  }
}

function markSplashSeen(): void {
  try {
    window.sessionStorage.setItem(SPLASH_SESSION_KEY, '1');
  } catch {
    // Ignore storage restrictions
  }
}

export function SnapSphereSplash() {
  const prefersReducedMotion = useReducedMotion();
  const [visible, setVisible] = useState<boolean>(() => shouldShowSplash());

  const dismiss = useCallback(() => {
    markSplashSeen();
    setVisible(false);
  }, []);

  useEffect(() => {
    if (!visible) return;

    if (prefersReducedMotion) {
      dismiss();
      return;
    }

    markSplashSeen();

    const timerId = window.setTimeout(() => {
      setVisible(false);
    }, SPLASH_DURATION_MS);

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        dismiss();
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => {
      window.clearTimeout(timerId);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [dismiss, prefersReducedMotion, visible]);

  return (
    <AnimatePresence>
      {visible && (
        <motion.div
          key="snapsphere-splash"
          role="dialog"
          aria-modal="false"
          aria-label="SnapSphere welcome screen. Tap or click anywhere to skip."
          onClick={dismiss}
          initial={{ opacity: 1 }}
          animate={{ opacity: 1 }}
          exit={{ opacity: 0, transition: { duration: 0.36, ease: [0.22, 1, 0.36, 1] } }}
          className="fixed inset-0 z-[100] flex cursor-pointer select-none flex-col items-center justify-center overflow-hidden bg-[#240B3B] px-6 text-[#F8F5EF]"
        >
          {/* Ambient warm plum radial aura */}
          <motion.div
            aria-hidden="true"
            initial={{ opacity: 0, scale: 0.85 }}
            animate={{ opacity: 1, scale: 1.08 }}
            transition={{ duration: 1.05, ease: [0.22, 1, 0.36, 1] }}
            className="pointer-events-none absolute inset-0"
            style={{
              background:
                'radial-gradient(circle at 50% 44%, rgba(128, 96, 168, 0.34) 0%, rgba(81, 48, 120, 0.16) 28%, rgba(36, 11, 59, 0) 60%)',
            }}
          />

          {/* Subtle champagne dust vignette */}
          <motion.div
            aria-hidden="true"
            initial={{ opacity: 0 }}
            animate={{ opacity: [0, 0.45, 0.28] }}
            transition={{ duration: 1.05, ease: 'easeOut' }}
            className="pointer-events-none absolute h-72 w-72 rounded-full blur-3xl"
            style={{
              background:
                'radial-gradient(circle, rgba(200, 164, 93, 0.28) 0%, rgba(200, 164, 93, 0) 70%)',
            }}
          />

          <div className="relative flex flex-col items-center">
            {/* Emblem with aperture pulse + rotating gold shimmer orbit */}
            <div className="relative flex h-36 w-36 items-center justify-center sm:h-40 sm:w-40">
              {/* Outer aperture ring pulse */}
              <motion.span
                aria-hidden="true"
                initial={{ opacity: 0, scale: 0.78 }}
                animate={{ opacity: [0, 0.55, 0], scale: [0.78, 1.18, 1.28] }}
                transition={{ duration: 1.05, ease: [0.22, 1, 0.36, 1] }}
                className="pointer-events-none absolute inset-0 rounded-full border border-[#E6BF6B]/50"
              />

              {/* Subtle golden shimmer orbit SVG */}
              <motion.svg
                aria-hidden="true"
                viewBox="0 0 180 180"
                className="pointer-events-none absolute -inset-2 h-[calc(100%+1rem)] w-[calc(100%+1rem)]"
                initial={{ rotate: -28, opacity: 0 }}
                animate={{ rotate: 42, opacity: 0.92 }}
                transition={{ duration: 1.1, ease: [0.22, 1, 0.36, 1] }}
              >
                <defs>
                  <linearGradient id="splashOrbitGrad" x1="0%" y1="0%" x2="100%" y2="100%">
                    <stop offset="0%" stopColor="#F5DEA2" stopOpacity="0.95" />
                    <stop offset="45%" stopColor="#C8A45D" stopOpacity="0.45" />
                    <stop offset="100%" stopColor="#C8A45D" stopOpacity="0" />
                  </linearGradient>
                </defs>
                <circle
                  cx="90"
                  cy="90"
                  r="82"
                  fill="none"
                  stroke="url(#splashOrbitGrad)"
                  strokeWidth="1.5"
                  strokeLinecap="round"
                  strokeDasharray="190 340"
                />
              </motion.svg>

              {/* Upper-right sparkle glow */}
              <motion.svg
                aria-hidden="true"
                viewBox="0 0 32 32"
                className="pointer-events-none absolute top-0 right-1 h-5 w-5"
                initial={{ opacity: 0, scale: 0.2, rotate: -18 }}
                animate={{ opacity: [0, 1, 0.72], scale: [0.2, 1.15, 0.95], rotate: 0 }}
                transition={{ duration: 0.72, delay: 0.22, ease: [0.22, 1, 0.36, 1] }}
              >
                <path
                  fill="#F3D892"
                  d="M16 1 Q17.6 14.4 31 16 Q17.6 17.6 16 31 Q14.4 17.6 1 16 Q14.4 14.4 16 1 Z"
                />
              </motion.svg>

              {/* Gold S-aperture logo */}
              <motion.img
                src="/icon.svg"
                alt="SnapSphere"
                initial={{ opacity: 0, scale: 0.84, y: 4 }}
                animate={{ opacity: 1, scale: 1, y: 0 }}
                exit={{ scale: 1.04 }}
                transition={{ duration: 0.62, ease: [0.22, 1, 0.36, 1] }}
                className="relative h-28 w-28 rounded-[26px] shadow-[0_18px_50px_rgba(0,0,0,0.45)] sm:h-32 sm:w-32"
              />
            </div>

            {/* Warm ivory serif wordmark */}
            <motion.h1
              initial={{ opacity: 0, y: 12 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.56, delay: 0.16, ease: [0.22, 1, 0.36, 1] }}
              className="font-serif-studio mt-6 text-[38px] font-medium leading-none tracking-[-0.01em] text-[#F8F5EF] sm:text-[46px]"
            >
              SnapSphere
            </motion.h1>

            {/* Hairline champagne divider */}
            <motion.span
              aria-hidden="true"
              initial={{ scaleX: 0, opacity: 0 }}
              animate={{ scaleX: 1, opacity: 0.75 }}
              transition={{ duration: 0.5, delay: 0.28, ease: [0.22, 1, 0.36, 1] }}
              className="mt-3.5 block h-px w-24 origin-center bg-gradient-to-r from-transparent via-[#E6BF6B] to-transparent"
            />

            {/* Handwritten/italic tagline */}
            <motion.p
              initial={{ opacity: 0, y: 8 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ duration: 0.52, delay: 0.3, ease: [0.22, 1, 0.36, 1] }}
              className="font-serif-studio mt-3 text-[17px] italic leading-none tracking-[0.06em] text-[#E6BF6B] sm:text-[19px]"
            >
              Scan · View · Download
            </motion.p>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
