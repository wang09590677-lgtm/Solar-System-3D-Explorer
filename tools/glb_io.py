# -*- coding: utf-8 -*-
"""Minimal GLB read/write helpers (pure Python, no deps)."""
import json
import struct

JSON_CHUNK = 0x4E4F534A
BIN_CHUNK = 0x004E4942


def read_glb(path):
    with open(path, 'rb') as f:
        data = f.read()
    magic, ver, total = struct.unpack('<III', data[:12])
    assert magic == 0x46546C67, 'not a GLB: ' + path
    off = 12
    js = None
    bin_ = b''
    while off < total:
        clen, ctype = struct.unpack('<II', data[off:off + 8])
        chunk = data[off + 8:off + 8 + clen]
        if ctype == JSON_CHUNK:
            js = json.loads(chunk.decode('utf-8'))
        elif ctype == BIN_CHUNK:
            bin_ = chunk
        off += 8 + clen
    return js, bytearray(bin_)


def write_glb(path, js, bin_):
    if isinstance(bin_, bytes):
        bin_ = bytearray(bin_)
    # pad BIN to 4 bytes
    while len(bin_) % 4:
        bin_.append(0)
    jb = json.dumps(js, separators=(',', ':'), ensure_ascii=False).encode('utf-8')
    while len(jb) % 4:
        jb += b' '
    total = 12 + 8 + len(jb) + 8 + len(bin_)
    with open(path, 'wb') as f:
        f.write(struct.pack('<III', 0x46546C67, 2, total))
        f.write(struct.pack('<II', len(jb), JSON_CHUNK))
        f.write(jb)
        f.write(struct.pack('<II', len(bin_), BIN_CHUNK))
        f.write(bytes(bin_))
    return total
