import React, { forwardRef, useImperativeHandle, useMemo } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import QRCodeStyling from 'qr-code-styling';
import { jsPDF } from 'jspdf';
import {
  BANNER_DEFAULT_PALETTES,
  type BannerConfig,
  type BannerPaperSize,
  type BannerTemplate,
  type GuestBackgroundPreset,
  type GuestTextOrder,
} from '../types/snapsphere';
import { buildPublicEventUrl, cn, formatShortEventUrl } from './ui';

export interface BannerTemplateMeta {
  id: BannerTemplate;
  name: string;
  description: string;
  floralAsset: boolean;
  isDark: boolean;
}

export const BANNER_TEMPLATE_META: Record<BannerTemplate, BannerTemplateMeta> = {
  royal_purple_gold: {
    id: 'royal_purple_gold',
    name: 'Royal Purple & Gold',
    description: 'Art Deco editorial keylines',
    floralAsset: false,
    isDark: true,
  },
  wisteria: {
    id: 'wisteria',
    name: 'Wisteria Bloom',
    description: 'Watercolour florals',
    floralAsset: true,
    isDark: false,
  },
  olive: {
    id: 'olive',
    name: 'Olive Garden',
    description: 'Botanical minimal',
    floralAsset: false,
    isDark: false,
  },
  midnight: {
    id: 'midnight',
    name: 'Midnight Velvet',
    description: 'Dark, cinematic',
    floralAsset: false,
    isDark: true,
  },
  rose: {
    id: 'rose',
    name: 'Rose Atelier',
    description: 'Soft romantic',
    floralAsset: true,
    isDark: false,
  },
  ivory: {
    id: 'ivory',
    name: 'Ivory Monogram',
    description: 'Classic editorial',
    floralAsset: false,
    isDark: false,
  },
  modern: {
    id: 'modern',
    name: 'Modern Frame',
    description: 'Clean geometry',
    floralAsset: false,
    isDark: false,
  },
  temple: {
    id: 'temple',
    name: 'Temple Arch',
    description: 'Heritage arch & gold',
    floralAsset: false,
    isDark: false,
  },
};

export interface GuestBackgroundPresetMeta {
  id: GuestBackgroundPreset;
  name: string;
  description: string;
  bg: string;
  surface: string;
  text: string;
  muted: string;
  accent: string;
  border: string;
  isDark: boolean;
}

export const GUEST_BACKGROUND_PRESETS: Record<GuestBackgroundPreset, GuestBackgroundPresetMeta> = {
  royal_purple_gold: {
    id: 'royal_purple_gold',
    name: 'Royal Purple & Gold',
    description: 'Warm ivory surface with royal plum hero & champagne keylines',
    bg: '#F8F5EF',
    surface: '#FFFFFF',
    text: '#241238',
    muted: '#594B69',
    accent: '#513078',
    border: '#C8A45D',
    isDark: false,
  },
  ivory_editorial: {
    id: 'ivory_editorial',
    name: 'Ivory Editorial',
    description: 'Clean warm ivory paper with antique gold hairlines',
    bg: '#FBF8F0',
    surface: '#FFFFFF',
    text: '#453624',
    muted: '#665239',
    accent: '#665239',
    border: '#B39B71',
    isDark: false,
  },
  midnight_velvet: {
    id: 'midnight_velvet',
    name: 'Midnight Velvet',
    description: 'Deep aubergine canvas with luminous ivory typography',
    bg: '#241238',
    surface: '#31194A',
    text: '#F8F5EF',
    muted: '#D7CCE3',
    accent: '#C8A45D',
    border: '#4D2F6E',
    isDark: true,
  },
  rose_atelier: {
    id: 'rose_atelier',
    name: 'Rose Atelier',
    description: 'Soft rose-tinted linen with deep plum ink',
    bg: '#FBEDE8',
    surface: '#FFFFFF',
    text: '#4C3440',
    muted: '#684B58',
    accent: '#684B58',
    border: '#B58D99',
    isDark: false,
  },
  olive_botanical: {
    id: 'olive_botanical',
    name: 'Olive Botanical',
    description: 'Restrained sage-linen tones for garden venues',
    bg: '#EEF0E8',
    surface: '#FFFFFF',
    text: '#2F3A2D',
    muted: '#3D4A3A',
    accent: '#3D4A3A',
    border: '#7D8C77',
    isDark: false,
  },
  wisteria_bloom: {
    id: 'wisteria_bloom',
    name: 'Wisteria Bloom',
    description: 'Muted lavender porcelain with plum ink',
    bg: '#E9E0F1',
    surface: '#FFFFFF',
    text: '#241238',
    muted: '#594B69',
    accent: '#513078',
    border: '#8060A8',
    isDark: false,
  },
  temple_arch: {
    id: 'temple_arch',
    name: 'Temple Arch',
    description: 'Warm sandstone ivory with heritage maroon & gold',
    bg: '#FBF6EE',
    surface: '#FFFFFF',
    text: '#3A1530',
    muted: '#5A1F42',
    accent: '#5A1F42',
    border: '#C6933C',
    isDark: false,
  },
  modern_frame: {
    id: 'modern_frame',
    name: 'Modern Frame',
    description: 'Crisp lilac-white studio frame',
    bg: '#F7F4F7',
    surface: '#FFFFFF',
    text: '#241238',
    muted: '#594B69',
    accent: '#513078',
    border: '#C9BBD8',
    isDark: false,
  },
};

export const TEXT_ORDER_OPTIONS: Array<{
  id: GuestTextOrder;
  label: string;
  description: string;
}> = [
  {
    id: 'names_first',
    label: 'Names first',
    description: 'Leads with host or celebration names above the QR',
  },
  {
    id: 'event_first',
    label: 'Event title first',
    description: 'Leads with function category & title before scan prompt',
  },
  {
    id: 'welcome_first',
    label: 'Welcome first',
    description: 'Opens with your welcome message & tagline above the QR',
  },
  {
    id: 'scan_first',
    label: 'Scan instruction first',
    description: 'Classic venue standee prioritizing "Scan here, get your photos"',
  },
];

export const PAPER_SIZE_DIMENSIONS_MM: Record<
  BannerPaperSize,
  { label: string; widthMm: number; heightMm: number }
> = {
  A3: { label: 'A3 · 297 × 420 mm', widthMm: 297, heightMm: 420 },
  A2: { label: 'A2 · 420 × 594 mm', widthMm: 420, heightMm: 594 },
  A1: { label: 'A1 · 594 × 841 mm', widthMm: 594, heightMm: 841 },
  portrait_2x3: { label: 'Portrait 2:3 · 18 × 27 in', widthMm: 457.2, heightMm: 685.8 },
  tabletop: { label: 'Tabletop · 5 × 7 in', widthMm: 127, heightMm: 177.8 },
};

export interface BannerLayoutFields {
  qr_scale?: number;
  qr_offset_x?: number;
  qr_offset_y?: number;
  title_scale?: number;
  custom_lines?: string[];
}

export type BannerConfigWithLayout = BannerConfig & BannerLayoutFields;

export const BANNER_LAYOUT_LIMITS = {
  qrScaleMin: 0.6,
  qrScaleMax: 1.5,
  qrScaleStep: 0.1,
  qrOffsetMin: -120,
  qrOffsetMax: 120,
  qrOffsetStep: 12,
  titleScaleMin: 0.7,
  titleScaleMax: 1.4,
  titleScaleStep: 0.1,
  maxCustomLines: 4,
  maxCustomLineLength: 64,
} as const;

export interface NormalizedBannerLayout {
  qrScale: number;
  qrOffsetX: number;
  qrOffsetY: number;
  titleScale: number;
  customLines: string[];
}

function clampLayoutValue(value: number, min: number, max: number): number {
  if (!Number.isFinite(value)) return min;
  return Math.min(max, Math.max(min, value));
}

export function normalizeBannerLayout(config: BannerConfigWithLayout): NormalizedBannerLayout {
  const qrScale = Number(
    clampLayoutValue(
      config.qr_scale ?? 1,
      BANNER_LAYOUT_LIMITS.qrScaleMin,
      BANNER_LAYOUT_LIMITS.qrScaleMax
    ).toFixed(2)
  );
  const qrOffsetX = Math.round(
    clampLayoutValue(
      config.qr_offset_x ?? 0,
      BANNER_LAYOUT_LIMITS.qrOffsetMin,
      BANNER_LAYOUT_LIMITS.qrOffsetMax
    )
  );
  const qrOffsetY = Math.round(
    clampLayoutValue(
      config.qr_offset_y ?? 0,
      BANNER_LAYOUT_LIMITS.qrOffsetMin,
      BANNER_LAYOUT_LIMITS.qrOffsetMax
    )
  );
  const titleScale = Number(
    clampLayoutValue(
      config.title_scale ?? 1,
      BANNER_LAYOUT_LIMITS.titleScaleMin,
      BANNER_LAYOUT_LIMITS.titleScaleMax
    ).toFixed(2)
  );
  const customLines = Array.isArray(config.custom_lines)
    ? config.custom_lines
        .map((line) => (typeof line === 'string' ? line.trim() : ''))
        .filter(Boolean)
        .slice(0, BANNER_LAYOUT_LIMITS.maxCustomLines)
    : [];

  return { qrScale, qrOffsetX, qrOffsetY, titleScale, customLines };
}

export function hasCustomBannerLayout(config: BannerConfigWithLayout): boolean {
  const layout = normalizeBannerLayout(config);
  return (
    Math.abs(layout.qrScale - 1) > 0.001 ||
    layout.qrOffsetX !== 0 ||
    layout.qrOffsetY !== 0 ||
    Math.abs(layout.titleScale - 1) > 0.001 ||
    layout.customLines.length > 0
  );
}

export interface BannerRenderProps {
  title: string;
  slug: string;
  functionType: string;
  config: BannerConfigWithLayout;
  textOrder?: GuestTextOrder;
  guestUrl?: string;
  className?: string;
}

export interface BannerCanvasHandle {
  exportPng: () => Promise<void>;
  exportQrSvg: () => Promise<void>;
  exportBannerSvg: () => Promise<void>;
  exportClientPdf: (paperSize?: BannerPaperSize) => Promise<void>;
}

function deriveMonogram(title: string): string {
  const words = title
    .replace(/[&+·]/g, ' ')
    .split(/\s+/)
    .map((w) => w.trim())
    .filter(Boolean);
  if (words.length === 0) return 'SS';
  if (words.length === 1) return words[0].slice(0, 2).toUpperCase();
  return `${words[0][0] ?? ''}${words[1][0] ?? ''}`.toUpperCase();
}

function resolvePalette(config: BannerConfig) {
  const defaults =
    BANNER_DEFAULT_PALETTES[config.template] ?? BANNER_DEFAULT_PALETTES.royal_purple_gold;
  return {
    background: config.palette?.background || defaults.background,
    primary: config.palette?.primary || defaults.primary,
    accent: config.palette?.accent || defaults.accent,
    text: config.palette?.text || defaults.text || config.palette?.accent || defaults.accent,
    border: config.palette?.border || defaults.border || config.palette?.accent || defaults.accent,
  };
}

function isDarkTemplate(template: BannerTemplate): boolean {
  return template === 'royal_purple_gold' || template === 'midnight';
}

function getHeroFontFamily(fontStyle: BannerConfig['font_style']): string {
  switch (fontStyle) {
    case 'editorial':
      return "'Newsreader', Georgia, serif";
    case 'modern':
      return "'DM Sans', system-ui, sans-serif";
    case 'classic':
      return "'Newsreader', Georgia, serif";
    case 'script':
    default:
      return "'Allura', 'Great Vibes', cursive";
  }
}

function getHeroFontStackCanvas(fontStyle: BannerConfig['font_style']): {
  family: string;
  weight: string;
  sizePx: number;
  uppercase?: boolean;
} {
  switch (fontStyle) {
    case 'editorial':
      return { family: 'Newsreader, Georgia, serif', weight: '500', sizePx: 102 };
    case 'modern':
      return { family: '"DM Sans", sans-serif', weight: '600', sizePx: 88 };
    case 'classic':
      return { family: 'Newsreader, Georgia, serif', weight: '500', sizePx: 90, uppercase: true };
    case 'script':
    default:
      return { family: 'Allura, "Great Vibes", cursive', weight: '400', sizePx: 136 };
  }
}

async function loadImageSafe(src: string): Promise<HTMLImageElement | null> {
  return new Promise((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = src;
  });
}

function drawRoundedRectPath(
  ctx: CanvasRenderingContext2D,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number
) {
  const radius = Math.min(r, w / 2, h / 2);
  ctx.beginPath();
  ctx.moveTo(x + radius, y);
  ctx.arcTo(x + w, y, x + w, y + h, radius);
  ctx.arcTo(x + w, y + h, x, y + h, radius);
  ctx.arcTo(x, y + h, x, y, radius);
  ctx.arcTo(x, y, x + w, y, radius);
  ctx.closePath();
}

function wrapTextLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number,
  maxLines = 2
): string[] {
  const words = text.trim().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i += 1) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
      if (lines.length === maxLines - 1) {
        const rest = words.slice(i).join(' ');
        lines.push(rest);
        return lines;
      }
    }
  }
  lines.push(current);
  return lines;
}

export async function generateQrBlob(
  url: string,
  extension: 'png' | 'svg',
  size = 640,
  margin = 0
): Promise<Blob> {
  const qr = new QRCodeStyling({
    type: extension === 'svg' ? 'svg' : 'canvas',
    width: size,
    height: size,
    margin,
    data: url,
    qrOptions: {
      errorCorrectionLevel: 'H',
      mode: 'Byte',
    },
    dotsOptions: {
      type: 'square',
      color: '#191423',
    },
    cornersSquareOptions: {
      type: 'square',
      color: '#191423',
    },
    cornersDotOptions: {
      type: 'square',
      color: '#191423',
    },
    backgroundOptions: {
      color: '#ffffff',
    },
  });

  const raw = await qr.getRawData(extension);
  if (!raw) {
    throw new Error('Unable to generate QR artwork.');
  }
  if (raw instanceof Blob) return raw;
  return new Blob([new Uint8Array(raw)], {
    type: extension === 'svg' ? 'image/svg+xml' : 'image/png',
  });
}

export async function renderBannerToCanvas({
  title,
  slug,
  functionType,
  config,
  textOrder = 'scan_first',
  guestUrl,
}: BannerRenderProps): Promise<HTMLCanvasElement> {
  const width = 1600;
  const height = 2400;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('Canvas 2D context is unavailable.');

  if (typeof document !== 'undefined' && document.fonts?.ready) {
    try {
      await document.fonts.ready;
    } catch {
      // continue
    }
  }

  const palette = resolvePalette(config);
  const layout = normalizeBannerLayout(config);
  const template = config.template;
  const dark = isDarkTemplate(template);
  const resolvedUrl = guestUrl || buildPublicEventUrl(slug);
  const shortUrl = formatShortEventUrl(slug);

  // 1. Base Gradient / Ground
  const bgGrad = ctx.createLinearGradient(0, 0, 0, height);
  if (template === 'royal_purple_gold') {
    bgGrad.addColorStop(0, palette.background);
    bgGrad.addColorStop(0.5, '#31194A');
    bgGrad.addColorStop(1, palette.background);
  } else if (template === 'midnight') {
    bgGrad.addColorStop(0, palette.background);
    bgGrad.addColorStop(0.5, '#2d2539');
    bgGrad.addColorStop(1, palette.background);
  } else {
    bgGrad.addColorStop(0, palette.background);
    bgGrad.addColorStop(0.48, palette.primary);
    bgGrad.addColorStop(1, palette.background);
  }
  ctx.fillStyle = bgGrad;
  ctx.fillRect(0, 0, width, height);

  // 2. Floral Layer (optional Wisteria & Rose only)
  if (template === 'wisteria' || template === 'rose') {
    const floralImg = await loadImageSafe('/assets/floral-frame.png');
    if (floralImg) {
      ctx.save();
      ctx.globalAlpha = template === 'rose' ? 0.65 : 0.92;
      ctx.drawImage(floralImg, 0, 0, width, height);
      ctx.restore();
    }
  }

  // 3. Template Frame / Art Deco Keylines
  ctx.save();
  if (template === 'royal_purple_gold') {
    const gold = palette.accent || '#C8A45D';
    // Outer champagne keyline
    ctx.strokeStyle = gold;
    ctx.lineWidth = 4;
    ctx.strokeRect(72, 72, width - 144, height - 144);
    // Inner fine keyline
    ctx.lineWidth = 1.8;
    ctx.strokeRect(98, 98, width - 196, height - 196);
    // Art Deco stepped corner brackets & diamonds
    ctx.lineWidth = 4;
    const step = 64;
    const corners: Array<[number, number, number, number]> = [
      [72, 72, 1, 1],
      [width - 72, 72, -1, 1],
      [72, height - 72, 1, -1],
      [width - 72, height - 72, -1, -1],
    ];
    for (const [cx, cy, dx, dy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx + dx * step, cy + dy * 26);
      ctx.lineTo(cx + dx * 26, cy + dy * 26);
      ctx.lineTo(cx + dx * 26, cy + dy * step);
      ctx.stroke();

      // Tiny corner diamond
      ctx.fillStyle = gold;
      ctx.beginPath();
      ctx.moveTo(cx + dx * 26, cy + dy * 14);
      ctx.lineTo(cx + dx * 36, cy + dy * 26);
      ctx.lineTo(cx + dx * 26, cy + dy * 38);
      ctx.lineTo(cx + dx * 16, cy + dy * 26);
      ctx.closePath();
      ctx.fill();
    }
  } else if (template === 'temple') {
    ctx.strokeStyle = palette.primary;
    ctx.lineWidth = 28;
    ctx.strokeRect(42, 42, width - 84, height - 84);
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 6;
    ctx.strokeRect(80, 80, width - 160, height - 160);
    ctx.beginPath();
    ctx.moveTo(140, 2200);
    ctx.lineTo(140, 520);
    ctx.bezierCurveTo(140, 240, 500, 140, width / 2, 130);
    ctx.bezierCurveTo(width - 500, 140, width - 140, 240, width - 140, 520);
    ctx.lineTo(width - 140, 2200);
    ctx.closePath();
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 4;
    ctx.stroke();
  } else if (template === 'modern') {
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = 4;
    ctx.strokeRect(96, 96, width - 192, height - 192);
    const len = 72;
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 8;
    const corners: Array<[number, number, number, number]> = [
      [74, 74, 1, 1],
      [width - 74, 74, -1, 1],
      [74, height - 74, 1, -1],
      [width - 74, height - 74, -1, -1],
    ];
    for (const [cx, cy, dx, dy] of corners) {
      ctx.beginPath();
      ctx.moveTo(cx, cy + dy * len);
      ctx.lineTo(cx, cy);
      ctx.lineTo(cx + dx * len, cy);
      ctx.stroke();
    }
  } else if (template === 'olive') {
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = 4;
    ctx.strokeRect(92, 92, width - 184, height - 184);
    ctx.strokeStyle = palette.accent;
    ctx.lineWidth = 3;
    for (const [ox, oy, sx, sy] of [
      [130, 130, 1, 1],
      [width - 130, 130, -1, 1],
      [130, height - 130, 1, -1],
      [width - 130, height - 130, -1, -1],
    ]) {
      ctx.beginPath();
      ctx.moveTo(ox, oy + sy * 140);
      ctx.quadraticCurveTo(ox + sx * 10, oy + sy * 10, ox + sx * 140, oy);
      ctx.stroke();
    }
  } else {
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = 3;
    ctx.strokeRect(88, 88, width - 176, height - 176);
    if (template === 'midnight' || template === 'ivory') {
      ctx.lineWidth = 1.5;
      ctx.strokeRect(110, 110, width - 220, height - 220);
    }
  }
  ctx.restore();

  // 4. Ivory Monogram Crest (optional)
  let topStartY = 230;
  if (template === 'ivory') {
    const monogram = deriveMonogram(title);
    ctx.save();
    ctx.strokeStyle = palette.border;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(width / 2, 220, 54, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = palette.accent;
    ctx.font = '500 40px Newsreader, Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(monogram, width / 2, 222);
    ctx.restore();
    topStartY = 320;
  }

  ctx.textAlign = 'center';

  const kickerText = (config.kicker || '').trim();
  const instructionText = config.instruction?.trim() || 'Scan here, get your photos';
  const baseHeroFont = getHeroFontStackCanvas(config.font_style);
  const heroFont = {
    ...baseHeroFont,
    sizePx: Math.round(baseHeroFont.sizePx * layout.titleScale),
  };
  const heroText = heroFont.uppercase
    ? (title || 'Celebration').toUpperCase()
    : title || 'Celebration';
  const labelText = (config.event_label || functionType || 'Celebration').trim().toUpperCase();
  const taglineText = config.tagline?.trim() || 'Capture · Cherish · Relive';
  const sublineText = config.footer_subline?.trim() || 'Your moments, gathered in one place';
  const secondaryTone =
    template === 'royal_purple_gold'
      ? '#C8A45D'
      : dark
        ? '#C8A45D'
        : palette.accent;
  const mutedTone = dark ? '#D7CCE3' : palette.accent;
  const primaryTextTone = dark ? '#F8F5EF' : palette.text;
  const ruleColor =
    template === 'royal_purple_gold' || dark || template === 'temple'
      ? '#C8A45D'
      : palette.border;

  const drawRule = (y: number) => {
    ctx.strokeStyle = ruleColor;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(width / 2 - 180, y);
    ctx.lineTo(width / 2 + 180, y);
    ctx.stroke();
  };

  const drawHeroTitle = (startY: number): number => {
    ctx.fillStyle = primaryTextTone;
    ctx.font = `${heroFont.weight} ${heroFont.sizePx}px ${heroFont.family}`;
    const lines = wrapTextLines(ctx, heroText, 1140, 2);
    let y = startY;
    for (const line of lines) {
      ctx.fillText(line, width / 2, y);
      y += heroFont.sizePx * 1.02;
    }
    return y;
  };

  const drawInstruction = (startY: number, sizePx = 78): number => {
    ctx.fillStyle = primaryTextTone;
    ctx.font = `italic 400 ${sizePx}px Newsreader, Georgia, serif`;
    const lines = wrapTextLines(ctx, instructionText, 1020, 2);
    let y = startY;
    for (const line of lines) {
      ctx.fillText(line, width / 2, y);
      y += sizePx * 1.15;
    }
    return y;
  };

  const drawCustomLines = (startY: number, compact = false): number => {
    if (layout.customLines.length === 0) return startY;
    const fontSize = compact || layout.customLines.length >= 3 ? 25 : 28;
    const step = compact || layout.customLines.length >= 3 ? 34 : 38;
    ctx.fillStyle = mutedTone;
    ctx.font = `500 ${fontSize}px "DM Sans", sans-serif`;
    let y = startY;
    for (const line of layout.customLines) {
      if (y > 2248) break;
      const truncated =
        ctx.measureText(line).width > 1180
          ? `${line.slice(0, 56).trim()}…`
          : line;
      ctx.fillText(truncated, width / 2, y);
      y += step;
    }
    return y;
  };

  // 5. Top Composition Slot (before center QR quiet zone)
  if (textOrder === 'names_first') {
    let y = topStartY;
    if (kickerText) {
      ctx.fillStyle = secondaryTone;
      ctx.font = '600 26px "DM Sans", sans-serif';
      ctx.fillText(kickerText.toUpperCase(), width / 2, y);
      y += 118;
    } else {
      y += 80;
    }
    const afterTitle = drawHeroTitle(y);
    ctx.fillStyle = secondaryTone;
    ctx.font = '600 28px "DM Sans", sans-serif';
    ctx.fillText(labelText, width / 2, afterTitle + 10);
    drawRule(afterTitle + 54);
  } else if (textOrder === 'event_first') {
    let y = topStartY;
    ctx.fillStyle = secondaryTone;
    ctx.font = '600 30px "DM Sans", sans-serif';
    ctx.fillText(labelText, width / 2, y);
    y += 48;
    if (kickerText) {
      ctx.fillStyle = mutedTone;
      ctx.font = '500 26px "DM Sans", sans-serif';
      ctx.fillText(kickerText, width / 2, y);
      y += 112;
    } else {
      y += 84;
    }
    const afterTitle = drawHeroTitle(y);
    drawRule(afterTitle + 14);
  } else if (textOrder === 'welcome_first') {
    let y = topStartY;
    ctx.fillStyle = secondaryTone;
    ctx.font = '500 44px Newsreader, Georgia, serif';
    ctx.fillText(taglineText, width / 2, y);
    y += 52;
    ctx.fillStyle = mutedTone;
    ctx.font = '400 28px "DM Sans", sans-serif';
    ctx.fillText(sublineText, width / 2, y);
    y += 130;
    const afterTitle = drawHeroTitle(y);
    drawRule(afterTitle + 12);
  } else {
    // scan_first
    let y = topStartY;
    if (kickerText) {
      ctx.fillStyle = secondaryTone;
      ctx.font = '600 26px "DM Sans", sans-serif';
      ctx.fillText(kickerText.toUpperCase(), width / 2, y);
      y += 108;
    } else {
      y += 72;
    }
    drawInstruction(y, 82);
  }

  // Compute Center QR Geometry (dead-center at scale=1, offsetX=0, offsetY=0)
  const baseQrCardSize = 560;
  const qrCardSize = Math.round(baseQrCardSize * layout.qrScale);
  const qrPad = Math.max(24, Math.round(46 * layout.qrScale));
  const qrCenterX = width / 2 + layout.qrOffsetX;
  const qrCenterY = 1100 + layout.qrOffsetY;
  const qrCardX = Math.round(qrCenterX - qrCardSize / 2);
  const qrCardY = Math.round(qrCenterY - qrCardSize / 2);
  const qrCaptionY = qrCardY + qrCardSize + 52;
  const qrBlockBottom = config.show_short_url ? qrCaptionY + 58 : qrCaptionY + 18;

  // 6. Bottom Composition Slot (drawn before QR quiet zone so QR is never occluded)
  const customBlockHeight = layout.customLines.length > 0 ? layout.customLines.length * 38 + 30 : 0;
  const bottomStartY = Math.min(
    Math.max(1660, qrBlockBottom + 86),
    Math.max(1660, 2230 - customBlockHeight - 280)
  );
  const compactBottom = bottomStartY > 1760 || layout.customLines.length >= 3;

  if (textOrder === 'names_first' || textOrder === 'event_first') {
    const afterInst = drawInstruction(bottomStartY, compactBottom ? 64 : 72);
    drawRule(afterInst + 18);
    ctx.fillStyle = primaryTextTone;
    ctx.font = `400 ${compactBottom ? 36 : 42}px Newsreader, Georgia, serif`;
    ctx.fillText(taglineText, width / 2, afterInst + (compactBottom ? 76 : 94));
    ctx.fillStyle = mutedTone;
    ctx.font = `400 ${compactBottom ? 25 : 28}px "DM Sans", sans-serif`;
    const subY = afterInst + (compactBottom ? 120 : 150);
    ctx.fillText(sublineText, width / 2, subY);
    drawCustomLines(subY + (compactBottom ? 44 : 54), compactBottom);
  } else if (textOrder === 'welcome_first') {
    const afterInst = drawInstruction(bottomStartY, compactBottom ? 64 : 72);
    drawRule(afterInst + 22);
    ctx.fillStyle = secondaryTone;
    ctx.font = `600 ${compactBottom ? 26 : 30}px "DM Sans", sans-serif`;
    let y = afterInst + (compactBottom ? 76 : 94);
    ctx.fillText(labelText, width / 2, y);
    if (kickerText) {
      y += compactBottom ? 42 : 54;
      ctx.fillStyle = mutedTone;
      ctx.font = `400 ${compactBottom ? 25 : 28}px "DM Sans", sans-serif`;
      ctx.fillText(kickerText, width / 2, y);
    }
    drawCustomLines(y + (compactBottom ? 44 : 54), compactBottom);
  } else {
    // scan_first
    const afterTitle = drawHeroTitle(bottomStartY + 10);
    ctx.fillStyle = secondaryTone;
    ctx.font = '600 28px "DM Sans", sans-serif';
    ctx.fillText(labelText, width / 2, afterTitle + 12);
    drawRule(afterTitle + (compactBottom ? 44 : 58));
    ctx.fillStyle = primaryTextTone;
    ctx.font = `400 ${compactBottom ? 36 : 42}px Newsreader, Georgia, serif`;
    const tagY = afterTitle + (compactBottom ? 104 : 132);
    ctx.fillText(taglineText, width / 2, tagY);
    ctx.fillStyle = mutedTone;
    ctx.font = `400 ${compactBottom ? 25 : 28}px "DM Sans", sans-serif`;
    const subY = tagY + (compactBottom ? 44 : 56);
    ctx.fillText(sublineText, width / 2, subY);
    drawCustomLines(subY + (compactBottom ? 42 : 52), compactBottom);
  }

  // 7. Center Pure White QR Quiet Zone (drawn last so it is never occluded)
  ctx.save();
  drawRoundedRectPath(ctx, qrCardX, qrCardY, qrCardSize, qrCardSize, Math.round(28 * layout.qrScale));
  ctx.fillStyle = '#FFFFFF';
  ctx.fill();
  ctx.lineWidth = 3;
  ctx.strokeStyle = dark ? '#C8A45D' : palette.border;
  ctx.stroke();
  ctx.restore();

  const innerQrSize = Math.max(120, qrCardSize - qrPad * 2);
  const qrBlob = await generateQrBlob(resolvedUrl, 'png', innerQrSize, 0);
  const qrObjUrl = URL.createObjectURL(qrBlob);
  try {
    const qrImg = await loadImageSafe(qrObjUrl);
    if (qrImg) {
      ctx.drawImage(qrImg, qrCardX + qrPad, qrCardY + qrPad, innerQrSize, innerQrSize);
    }
  } finally {
    URL.revokeObjectURL(qrObjUrl);
  }

  ctx.fillStyle = mutedTone;
  ctx.font = '600 24px "DM Sans", sans-serif';
  ctx.fillText('SCAN WITH CAMERA OR GOOGLE LENS', qrCenterX, qrCaptionY);

  if (config.show_short_url) {
    ctx.fillStyle = primaryTextTone;
    ctx.font = '500 26px "JetBrains Mono", monospace';
    ctx.fillText(shortUrl, qrCenterX, qrCaptionY + 44);
  }

  return canvas;
}

function escapeXml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&apos;');
}

function normalizeEmbeddedQrSvg(
  rawSvg: string,
  x: number,
  y: number,
  size: number
): string {
  const withoutDecl = rawSvg.replace(/<\?xml[\s\S]*?\?>/i, '').trim();
  const viewBoxMatch = withoutDecl.match(/viewBox="([^"]+)"/i);
  const widthMatch = withoutDecl.match(/width="([0-9.]+)"/i);
  const heightMatch = withoutDecl.match(/height="([0-9.]+)"/i);
  const innerMatch = withoutDecl.match(/<svg[^>]*>([\s\S]*)<\/svg>/i);
  const viewBox =
    viewBoxMatch?.[1] ||
    `0 0 ${widthMatch?.[1] || String(size)} ${heightMatch?.[1] || String(size)}`;
  const inner = innerMatch?.[1] || '';
  return `<svg x="${x}" y="${y}" width="${size}" height="${size}" viewBox="${escapeXml(viewBox)}" xmlns="http://www.w3.org/2000/svg">${inner}</svg>`;
}

export async function renderBannerSvg({
  title,
  slug,
  functionType,
  config,
  textOrder = 'scan_first',
  guestUrl,
}: BannerRenderProps): Promise<string> {
  const width = 1600;
  const height = 2400;
  const palette = resolvePalette(config);
  const layout = normalizeBannerLayout(config);
  const template = config.template;
  const dark = isDarkTemplate(template);
  const resolvedUrl = guestUrl || buildPublicEventUrl(slug);
  const shortUrl = formatShortEventUrl(slug);

  const midBg =
    template === 'royal_purple_gold'
      ? '#31194A'
      : template === 'midnight'
        ? '#2d2539'
        : palette.primary;
  const primaryTextTone = dark ? '#F8F5EF' : palette.text;
  const secondaryTone =
    template === 'royal_purple_gold' || dark ? '#C8A45D' : palette.accent;
  const mutedTone = dark ? '#D7CCE3' : palette.accent;
  const ruleColor =
    template === 'royal_purple_gold' || dark || template === 'temple'
      ? '#C8A45D'
      : palette.border;

  const baseHeroFont = getHeroFontStackCanvas(config.font_style);
  const heroSize = Math.round(baseHeroFont.sizePx * layout.titleScale);
  const heroText = baseHeroFont.uppercase
    ? (title || 'Celebration').toUpperCase()
    : title || 'Celebration';
  const kickerText = (config.kicker || '').trim();
  const instructionText = config.instruction?.trim() || 'Scan here, get your photos';
  const labelText = (config.event_label || functionType || 'Celebration').trim().toUpperCase();
  const taglineText = config.tagline?.trim() || 'Capture · Cherish · Relive';
  const sublineText = config.footer_subline?.trim() || 'Your moments, gathered in one place';

  const qrCardSize = Math.round(560 * layout.qrScale);
  const qrPad = Math.max(24, Math.round(46 * layout.qrScale));
  const qrCenterX = width / 2 + layout.qrOffsetX;
  const qrCenterY = 1100 + layout.qrOffsetY;
  const qrCardX = Math.round(qrCenterX - qrCardSize / 2);
  const qrCardY = Math.round(qrCenterY - qrCardSize / 2);
  const innerQrSize = Math.max(120, qrCardSize - qrPad * 2);
  const qrCaptionY = qrCardY + qrCardSize + 52;
  const qrBlockBottom = config.show_short_url ? qrCaptionY + 58 : qrCaptionY + 18;

  const qrBlob = await generateQrBlob(resolvedUrl, 'svg', innerQrSize, 0);
  const qrRawSvg = await qrBlob.text();
  const embeddedQr = normalizeEmbeddedQrSvg(
    qrRawSvg,
    qrCardX + qrPad,
    qrCardY + qrPad,
    innerQrSize
  );

  const elements: string[] = [];

  // Frame
  if (template === 'royal_purple_gold') {
    const gold = palette.accent || '#C8A45D';
    elements.push(
      `<rect x="72" y="72" width="${width - 144}" height="${height - 144}" fill="none" stroke="${escapeXml(gold)}" stroke-width="4" />`,
      `<rect x="98" y="98" width="${width - 196}" height="${height - 196}" fill="none" stroke="${escapeXml(gold)}" stroke-width="1.8" />`
    );
  } else if (template === 'temple') {
    elements.push(
      `<rect x="42" y="42" width="${width - 84}" height="${height - 84}" fill="none" stroke="${escapeXml(palette.primary)}" stroke-width="28" />`,
      `<rect x="80" y="80" width="${width - 160}" height="${height - 160}" fill="none" stroke="${escapeXml(palette.accent)}" stroke-width="6" />`,
      `<path d="M 140 2200 L 140 520 C 140 240 500 140 800 130 C 1100 140 1460 240 1460 520 L 1460 2200 Z" fill="none" stroke="${escapeXml(palette.accent)}" stroke-width="4" />`
    );
  } else if (template === 'modern') {
    elements.push(
      `<rect x="96" y="96" width="${width - 192}" height="${height - 192}" fill="none" stroke="${escapeXml(palette.border)}" stroke-width="4" />`
    );
  } else {
    elements.push(
      `<rect x="88" y="88" width="${width - 176}" height="${height - 176}" fill="none" stroke="${escapeXml(palette.border)}" stroke-width="3" />`
    );
    if (template === 'midnight' || template === 'ivory') {
      elements.push(
        `<rect x="110" y="110" width="${width - 220}" height="${height - 220}" fill="none" stroke="${escapeXml(palette.border)}" stroke-width="1.5" />`
      );
    }
  }

  let topStartY = 230;
  if (template === 'ivory') {
    const monogram = escapeXml(deriveMonogram(title));
    elements.push(
      `<circle cx="800" cy="220" r="54" fill="none" stroke="${escapeXml(palette.border)}" stroke-width="3" />`,
      `<text x="800" y="232" text-anchor="middle" font-family="Newsreader, Georgia, serif" font-size="40" font-weight="500" fill="${escapeXml(palette.accent)}">${monogram}</text>`
    );
    topStartY = 320;
  }

  const pushRule = (y: number) => {
    elements.push(
      `<line x1="620" y1="${y}" x2="980" y2="${y}" stroke="${escapeXml(ruleColor)}" stroke-width="3" />`
    );
  };
  const pushHeroTitle = (y: number): number => {
    elements.push(
      `<text x="800" y="${y}" text-anchor="middle" font-family="${escapeXml(baseHeroFont.family)}" font-weight="${escapeXml(baseHeroFont.weight)}" font-size="${heroSize}" fill="${escapeXml(primaryTextTone)}">${escapeXml(heroText)}</text>`
    );
    return y + Math.round(heroSize * 1.02);
  };
  const pushInstruction = (y: number, sizePx = 78): number => {
    elements.push(
      `<text x="800" y="${y}" text-anchor="middle" font-family="Newsreader, Georgia, serif" font-style="italic" font-size="${sizePx}" fill="${escapeXml(primaryTextTone)}">${escapeXml(instructionText)}</text>`
    );
    return y + Math.round(sizePx * 1.15);
  };
  const pushCustomLines = (startY: number, compact: boolean) => {
    const fontSize = compact || layout.customLines.length >= 3 ? 25 : 28;
    const step = compact || layout.customLines.length >= 3 ? 34 : 38;
    let y = startY;
    for (const line of layout.customLines) {
      if (y > 2248) break;
      elements.push(
        `<text x="800" y="${y}" text-anchor="middle" font-family="DM Sans, sans-serif" font-weight="500" font-size="${fontSize}" fill="${escapeXml(mutedTone)}">${escapeXml(line)}</text>`
      );
      y += step;
    }
  };

  if (textOrder === 'names_first') {
    let y = topStartY;
    if (kickerText) {
      elements.push(
        `<text x="800" y="${y}" text-anchor="middle" font-family="DM Sans, sans-serif" font-weight="600" font-size="26" letter-spacing="4" fill="${escapeXml(secondaryTone)}">${escapeXml(kickerText.toUpperCase())}</text>`
      );
      y += 118;
    } else {
      y += 80;
    }
    const afterTitle = pushHeroTitle(y);
    elements.push(
      `<text x="800" y="${afterTitle + 10}" text-anchor="middle" font-family="DM Sans, sans-serif" font-weight="600" font-size="28" letter-spacing="4" fill="${escapeXml(secondaryTone)}">${escapeXml(labelText)}</text>`
    );
    pushRule(afterTitle + 54);
  } else if (textOrder === 'event_first') {
    let y = topStartY;
    elements.push(
      `<text x="800" y="${y}" text-anchor="middle" font-family="DM Sans, sans-serif" font-weight="600" font-size="30" letter-spacing="4" fill="${escapeXml(secondaryTone)}">${escapeXml(labelText)}</text>`
    );
    y += 48;
    if (kickerText) {
      elements.push(
        `<text x="800" y="${y}" text-anchor="middle" font-family="DM Sans, sans-serif" font-weight="500" font-size="26" fill="${escapeXml(mutedTone)}">${escapeXml(kickerText)}</text>`
      );
      y += 112;
    } else {
      y += 84;
    }
    const afterTitle = pushHeroTitle(y);
    pushRule(afterTitle + 14);
  } else if (textOrder === 'welcome_first') {
    let y = topStartY;
    elements.push(
      `<text x="800" y="${y}" text-anchor="middle" font-family="Newsreader, Georgia, serif" font-weight="500" font-size="44" fill="${escapeXml(secondaryTone)}">${escapeXml(taglineText)}</text>`
    );
    y += 52;
    elements.push(
      `<text x="800" y="${y}" text-anchor="middle" font-family="DM Sans, sans-serif" font-size="28" fill="${escapeXml(mutedTone)}">${escapeXml(sublineText)}</text>`
    );
    y += 130;
    const afterTitle = pushHeroTitle(y);
    pushRule(afterTitle + 12);
  } else {
    let y = topStartY;
    if (kickerText) {
      elements.push(
        `<text x="800" y="${y}" text-anchor="middle" font-family="DM Sans, sans-serif" font-weight="600" font-size="26" letter-spacing="4" fill="${escapeXml(secondaryTone)}">${escapeXml(kickerText.toUpperCase())}</text>`
      );
      y += 108;
    } else {
      y += 72;
    }
    pushInstruction(y, 82);
  }

  const customBlockHeight = layout.customLines.length > 0 ? layout.customLines.length * 38 + 30 : 0;
  const bottomStartY = Math.min(
    Math.max(1660, qrBlockBottom + 86),
    Math.max(1660, 2230 - customBlockHeight - 280)
  );
  const compactBottom = bottomStartY > 1760 || layout.customLines.length >= 3;

  if (textOrder === 'names_first' || textOrder === 'event_first') {
    const afterInst = pushInstruction(bottomStartY, compactBottom ? 64 : 72);
    pushRule(afterInst + 18);
    const tagY = afterInst + (compactBottom ? 76 : 94);
    const subY = afterInst + (compactBottom ? 120 : 150);
    elements.push(
      `<text x="800" y="${tagY}" text-anchor="middle" font-family="Newsreader, Georgia, serif" font-size="${compactBottom ? 36 : 42}" fill="${escapeXml(primaryTextTone)}">${escapeXml(taglineText)}</text>`,
      `<text x="800" y="${subY}" text-anchor="middle" font-family="DM Sans, sans-serif" font-size="${compactBottom ? 25 : 28}" fill="${escapeXml(mutedTone)}">${escapeXml(sublineText)}</text>`
    );
    pushCustomLines(subY + (compactBottom ? 44 : 54), compactBottom);
  } else if (textOrder === 'welcome_first') {
    const afterInst = pushInstruction(bottomStartY, compactBottom ? 64 : 72);
    pushRule(afterInst + 22);
    let y = afterInst + (compactBottom ? 76 : 94);
    elements.push(
      `<text x="800" y="${y}" text-anchor="middle" font-family="DM Sans, sans-serif" font-weight="600" font-size="${compactBottom ? 26 : 30}" letter-spacing="4" fill="${escapeXml(secondaryTone)}">${escapeXml(labelText)}</text>`
    );
    if (kickerText) {
      y += compactBottom ? 42 : 54;
      elements.push(
        `<text x="800" y="${y}" text-anchor="middle" font-family="DM Sans, sans-serif" font-size="${compactBottom ? 25 : 28}" fill="${escapeXml(mutedTone)}">${escapeXml(kickerText)}</text>`
      );
    }
    pushCustomLines(y + (compactBottom ? 44 : 54), compactBottom);
  } else {
    const afterTitle = pushHeroTitle(bottomStartY + 10);
    const tagY = afterTitle + (compactBottom ? 104 : 132);
    const subY = tagY + (compactBottom ? 44 : 56);
    elements.push(
      `<text x="800" y="${afterTitle + 12}" text-anchor="middle" font-family="DM Sans, sans-serif" font-weight="600" font-size="28" letter-spacing="4" fill="${escapeXml(secondaryTone)}">${escapeXml(labelText)}</text>`
    );
    pushRule(afterTitle + (compactBottom ? 44 : 58));
    elements.push(
      `<text x="800" y="${tagY}" text-anchor="middle" font-family="Newsreader, Georgia, serif" font-size="${compactBottom ? 36 : 42}" fill="${escapeXml(primaryTextTone)}">${escapeXml(taglineText)}</text>`,
      `<text x="800" y="${subY}" text-anchor="middle" font-family="DM Sans, sans-serif" font-size="${compactBottom ? 25 : 28}" fill="${escapeXml(mutedTone)}">${escapeXml(sublineText)}</text>`
    );
    pushCustomLines(subY + (compactBottom ? 42 : 52), compactBottom);
  }

  // White QR card drawn last so quiet zone is never occluded
  const qrBorderColor = dark ? '#C8A45D' : palette.border;
  const qrRadius = Math.round(28 * layout.qrScale);
  elements.push(
    `<rect x="${qrCardX}" y="${qrCardY}" width="${qrCardSize}" height="${qrCardSize}" rx="${qrRadius}" ry="${qrRadius}" fill="#FFFFFF" stroke="${escapeXml(qrBorderColor)}" stroke-width="3" />`,
    embeddedQr,
    `<text x="${qrCenterX}" y="${qrCaptionY}" text-anchor="middle" font-family="DM Sans, sans-serif" font-weight="600" font-size="24" letter-spacing="3" fill="${escapeXml(mutedTone)}">SCAN WITH CAMERA OR GOOGLE LENS</text>`
  );
  if (config.show_short_url) {
    elements.push(
      `<text x="${qrCenterX}" y="${qrCaptionY + 44}" text-anchor="middle" font-family="JetBrains Mono, monospace" font-weight="500" font-size="26" fill="${escapeXml(primaryTextTone)}">${escapeXml(shortUrl)}</text>`
    );
  }

  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}">
  <defs>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="0" y2="1">
      <stop offset="0%" stop-color="${escapeXml(palette.background)}" />
      <stop offset="50%" stop-color="${escapeXml(midBg)}" />
      <stop offset="100%" stop-color="${escapeXml(palette.background)}" />
    </linearGradient>
  </defs>
  <rect x="0" y="0" width="${width}" height="${height}" fill="url(#bgGrad)" />
  ${elements.join('\n  ')}
</svg>`;
}

export async function exportBannerPng(props: BannerRenderProps): Promise<void> {
  const canvas = await renderBannerToCanvas(props);
  const blob = await new Promise<Blob | null>((resolve) => canvas.toBlob(resolve, 'image/png', 1));
  if (!blob) throw new Error('PNG encoding failed.');
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = `snapsphere-banner-${props.slug}.png`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function exportQrSvg(
  slug: string,
  guestUrl?: string,
  config?: BannerConfigWithLayout
): Promise<void> {
  const url = guestUrl || buildPublicEventUrl(slug);
  const qrScale = config ? normalizeBannerLayout(config).qrScale : 1;
  const svgSize = Math.round(1024 * qrScale);
  const svgMargin = Math.max(24, Math.round(48 * qrScale));
  const svgBlob = await generateQrBlob(url, 'svg', svgSize, svgMargin);
  const objUrl = URL.createObjectURL(svgBlob);
  const link = document.createElement('a');
  link.href = objUrl;
  link.download = `snapsphere-qr-${slug}.svg`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objUrl), 1000);
}

export async function exportBannerSvg(props: BannerRenderProps): Promise<void> {
  const svgMarkup = await renderBannerSvg(props);
  const blob = new Blob([svgMarkup], { type: 'image/svg+xml;charset=utf-8' });
  const objUrl = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = objUrl;
  link.download = `snapsphere-banner-${props.slug}.svg`;
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(objUrl), 1000);
}

export async function exportBannerPdfClientFallback(
  props: BannerRenderProps,
  paperSize: BannerPaperSize = 'A3'
): Promise<void> {
  const canvas = await renderBannerToCanvas(props);
  const imgData = canvas.toDataURL('image/png', 1);
  const dims = PAPER_SIZE_DIMENSIONS_MM[paperSize] ?? PAPER_SIZE_DIMENSIONS_MM.A3;
  const pdf = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: [dims.widthMm, dims.heightMm],
  });
  const targetRatio = 2 / 3;
  const pageRatio = dims.widthMm / dims.heightMm;
  let drawW = dims.widthMm;
  let drawH = dims.heightMm;
  let offsetX = 0;
  let offsetY = 0;

  if (pageRatio > targetRatio) {
    drawH = dims.heightMm;
    drawW = drawH * targetRatio;
    offsetX = (dims.widthMm - drawW) / 2;
  } else {
    drawW = dims.widthMm;
    drawH = drawW / targetRatio;
    offsetY = (dims.heightMm - drawH) / 2;
  }

  pdf.addImage(imgData, 'PNG', offsetX, offsetY, drawW, drawH, undefined, 'FAST');
  pdf.save(`snapsphere-banner-${props.slug}.pdf`);
}

// ---------------------------------------------------------------------------
// Live 2:3 Poster Preview Component
// ---------------------------------------------------------------------------

export const BannerCanvas = forwardRef<BannerCanvasHandle, BannerRenderProps>(
  function BannerCanvas(
    { title, slug, functionType, config, textOrder = 'scan_first', guestUrl, className },
    ref
  ) {
    const resolvedUrl = guestUrl || buildPublicEventUrl(slug);
    const shortUrl = formatShortEventUrl(slug);
    const palette = useMemo(() => resolvePalette(config), [config]);
    const layout = useMemo(() => normalizeBannerLayout(config), [config]);
    const template = config.template;
    const dark = isDarkTemplate(template);
    const heroFont = getHeroFontFamily(config.font_style);
    const monogram = useMemo(() => deriveMonogram(title), [title]);

    useImperativeHandle(
      ref,
      () => ({
        exportPng: () =>
          exportBannerPng({ title, slug, functionType, config, textOrder, guestUrl: resolvedUrl }),
        exportQrSvg: () => exportQrSvg(slug, resolvedUrl, config),
        exportBannerSvg: () =>
          exportBannerSvg({ title, slug, functionType, config, textOrder, guestUrl: resolvedUrl }),
        exportClientPdf: (paperSize) =>
          exportBannerPdfClientFallback(
            { title, slug, functionType, config, textOrder, guestUrl: resolvedUrl },
            paperSize ?? config.paper_size ?? 'A3'
          ),
      }),
      [title, slug, functionType, config, textOrder, resolvedUrl]
    );

    const backgroundStyle: React.CSSProperties =
      template === 'royal_purple_gold'
        ? {
            background: `linear-gradient(180deg, ${palette.background} 0%, #31194A 50%, ${palette.background} 100%)`,
          }
        : template === 'midnight'
          ? {
              background: `linear-gradient(180deg, ${palette.background} 0%, #2d2539 50%, ${palette.background} 100%)`,
            }
          : {
              background: `linear-gradient(180deg, ${palette.background} 0%, ${palette.primary} 48%, ${palette.background} 100%)`,
            };

    const primaryText = dark ? '#F8F5EF' : palette.text;
    const secondaryAccent = dark ? '#C8A45D' : palette.accent;
    const mutedText = dark ? '#D7CCE3' : palette.accent;
    const ruleTone =
      template === 'royal_purple_gold' || dark || template === 'temple'
        ? '#C8A45D'
        : palette.border;

    const eventLabelText = (config.event_label || functionType || 'Celebration').toUpperCase();
    const instructionText = config.instruction?.trim() || 'Scan here, get your photos';
    const taglineText = config.tagline?.trim() || 'Capture · Cherish · Relive';
    const sublineText = config.footer_subline?.trim() || 'Your moments, gathered in one place';

    const baseHeroCqw =
      config.font_style === 'script'
        ? 8.5
        : config.font_style === 'modern'
          ? 5.5
          : config.font_style === 'classic'
            ? 5.625
            : 6.375;

    const heroTitleEl = (
      <p
        className={cn(
          'leading-[1.05] break-words',
          config.font_style === 'classic' && 'uppercase tracking-[0.06em]'
        )}
        style={{
          fontFamily: heroFont,
          color: primaryText,
          fontSize: `${(baseHeroCqw * layout.titleScale).toFixed(3)}cqw`,
          fontWeight: config.font_style === 'modern' ? 600 : 500,
          maxWidth: '82cqw',
        }}
      >
        {title || 'Celebration'}
      </p>
    );

    const customLinesEl =
      layout.customLines.length > 0 ? (
        <div
          className="mt-[1.4cqw] flex flex-col items-center gap-[0.45cqw]"
          style={{ maxWidth: '78cqw' }}
        >
          {layout.customLines.map((line, index) => (
            <p
              key={`${index}-${line}`}
              className="truncate font-medium leading-[1.28]"
              style={{
                color: mutedText,
                fontSize: layout.customLines.length >= 3 ? '1.65cqw' : '1.85cqw',
                maxWidth: '78cqw',
              }}
            >
              {line}
            </p>
          ))}
        </div>
      ) : null;

    const qrInnerCqw = (29.25 * layout.qrScale).toFixed(3);
    const qrPadCqw = Math.max(1.5, 2.875 * layout.qrScale).toFixed(3);
    const qrRadiusCqw = (1.75 * layout.qrScale).toFixed(3);
    const qrShiftX = (layout.qrOffsetX / 16).toFixed(3);
    const qrShiftY = (layout.qrOffsetY / 16).toFixed(3);

    const instructionEl = (sizeCqw = 5.1) => (
      <p
        className="font-serif-studio italic leading-[1.15]"
        style={{
          color: primaryText,
          fontSize: `${sizeCqw}cqw`,
          maxWidth: '78cqw',
        }}
      >
        {instructionText}
      </p>
    );

    const ruleEl = (
      <div
        className="my-[2cqw] h-px w-[24cqw]"
        style={{ backgroundColor: ruleTone }}
      />
    );

    return (
      <div
        className={cn(
          'relative aspect-[2/3] w-full overflow-hidden rounded-[12px] border border-[#C9BBD8] shadow-md select-none [container-type:inline-size]',
          className
        )}
        style={backgroundStyle}
      >
        {/* Optional Floral Frame Artwork for Wisteria & Rose */}
        {(template === 'wisteria' || template === 'rose') && (
          <img
            src="/assets/floral-frame.png"
            alt=""
            aria-hidden="true"
            className={cn(
              'pointer-events-none absolute inset-0 h-full w-full object-cover',
              template === 'rose' ? 'opacity-65' : 'opacity-90'
            )}
          />
        )}

        {/* Template Frames */}
        {template === 'royal_purple_gold' ? (
          <>
            <div
              className="pointer-events-none absolute inset-[4.5%] border"
              style={{ borderColor: palette.accent || '#C8A45D' }}
              aria-hidden="true"
            />
            <div
              className="pointer-events-none absolute inset-[6.1%] border opacity-75"
              style={{ borderColor: palette.accent || '#C8A45D' }}
              aria-hidden="true"
            />
            <span
              className="pointer-events-none absolute top-[6.1%] left-[6.1%] h-[3.5%] w-[5%] border-r border-b"
              style={{ borderColor: palette.accent || '#C8A45D' }}
              aria-hidden="true"
            />
            <span
              className="pointer-events-none absolute top-[6.1%] right-[6.1%] h-[3.5%] w-[5%] border-b border-l"
              style={{ borderColor: palette.accent || '#C8A45D' }}
              aria-hidden="true"
            />
            <span
              className="pointer-events-none absolute bottom-[6.1%] left-[6.1%] h-[3.5%] w-[5%] border-t border-r"
              style={{ borderColor: palette.accent || '#C8A45D' }}
              aria-hidden="true"
            />
            <span
              className="pointer-events-none absolute bottom-[6.1%] right-[6.1%] h-[3.5%] w-[5%] border-t border-l"
              style={{ borderColor: palette.accent || '#C8A45D' }}
              aria-hidden="true"
            />
          </>
        ) : template === 'temple' ? (
          <>
            <div
              className="pointer-events-none absolute inset-[2.6%] border-[7px]"
              style={{ borderColor: palette.primary }}
              aria-hidden="true"
            />
            <div
              className="pointer-events-none absolute inset-[5%] border-[2px]"
              style={{ borderColor: palette.accent }}
              aria-hidden="true"
            />
            <svg
              viewBox="0 0 400 600"
              className="pointer-events-none absolute inset-0 h-full w-full"
              aria-hidden="true"
            >
              <path
                d="M 35 555 L 35 130 C 35 60 120 32 200 30 C 280 32 365 60 365 130 L 365 555 Z"
                fill="none"
                stroke={palette.accent}
                strokeWidth="1.4"
              />
            </svg>
          </>
        ) : template === 'modern' ? (
          <>
            <div
              className="pointer-events-none absolute inset-[6%] border"
              style={{ borderColor: palette.border }}
              aria-hidden="true"
            />
            <span
              className="pointer-events-none absolute top-[4.6%] left-[4.6%] h-[4.5%] w-[6.5%] border-t-2 border-l-2"
              style={{ borderColor: palette.accent }}
              aria-hidden="true"
            />
            <span
              className="pointer-events-none absolute top-[4.6%] right-[4.6%] h-[4.5%] w-[6.5%] border-t-2 border-r-2"
              style={{ borderColor: palette.accent }}
              aria-hidden="true"
            />
            <span
              className="pointer-events-none absolute bottom-[4.6%] left-[4.6%] h-[4.5%] w-[6.5%] border-b-2 border-l-2"
              style={{ borderColor: palette.accent }}
              aria-hidden="true"
            />
            <span
              className="pointer-events-none absolute bottom-[4.6%] right-[4.6%] h-[4.5%] w-[6.5%] border-b-2 border-r-2"
              style={{ borderColor: palette.accent }}
              aria-hidden="true"
            />
          </>
        ) : (
          <div
            className="pointer-events-none absolute inset-[5.5%] border"
            style={{ borderColor: palette.border }}
            aria-hidden="true"
          >
            {(template === 'midnight' || template === 'ivory') && (
              <div
                className="absolute inset-[1.6%] border opacity-75"
                style={{ borderColor: palette.border }}
              />
            )}
          </div>
        )}

        {/* Poster Content */}
        <div className="relative z-10 flex h-full flex-col items-center justify-between px-[11%] py-[10.5%] text-center">
          {/* Top Slot */}
          <div className="flex flex-col items-center">
            {template === 'ivory' && (
              <div
                className="mb-[2cqw] flex h-[7.2cqw] w-[7.2cqw] items-center justify-center rounded-full border font-serif-studio font-medium"
                style={{
                  borderColor: palette.border,
                  color: palette.accent,
                  fontSize: '2.9cqw',
                }}
              >
                {monogram}
              </div>
            )}

            {textOrder === 'names_first' && (
              <>
                {config.kicker?.trim() && (
                  <p
                    className="mb-[1.4cqw] font-semibold uppercase tracking-[0.18em]"
                    style={{ color: secondaryAccent, fontSize: '2cqw' }}
                  >
                    {config.kicker}
                  </p>
                )}
                {heroTitleEl}
                <p
                  className="mt-[1.2cqw] font-semibold uppercase tracking-[0.18em]"
                  style={{ color: secondaryAccent, fontSize: '2cqw' }}
                >
                  {eventLabelText}
                </p>
                {ruleEl}
              </>
            )}

            {textOrder === 'event_first' && (
              <>
                <p
                  className="font-semibold uppercase tracking-[0.18em]"
                  style={{ color: secondaryAccent, fontSize: '2.2cqw' }}
                >
                  {eventLabelText}
                </p>
                {config.kicker?.trim() && (
                  <p
                    className="mt-[0.8cqw] mb-[1.4cqw]"
                    style={{ color: mutedText, fontSize: '2.05cqw' }}
                  >
                    {config.kicker}
                  </p>
                )}
                {heroTitleEl}
                {ruleEl}
              </>
            )}

            {textOrder === 'welcome_first' && (
              <>
                <p
                  className="font-serif-studio leading-[1.25]"
                  style={{ color: secondaryAccent, fontSize: '3.15cqw' }}
                >
                  {taglineText}
                </p>
                <p
                  className="mt-[0.8cqw] mb-[1.6cqw]"
                  style={{ color: mutedText, fontSize: '2.1cqw' }}
                >
                  {sublineText}
                </p>
                {heroTitleEl}
                {ruleEl}
              </>
            )}

            {textOrder === 'scan_first' && (
              <>
                {config.kicker?.trim() && (
                  <p
                    className="mb-[1.5cqw] font-semibold uppercase tracking-[0.18em]"
                    style={{ color: secondaryAccent, fontSize: '2.05cqw' }}
                  >
                    {config.kicker}
                  </p>
                )}
                {instructionEl(5.3)}
              </>
            )}
          </div>

          {/* Center Pure White QR Quiet Zone (dead-center default, zero decoration inside) */}
          <div
            className="relative z-20 flex flex-col items-center transition-transform duration-150 ease-out"
            style={{
              transform: `translate(${qrShiftX}cqw, ${qrShiftY}cqw)`,
            }}
          >
            <div
              className="border bg-[#FFFFFF] shadow-xs"
              style={{
                borderColor: dark ? '#C8A45D' : palette.border,
                padding: `${qrPadCqw}cqw`,
                borderRadius: `${qrRadiusCqw}cqw`,
              }}
            >
              <div style={{ width: `${qrInnerCqw}cqw`, height: `${qrInnerCqw}cqw` }}>
                <QRCodeSVG
                  value={resolvedUrl}
                  size={256}
                  level="H"
                  includeMargin={false}
                  bgColor="#FFFFFF"
                  fgColor="#191423"
                  style={{ width: '100%', height: '100%', display: 'block' }}
                  title={`Event QR code for ${title}`}
                />
              </div>
            </div>

            <p
              className="mt-[2.2cqw] font-semibold uppercase tracking-[0.14em]"
              style={{ color: mutedText, fontSize: '1.85cqw' }}
            >
              Scan with Camera or Google Lens
            </p>

            {config.show_short_url && (
              <p
                className="font-mono-studio mt-[0.8cqw] max-w-[74cqw] truncate font-medium"
                style={{ color: primaryText, fontSize: '2.05cqw' }}
              >
                {shortUrl}
              </p>
            )}
          </div>

          {/* Bottom Slot */}
          <div className="flex w-full flex-col items-center">
            {(textOrder === 'names_first' || textOrder === 'event_first') && (
              <>
                {instructionEl(4.7)}
                {ruleEl}
                <p
                  className="font-serif-studio leading-[1.3]"
                  style={{ color: primaryText, fontSize: '2.9cqw' }}
                >
                  {taglineText}
                </p>
                <p
                  className="mt-[0.8cqw]"
                  style={{ color: mutedText, fontSize: '2.1cqw' }}
                >
                  {sublineText}
                </p>
                {customLinesEl}
              </>
            )}

            {textOrder === 'welcome_first' && (
              <>
                {instructionEl(4.7)}
                {ruleEl}
                <p
                  className="font-semibold uppercase tracking-[0.18em]"
                  style={{ color: secondaryAccent, fontSize: '2.1cqw' }}
                >
                  {eventLabelText}
                </p>
                {config.kicker?.trim() && (
                  <p className="mt-[0.8cqw]" style={{ color: mutedText, fontSize: '2.05cqw' }}>
                    {config.kicker}
                  </p>
                )}
                {customLinesEl}
              </>
            )}

            {textOrder === 'scan_first' && (
              <>
                {heroTitleEl}
                <p
                  className="mt-[1.2cqw] font-semibold uppercase tracking-[0.18em]"
                  style={{ color: secondaryAccent, fontSize: '2.05cqw' }}
                >
                  {eventLabelText}
                </p>
                {ruleEl}
                <p
                  className="font-serif-studio leading-[1.3]"
                  style={{ color: primaryText, fontSize: '2.95cqw' }}
                >
                  {taglineText}
                </p>
                <p className="mt-[0.8cqw]" style={{ color: mutedText, fontSize: '2.1cqw' }}>
                  {sublineText}
                </p>
                {customLinesEl}
              </>
            )}
          </div>
        </div>
      </div>
    );
  }
);
