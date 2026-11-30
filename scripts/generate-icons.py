#!/usr/bin/env python3
"""
Generate all My Notes application icons (web, PWA, desktop PNG/ICO/ICNS,
Windows Store tiles, macOS/iOS AppIcon sets, Android adaptive mipmaps) from
assets/icon.svg and application/packages/web/icon/app-icon-glyph.svg.
"""

from __future__ import annotations

import io
import os
import shutil
import struct
import subprocess
from pathlib import Path
from PIL import Image

ROOT = Path(__file__).resolve().parent.parent
ICON_SVG = ROOT / "assets" / "icon.svg"
GLYPH_SVG = ROOT / "application" / "packages" / "web" / "icon" / "app-icon-glyph.svg"

WEB_PUBLIC = ROOT / "application" / "packages" / "web" / "public"
WEB_ICON_DIR = ROOT / "application" / "packages" / "web" / "icon"
TAURI_ICONS = ROOT / "application" / "packages" / "desktop" / "src-tauri" / "icons"
APPLE_ICONSET = ROOT / "application" / "packages" / "desktop" / "src-tauri" / "gen" / "apple" / "Assets.xcassets" / "AppIcon.appiconset"
ANDROID_RES = ROOT / "application" / "packages" / "desktop" / "src-tauri" / "gen" / "android" / "app" / "src" / "main" / "res"
EXT_PUBLIC = ROOT / "application" / "packages" / "extension" / "public"


def render_svg(svg_path: Path, size: int) -> Image.Image:
    out = subprocess.check_output(
        ["rsvg-convert", "-w", str(size), "-h", str(size), str(svg_path)]
    )
    return Image.open(io.BytesIO(out)).convert("RGBA")


def write_ico(master: Image.Image, dest: Path, sizes=(16, 24, 32, 48, 64, 128, 256)) -> None:
    imgs = [master.resize((s, s), Image.Resampling.LANCZOS) for s in sizes]
    imgs[0].save(dest, format="ICO", sizes=[(s, s) for s in sizes])


def write_icns(master: Image.Image, dest: Path) -> None:
    # Write standard Apple ICNS container with PNG-compressed icon blocks
    # (supported cleanly on macOS 10.7+ and modern IconServices / Tauri bundler)
    entries = [
        (b"icp4", 16),
        (b"icp5", 32),
        (b"icp6", 64),
        (b"ic07", 128),
        (b"ic08", 256),
        (b"ic09", 512),
        (b"ic10", 1024),
        (b"ic11", 32),
        (b"ic12", 64),
        (b"ic13", 256),
        (b"ic14", 512),
    ]
    chunks = bytearray()
    for ostype, size in entries:
        buf = io.BytesIO()
        master.resize((size, size), Image.Resampling.LANCZOS).save(buf, format="PNG", optimize=True)
        png_bytes = buf.getvalue()
        chunks.extend(ostype)
        chunks.extend(struct.pack(">I", 8 + len(png_bytes)))
        chunks.extend(png_bytes)
    header = b"icns" + struct.pack(">I", 8 + len(chunks))
    dest.write_bytes(header + chunks)


def main() -> None:
    master = render_svg(ICON_SVG, 1024)
    glyph = render_svg(GLYPH_SVG, 1024)

    # Full-bleed square master for macOS/iOS AppIcon (rounded corners clipped by OS)
    sq_master = Image.new("RGBA", (1024, 1024), (47, 73, 198, 255))
    inner_glyph = glyph.resize((860, 860), Image.Resampling.LANCZOS)
    sq_master.paste(inner_glyph, (82, 82), inner_glyph)

    dark_master = Image.new("RGBA", (1024, 1024), (24, 34, 72, 255))
    dark_master.paste(inner_glyph, (82, 82), inner_glyph)

    tinted_master = Image.new("RGBA", (1024, 1024), (36, 48, 86, 255))
    tinted_master.paste(inner_glyph, (82, 82), inner_glyph)

    # 1. Web & PWA assets
    master.resize((16, 16), Image.Resampling.LANCZOS).save(WEB_PUBLIC / "favicon-16.png")
    master.resize((32, 32), Image.Resampling.LANCZOS).save(WEB_PUBLIC / "favicon-32.png")
    write_ico(master, WEB_PUBLIC / "favicon.ico", sizes=(16, 32, 48))
    master.resize((180, 180), Image.Resampling.LANCZOS).save(WEB_PUBLIC / "apple-touch-icon.png")
    master.resize((192, 192), Image.Resampling.LANCZOS).save(WEB_PUBLIC / "icon-192.png")
    master.resize((512, 512), Image.Resampling.LANCZOS).save(WEB_PUBLIC / "icon-512.png")
    master.resize((256, 256), Image.Resampling.LANCZOS).save(WEB_PUBLIC / "my-notes.webp", format="WEBP", quality=92)

    og = Image.new("RGBA", (1200, 630), (248, 250, 252, 255))
    og_icon = master.resize((320, 320), Image.Resampling.LANCZOS)
    og.paste(og_icon, ((1200 - 320) // 2, (630 - 320) // 2), og_icon)
    og.save(WEB_PUBLIC / "og-image.png")

    # Web icon source exports
    master.save(WEB_ICON_DIR / "1024px-922px-whitespace-height.png")
    sq_master.save(WEB_ICON_DIR / "1024px-860px-whitespace-height.png")
    sq_master.save(WEB_ICON_DIR / "1024px-750px-whitespace-height.png")
    og.save(WEB_ICON_DIR / "OG-Image-1200x630px-550px-whitespace-height.png")

    # Remove old upstream logo & marketing brand files per NOTICE.md
    old_webp = WEB_PUBLIC / "privacy-notes.webp"
    if old_webp.exists():
        old_webp.unlink()
    old_brand_dir = WEB_PUBLIC / "marketing" / "brand"
    if old_brand_dir.exists():
        shutil.rmtree(old_brand_dir)

    # 2. Desktop Tauri icons & Windows Store logos
    TAURI_ICONS.mkdir(parents=True, exist_ok=True)
    for fname, sz in [
        ("32x32.png", 32),
        ("64x64.png", 64),
        ("128x128.png", 128),
        ("128x128@2x.png", 256),
        ("icon.png", 512),
        ("StoreLogo.png", 50),
        ("Square30x30Logo.png", 30),
        ("Square44x44Logo.png", 44),
        ("Square71x71Logo.png", 71),
        ("Square89x89Logo.png", 89),
        ("Square107x107Logo.png", 107),
        ("Square142x142Logo.png", 142),
        ("Square150x150Logo.png", 150),
        ("Square284x284Logo.png", 284),
        ("Square310x310Logo.png", 310),
    ]:
        master.resize((sz, sz), Image.Resampling.LANCZOS).save(TAURI_ICONS / fname)

    sq_master.save(TAURI_ICONS / "macos-master-1024.png")
    write_ico(master, TAURI_ICONS / "icon.ico")
    write_icns(master, TAURI_ICONS / "icon.icns")

    # macOS AppIcon.icon layers
    app_icon_assets = TAURI_ICONS / "AppIcon.icon" / "Assets"
    if app_icon_assets.exists():
        glyph.save(app_icon_assets / "glyph.png")
        Image.new("RGBA", (1024, 1024), (0, 0, 0, 0)).save(app_icon_assets / "fold.png")

    # iOS appearances & Xcode AppIcon set
    ios_app = TAURI_ICONS / "ios-appearances"
    ios_app.mkdir(parents=True, exist_ok=True)
    APPLE_ICONSET.mkdir(parents=True, exist_ok=True)
    for out_dir in (ios_app, APPLE_ICONSET):
        sq_master.convert("RGB").save(out_dir / "AppIcon-light-1024.png")
        dark_master.convert("RGB").save(out_dir / "AppIcon-dark-1024.png")
        tinted_master.convert("RGB").save(out_dir / "AppIcon-tinted-1024.png")

    # 3. Android mipmaps (adaptive foreground/background + legacy)
    android_densities = {
        "mipmap-mdpi": (48, 108),
        "mipmap-hdpi": (72, 162),
        "mipmap-xhdpi": (96, 216),
        "mipmap-xxhdpi": (144, 324),
        "mipmap-xxxhdpi": (192, 432),
    }
    android_icon_root = TAURI_ICONS / "android"
    for density, (legacy_px, adaptive_px) in android_densities.items():
        for target_root in (android_icon_root, ANDROID_RES):
            ddir = target_root / density
            ddir.mkdir(parents=True, exist_ok=True)
            master.resize((legacy_px, legacy_px), Image.Resampling.LANCZOS).save(ddir / "ic_launcher.png")
            master.resize((legacy_px, legacy_px), Image.Resampling.LANCZOS).save(ddir / "ic_launcher_round.png")
            bg = Image.new("RGBA", (adaptive_px, adaptive_px), (47, 73, 198, 255))
            bg.save(ddir / "ic_launcher_background.png")
            fg_canvas = Image.new("RGBA", (adaptive_px, adaptive_px), (0, 0, 0, 0))
            inset = int(adaptive_px * 0.64)
            fg_inner = glyph.resize((inset, inset), Image.Resampling.LANCZOS)
            off = (adaptive_px - inset) // 2
            fg_canvas.paste(fg_inner, (off, off), fg_inner)
            fg_canvas.save(ddir / "ic_launcher_foreground.png")

    # 4. Browser extension icons if present
    ext_icons = EXT_PUBLIC / "icons"
    if ext_icons.exists():
        for p in ext_icons.glob("*.png"):
            with Image.open(p) as cur:
                sz = cur.size[0]
            master.resize((sz, sz), Image.Resampling.LANCZOS).save(p)

    # 5. Alt icon picker tiles (clean neutral variations matching My Notes mark)
    alt_dir = TAURI_ICONS / "alt"
    if alt_dir.exists():
        for p in (alt_dir / "tile").glob("*.png"):
            master.resize((256, 256), Image.Resampling.LANCZOS).save(p)
        for p in (alt_dir / "mac").glob("*.png"):
            sq_master.resize((512, 512), Image.Resampling.LANCZOS).save(p)
        for p in (alt_dir / "win").glob("*.ico"):
            write_ico(master, p)

    print("Successfully generated all My Notes icons.")


if __name__ == "__main__":
    main()
