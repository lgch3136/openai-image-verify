import struct, zlib, os

def create_png(width, height):
    def chunk(chunk_type, data):
        c = chunk_type + data
        return struct.pack('>I', len(data)) + c + struct.pack('>I', zlib.crc32(c) & 0xffffffff)

    ihdr = struct.pack('>IIBBBBB', width, height, 8, 2, 0, 0, 0)
    raw = b''
    cx, cy = width // 2, height // 2
    radius = min(width, height) * 0.42
    radius2 = radius * radius

    # 渐变紫色系
    r1, g1, b1 = 0x63, 0x66, 0xf1  # indigo
    r2, g2, b2 = 0xa8, 0x55, 0xf7  # purple

    for y in range(height):
        raw += b'\x00'
        for x in range(width):
            dx, dy = x - cx, y - cy
            dist2 = dx*dx + dy*dy
            if dist2 <= radius2:
                # 渐变背景
                t = (float(y) / height * 0.7 + float(x) / width * 0.3)
                r = int(r1 + (r2 - r1) * t)
                g = int(g1 + (g2 - g1) * t)
                b = int(b1 + (b2 - b1) * t)

                # 放大镜圆圈
                glass_r = radius * 0.55
                glass_dx = dx - radius * 0.12
                glass_dy = dy + radius * 0.12
                glass_dist = glass_dx*glass_dx + glass_dy*glass_dy
                on_ring = abs(glass_dist - glass_r*glass_r) < (radius * 0.12)**2

                # 放大镜手柄
                handle_start = glass_r * 0.85
                angle = (x - cx + radius*0.1, y - cy - radius*0.1)
                handle_dist = (angle[0]**2 + angle[1]**2)
                on_handle = (handle_dist > (handle_start)**2 and 
                            handle_dist < (handle_start + radius*0.2)**2 and
                            (x > cx + glass_r*0.3) and (y > cy - glass_r*0.1))

                if on_ring or on_handle:
                    r, g, b = 255, 255, 255
                else:
                    # 玻璃内部稍亮
                    if glass_dist < glass_r * glass_r:
                        r = min(255, r + 30)
                        g = min(255, g + 30)
                        b = min(255, b + 30)

                raw += struct.pack('BBB', r, g, b)
            else:
                # 深色背景
                raw += struct.pack('BBB', 0x0f, 0x10, 0x25)

    idat = zlib.compress(raw)
    png = b'\x89PNG\r\n\x1a\n' + chunk(b'IHDR', ihdr) + chunk(b'IDAT', idat) + chunk(b'IEND', b'')
    return png

base = os.path.dirname(os.path.abspath(__file__)) + '/icons'
os.makedirs(base, exist_ok=True)

for size in [16, 48, 128]:
    path = os.path.join(base, f'icon{size}.png')
    with open(path, 'wb') as f:
        f.write(create_png(size, size))
    print(f'OK {path} ({os.path.getsize(path)} bytes)')
