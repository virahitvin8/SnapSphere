# SnapSphere Brand Identity

## Brand idea
SnapSphere is the personal photo-delivery layer for a live celebration and its archive: guests scan once, identify their own moments, and download the originals they want.

## Primary mark
The circular aperture-and-orbit symbol represents photography, a sphere of shared event memories, and the return of each guest to their own moments. The wordmark uses an editorial serif direction to fit the premium Western visual system.

## Approved palette
| Token | Hex | Use |
|---|---|---|
| Royal Plum | #241238 | Main wordmark, dark canvas, navigation |
| Regal Purple | #513078 | Primary brand field and controls |
| Amethyst | #8060A8 | Secondary wordmark accent |
| Champagne Gold | #C8A45D | Aperture detail, keylines and premium accent |
| Warm Ivory | #F8F5EF | Preferred light logo background |
| Soft Lilac | #E9E0F1 | Quiet secondary surfaces |

## Files
- frontend/public/brand/snapsphere-logo.svg — horizontal primary lockup for light backgrounds.
- frontend/public/brand/snapsphere-icon.svg — square icon for app identity and compact placements.
- PNG exports are provided in the downloadable brand pack.

## Placement rules
- Keep clear space equal to at least the width of the small central lens.
- Do not stretch, skew, rotate, recolor, add glow, or shadow the master mark.
- Use the icon alone when the wordmark is too small to read.
- Do not use the horizontal lockup below 280 px wide.
- The horizontal lockup is designed for Warm Ivory, white, or another very light neutral background. On dark plum, use the icon alone or a separately designed reversed wordmark.
- Never place artwork inside a QR code's white quiet zone.

## In-app usage
```tsx
<img src="/brand/snapsphere-logo.svg" alt="SnapSphere — Scan, View, Download" width={360} height={96} />
<img src="/brand/snapsphere-icon.svg" alt="SnapSphere" width={48} height={48} />
```

## Existing design-system alignment
Keep frontend/DESIGN.md as the source of truth for UI colors, Newsreader display serif, DM Sans UI text, Allura/Great Vibes for event names only, and accessibility rules. This logo does not replace or loosen those rules.
