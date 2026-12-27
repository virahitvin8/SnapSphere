import React, { useMemo, useState } from 'react';
import { Link, NavLink, useLocation, useNavigate } from 'react-router-dom';
import {
  Archive,
  Camera,
  CheckSquare,
  Cpu,
  ExternalLink,
  HardDrive,
  Image as ImageIcon,
  LayoutGrid,
  LogIn,
  LogOut,
  Menu,
  Palette,
  PlusSquare,
  QrCode,
  ScanFace,
  Sparkles,
  UploadCloud,
  X,
} from 'lucide-react';
import { Button, cn, formatBytes, StatusPill, useAuth } from './ui';

interface NavEntry {
  id: string;
  label: string;
  to: string;
  matchPrefixes?: string[];
  icon: React.ComponentType<{ className?: string }>;
  externalGuest?: boolean;
}

interface NavGroup {
  title: string;
  items: NavEntry[];
}

export interface AppShellProps {
  children: React.ReactNode;
}

export function AppShell({ children }: AppShellProps) {
  const {
    user,
    role,
    isAuthenticated,
    isDemo,
    events,
    selectedEvent,
    setSelectedEventId,
    startDemoSession,
    authenticating,
    logout,
    openAuthModal,
  } = useAuth();
  const location = useLocation();
  const navigate = useNavigate();
  const [drawerOpen, setDrawerOpen] = useState(false);

  const guestSlug = selectedEvent?.slug ?? '';
  const isPhotographer = role === 'photographer';

  const navGroups: NavGroup[] = useMemo(() => {
    if (isPhotographer) {
      return [
        {
          title: 'Production',
          items: [
            {
              id: 'upload',
              label: 'Photographer upload',
              to: '/upload',
              matchPrefixes: ['/upload', '/photographer'],
              icon: UploadCloud,
            },
            {
              id: 'processing',
              label: 'Photo processing',
              to: '/processing',
              matchPrefixes: ['/processing'],
              icon: Cpu,
            },
          ],
        },
        ...(guestSlug
          ? [
              {
                title: 'Guest experience',
                items: [
                  {
                    id: 'guest-landing',
                    label: 'Guest landing page',
                    to: `/e/${guestSlug}`,
                    icon: ExternalLink,
                    externalGuest: true,
                  },
                ],
              },
            ]
          : []),
      ];
    }

    return [
      {
        title: 'Workspace',
        items: [
          { id: 'overview', label: 'Overview', to: '/', matchPrefixes: ['/host'], icon: LayoutGrid },
          { id: 'create', label: 'Create event', to: '/events/new', icon: PlusSquare },
          {
            id: 'archive-import',
            label: 'Past events & USB import',
            to: '/archive/import',
            matchPrefixes: ['/archive'],
            icon: Archive,
          },
          { id: 'banner', label: 'Banner & page studio', to: '/banner', matchPrefixes: ['/banner'], icon: Palette },
          { id: 'qr', label: 'QR & publish', to: '/qr', matchPrefixes: ['/qr'], icon: QrCode },
        ],
      },
      {
        title: 'Production',
        items: [
          {
            id: 'upload',
            label: 'Photographer upload',
            to: '/upload',
            matchPrefixes: ['/upload', '/photographer'],
            icon: UploadCloud,
          },
          { id: 'processing', label: 'Photo processing', to: '/processing', matchPrefixes: ['/processing'], icon: Cpu },
        ],
      },
      {
        title: 'Guest experience',
        items: guestSlug
          ? [
              { id: 'guest-landing', label: 'Guest landing page', to: `/e/${guestSlug}`, icon: Camera, externalGuest: true },
              {
                id: 'face-match',
                label: 'Face match',
                to: `/e/${guestSlug}/scan`,
                icon: ScanFace,
                externalGuest: true,
              },
              {
                id: 'gallery',
                label: 'My photos gallery',
                to: `/e/${guestSlug}/gallery`,
                icon: ImageIcon,
                externalGuest: true,
              },
            ]
          : [{ id: 'guest-placeholder', label: 'Guest landing page', to: '/events/new', icon: Camera }],
      },
      {
        title: 'Account',
        items: [{ id: 'storage', label: 'Storage & backup', to: '/storage', icon: HardDrive }],
      },
    ];
  }, [guestSlug, isPhotographer]);

  const flatNavItems = useMemo(() => navGroups.flatMap((group) => group.items), [navGroups]);

  const usedBytes = user?.storage_used_bytes ?? selectedEvent?.stats.storage_used_bytes ?? 0;
  const quotaBytes = user?.storage_quota_bytes ?? 10 * 1024 * 1024 * 1024;
  const quotaPct = Math.min(100, Math.max(0, (usedBytes / Math.max(quotaBytes, 1)) * 100));

  function isEntryActive(entry: NavEntry): boolean {
    const basePath = entry.to.split('?')[0];
    if (entry.to === '/') {
      return location.pathname === '/' || location.pathname === '/host';
    }
    if (entry.to.includes('?')) {
      return `${location.pathname}${location.search}` === entry.to;
    }
    if (location.pathname === basePath) return true;
    return Boolean(entry.matchPrefixes?.some((prefix) => location.pathname.startsWith(prefix)));
  }

  const sidebarContent = (
    <div className="flex h-full flex-col bg-[#241238] text-[#F8F5EF]">
      {/* Brand Header */}
      <div className="flex items-center justify-between border-b border-[#4D2F6E] px-5 py-5">
        <Link
          to={isPhotographer ? '/upload' : '/'}
          onClick={() => setDrawerOpen(false)}
          className="flex items-center gap-3 focus-visible:outline-2 focus-visible:outline-[#C8A45D]"
        >
          <span className="flex h-10 w-10 shrink-0 items-center justify-center rounded-[8px] border border-[#4D2F6E] bg-[#31194A]">
            <svg viewBox="0 0 32 32" className="h-5 w-5" aria-hidden="true">
              <rect
                x="4"
                y="7"
                width="24"
                height="18"
                rx="4.5"
                fill="none"
                stroke="#F8F5EF"
                strokeWidth="2"
              />
              <circle cx="16" cy="16" r="4.5" fill="none" stroke="#C8A45D" strokeWidth="2" />
            </svg>
          </span>
          <div>
            <div className="font-serif-studio text-[21px] font-medium leading-none text-[#F8F5EF]">
              SnapSphere
            </div>
            <div className="mt-1 text-[12px] tracking-[0.12em] text-[#C8A45D]">
              SCAN · VIEW · DOWNLOAD
            </div>
          </div>
        </Link>
        <button
          type="button"
          onClick={() => setDrawerOpen(false)}
          aria-label="Close navigation menu"
          className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-[8px] text-[#D7CCE3] hover:bg-[#31194A] hover:text-[#F8F5EF] lg:hidden"
        >
          <X className="h-5 w-5" aria-hidden="true" />
        </button>
      </div>

      {/* Active Event Switcher */}
      {events.length > 0 && (
        <div className="border-b border-[#4D2F6E] px-5 py-3.5">
          <label
            htmlFor="sidebar-event-select"
            className="mb-1.5 block text-[12px] font-medium text-[#D7CCE3]"
          >
            Active event project
          </label>
          <select
            id="sidebar-event-select"
            value={selectedEvent?.id ?? ''}
            onChange={(e) => setSelectedEventId(e.target.value || null)}
            className="w-full min-h-[38px] cursor-pointer rounded-[8px] border border-[#4D2F6E] bg-[#31194A] px-3 py-1.5 text-[13px] font-medium text-[#F8F5EF] focus:border-[#C8A45D] focus:outline-none"
          >
            {events.map((ev) => (
              <option key={ev.id} value={ev.id}>
                {ev.title} {ev.event_state === 'archived' ? '· Archive' : `(${ev.function_type})`}
              </option>
            ))}
          </select>
        </div>
      )}

      {/* Navigation Links */}
      <nav aria-label="Studio navigation" className="flex-1 space-y-5 overflow-y-auto px-3 py-4">
        {navGroups.map((group) => (
          <div key={group.title}>
            <div className="px-3 pb-1.5 text-[12px] font-medium text-[#D7CCE3]">
              {group.title}
            </div>
            <ul className="space-y-1">
              {group.items.map((item) => {
                const Icon = item.icon;
                const active = isEntryActive(item);
                return (
                  <li key={item.id}>
                    <NavLink
                      to={item.to}
                      onClick={() => setDrawerOpen(false)}
                      className={cn(
                        'flex min-h-[40px] items-center gap-3 rounded-[8px] px-3 py-2 text-[14px] font-medium transition-colors duration-150',
                        active
                          ? 'bg-[#3F235E] text-[#F8F5EF]'
                          : 'text-[#D7CCE3] hover:bg-[#31194A] hover:text-[#F8F5EF]'
                      )}
                    >
                      <Icon
                        className={cn(
                          'h-4 w-4 shrink-0',
                          active ? 'text-[#C8A45D]' : 'text-[#D7CCE3]'
                        )}
                      />
                      <span className="truncate">{item.label}</span>
                    </NavLink>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </nav>

      {/* Bottom Storage & Account Footer */}
      <div className="space-y-3 border-t border-[#4D2F6E] p-4">
        {isAuthenticated && !isPhotographer && (
          <div className="rounded-[8px] border border-[#4D2F6E] bg-[#31194A] p-3.5">
            <div className="flex items-center justify-between gap-2 text-[12px] text-[#D7CCE3]">
              <span>Workspace storage</span>
              <span className="font-mono-studio text-[#F8F5EF]">
                {formatBytes(usedBytes)} / {formatBytes(quotaBytes)}
              </span>
            </div>
            <div
              className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#4D2F6E]"
              role="progressbar"
              aria-valuenow={Math.round(quotaPct)}
              aria-valuemin={0}
              aria-valuemax={100}
            >
              <div
                className="h-full rounded-full bg-[#C8A45D] transition-[width] duration-300"
                style={{ width: `${Math.max(quotaPct, usedBytes > 0 ? 3 : 0)}%` }}
              />
            </div>
          </div>
        )}

        {isAuthenticated ? (
          <div className="flex items-center justify-between gap-2 rounded-[8px] border border-[#4D2F6E] bg-[#31194A] px-3.5 py-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <span className="truncate text-[13px] font-medium text-[#F8F5EF]">
                  {isPhotographer ? 'Photographer' : user?.full_name || 'Studio Host'}
                </span>
                {isDemo && (
                  <span className="rounded-full bg-[#C8A45D] px-2 py-0.5 text-[12px] font-semibold leading-none text-[#241238]">
                    Demo
                  </span>
                )}
              </div>
              <p className="mt-0.5 truncate text-[12px] text-[#D7CCE3]">
                {isPhotographer
                  ? selectedEvent?.title || 'Assigned event upload'
                  : user?.email || 'Registered host'}
              </p>
            </div>
            <button
              type="button"
              onClick={logout}
              title="Sign out"
              aria-label="Sign out"
              className="inline-flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center rounded-[8px] text-[#D7CCE3] transition-colors hover:bg-[#3F235E] hover:text-[#F8F5EF]"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
            </button>
          </div>
        ) : (
          <div className="space-y-2 rounded-[8px] border border-[#4D2F6E] bg-[#31194A] p-3.5">
            <p className="text-[13px] leading-[1.45] text-[#D7CCE3]">
              Sign in or try the seeded Demo Studio to create events and test archive imports.
            </p>
            <div className="flex flex-col gap-2">
              <Button
                variant="gold"
                size="sm"
                className="w-full"
                loading={authenticating}
                onClick={() => void startDemoSession()}
                leftIcon={<Sparkles className="h-3.5 w-3.5" aria-hidden="true" />}
              >
                Enter Demo Studio
              </Button>
              <Button
                variant="secondary"
                size="sm"
                className="w-full border-[#4D2F6E] bg-[#241238] text-[#F8F5EF] hover:border-[#C8A45D] hover:bg-[#3F235E]"
                onClick={() => openAuthModal('signin')}
                leftIcon={<LogIn className="h-3.5 w-3.5" aria-hidden="true" />}
              >
                Sign in / Photographer
              </Button>
            </div>
          </div>
        )}
      </div>
    </div>
  );

  return (
    <div className="flex min-h-screen bg-[#F8F5EF] text-[#241238]">
      {/* Desktop Sticky Sidebar */}
      <aside className="hidden lg:sticky lg:top-0 lg:block lg:h-screen lg:w-[272px] lg:shrink-0">
        {sidebarContent}
      </aside>

      {/* Mobile Slide-Over Drawer */}
      {drawerOpen && (
        <div className="fixed inset-0 z-50 flex lg:hidden">
          <div
            className="fixed inset-0 bg-[#241238]/55"
            onClick={() => setDrawerOpen(false)}
            aria-hidden="true"
          />
          <aside className="relative z-10 h-full w-[288px] max-w-[85vw] shadow-2xl">
            {sidebarContent}
          </aside>
        </div>
      )}

      {/* Main Column */}
      <div className="flex min-w-0 flex-1 flex-col">
        {/* Top Context Bar */}
        <header className="sticky top-0 z-30 border-b border-[#E0D6EA] bg-[#F8F5EF]/95 backdrop-blur-xs">
          <div className="flex items-center justify-between gap-3 px-4 py-3 sm:px-6 lg:px-10">
            <div className="flex min-w-0 items-center gap-3">
              <button
                type="button"
                onClick={() => setDrawerOpen(true)}
                aria-label="Open studio navigation"
                className="inline-flex h-10 w-10 shrink-0 cursor-pointer items-center justify-center rounded-[8px] border border-[#C9BBD8] bg-white text-[#241238] hover:bg-[#F2ECF8] lg:hidden"
              >
                <Menu className="h-5 w-5" aria-hidden="true" />
              </button>
              <div className="min-w-0">
                <div className="flex items-center gap-2 text-[13px] text-[#594B69]">
                  <span className="font-medium text-[#241238]">
                    {selectedEvent ? selectedEvent.title : 'SnapSphere Studio'}
                  </span>
                  {selectedEvent && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">
                        {selectedEvent.custom_function_label || selectedEvent.function_type}
                      </span>
                    </>
                  )}
                </div>
              </div>
            </div>

            <div className="flex shrink-0 items-center gap-2.5">
              {selectedEvent && (
                <>
                  {selectedEvent.event_state === 'archived' && (
                    <StatusPill status="archived" className="hidden md:inline-flex" />
                  )}
                  <StatusPill
                    status={selectedEvent.publish_state || selectedEvent.status}
                    className="hidden sm:inline-flex"
                  />
                </>
              )}
              {isDemo && (
                <span className="hidden rounded-full border border-[#C8A45D] bg-[#C8A45D] px-3 py-1 text-[12px] font-semibold leading-none text-[#241238] md:inline-flex">
                  Demo studio
                </span>
              )}
              {selectedEvent && (
                <Button
                  variant="secondary"
                  size="sm"
                  onClick={() => navigate(`/e/${selectedEvent.slug}`)}
                  rightIcon={<ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />}
                >
                  <span className="hidden sm:inline">Guest view</span>
                  <span className="sm:hidden">Guest</span>
                </Button>
              )}
              {!isAuthenticated && (
                <Button
                  variant="primary"
                  size="sm"
                  onClick={() => openAuthModal('signin')}
                  leftIcon={<CheckSquare className="hidden h-3.5 w-3.5 sm:inline" aria-hidden="true" />}
                >
                  Sign in
                </Button>
              )}
            </div>
          </div>

          {/* Mobile Horizontal Scrollable Nav Strip */}
          <div className="flex items-center gap-2 overflow-x-auto border-t border-[#E0D6EA] px-4 py-2 lg:hidden">
            {flatNavItems.map((item) => {
              const active = isEntryActive(item);
              return (
                <Link
                  key={item.id}
                  to={item.to}
                  className={cn(
                    'inline-flex min-h-[34px] shrink-0 items-center rounded-full border px-3 py-1 text-[13px] font-medium whitespace-nowrap transition-colors',
                    active
                      ? 'border-[#513078] bg-[#513078] text-white'
                      : 'border-[#C9BBD8] bg-white text-[#241238] hover:bg-[#F2ECF8]'
                  )}
                >
                  {item.label}
                </Link>
              );
            })}
          </div>
        </header>

        {/* Page Container */}
        <main className="mx-auto w-full max-w-[1320px] flex-1 px-4 py-6 sm:px-6 sm:py-8 lg:px-10">
          {children}
        </main>
      </div>
    </div>
  );
}
