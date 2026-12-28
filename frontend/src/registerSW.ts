if (import.meta.env.PROD && 'serviceWorker' in navigator) {
  navigator.serviceWorker.register('/sw.js', { scope: '/', updateViaCache: 'none' })
    .then((registration) => {
      let checking = false;
      const check = async () => {
        if (checking || registration.installing || document.hidden || !navigator.onLine) return;
        checking = true;
        try {
          await registration.update();
        } catch (error) {
          console.warn('Update check failed', error);
        } finally {
          checking = false;
        }
      };

      void check();
      window.addEventListener('online', check);
      window.addEventListener('pageshow', check);
      document.addEventListener('visibilitychange', check);
      window.setInterval(check, 15 * 60 * 1000);
    })
    .catch((error) => console.warn('Service worker registration failed', error));
}
