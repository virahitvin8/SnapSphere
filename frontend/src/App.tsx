import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { AppShell } from './components/AppShell';
import { OtaUpdateBanner } from './components/OtaUpdateBanner';
import { SnapSphereSplash } from './components/SnapSphereSplash';
import { AuthProvider, ToastProvider } from './components/ui';
import { ArchiveImportPage } from './pages/ArchiveImportPage';
import { BannerStudioPage } from './pages/BannerStudioPage';
import { CreateEventPage } from './pages/CreateEventPage';
import { FaceMatchPage } from './pages/FaceMatchPage';
import { GuestLandingPage } from './pages/GuestLandingPage';
import { MyPhotosGalleryPage } from './pages/MyPhotosGalleryPage';
import { OverviewPage } from './pages/OverviewPage';
import { PhotographerUploadPage } from './pages/PhotographerUploadPage';
import { ProcessingPage } from './pages/ProcessingPage';
import { QrSharingPage } from './pages/QrSharingPage';
import { StorageBackupPage } from './pages/StorageBackupPage';

function StudioRoutes() {
  return (
    <>
      <SnapSphereSplash />
      <AppShell>
        <Routes>
          <Route path="/" element={<OverviewPage />} />
          <Route path="/host" element={<OverviewPage />} />
          <Route path="/events/new" element={<CreateEventPage />} />
          <Route path="/banner" element={<BannerStudioPage />} />
          <Route path="/qr" element={<QrSharingPage />} />
          <Route path="/upload" element={<PhotographerUploadPage />} />
          <Route path="/photographer" element={<PhotographerUploadPage />} />
          <Route path="/archive/import" element={<ArchiveImportPage />} />
          <Route path="/processing" element={<ProcessingPage />} />
          <Route path="/storage" element={<StorageBackupPage />} />
          <Route path="/storage/drive-callback" element={<StorageBackupPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </AppShell>
    </>
  );
}

export function App() {
  return (
    <BrowserRouter>
      <ToastProvider>
        <AuthProvider>
          <Routes>
            {/* Standalone mobile-first guest QR routes (no studio sidebar) */}
            <Route
              path="/e/:slug"
              element={
                <>
                  <div className="px-4 pt-3">
                    <OtaUpdateBanner compact />
                  </div>
                  <GuestLandingPage />
                </>
              }
            />
            <Route path="/e/:slug/scan" element={<FaceMatchPage />} />
            <Route path="/e/:slug/gallery" element={<MyPhotosGalleryPage />} />

            {/* Studio / Host / Photographer / Archive routes inside AppShell */}
            <Route path="/*" element={<StudioRoutes />} />
          </Routes>
        </AuthProvider>
      </ToastProvider>
    </BrowserRouter>
  );
}

export default App;
