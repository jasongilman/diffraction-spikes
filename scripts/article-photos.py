#!/usr/bin/env python3
"""Make the Article tab's web photos from the originals.

    python3 scripts/article-photos.py      (needs Pillow with WebP: pip install Pillow)

Reads article-photos/originals/ and writes WebP files, sized for the page and
cropped where a figure needs it, to src/article/photos/, which the page bundles.
Edit PHOTOS below to change a crop, then run it again.
"""
from pathlib import Path

from PIL import Image, ImageOps

ROOT = Path(__file__).resolve().parent.parent
SRC = ROOT / 'article-photos' / 'originals'
OUT = ROOT / 'src' / 'article' / 'photos'

# name: (original, square crop as (centre x, centre y, side) in the upright original's pixels or None, output width)
PHOTOS = {
    # Up to 1160 CSS px wide, so 2x for sharp screens.
    'carina-nebula': ('carina-nebula.png', None, 2320),
    # The side-by-side pair: squares centred on the star and the sun, showing their spikes.
    'roman-star': ('roman-star.png', (649, 432, 900), 760),
    'iphone-sun-f1.8': ('iphone-sun-f1.8.jpeg', (2671, 750, 1500), 760),
    'iphone-sun-f4': ('iphone-sun-f4.jpg', (3046, 1709, 2600), 760),
    # In the 760 px text column.
    'roman-support-tubes': ('roman-support-tubes.png', None, 1520),
    'iphone-aperture-blade': ('iphone-aperture-blade.jpg', None, 760),
}


def square(im: Image.Image, cx: int, cy: int, side: int) -> Image.Image:
    """A side × side crop around (cx, cy), moved inside the image where it would cross an edge."""
    side = min(side, im.width, im.height)
    x0 = min(max(cx - side // 2, 0), im.width - side)
    y0 = min(max(cy - side // 2, 0), im.height - side)
    return im.crop((x0, y0, x0 + side, y0 + side))


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for name, (src, crop, width) in PHOTOS.items():
        im = ImageOps.exif_transpose(Image.open(SRC / src))
        if im.mode in ('RGBA', 'LA', 'P'):
            # Transparent parts of a mosaic are space: black.
            rgba = im.convert('RGBA')
            im = Image.new('RGB', rgba.size, (0, 0, 0))
            im.paste(rgba, mask=rgba.split()[3])
        im = im.convert('RGB')
        if crop:
            im = square(im, *crop)
        if im.width > width:
            im = im.resize((width, round(im.height * width / im.width)), Image.LANCZOS)
        path = OUT / f'{name}.webp'
        im.save(path, 'WEBP', quality=82, method=6)
        print(f'{path.relative_to(ROOT)}: {im.width}×{im.height}, {path.stat().st_size // 1024} KB')


if __name__ == '__main__':
    main()
