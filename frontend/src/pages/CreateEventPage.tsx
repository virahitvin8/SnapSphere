import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { Archive, ArrowRight, Lock, ShieldCheck, Sparkles, Usb } from 'lucide-react';
import { api, SnapSphereApiError } from '../api/client';
import {
  BANNER_DEFAULT_PALETTES,
  DEFAULT_BANNER_TEMPLATE,
  DEFAULT_GUEST_PAGE_CONFIG,
  PRESET_FUNCTION_TYPES,
  type CreateEventRequest,
  type EventState,
  type FunctionType,
} from '../types/snapsphere';
import {
  Button,
  cn,
  Divider,
  Field,
  fieldInputClassName,
  fieldSelectClassName,
  fieldTextareaClassName,
  PageHeader,
  Panel,
  Switch,
  useAuth,
  useToast,
} from '../components/ui';

const QUICK_CELEBRATION_CHIPS: ReadonlyArray<{ label: string; value: FunctionType }> = [
  { label: 'Wedding', value: 'Wedding' },
  { label: 'Reception', value: 'Wedding reception' },
  { label: 'Haldi', value: 'Haldi' },
  { label: 'Engagement', value: 'Engagement' },
  { label: 'Baby Shower', value: 'Baby shower' },
  { label: 'Birthday', value: 'Birthday' },
  { label: 'Anniversary', value: 'Anniversary' },
  { label: 'Memorial / Remembrance', value: 'Memorial / Remembrance' },
];

export function CreateEventPage() {
  const { isAuthenticated, authenticating, startDemoSession, openAuthModal, upsertEventInList } =
    useAuth();
  const toast = useToast();
  const navigate = useNavigate();

  const [eventState, setEventState] = useState<EventState>('live');
  const [functionType, setFunctionType] = useState<FunctionType>('Wedding reception');
  const [customFunctionLabel, setCustomFunctionLabel] = useState('');
  const [title, setTitle] = useState('');
  const [hostName, setHostName] = useState('');
  const [eventDate, setEventDate] = useState('');
  const [venue, setVenue] = useState('');
  const [welcomeLine, setWelcomeLine] = useState('A day to remember, moments to keep.');

  const [publicLinkEnabled, setPublicLinkEnabled] = useState(true);
  const [faceSearchEnabled, setFaceSearchEnabled] = useState(true);
  const [galleryBrowseEnabled, setGalleryBrowseEnabled] = useState(false);
  const [strictFaceIsolation, setStrictFaceIsolation] = useState(true);
  const [crossEventArchiveEnabled, setCrossEventArchiveEnabled] = useState(false);
  const [pin, setPin] = useState('');
  const [retentionDays, setRetentionDays] = useState(30);

  const [pinError, setPinError] = useState<string | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const effectiveEventLabel =
    functionType === 'Other' && customFunctionLabel.trim()
      ? customFunctionLabel.trim()
      : customFunctionLabel.trim() || functionType;

  async function submitEvent(nextRoute: '/' | '/banner' | '/archive/import') {
    setPinError(null);
    setFormError(null);

    if (!isAuthenticated) {
      openAuthModal('signin');
      return;
    }

    const trimmedTitle = title.trim();
    const trimmedHost = hostName.trim();
    if (!trimmedTitle) {
      setFormError('Please enter a project or celebration name.');
      return;
    }
    if (!trimmedHost) {
      setFormError('Please enter the host, family, or organizer name.');
      return;
    }
    const cleanPin = pin.trim();
    if (cleanPin && !/^\d{4}$/.test(cleanPin)) {
      setPinError('Guest PIN must be exactly 4 digits (for example, 4821).');
      return;
    }

    const payload: CreateEventRequest = {
      title: trimmedTitle,
      function_type: functionType,
      custom_function_label: customFunctionLabel.trim() || null,
      host_name: trimmedHost,
      event_date: eventDate || null,
      venue: venue.trim() || null,
      welcome_line: welcomeLine.trim() || null,
      event_state: eventState,
      publish_state: 'published',
      cross_event_archive_enabled: crossEventArchiveEnabled,
      public_link_enabled: publicLinkEnabled,
      face_search_enabled: faceSearchEnabled,
      gallery_browse_enabled: galleryBrowseEnabled,
      strict_face_isolation: strictFaceIsolation,
      pin: cleanPin || null,
      retention_days: retentionDays,
      banner_config_json: {
        template: DEFAULT_BANNER_TEMPLATE,
        palette: BANNER_DEFAULT_PALETTES[DEFAULT_BANNER_TEMPLATE],
        instruction: 'Scan here, get your photos',
        tagline: 'Capture · Cherish · Relive',
        event_label: effectiveEventLabel,
        font_style: 'script',
        show_short_url: true,
        kicker: 'Moments gathered in one place',
        footer_subline: 'Your moments, gathered in one place',
        paper_size: 'A3',
      },
      guest_page_config_json: {
        ...DEFAULT_GUEST_PAGE_CONFIG,
        welcome_body:
          welcomeLine.trim() ||
          DEFAULT_GUEST_PAGE_CONFIG.welcome_body,
      },
    };

    setSubmitting(true);
    try {
      const res = await api.createEvent(payload);
      upsertEventInList(res.event);
      toast.success('Event created', `${res.event.title} is ready with a private QR slug.`);
      if (nextRoute === '/archive/import') {
        navigate(`/archive/import?eventId=${encodeURIComponent(res.event.id)}`);
      } else {
        navigate(nextRoute);
      }
    } catch (err) {
      const msg = err instanceof SnapSphereApiError ? err.message : 'Could not create event.';
      setFormError(msg);
      toast.error('Create event failed', msg);
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <div className="min-w-0 space-y-7">
      <PageHeader
        breadcrumbs={[{ label: 'Workspace', to: '/' }, { label: 'Create event' }]}
        title="Create your event"
        description="Set up a live gathering or a memory archive for past photos. You get a ready-to-share photographer link and a printable guest QR right away."
      />

      {!isAuthenticated && (
        <Panel
          title="Host account required"
          description="Sign in or launch the Demo Studio to save and publish your new event."
          action={
            <div className="flex flex-wrap gap-2.5">
              <Button variant="secondary" onClick={() => openAuthModal('signin')}>
                Sign in
              </Button>
              <Button
                variant="gold"
                loading={authenticating}
                onClick={() => void startDemoSession()}
                leftIcon={<Sparkles className="h-4 w-4" aria-hidden="true" />}
              >
                Enter Demo Studio
              </Button>
            </div>
          }
        >
          <p className="text-[14px] text-[#594B69]">
            You can fill out the fields below and start Demo Studio whenever you are ready to save.
          </p>
        </Panel>
      )}

      <div className="max-w-4xl space-y-6">
        {/* Main Form Panel */}
        <Panel>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void submitEvent(eventState === 'archived' ? '/archive/import' : '/banner');
            }}
            className="space-y-6"
          >
            {/* Event Mode Selector */}
            <div>
              <h2 className="font-serif-studio text-[22px] font-medium text-[#241238]">
                Event mode
              </h2>
              <p className="mt-1 text-[14px] text-[#594B69]">
                Choose whether this project is a live or upcoming gathering, or a past event
                imported from pen drive / USB storage.
              </p>

              <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-3">
                {(
                  [
                    {
                      id: 'live',
                      title: 'Live event',
                      desc: 'Active celebration with instant QR scans & photographer uploads.',
                    },
                    {
                      id: 'upcoming',
                      title: 'Upcoming event',
                      desc: 'Prepare banner, QR, and guest welcome page ahead of the date.',
                    },
                    {
                      id: 'archived',
                      title: 'Past event / archive',
                      desc: 'Import historic USB folders and publish a searchable archive QR.',
                    },
                  ] as const
                ).map((mode) => {
                  const active = eventState === mode.id;
                  return (
                    <button
                      key={mode.id}
                      type="button"
                      onClick={() => setEventState(mode.id)}
                      aria-pressed={active}
                      className={cn(
                        'cursor-pointer rounded-[8px] border p-3.5 text-left transition-colors duration-150',
                        active
                          ? 'border-[#513078] bg-[#E9E0F1]/70 text-[#241238]'
                          : 'border-[#E0D6EA] bg-white text-[#241238] hover:border-[#C9BBD8] hover:bg-[#F8F5EF]'
                      )}
                    >
                      <p className="text-[14px] font-semibold text-[#241238]">{mode.title}</p>
                      <p className="mt-1 text-[12px] leading-[1.45] text-[#594B69]">{mode.desc}</p>
                    </button>
                  );
                })}
              </div>
            </div>

            <Divider />

            <div>
              <h2 className="font-serif-studio text-[22px] font-medium text-[#241238]">
                Event details
              </h2>
              <p className="mt-1 text-[14px] text-[#594B69]">
                Pick a celebration below or type your own name — works for joyful milestones and
                remembrance gatherings alike.
              </p>

              {/* Quick one-tap celebration chips */}
              <div className="mt-4">
                <p className="mb-2 text-[12px] font-medium text-[#594B69]">Quick pick</p>
                <div className="flex flex-wrap gap-2" role="group" aria-label="Popular celebration types">
                  {QUICK_CELEBRATION_CHIPS.map((chip) => {
                    const active = functionType === chip.value;
                    return (
                      <button
                        key={chip.value}
                        type="button"
                        aria-pressed={active}
                        onClick={() => {
                          setFunctionType(chip.value);
                          if (functionType === 'Other') {
                            setCustomFunctionLabel('');
                          }
                        }}
                        className={cn(
                          'min-h-[38px] max-w-full cursor-pointer rounded-full border px-3.5 py-1.5 text-[13px] font-medium transition-colors duration-150',
                          active
                            ? 'border-[#513078] bg-[#513078] text-white'
                            : 'border-[#C9BBD8] bg-white text-[#241238] hover:border-[#513078] hover:bg-[#F2ECF8]'
                        )}
                      >
                        {chip.label}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field label="Function type" htmlFor="ev-function-type" required>
                  <select
                    id="ev-function-type"
                    value={functionType}
                    onChange={(e) => setFunctionType(e.target.value as FunctionType)}
                    className={fieldSelectClassName}
                  >
                    {PRESET_FUNCTION_TYPES.map((preset) => (
                      <option key={preset} value={preset}>
                        {preset}
                      </option>
                    ))}
                  </select>
                </Field>

                <Field
                  label={
                    functionType === 'Other'
                      ? 'Custom function name'
                      : 'Custom banner label (optional)'
                  }
                  htmlFor="ev-custom-label"
                  hint="Overrides the event type label printed on your banner."
                  required={functionType === 'Other'}
                >
                  <input
                    id="ev-custom-label"
                    type="text"
                    maxLength={80}
                    value={customFunctionLabel}
                    onChange={(e) => setCustomFunctionLabel(e.target.value)}
                    placeholder={
                      functionType === 'Other'
                        ? 'e.g. Housewarming, Alumni Reunion'
                        : 'Optional custom label'
                    }
                    required={functionType === 'Other'}
                    className={fieldInputClassName}
                  />
                </Field>

                <Field label="Project / event name" htmlFor="ev-title" required>
                  <input
                    id="ev-title"
                    type="text"
                    maxLength={120}
                    value={title}
                    onChange={(e) => setTitle(e.target.value)}
                    placeholder="Gangotri & Sambasiva, or Aarav's 30th"
                    required
                    className={fieldInputClassName}
                  />
                </Field>

                <Field label="Host, family, or organizer name" htmlFor="ev-host-name" required>
                  <input
                    id="ev-host-name"
                    type="text"
                    maxLength={120}
                    value={hostName}
                    onChange={(e) => setHostName(e.target.value)}
                    placeholder="The Rao Family / Studio Organisers"
                    required
                    className={fieldInputClassName}
                  />
                </Field>

                <Field label="Event date (optional)" htmlFor="ev-date">
                  <input
                    id="ev-date"
                    type="date"
                    value={eventDate}
                    onChange={(e) => setEventDate(e.target.value)}
                    className={fieldInputClassName}
                  />
                </Field>

                <Field label="Venue (optional)" htmlFor="ev-venue">
                  <input
                    id="ev-venue"
                    type="text"
                    maxLength={160}
                    value={venue}
                    onChange={(e) => setVenue(e.target.value)}
                    placeholder="Grand Pavilion, Hyderabad"
                    className={fieldInputClassName}
                  />
                </Field>
              </div>

              <div className="mt-4">
                <Field
                  label="Welcome line for guests (optional)"
                  htmlFor="ev-welcome-line"
                  hint="A warm note guests see when they scan your QR code. You can edit it anytime."
                >
                  <textarea
                    id="ev-welcome-line"
                    rows={2}
                    maxLength={240}
                    value={welcomeLine}
                    onChange={(e) => setWelcomeLine(e.target.value)}
                    className={fieldTextareaClassName}
                  />
                </Field>
              </div>
            </div>

            <Divider />

            <div>
              <h2 className="font-serif-studio text-[22px] font-medium text-[#241238]">
                Guest access & privacy
              </h2>
              <p className="mt-1 text-[14px] text-[#594B69]">
                Strict face isolation is enabled by default so guests only view and download photos
                containing their own face.
              </p>

              <div className="mt-5 divide-y divide-[#E0D6EA] border-y border-[#E0D6EA]">
                <div className="py-3.5">
                  <Switch
                    checked={publicLinkEnabled}
                    onChange={setPublicLinkEnabled}
                    label="Public event link"
                    description="Allow anyone with the event QR URL to open the guest landing page."
                  />
                </div>
                <div className="py-3.5">
                  <Switch
                    checked={faceSearchEnabled}
                    onChange={setFaceSearchEnabled}
                    label="Face-match selfie search"
                    description="Guests opt in with a live selfie (discarded immediately from memory) to find their photos."
                  />
                </div>
                <div className="py-3.5">
                  <Switch
                    checked={strictFaceIsolation}
                    onChange={(next) => {
                      setStrictFaceIsolation(next);
                      if (next) setGalleryBrowseEnabled(false);
                    }}
                    label="Strict face isolation"
                    description="Every thumbnail, original download, and ZIP request requires a valid face-search session token."
                  />
                </div>
                <div className="py-3.5">
                  <Switch
                    checked={galleryBrowseEnabled}
                    onChange={(next) => {
                      setGalleryBrowseEnabled(next);
                      if (next) setStrictFaceIsolation(false);
                    }}
                    label="Allow full gallery browsing fallback"
                    description="Off by default. Turn on only if guests should browse all published event photos without a selfie."
                  />
                </div>
                <div className="py-3.5">
                  <Switch
                    checked={crossEventArchiveEnabled}
                    onChange={setCrossEventArchiveEnabled}
                    label="Include in cross-event memory archive"
                    description="Opt-in. When enabled here and by the guest, searches can also return matching photos from your other published archive events."
                  />
                </div>
              </div>

              <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <Field
                  label="Optional 4-digit guest PIN"
                  htmlFor="ev-pin"
                  hint="Adds a venue passcode before face search or gallery access. Leave blank for scan-and-go."
                  error={pinError}
                >
                  <div className="relative">
                    <input
                      id="ev-pin"
                      type="text"
                      inputMode="numeric"
                      pattern="\d{4}"
                      maxLength={4}
                      value={pin}
                      onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 4))}
                      placeholder="e.g. 4821"
                      className={fieldInputClassName}
                    />
                    <Lock
                      className="pointer-events-none absolute top-1/2 right-3.5 h-4 w-4 -translate-y-1/2 text-[#594B69]"
                      aria-hidden="true"
                    />
                  </div>
                </Field>

                <Field
                  label="Auto-retention window"
                  htmlFor="ev-retention"
                  hint="Past event dates never expire published QRs automatically; retention sets archive lifecycle."
                >
                  <select
                    id="ev-retention"
                    value={retentionDays}
                    onChange={(e) => setRetentionDays(Number(e.target.value))}
                    className={fieldSelectClassName}
                  >
                    <option value={14}>14 days</option>
                    <option value={30}>30 days (recommended)</option>
                    <option value={90}>90 days</option>
                    <option value={365}>365 days</option>
                    <option value={1825}>5 years (long-term archive)</option>
                  </select>
                </Field>
              </div>
            </div>

            {formError && (
              <p
                role="alert"
                className="rounded-[8px] border border-[#EBBEC6] bg-[#FBEBEF] px-4 py-3 text-[13px] font-medium text-[#8B2032]"
              >
                {formError}
              </p>
            )}

            <Divider />

            <div className="flex flex-col-reverse gap-3 sm:flex-row sm:items-center sm:justify-between">
              <Button
                type="button"
                variant="secondary"
                disabled={submitting}
                onClick={() => void submitEvent('/')}
              >
                Save & return to overview
              </Button>
              <div className="flex flex-wrap gap-2.5">
                {eventState !== 'archived' ? (
                  <Button
                    type="submit"
                    variant="primary"
                    loading={submitting}
                    rightIcon={<ArrowRight className="h-4 w-4" aria-hidden="true" />}
                  >
                    Create event & design studio
                  </Button>
                ) : (
                  <>
                    <Button
                      type="button"
                      variant="secondary"
                      disabled={submitting}
                      onClick={() => void submitEvent('/banner')}
                    >
                      Save & design banner
                    </Button>
                    <Button
                      type="submit"
                      variant="primary"
                      loading={submitting}
                      leftIcon={<Usb className="h-4 w-4" aria-hidden="true" />}
                    >
                      Create & import USB folder
                    </Button>
                  </>
                )}
              </div>
            </div>
          </form>
        </Panel>

        {/* Guide Summary Strip */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <Panel
            title="Your event, one link"
            description="SnapSphere keeps host ownership, camera or USB uploads, and guest delivery cleanly separated."
          >
            <ol className="space-y-4">
              <li className="flex items-start gap-3">
                <span className="font-mono-studio flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#E9E0F1] text-[12px] font-semibold text-[#513078]">
                  1
                </span>
                <div>
                  <p className="text-[14px] font-medium text-[#241238]">Create live or archive</p>
                  <p className="mt-0.5 text-[13px] text-[#594B69]">
                    Defaults to Royal Purple & Gold editorial styling with strict face isolation.
                  </p>
                </div>
              </li>
              <li className="flex items-start gap-3">
                <span className="font-mono-studio flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#E9E0F1] text-[12px] font-semibold text-[#513078]">
                  2
                </span>
                <div>
                  <p className="text-[14px] font-medium text-[#241238]">Customize banner & page</p>
                  <p className="mt-0.5 text-[13px] text-[#594B69]">
                    Set text hierarchy, guest page theme, and live status notices in Banner & Page
                    Studio.
                  </p>
                </div>
              </li>
              <li className="flex items-start gap-3">
                <span className="font-mono-studio flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[#E9E0F1] text-[12px] font-semibold text-[#513078]">
                  3
                </span>
                <div>
                  <p className="text-[14px] font-medium text-[#241238]">Upload & publish QR</p>
                  <p className="mt-0.5 text-[13px] text-[#594B69]">
                    Invite a photographer for live events or import a connected USB drive folder for
                    past memories.
                  </p>
                </div>
              </li>
            </ol>
          </Panel>

          <aside className="rounded-[12px] border border-[#E3C996] bg-[#F7ECDA] p-5 text-[13px] leading-[1.55] text-[#6C4712]">
            <div className="flex items-center gap-2 font-semibold text-[#241238]">
              <Archive className="h-4 w-4 text-[#6C4712]" aria-hidden="true" />
              <span>Archive QR persistence</span>
            </div>
            <p className="mt-1.5">
              Passing an event date never disables a published QR code. Past events remain
              searchable until you explicitly click Deactivate QR.
            </p>
          </aside>

          <aside className="rounded-[12px] border border-[#E0D6EA] bg-[#E9E0F1]/55 p-5 text-[13px] leading-[1.55] text-[#241238]">
            <div className="flex items-center gap-2 font-semibold text-[#241238]">
              <ShieldCheck className="h-4 w-4 text-[#513078]" aria-hidden="true" />
              <span>Account email vs Google Drive</span>
            </div>
            <p className="mt-1.5 text-[#594B69]">
              Your sign-in email identifies your host account. To archive originals in Google
              Drive, connect Drive OAuth inside Storage & backup.
            </p>
          </aside>
        </div>
      </div>
    </div>
  );
}
