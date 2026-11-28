"""Minimal pure-Python ISO/IEC 18004 QR code SVG generator (Byte mode, EC level L, versions 1-5).

Zero external dependencies so QR codes for the homeowner photo upload link work offline anywhere.
"""
from __future__ import annotations

# (version, size, data_codewords, ec_codewords, alignment_centers)
_VERSIONS = [
    (1, 21, 19, 7, []),
    (2, 25, 34, 10, [6, 18]),
    (3, 29, 55, 15, [6, 22]),
    (4, 33, 80, 20, [6, 26]),
    (5, 37, 108, 26, [6, 30]),
]

# Precomputed GF(256) tables with primitive polynomial 0x11d
_EXP = [0] * 512
_LOG = [0] * 256
_x = 1
for _i in range(255):
    _EXP[_i] = _x
    _LOG[_x] = _i
    _x <<= 1
    if _x & 0x100:
        _x ^= 0x11D
for _i in range(255, 512):
    _EXP[_i] = _EXP[_i - 255]


def _gf_mul(a: int, b: int) -> int:
    return 0 if a == 0 or b == 0 else _EXP[_LOG[a] + _LOG[b]]


def _rs_encode(data: list[int], n_ec: int) -> list[int]:
    gen = [1]
    for i in range(n_ec):
        nxt = [0] * (len(gen) + 1)
        for j, c in enumerate(gen):
            nxt[j] ^= c
            nxt[j + 1] ^= _gf_mul(c, _EXP[i])
        gen = nxt
    msg = list(data) + [0] * n_ec
    for i in range(len(data)):
        coef = msg[i]
        if coef:
            for j in range(1, len(gen)):
                msg[i + j] ^= _gf_mul(gen[j], coef)
    return msg[len(data):]


def _format_bits(mask: int) -> int:
    # EC level L = 01 (2 bits) + 3-bit mask -> 5-bit data, BCH(15, 5) with 0x537, XOR 0x5412
    data = (0b01 << 3) | mask
    rem = data << 10
    for bit in range(14, 9, -1):
        if rem & (1 << bit):
            rem ^= 0x537 << (bit - 10)
    return ((data << 10) | rem) ^ 0x5412


def _encode_matrix(text: str) -> list[list[bool]]:
    raw = text.encode("utf-8")
    spec = next((v for v in _VERSIONS if len(raw) <= v[2] - 2), None)
    if spec is None:
        raise ValueError(f"QR payload too long ({len(raw)} bytes, max 106)")
    ver, n, n_data, n_ec, align = spec

    # Bit stream: 0100 (Byte mode) + 8-bit length + bytes + terminator + pad
    bits: list[int] = []
    def push(val: int, width: int) -> None:
        for b in range(width - 1, -1, -1):
            bits.append((val >> b) & 1)

    push(0b0100, 4)
    push(len(raw), 8)
    for b in raw:
        push(b, 8)
    push(0, min(4, n_data * 8 - len(bits)))
    while len(bits) % 8:
        bits.append(0)
    codewords = [sum(bits[i + k] << (7 - k) for k in range(8)) for i in range(0, len(bits), 8)]
    pad_idx = 0
    while len(codewords) < n_data:
        codewords.append(0xEC if pad_idx % 2 == 0 else 0x11)
        pad_idx += 1
    full = codewords + _rs_encode(codewords, n_ec)

    mat: list[list[bool | None]] = [[None] * n for _ in range(n)]
    fixed: list[list[bool]] = [[False] * n for _ in range(n)]

    def set_fn(r: int, c: int, val: bool) -> None:
        mat[r][c] = val
        fixed[r][c] = True

    # Finder patterns + separators
    for fr, fc in ((0, 0), (0, n - 7), (n - 7, 0)):
        for dr in range(-1, 8):
            for dc in range(-1, 8):
                r, c = fr + dr, fc + dc
                if 0 <= r < n and 0 <= c < n:
                    in_outer = 0 <= dr <= 6 and 0 <= dc <= 6
                    on_border = dr in (0, 6) or dc in (0, 6)
                    in_center = 2 <= dr <= 4 and 2 <= dc <= 4
                    set_fn(r, c, in_outer and (on_border or in_center))

    # Alignment patterns
    for ar in align:
        for ac in align:
            if fixed[ar][ac]:
                continue
            for dr in range(-2, 3):
                for dc in range(-2, 3):
                    set_fn(ar + dr, ac + dc, max(abs(dr), abs(dc)) != 1)

    # Timing patterns
    for i in range(8, n - 8):
        if not fixed[6][i]:
            set_fn(6, i, i % 2 == 0)
        if not fixed[i][6]:
            set_fn(i, 6, i % 2 == 0)

    # Reserve format info + dark module
    for i in range(9):
        if not fixed[8][i]:
            set_fn(8, i, False)
        if not fixed[i][8]:
            set_fn(i, 8, False)
    for i in range(8):
        set_fn(8, n - 1 - i, False)
        set_fn(n - 1 - i, 8, False)
    set_fn(4 * ver + 9, 8, True)

    # Place data bits in 2-column upward/downward zigzag
    stream = [(cw >> b) & 1 for cw in full for b in range(7, -1, -1)]
    idx = 0
    col = n - 1
    up = True
    while col > 0:
        if col == 6:
            col -= 1
        rows = range(n - 1, -1, -1) if up else range(n)
        for r in rows:
            for c in (col, col - 1):
                if not fixed[r][c]:
                    mat[r][c] = bool(stream[idx]) if idx < len(stream) else False
                    idx += 1
        col -= 2
        up = not up

    # Apply mask 0 ((r + c) % 2 == 0) and write format info (bit 14 = MSB, bit 0 = LSB)
    mask = 0
    out = [[bool(mat[r][c]) ^ (not fixed[r][c] and (r + c) % 2 == 0) for c in range(n)] for r in range(n)]
    fmt = _format_bits(mask)
    def fbit(k: int) -> bool:
        return bool((fmt >> k) & 1)

    # Top-left copy: (8,0..5)=14..9, (8,7)=8, (8,8)=7, (7,8)=6, (5..0,8)=5..0
    for i in range(6):
        out[8][i] = fbit(14 - i)
    out[8][7] = fbit(8)
    out[8][8] = fbit(7)
    out[7][8] = fbit(6)
    for i in range(6):
        out[5 - i][8] = fbit(5 - i)

    # Bottom-left & top-right copy (ISO 18004 Fig 25):
    # (n-1..n-7,8) = bits 14..8 (MSB at bottom), (8,n-8..n-1) = bits 7..0 (LSB at right)
    for i in range(7):
        out[n - 1 - i][8] = fbit(14 - i)
    for i in range(8):
        out[8][n - 8 + i] = fbit(7 - i)
    return out


def to_svg(text: str, quiet: int = 3) -> str:
    mat = _encode_matrix(text)
    n = len(mat)
    size = n + quiet * 2
    rects = [
        f'<rect x="{c + quiet}" y="{r + quiet}" width="1" height="1"/>'
        for r, row in enumerate(mat) for c, dark in enumerate(row) if dark
    ]
    return (
        f'<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 {size} {size}" shape-rendering="crispEdges">'
        f'<rect width="{size}" height="{size}" fill="#ffffff"/>'
        f'<g fill="#0B1A3C">{"".join(rects)}</g></svg>'
    )
