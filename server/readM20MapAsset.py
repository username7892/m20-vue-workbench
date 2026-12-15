import base64
import json
import math
import mmap
from pathlib import Path
import re
import shutil
import sys


def read_header(source):
    lines = []
    fields = {}
    while source.tell() < 65536:
        line = source.readline(65536)
        if not line:
            break
        lines.append(line)
        parts = line.strip().split()
        if not parts or parts[0].startswith(b'#'):
            continue
        fields[parts[0].upper()] = parts[1:]
        if parts[0].upper() == b'DATA':
            return lines, fields
    raise ValueError('Invalid PCD header')


def sample_binary_cloud(source, size, output):
    header, fields = read_header(source)
    if fields[b'DATA'] != [b'binary']:
        raise ValueError('Large PCD is not binary')
    points = int(fields[b'POINTS'][0])
    sizes = list(map(int, fields[b'SIZE']))
    counts = list(map(int, fields.get(b'COUNT', [b'1'] * len(sizes))))
    if len(sizes) != len(counts) or min(sizes + counts) <= 0:
        raise ValueError('Invalid point layout')
    row_size = sum(size * count for size, count in zip(sizes, counts))
    start = source.tell()
    if points <= 0 or start + points * row_size != size or row_size > 4096:
        raise ValueError('Invalid binary cloud size')
    target = min(300_000, 12_000_000 // row_size)
    step = math.ceil(points / target)
    count = math.ceil(points / step)
    replacements = {b'WIDTH': count, b'HEIGHT': 1, b'POINTS': count}
    for line in header:
        key = line.split(maxsplit=1)[0].upper() if line.strip() else b''
        output.write(key + b' ' + str(replacements[key]).encode() + b'\n' if key in replacements else line)
    sampled = bytearray(count * row_size)
    with mmap.mmap(source.fileno(), 0, access=mmap.ACCESS_READ) as cloud:
        for index, point in enumerate(range(0, points, step)):
            offset = start + point * row_size
            sampled[index * row_size:(index + 1) * row_size] = cloud[offset:offset + row_size]
    output.write(sampled)


def pgm_token(source):
    token = bytearray()
    while True:
        char = source.read(1)
        if not char:
            return bytes(token)
        if char == b'#':
            source.readline(65536)
            if token:
                return bytes(token)
        elif char.isspace():
            if token:
                if char == b'\r' and source.peek(1)[:1] == b'\n':
                    source.read(1)
                return bytes(token)
        else:
            token.extend(char)
            if len(token) > 16:
                raise ValueError('Invalid PGM token')


def read_grid(directory):
    import yaml

    grid = directory / 'occ_grid.pgm'
    config = directory / 'occ_grid.yaml'
    if any(path.is_symlink() or not path.is_file() for path in (grid, config)):
        sys.exit(4)
    if config.stat().st_size > 65536:
        raise ValueError('Invalid map configuration size')
    try:
        meta = yaml.safe_load(config.read_text())
    except yaml.YAMLError as error:
        raise ValueError('Invalid map configuration') from error
    origin_x, origin_y, origin_yaw = map(float, meta['origin'])
    resolution = float(meta['resolution'])
    free = float(meta.get('free_thresh', .196))
    occupied = float(meta.get('occupied_thresh', .65))
    negate = int(meta.get('negate', 0))
    if (not all(map(math.isfinite, (resolution, origin_x, origin_y, origin_yaw)))
            or resolution <= 0 or not 0 <= free < occupied <= 1 or negate not in (0, 1)):
        raise ValueError('Invalid grid metadata')
    with grid.open('rb') as source:
        magic = pgm_token(source)
        width, height, maximum = (int(pgm_token(source)) for _ in range(3))
        count = width * height
        if magic not in (b'P5', b'P2') or min(width, height, maximum) <= 0 or count > 8_000_000 or maximum > 255:
            raise ValueError('Unsupported PGM dimensions or depth')
        if magic == b'P5':
            pixels = source.read(count)
            if len(pixels) != count:
                raise ValueError('Incomplete PGM pixels')
        else:
            pixels = bytes(int(pgm_token(source)) for _ in range(count))
        if maximum != 255:
            pixels = bytes(round(pixel * 255 / maximum) for pixel in pixels)
    print(json.dumps(dict(widthCells=width, heightCells=height, resolution=resolution,
                          originX=origin_x, originY=origin_y, originYaw=origin_yaw,
                          negate=negate, freeThresh=free, occupiedThresh=occupied,
                          pixels=base64.b64encode(pixels).decode('ascii'))))


def read_cloud(directory):
    cloud = directory / 'full_cloud.pcd'
    if cloud.is_symlink() or not cloud.is_file():
        sys.exit(4)
    size = cloud.stat().st_size
    with cloud.open('rb') as source:
        if size <= 8 * 1024 * 1024:
            shutil.copyfileobj(source, sys.stdout.buffer)
        else:
            sample_binary_cloud(source, size, sys.stdout.buffer)


def map_revision(directory):
    # Same order and identity as ODOM and live scan. ctime and inode catch
    # replacements even when a copy preserves both size and mtime.
    parts = []
    for name in ('occ_grid.pgm', 'occ_grid.yaml', 'full_cloud.pcd'):
        path = directory / name
        try:
            info = path.stat()
        except FileNotFoundError:
            if name != 'full_cloud.pcd':
                return None
            parts.append('-')
            continue
        if path.is_symlink() or not path.is_file() or not info.st_size:
            return None
        parts.append(f'{info.st_mtime_ns}:{info.st_size}:{info.st_ctime_ns}:{info.st_ino}')
    return '.'.join(parts)


def read_catalog(root):
    directories = sorted(path for path in root.iterdir()
                         if path.name != 'active' and re.fullmatch(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,127}', path.name)
                         and not path.is_symlink() and path.is_dir()
                         and all((path / name).is_file() and not (path / name).is_symlink()
                                 for name in ('occ_grid.pgm', 'occ_grid.yaml')))
    active = (root / 'active').resolve()
    print(json.dumps(dict(activeId=active.name if active in directories else None,
                          maps=[path.name for path in directories],
                          revisions={path.name: map_revision(path) for path in directories})))


root = Path('/var/opt/robot/data/maps')
directory = root / sys.argv[1]
try:
    if sys.argv[3] == 'catalog':
        read_catalog(root)
        sys.exit(0)
    if sys.argv[2] == 'active' and (root / 'active').resolve(strict=True) != directory:
        sys.exit(3)
    if directory.parent != root or directory.resolve(strict=True) != directory:
        sys.exit(4)
    if sys.argv[3] == 'grid':
        read_grid(directory)
    else:
        read_cloud(directory)
except FileNotFoundError:
    sys.exit(4)
except (ValueError, KeyError, IndexError, OverflowError, TypeError):
    sys.exit(5)
