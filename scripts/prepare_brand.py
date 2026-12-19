"""Prepare brand assets from ./Image: app icon (.icns) and cropped text logo for the UI."""
import io, os, struct, sys
from PIL import Image, ImageChops, ImageDraw

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
LOGO = os.path.join(ROOT, 'Image', 'Logo.png')
TEXT = os.path.join(ROOT, 'Image', 'Text Logo.png')


def build_icns(out_path):
    src = Image.open(LOGO).convert('RGB')
    canvas = 1024
    body = 824  # macOS icon grid
    radius = 185
    tile = src.resize((body, body), Image.LANCZOS).convert('RGBA')
    mask = Image.new('L', (body * 4, body * 4), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, body * 4 - 1, body * 4 - 1), radius * 4, fill=255)
    mask = mask.resize((body, body), Image.LANCZOS)
    tile.putalpha(mask)
    icon = Image.new('RGBA', (canvas, canvas), (0, 0, 0, 0))
    # soft shadow
    shadow = Image.new('RGBA', (canvas, canvas), (0, 0, 0, 0))
    shadow.paste((0, 0, 0, 70), ((canvas - body) // 2, (canvas - body) // 2 + 12), mask)
    from PIL import ImageFilter
    shadow = shadow.filter(ImageFilter.GaussianBlur(14))
    icon = Image.alpha_composite(icon, shadow)
    icon.alpha_composite(tile, ((canvas - body) // 2, (canvas - body) // 2))

    chunks = b''
    for tag, px in [(b'ic07', 128), (b'ic08', 256), (b'ic09', 512), (b'ic10', 1024)]:
        buf = io.BytesIO()
        icon.resize((px, px), Image.LANCZOS).save(buf, 'PNG')
        data = buf.getvalue()
        chunks += tag + struct.pack('>I', len(data) + 8) + data
    with open(out_path, 'wb') as f:
        f.write(b'icns' + struct.pack('>I', len(chunks) + 8) + chunks)


def build_text_logo(out_path):
    im = Image.open(TEXT).convert('RGBA')
    alpha = im.getchannel('A')
    if alpha.getextrema()[0] == 255:  # fully opaque -> crop by non-white pixels
        bg = Image.new('RGB', im.size, (255, 255, 255))
        diff = ImageChops.difference(im.convert('RGB'), bg).convert('L').point(lambda v: 255 if v > 12 else 0)
        bbox = diff.getbbox()
    else:
        bbox = alpha.point(lambda v: 255 if v > 8 else 0).getbbox()
    pad = 12
    box = (max(0, bbox[0] - pad), max(0, bbox[1] - pad), min(im.width, bbox[2] + pad), min(im.height, bbox[3] + pad))
    cropped = im.crop(box)
    cropped.thumbnail((900, 900), Image.LANCZOS)
    cropped.save(out_path)


if __name__ == '__main__':
    what = sys.argv[1]
    if what == 'icns':
        build_icns(sys.argv[2])
    elif what == 'text':
        os.makedirs(os.path.dirname(sys.argv[2]), exist_ok=True)
        build_text_logo(sys.argv[2])
