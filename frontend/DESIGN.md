---
name: SnapSphere Western Editorial Studio
description: Royal Plum (#241238), Regal Purple (#513078), Amethyst (#8060A8), Champagne Gold (#C8A45D), Warm Ivory (#F8F5EF), and Soft Lilac (#E9E0F1).
colors:
  paper: "#F8F5EF"
  paper-raised: "#FFFFFF"
  paper-deep: "#F2ECF8"
  soft-lilac: "#E9E0F1"
  royal-plum: "#241238"
  royal-plum-elevated: "#31194A"
  royal-plum-active: "#3F235E"
  royal-plum-border: "#4D2F6E"
  ink: "#241238"
  ink-muted: "#594B69"
  ink-on-dark: "#F8F5EF"
  ink-muted-on-dark: "#D7CCE3"
  ink-on-gold: "#241238"
  regal-purple: "#513078"
  regal-purple-hover: "#422563"
  amethyst: "#8060A8"
  champagne-gold: "#C8A45D"
  champagne-gold-hover: "#B9944C"
  border: "#E0D6EA"
  border-strong: "#C9BBD8"
  border-dark: "#4D2F6E"
  sage-ink: "#274A34"
  sage-bg: "#E4F0E8"
  sage-border: "#B8D2C0"
  amber-ink: "#6C4712"
  amber-bg: "#F7ECDA"
  amber-border: "#E3C996"
  crimson-ink: "#8B2032"
  crimson-bg: "#FBEBEF"
  crimson-border: "#EBBEC6"
  qr-bg: "#FFFFFF"
  qr-fg: "#191423"
  banner-royal-bg: "#241238"
  banner-royal-primary: "#513078"
  banner-royal-accent: "#C8A45D"
  banner-royal-text: "#F8F5EF"
  banner-wisteria-bg: "#e5e5ee"
  banner-wisteria-primary: "#f5e4eb"
  banner-wisteria-accent: "#3f354e"
  banner-wisteria-text: "#2e2940"
  banner-wisteria-border: "#8a7c98"
  banner-olive-bg: "#dce2d4"
  banner-olive-primary: "#eef0e8"
  banner-olive-accent: "#3d4a3a"
  banner-olive-text: "#2f3a2d"
  banner-olive-border: "#7d8c77"
  banner-midnight-bg: "#393046"
  banner-midnight-primary: "#635274"
  banner-midnight-accent: "#f1e8d7"
  banner-midnight-text: "#f5eee0"
  banner-midnight-border: "#c7a86a"
  banner-rose-bg: "#f3dce0"
  banner-rose-primary: "#fbede8"
  banner-rose-accent: "#684b58"
  banner-rose-text: "#4c3440"
  banner-rose-border: "#b58d99"
  banner-ivory-bg: "#efe7d6"
  banner-ivory-primary: "#fbf8f0"
  banner-ivory-accent: "#665239"
  banner-ivory-text: "#453624"
  banner-ivory-border: "#b39b71"
  banner-modern-bg: "#e6e2ed"
  banner-modern-primary: "#f7f4f7"
  banner-modern-accent: "#40364f"
  banner-modern-text: "#292234"
  banner-modern-border: "#7f7293"
  banner-temple-bg: "#fbf6ee"
  banner-temple-primary: "#5a1f42"
  banner-temple-accent: "#c6933c"
  banner-temple-text: "#3a1530"
typography:
  scale:
    "12": "0.75rem"
    "13": "0.8125rem"
    "14": "0.875rem"
    "15": "0.9375rem"
    "16": "1rem"
    "18": "1.125rem"
    "22": "1.375rem"
    "28": "1.75rem"
    "34": "2.125rem"
    "44": "2.75rem"
  serif:
    fontFamily: "'Newsreader', 'Newsreader Variable', Georgia, serif"
    fontStyle: "normal"
    fontWeight: 500
    lineHeight: 1.2
  script:
    fontFamily: "'Allura', 'Great Vibes', cursive"
    fontWeight: 400
    lineHeight: 1.15
  sans:
    fontFamily: "'DM Sans', 'DM Sans Variable', system-ui, -apple-system, sans-serif"
    fontWeight: 400
    lineHeight: 1.55
  mono:
    fontFamily: "'JetBrains Mono', ui-monospace, SFMono-Regular, monospace"
    fontWeight: 500
    lineHeight: 1.4
rounded:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  pill: "999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "16px"
  lg: "24px"
  xl: "32px"
  2xl: "48px"
components:
  button-primary:
    backgroundColor: "{colors.regal-purple}"
    textColor: "#FFFFFF"
    rounded: "{rounded.sm}"
    minHeight: "40px"
  button-gold:
    backgroundColor: "{colors.champagne-gold}"
    textColor: "{colors.ink-on-gold}"
    rounded: "{rounded.sm}"
    minHeight: "40px"
  panel:
    backgroundColor: "{colors.paper-raised}"
    borderColor: "{colors.border}"
    rounded: "{rounded.md}"
    padding: "{spacing.lg}"
  pill:
    rounded: "{rounded.pill}"
    fontSize: "{typography.scale.12}"
---

# SnapSphere Design System (`DESIGN.md`) — v1.1

## 1. Visual Direction: Premium Western Editorial (Royal Purple × Champagne Gold)

SnapSphere uses a disciplined luxury photography studio palette:
- **Royal Plum (`#241238`)**: Primary navigation rail, dark editorial hero banners, and dark poster canvas.
- **Regal Purple (`#513078`)**: Primary buttons, selected states, and active interactive accents.
- **Amethyst (`#8060A8`)**: Secondary highlights and active chips.
- **Champagne Gold (`#C8A45D`)**: Keylines, borders, studio icons, and gold highlight buttons.
- **Warm Ivory (`#F8F5EF`)**: Primary page background and guest light canvas.
- **Soft Lilac (`#E9E0F1`)**: Quiet panels, secondary surface fills, and subtle controls.

## 2. Color & Contrast Rules (WCAG AA >= 4.5:1 Verified)

- **Ink on Warm Ivory / White:** `#241238` on `#F8F5EF` (~15.7:1) and `#FFFFFF` (~16.4:1).
- **Muted Ink on Warm Ivory / Soft Lilac:** `#594B69` on `#F8F5EF` (~6.9:1) and `#E9E0F1` (~5.8:1).
- **Regal Purple Primary Button:** `#FFFFFF` on `#513078` (10.0:1).
- **Champagne Gold Discipline:** `#C8A45D` is NEVER set as small body text on pale ivory (`#F8F5EF`) or white (`#FFFFFF`). Use `#241238` Royal Plum ink on `#C8A45D` gold fills (7.0:1), or `#C8A45D` text/keylines on `#241238` Royal Plum surfaces (7.0:1).
- **QR Quiet Zone Invariant:** Every QR code renders `#191423` high-contrast modules inside an unobstructed `#FFFFFF` quiet zone. Never place patterns, florals, logos, or overlays inside the QR quiet zone.

## 3. Typography System

- **Display Serif:** `'Newsreader', Georgia, serif` — set upright (`font-style: normal`) for page titles (`28px` mobile / `34px` desktop) and panel headings (`22px`).
- **Banner Script (Hero Names Only):** `'Allura', 'Great Vibes', cursive` — reserved exclusively for event hero names inside printable banners and the guest event hero. Never used for QR instructions, body copy, or controls.
- **UI & Body:** `'DM Sans', system-ui, -apple-system, sans-serif` — `14px`–`15px` body copy, `13px`–`14px` controls, `12px` minimum floor for functional labels and metadata.
- **Monospace:** `'JetBrains Mono', ui-monospace, SFMono-Regular, monospace` — event slugs, checksums, timestamps, and tabular metrics.
- **Forbidden Fonts:** Inter, Roboto, Fraunces, Geist, Plus Jakarta Sans, Space Grotesk are banned.

## 4. Radii & Elevation

- **Radius Scale:** `4px` (`xs`), `8px` (`sm` for buttons/inputs), `12px` (`md` for panels/modals/poster frames), `16px` (`lg` for dark hero banners), `999px` (`pill` for status badges and switches).
- **Flat Surface Discipline:** Panels carry a crisp `1px solid #E0D6EA` hairline border with zero ambient drop shadow at rest. Elevation shadows are reserved exclusively for floating modals, toast alerts, and the live 2:3 print poster preview.

## 5. Anti-Slop Structural Guardrails

1. **Zero Nested Cards:** Never place bordered or shadowed cards inside a `Panel`. Use `Divider` hairlines (`1px solid #E0D6EA`), spacing, and typography instead.
2. **Zero Functional Text Under 12px:** All buttons, labels, metadata, pills, and navigation links are `>= 12px`.
3. **Zero Eyebrow Kickers Above Headings:** Do not stack tiny uppercase tracked eyebrow labels above `h1` or `h2` headings.
4. **Zero Icon-Tile Boxes Above Headings:** Do not stack rounded-square icon tiles above section titles. Place icons inline beside labels on the same horizontal axis.
5. **Zero Gradient Text, Neon Glows, or Decorative Pulsing Dots:** Use solid high-contrast colors; reserve motion strictly for genuine state transitions and live processing indicators.
6. **Accessible Heading Order & Layout Stability:** Never skip heading levels (`h1` -> `h2` -> `h3`), keep constant `1px` border geometry on hover so neighboring controls never shift, and pair `text-wrap: balance` on headings with `text-wrap: pretty` on body copy.
