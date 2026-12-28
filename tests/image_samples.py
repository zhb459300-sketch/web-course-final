"""Generate synthetic, non-personal image fixtures. Sizes are binary MiB."""

from io import BytesIO
from pathlib import Path

import numpy as np
from PIL import Image, ImageDraw

M = 1024**2
SAMPLES = [
    ("jpg", 640, 480, 100 / 1024),
    ("jpg", 1280, 720, 500 / 1024),
    ("jpg", 1920, 1080, 1),
    ("jpg", 2560, 1440, 2),
    ("jpg", 4000, 3000, 3),
    ("jpg", 4032, 3024, 4),
    ("jpg", 4608, 3456, 4.9),
    ("png", 1280, 720, 1),
    ("png", 1920, 1080, 3),
    ("png", 2560, 1440, 4.9),
]


def encode(im, fmt="JPEG", **kwargs):
    buf = BytesIO()
    im.save(buf, fmt, **kwargs)
    return buf.getvalue()


def samples():
    rng = np.random.default_rng(303)
    for ext, w, h, size in SAMPLES:
        target = int(size * M)
        noise = rng.integers(0, 256, (h, w, 3), dtype="uint8")
        if ext == "jpg":
            im = Image.fromarray(noise)
            lo, hi, best = 1, 97, b""
            while lo <= hi:
                q = (lo + hi) // 2
                data = encode(im, quality=q)
                if (
                    abs(len(data) - target) < abs(len(best) - target)
                    and len(data) <= 5 * M
                ):
                    best = data
                if len(data) < target:
                    lo = q + 1
                else:
                    hi = q - 1
        else:
            noise[int(target / (3 * w)) :] = (62, 139, 193)
            best = encode(Image.fromarray(noise), "PNG")
        yield f"{ext}-{size:g}", best


def boundaries():
    pixels = Image.new("RGB", (4000, 4000), "orange")
    yield "16MP", encode(pixels), 201
    yield "over16MP", encode(Image.new("RGB", (4001, 4000), "blue")), 400
    im = Image.new("RGB", (320, 180), "green")
    ImageDraw.Draw(im).rectangle((0, 0, 80, 80), fill="red")
    exif = Image.Exif()
    exif[274] = 6
    yield "portrait", encode(im, exif=exif), 201
    yield "gif", encode(im, "GIF"), 400
    import pillow_heif

    pillow_heif.register_heif_opener()
    yield "heic", encode(im, "HEIF"), 400
    yield "empty", b"", 400
    yield "unreadable", b"No image", 400
    yield "interrupted-png", encode(im, "PNG")[:100], 400
    for delta in (0, 1):
        # A valid PNG with an uncompressed text field filling the exact byte budget.
        from PIL.PngImagePlugin import PngInfo

        info = PngInfo()
        info.add_text("Description", "")
        length = 5 * M + delta - len(encode(im, "PNG", pnginfo=info))
        info = PngInfo()
        info.add_text("Description", "a" * length)
        data = encode(im, "PNG", pnginfo=info)
        assert len(data) == 5 * M + delta
        yield ("over5MiB" if delta else "5MiB"), data, (413 if delta else 201)


if __name__ == "__main__":
    import argparse

    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("folder", type=Path)
    parser.add_argument(
        "--clean",
        action="store_true",
        help="Remove only byte-identical generated samples",
    )
    args = parser.parse_args()
    folder = args.folder
    if not args.clean:
        folder.mkdir(exist_ok=True)
    removed = 0
    for name, data in samples():
        path = folder / name
        if args.clean:
            if (
                not path.is_symlink()
                and path.is_file()
                and path.stat().st_size == len(data)
                and path.read_bytes() == data
            ):
                path.unlink()
                removed += len(data)
            continue
        print(name, len(data), flush=True)
        if not path.exists() or path.is_symlink() or path.read_bytes() != data:
            with path.open("xb") as output:
                output.write(data)
    if args.clean:
        print("Removed generated sample bytes:", removed)
