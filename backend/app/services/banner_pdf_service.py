"""High-resolution ReportLab printable banner PDF & high-contrast SVG QR generator."""

from __future__ import annotations

import io
from typing import Any

import qrcode
import qrcode.image.svg
from reportlab.lib import colors
from reportlab.lib.pagesizes import A1, A2, A3
from reportlab.lib.units import inch, mm
from reportlab.pdfgen import canvas

from app.models import Event
from app.schemas import BANNER_DEFAULT_PALETTES, default_banner_config, default_guest_page_config

PAPER_SIZE_DIMENSIONS: dict[str, tuple[float, float]] = {
    "A3": A3,
    "A2": A2,
    "A1": A1,
    "tabletop": (8.5 * inch, 11.0 * inch),
    "portrait_2x3": (16.0 * inch, 24.0 * inch),
}

FONT_STYLE_MAP: dict[str, dict[str, str]] = {
    "script": {
        "title": "Times-BoldItalic",
        "subtitle": "Times-Italic",
        "ui": "Helvetica",
        "ui_bold": "Helvetica-Bold",
    },
    "editorial": {
        "title": "Times-Bold",
        "subtitle": "Times-Italic",
        "ui": "Helvetica",
        "ui_bold": "Helvetica-Bold",
    },
    "modern": {
        "title": "Helvetica-Bold",
        "subtitle": "Helvetica",
        "ui": "Helvetica",
        "ui_bold": "Helvetica-Bold",
    },
    "classic": {
        "title": "Times-Roman",
        "subtitle": "Times-Roman",
        "ui": "Times-Roman",
        "ui_bold": "Times-Bold",
    },
}


def generate_qr_svg(url: str) -> str:
    """Generate a standalone high-contrast SVG QR code with ERROR_CORRECT_H and 4-module quiet zone."""
    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_H,
        box_size=10,
        border=4,
    )
    qr.add_data(url)
    qr.make(fit=True)
    factory = qrcode.image.svg.SvgPathImage
    img = qr.make_image(image_factory=factory)
    buf = io.BytesIO()
    img.save(buf)
    return buf.getvalue().decode("utf-8")


def _hex_to_color(hex_code: str | None, fallback: str) -> colors.Color:
    candidate = (hex_code or fallback).strip()
    if not candidate.startswith("#") or len(candidate) not in (4, 7):
        candidate = fallback
    try:
        return colors.HexColor(candidate)
    except Exception:
        return colors.HexColor(fallback)


def _draw_wrapped_centered(
    c: canvas.Canvas,
    text: str,
    x_center: float,
    y_start: float,
    max_width: float,
    font_name: str,
    font_size: float,
    leading: float,
    color: colors.Color,
    max_lines: int = 2,
) -> float:
    """Draw wrapped centered text and return the Y position below the final line."""
    words = text.split()
    lines: list[str] = []
    current = ""
    for w in words:
        trial = f"{current} {w}".strip()
        if c.stringWidth(trial, font_name, font_size) <= max_width:
            current = trial
        else:
            if current:
                lines.append(current)
            current = w
    if current:
        lines.append(current)
    if len(lines) > max_lines:
        lines = lines[:max_lines]
        while c.stringWidth(lines[-1] + "...", font_name, font_size) > max_width and len(lines[-1]) > 4:
            lines[-1] = lines[-1][:-1]
        lines[-1] = lines[-1].rstrip() + "..."

    c.setFillColor(color)
    c.setFont(font_name, font_size)
    y = y_start
    for line in lines:
        c.drawCentredString(x_center, y, line)
        y -= leading
    return y


def _draw_template_decorations(
    c: canvas.Canvas,
    template: str,
    width: float,
    height: float,
    accent: colors.Color,
    border_col: colors.Color,
    primary_col: colors.Color,
) -> None:
    """Draw crisp vector borders & motif flourishes strictly along outer card margins."""
    margin = 16 * mm
    inner_margin = 22 * mm

    # Outer double frame
    c.saveState()
    c.setStrokeColor(border_col)
    c.setLineWidth(1.8)
    c.rect(margin, margin, width - 2 * margin, height - 2 * margin, stroke=1, fill=0)

    c.setLineWidth(0.75)
    c.rect(inner_margin, inner_margin, width - 2 * inner_margin, height - 2 * inner_margin, stroke=1, fill=0)

    # Template-specific outer corner ornaments (strictly outside center QR safe zone)
    corner_span = 26 * mm
    if template in ("wisteria", "rose"):
        # Soft botanical blossoms in corners
        c.setFillColor(primary_col)
        c.setStrokeColor(border_col)
        for cx, cy in [
            (inner_margin + 8 * mm, height - inner_margin - 8 * mm),
            (width - inner_margin - 8 * mm, height - inner_margin - 8 * mm),
            (inner_margin + 8 * mm, inner_margin + 8 * mm),
            (width - inner_margin - 8 * mm, inner_margin + 8 * mm),
        ]:
            for dx, dy in [(-5 * mm, 0), (5 * mm, 0), (0, 5 * mm), (0, -5 * mm)]:
                c.circle(cx + dx, cy + dy, 4.5 * mm, stroke=1, fill=1)
            c.setFillColor(accent)
            c.circle(cx, cy, 2.2 * mm, stroke=0, fill=1)
            c.setFillColor(primary_col)

    elif template == "olive":
        # Minimalist botanical leaf sprigs at top & bottom corners
        c.setStrokeColor(accent)
        c.setLineWidth(1.2)
        for x0, sx in [(inner_margin + 5 * mm, 1), (width - inner_margin - 5 * mm, -1)]:
            y_top = height - inner_margin - 6 * mm
            c.line(x0, y_top, x0 + sx * corner_span, y_top - 10 * mm)
            for step in (6, 13, 20):
                c.ellipse(
                    x0 + sx * step * mm - 2 * mm,
                    y_top - step * 0.35 * mm - 1 * mm,
                    x0 + sx * step * mm + 2 * mm,
                    y_top - step * 0.35 * mm + 3 * mm,
                    stroke=1,
                    fill=0,
                )

    elif template in ("royal_purple_gold", "midnight", "ivory"):
        # Luxury royal crest & art-deco champagne-gold corner filigree
        c.setStrokeColor(border_col)
        c.setLineWidth(2.2 if template == "royal_purple_gold" else 2.0)
        for x, dx in [(inner_margin, 1), (width - inner_margin, -1)]:
            for y, dy in [(inner_margin, 1), (height - inner_margin, -1)]:
                c.line(x, y + dy * 16 * mm, x + dx * 16 * mm, y)
                c.line(x + dx * 3 * mm, y + dy * 20 * mm, x + dx * 20 * mm, y + dy * 3 * mm)
                c.circle(x + dx * 5 * mm, y + dy * 5 * mm, 2.0 * mm, stroke=1, fill=0)
        if template == "royal_purple_gold":
            cx = width / 2.0
            top_y = height - inner_margin
            c.setFillColor(border_col)
            for offset, r in ((-10, 1.2), (0, 2.1), (10, 1.2)):
                c.circle(cx + offset * mm, top_y - 4.5 * mm, r * mm, stroke=0, fill=1)

    elif template == "temple":
        # Ornate temple arch top crest & gold border dots
        cx = width / 2.0
        top_y = height - inner_margin
        c.setStrokeColor(border_col)
        c.setLineWidth(2.2)
        c.arc(cx - 55 * mm, top_y - 22 * mm, cx + 55 * mm, top_y + 10 * mm, 180, 180)
        c.setFillColor(border_col)
        for offset in (-42, -28, -14, 0, 14, 28, 42):
            c.circle(cx + offset * mm, top_y - 4 * mm, 1.3 * mm, stroke=0, fill=1)

    elif template == "modern":
        # Crisp corner ticks
        c.setStrokeColor(accent)
        c.setLineWidth(2.5)
        tick = 12 * mm
        for x, dx in [(margin, 1), (width - margin, -1)]:
            for y, dy in [(margin, 1), (height - margin, -1)]:
                c.line(x, y, x + dx * tick, y)
                c.line(x, y, x, y + dy * tick)

    c.restoreState()


def generate_banner_pdf(
    event: Event,
    guest_url: str,
    paper_size_override: str | None = None,
) -> bytes:
    """Render a print-ready vector PDF banner with high-contrast quiet-zone QR code."""
    cfg = default_banner_config(event.function_type, event.banner_config_json)
    guest_cfg = default_guest_page_config(getattr(event, "guest_page_config_json", None))
    text_order: str = guest_cfg.get("text_order", "names_first")

    template: str = cfg["template"]
    palette: dict[str, Any] = cfg["palette"]
    defaults = BANNER_DEFAULT_PALETTES.get(template, BANNER_DEFAULT_PALETTES["royal_purple_gold"])

    paper_key = paper_size_override or cfg.get("paper_size") or "A3"
    page_size = PAPER_SIZE_DIMENSIONS.get(paper_key, A3)
    width, height = page_size

    bg_col = _hex_to_color(palette.get("background"), defaults["background"])
    primary_col = _hex_to_color(palette.get("primary"), defaults["primary"])
    accent_col = _hex_to_color(palette.get("accent"), defaults["accent"])
    text_col = _hex_to_color(palette.get("text"), defaults.get("text", defaults["accent"]))
    border_col = _hex_to_color(palette.get("border"), defaults.get("border", defaults["accent"]))

    fonts = FONT_STYLE_MAP.get(cfg.get("font_style", "script"), FONT_STYLE_MAP["script"])

    buf = io.BytesIO()
    c = canvas.Canvas(buf, pagesize=page_size)
    c.setTitle(f"SnapSphere Banner - {event.title}")
    c.setAuthor("SnapSphere")

    # Background sheet fill
    c.setFillColor(bg_col)
    c.rect(0, 0, width, height, stroke=0, fill=1)

    # Inner soft card panel
    card_margin = 20 * mm
    c.setFillColor(primary_col if template != "temple" else bg_col)
    c.roundRect(
        card_margin,
        card_margin,
        width - 2 * card_margin,
        height - 2 * card_margin,
        radius=6 * mm,
        stroke=0,
        fill=1,
    )

    _draw_template_decorations(c, template, width, height, accent_col, border_col, primary_col)

    cx = width / 2.0
    scale = width / A3[0]
    content_max_w = width - 70 * mm

    y = height - 48 * mm * scale

    def _draw_kicker(cur_y: float) -> float:
        c.setFillColor(accent_col)
        c.setFont(fonts["ui_bold"], 11 * scale)
        kicker_text = (cfg.get("kicker") or "A celebration of memories").upper()
        c.drawCentredString(cx, cur_y, kicker_text)
        return cur_y - 13 * mm * scale

    def _draw_event_pill(cur_y: float) -> float:
        event_label = (cfg.get("event_label") or event.custom_function_label or event.function_type).upper()
        pill_w = min(
            content_max_w,
            max(64 * mm * scale, c.stringWidth(event_label, fonts["ui_bold"], 10 * scale) + 18 * mm * scale),
        )
        pill_h = 8.5 * mm * scale
        c.setFillColor(accent_col)
        c.roundRect(cx - pill_w / 2, cur_y - 2.5 * mm * scale, pill_w, pill_h, radius=4 * mm * scale, stroke=0, fill=1)
        c.setFillColor(bg_col if template in ("royal_purple_gold", "midnight") else colors.white)
        c.setFont(fonts["ui_bold"], 9.5 * scale)
        c.drawCentredString(cx, cur_y, event_label)
        return cur_y - 18 * mm * scale

    def _draw_names(cur_y: float) -> float:
        title_size = 38 * scale if len(event.title) <= 24 else 30 * scale
        next_y = _draw_wrapped_centered(
            c,
            event.title,
            cx,
            cur_y,
            content_max_w,
            fonts["title"],
            title_size,
            title_size * 1.15,
            text_col,
            max_lines=2,
        )
        meta_parts = [p for p in (event.event_date, event.venue) if p]
        if meta_parts:
            next_y -= 2 * mm * scale
            c.setFillColor(accent_col)
            c.setFont(fonts["ui"], 10.5 * scale)
            c.drawCentredString(cx, next_y, "  |  ".join(meta_parts))
            next_y -= 10 * mm * scale
        return next_y

    def _draw_welcome(cur_y: float) -> float:
        if not event.welcome_line:
            return cur_y
        return _draw_wrapped_centered(
            c,
            event.welcome_line,
            cx,
            cur_y - 2 * mm * scale,
            content_max_w,
            fonts["subtitle"],
            14 * scale,
            18 * scale,
            text_col,
            max_lines=2,
        )

    def _draw_scan_instruction(cur_y: float) -> float:
        c.setFillColor(text_col)
        c.setFont(fonts["ui_bold"], 19 * scale)
        c.drawCentredString(cx, cur_y - 4 * mm * scale, cfg.get("instruction") or "Scan here, get your photos")
        return cur_y - 14 * mm * scale

    # Render typography blocks honoring GuestPageConfig.text_order
    y = _draw_kicker(y)
    if text_order == "event_first":
        y = _draw_event_pill(y)
        y = _draw_names(y)
        y = _draw_welcome(y)
        y = _draw_scan_instruction(y)
    elif text_order == "welcome_first":
        y = _draw_welcome(y)
        y = _draw_names(y)
        y = _draw_event_pill(y)
        y = _draw_scan_instruction(y)
    elif text_order == "scan_first":
        y = _draw_scan_instruction(y)
        y = _draw_names(y)
        y = _draw_event_pill(y)
        y = _draw_welcome(y)
    else:  # "names_first" (default)
        y = _draw_names(y)
        y = _draw_event_pill(y)
        y = _draw_welcome(y)
        y = _draw_scan_instruction(y)

    # High-Contrast QR Code in Pure White Quiet Zone Card
    qr_box_size = min(width * 0.42, height * 0.31)
    quiet_pad = 9 * mm * scale
    qr_card_size = qr_box_size + 2 * quiet_pad
    qr_card_x = cx - qr_card_size / 2.0
    qr_card_y = max(55 * mm * scale, (y - 6 * mm * scale) - qr_card_size)

    # Solid high-contrast white quiet-zone container
    c.setFillColor(colors.white)
    c.setStrokeColor(border_col)
    c.setLineWidth(1.5)
    c.roundRect(qr_card_x, qr_card_y, qr_card_size, qr_card_size, radius=4 * mm * scale, stroke=1, fill=1)

    qr = qrcode.QRCode(
        version=None,
        error_correction=qrcode.constants.ERROR_CORRECT_H,
        box_size=1,
        border=0,
    )
    qr.add_data(guest_url)
    qr.make(fit=True)
    matrix = qr.get_matrix()
    modules = len(matrix)
    cell = qr_box_size / modules
    qr_origin_x = qr_card_x + quiet_pad
    qr_origin_y = qr_card_y + quiet_pad

    c.setFillColor(colors.HexColor("#111111"))
    for row_idx, row in enumerate(matrix):
        for col_idx, filled in enumerate(row):
            if filled:
                rx = qr_origin_x + col_idx * cell
                ry = qr_origin_y + (modules - 1 - row_idx) * cell
                c.rect(rx, ry, cell + 0.05, cell + 0.05, stroke=0, fill=1)

    # Readable short fallback URL below QR quiet zone
    footer_y = qr_card_y - 13 * mm * scale
    if cfg.get("show_short_url", True):
        c.setFillColor(accent_col)
        c.setFont(fonts["ui_bold"], 10.5 * scale)
        c.drawCentredString(cx, footer_y, guest_url)
        footer_y -= 10 * mm * scale

    # Tagline & Footer subline
    c.setFillColor(text_col)
    c.setFont(fonts["subtitle"], 13 * scale)
    c.drawCentredString(cx, footer_y, cfg.get("tagline") or "Capture · Cherish · Relive")
    footer_y -= 8 * mm * scale

    c.setFillColor(accent_col)
    c.setFont(fonts["ui"], 9.5 * scale)
    c.drawCentredString(cx, footer_y, cfg.get("footer_subline") or "Scan · View · Download")

    c.setFillColor(border_col)
    c.setFont(fonts["ui"], 8 * scale)
    c.drawCentredString(cx, 25 * mm, f"Hosted by {event.host_name}  ·  Powered by SnapSphere")

    c.showPage()
    c.save()
    return buf.getvalue()
