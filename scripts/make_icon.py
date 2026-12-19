import math, os, struct, subprocess, sys, zlib

SIZE = 1024

def make_png(path, width, height, rgba_bytes):
    def chunk(tag, data):
        return struct.pack('>I', len(data)) + tag + data + struct.pack('>I', zlib.crc32(tag + data) & 0xffffffff)
    raw = bytearray()
    stride = width * 4
    for y in range(height):
        raw.append(0)
        raw.extend(rgba_bytes[y * stride:(y + 1) * stride])
    ihdr = struct.pack('>IIBBBBB', width, height, 8, 6, 0, 0, 0)
    idat = zlib.compress(bytes(raw), 6)
    with open(path, 'wb') as f:
        f.write(b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr) + chunk(b'IDAT', idat) + chunk(b'IEND', b''))

def dist_seg(px, py, ax, ay, bx, by):
    vx, vy = bx - ax, by - ay
    wx, wy = px - ax, py - ay
    c1 = vx * wx + vy * wy
    if c1 <= 0:
        return math.hypot(px - ax, py - ay)
    c2 = vx * vx + vy * vy
    if c2 <= c1:
        return math.hypot(px - bx, py - by)
    t = c1 / c2
    return math.hypot(px - (ax + t * vx), py - (ay + t * vy))

def render_icon(out_png):
    buf = bytearray(SIZE * SIZE * 4)
    # Rounded square params (macOS Big Sur+ icon inset ~100px, radius ~200px)
    pad = 96
    rad = 200
    x0, y0 = pad, pad
    x1, y1 = SIZE - pad, SIZE - pad

    # Letter C: arc centered at (355, 512), radius 135, stroke 46
    cx, cy, cr, sw = 355.0, 512.0, 128.0, 44.0
    # Letter W: 4 segments
    w_pts = [(515.0, 392.0), (572.0, 632.0), (642.0, 456.0), (712.0, 632.0), (769.0, 392.0)]
    w_segs = list(zip(w_pts, w_pts[1:]))
    # Accent dot (mustard #D9A441)
    dx, dy, dr = 788.0, 646.0, 26.0

    for y in range(SIZE):
        row_off = y * SIZE * 4
        # subtle vertical gradient on teal (#1B7B71 -> #12564F)
        gt = y / SIZE
        bg_r = int(27 * (1 - gt) + 18 * gt)
        bg_g = int(123 * (1 - gt) + 86 * gt)
        bg_b = int(113 * (1 - gt) + 79 * gt)

        for x in range(SIZE):
            # Signed distance to rounded rect
            qx = max(x0 + rad - x, 0, x - (x1 - rad))
            qy = max(y0 + rad - y, 0, y - (y1 - rad))
            d_rect = math.hypot(qx, qy) - rad
            if d_rect > 1.5:
                continue
            alpha = max(0.0, min(1.0, 0.5 - d_rect))

            r, g, b = bg_r, bg_g, bg_b

            # Letter C
            ang = math.atan2(y - cy, x - cx)
            if abs(ang) >= 0.72:  # open on right
                d_c = abs(math.hypot(x - cx, y - cy) - cr) - sw / 2
            else:
                e1x, e1y = cx + cr * math.cos(0.72), cy + cr * math.sin(0.72)
                e2x, e2y = cx + cr * math.cos(-0.72), cy + cr * math.sin(-0.72)
                d_c = min(math.hypot(x - e1x, y - e1y), math.hypot(x - e2x, y - e2y)) - sw / 2

            # Letter W
            d_w = min(dist_seg(x, y, a[0], a[1], b2[0], b2[1]) for a, b2 in w_segs) - sw / 2

            d_txt = min(d_c, d_w)
            if d_txt < 1.5:
                ta = max(0.0, min(1.0, 0.5 - d_txt))
                r = int(r * (1 - ta) + 255 * ta)
                g = int(g * (1 - ta) + 255 * ta)
                b = int(b * (1 - ta) + 255 * ta)

            # Mustard accent dot
            d_dot = math.hypot(x - dx, y - dy) - dr
            if d_dot < 1.5:
                da = max(0.0, min(1.0, 0.5 - d_dot))
                r = int(r * (1 - da) + 217 * da)
                g = int(g * (1 - da) + 164 * da)
                b = int(b * (1 - da) + 65 * da)

            idx = row_off + x * 4
            buf[idx] = r
            buf[idx + 1] = g
            buf[idx + 2] = b
            buf[idx + 3] = int(alpha * 255)

    make_png(out_png, SIZE, SIZE, buf)

if __name__ == '__main__':
    out_icns = sys.argv[1]
    master = out_icns + '.png'
    render_icon(master)
    with open(master, 'rb') as f:
        png_data = f.read()
    os.remove(master)
    # Write standard macOS .icns container with ic10 (1024x1024 PNG) chunk
    chunk = b'ic10' + struct.pack('>I', len(png_data) + 8) + png_data
    icns_data = b'icns' + struct.pack('>I', len(chunk) + 8) + chunk
    with open(out_icns, 'wb') as f:
        f.write(icns_data)
