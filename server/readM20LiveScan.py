from array import array
import base64
from collections import deque
import json
import math
import os
import re
import signal
import struct
import sys
import time


TOPICS = ('/LIDAR/POINTS', '/ALIGNED_POINTS')
MAPPING_TOPIC = '/SLAM_ALIGNED_POINTS'
MAPPING_ODOMETRY = '/SLAM_ODOM'
BODY_TOPICS = ('/CLOUD_REGISTERED_BODY', '/LOC_BODY_POINTS')
MAP_ROOT = '/var/opt/robot/data/maps'
MAP_NAMES = re.compile(r'[A-Za-z0-9][A-Za-z0-9_.-]{0,127}')
MAX_SAMPLE_COUNT = 40000
MAX_OUTPUT_POINTS = 8000
MAX_FRAME_AGE = 0.75
FRAME_PERIOD = 1 / 3
POSE_PERIOD = 1 / 5
MAPPING_FALLBACK_DELAY = 2.5


def active_map():
    active = os.path.realpath(MAP_ROOT + '/active')
    name = os.path.basename(active)
    if os.path.dirname(active) != MAP_ROOT or name == 'active' or not MAP_NAMES.fullmatch(name) or not os.path.isdir(active):
        return None
    parts = []
    for filename in ('occ_grid.pgm', 'occ_grid.yaml', 'full_cloud.pcd'):
        try:
            info = os.stat(os.path.join(active, filename))
            parts.append(f'{info.st_mtime_ns}:{info.st_size}:{info.st_ctime_ns}:{info.st_ino}')
        except OSError:
            parts.append('-')
    return (name, '.'.join(parts))


def transform_points(transform):
    rotation = transform.rotation
    translation = transform.translation
    dx, dy, dz = translation.x, translation.y, translation.z
    if not all(map(math.isfinite, (dx, dy, dz))):
        return None
    norm = math.hypot(rotation.x, rotation.y, rotation.z, rotation.w)
    if not math.isfinite(norm) or norm < 1e-8:
        return None
    x, y, z, w = (value / norm for value in (rotation.x, rotation.y, rotation.z, rotation.w))
    xx, yy, zz = x*x, y*y, z*z
    xy, xz, yz = x*y, x*z, y*z
    wx, wy, wz = w*x, w*y, w*z
    return lambda a, b, c: (
        (1-2*(yy+zz))*a + 2*(xy-wz)*b + 2*(xz+wy)*c + dx,
        2*(xy+wz)*a + (1-2*(xx+zz))*b + 2*(yz-wx)*c + dy,
        2*(xz-wy)*a + 2*(yz+wx)*b + (1-2*(xx+yy))*c + dz,
    )


def mapping_pose(message):
    frame = message.header.frame_id.lstrip('/')
    position = message.pose.pose.position
    rotation = message.pose.pose.orientation
    norm = math.hypot(rotation.x, rotation.y, rotation.z, rotation.w)
    if not frame or not all(map(math.isfinite, (position.x, position.y, position.z, norm))) or norm < 1e-8:
        return None
    x, y, z, w = (value / norm for value in (rotation.x, rotation.y, rotation.z, rotation.w))
    return {
        'frame': 'mapping-pose', 'coordinateFrame': frame, 'topic': MAPPING_ODOMETRY,
        'x': position.x, 'y': position.y, 'z': position.z,
        'roll': math.atan2(2*(w*x + y*z), 1 - 2*(x*x + y*y)),
        'pitch': math.asin(max(-1, min(1, 2*(w*y - z*x)))),
        'yaw': math.atan2(2*(w*z + x*y), 1 - 2*(y*y + z*z)),
    }


def voxel_points(message, transform):
    width, height, stride, row_stride = message.width, message.height, message.point_step, message.row_step
    data = memoryview(message.data)
    if min(width, height, stride) <= 0 or row_stride < width * stride or data.nbytes < height * row_stride:
        return array('f')
    axes = {field.name: field for field in message.fields if field.name in ('x', 'y', 'z')}
    endian = '>' if message.is_bigendian else '<'
    formats = {7: 'f', 8: 'd'}  # PointField.FLOAT32 and PointField.FLOAT64.
    readers = []
    for axis in ('x', 'y', 'z'):
        field = axes.get(axis)
        if field is None or field.count != 1 or field.datatype not in formats:
            return array('f')
        reader = struct.Struct(endian + formats[field.datatype])
        if field.offset < 0 or field.offset + reader.size > stride:
            return array('f')
        readers.append((reader, field.offset))

    total = width * height
    sample_step = (total + MAX_SAMPLE_COUNT - 1) // MAX_SAMPLE_COUNT
    cells = {}
    for index in range(0, total, sample_step):
        row, column = divmod(index, width)
        offset = row * row_stride + column * stride
        x, y, z = (reader.unpack_from(data, offset + field_offset)[0] for reader, field_offset in readers)
        x, y, z = transform(x, y, z)
        if not all(abs(value) <= 1e6 for value in (x, y, z)):
            continue
        key = (math.floor(x * 10), math.floor(y * 10), math.floor(z * 10))
        cell = cells.get(key)
        if cell is None:
            cells[key] = [x, y, z, 1]
        else:
            cell[0] += x
            cell[1] += y
            cell[2] += z
            cell[3] += 1

    result = array('f')
    # Select evenly from occupied voxels if their count exceeds the wire budget.
    total = len(cells)
    limit = min(total, MAX_OUTPUT_POINTS)
    next_sample = 0
    for index, (x, y, z, count) in enumerate(cells.values()):
        if index != next_sample * total // limit:
            continue
        result.extend((x/count, y/count, z/count))
        next_sample += 1
        if next_sample == limit:
            break
    if sys.byteorder != 'little':
        result.byteswap()
    return result


def read_scan(topic, frame_mode='map'):
    import rclpy
    from rclpy.qos import QoSProfile, QoSReliabilityPolicy, qos_profile_sensor_data
    from rclpy.time import Time
    from sensor_msgs.msg import PointCloud2

    rclpy.init()
    node = rclpy.create_node('inspection_web_live_scan')
    tf_buffer = tf_listener = None
    if topic == '/LIDAR/POINTS' and frame_mode == 'map':
        from tf2_ros import Buffer, TransformListener, ConnectivityException, ExtrapolationException, LookupException
        tf_buffer = Buffer()
        tf_listener = TransformListener(tf_buffer, node)

    frames = deque(maxlen=16 if frame_mode == 'sensor' else 8)
    sources = (MAPPING_TOPIC, topic, *BODY_TOPICS) if frame_mode == 'sensor' else (topic,)
    latest_pose = None

    def frame_tag():
        return active_map() if frame_mode == 'map' else ()

    def receive(message, source):
        if source in BODY_TOPICS and message.header.frame_id not in ('base_link', 'body'):
            return
        if source == MAPPING_TOPIC and not message.header.frame_id.lstrip('/'):
            return
        frames.append((time.monotonic(), frame_tag(), source, message))

    def receive_pose(message):
        nonlocal latest_pose
        pose = mapping_pose(message)
        if pose is not None:
            latest_pose = (time.monotonic(), pose)

    def to_map(message):
        frame = message.header.frame_id
        if frame == 'map':
            return lambda x, y, z: (x, y, z)
        stamp = message.header.stamp
        if tf_buffer is None or not frame or stamp.sec < 0 or not 0 <= stamp.nanosec < 1_000_000_000 or not (stamp.sec or stamp.nanosec):
            return None
        try:
            transform = tf_buffer.lookup_transform('map', frame, Time.from_msg(stamp))
        except (ConnectivityException, ExtrapolationException, LookupException):
            return None
        return transform_points(transform.transform)

    mapping_qos = QoSProfile(depth=2, reliability=QoSReliabilityPolicy.RELIABLE)
    subscriptions = [node.create_subscription(PointCloud2, source,
        lambda message, source=source: receive(message, source),
        mapping_qos if source == MAPPING_TOPIC else qos_profile_sensor_data) for source in sources]
    if frame_mode == 'sensor':
        from nav_msgs.msg import Odometry
        subscriptions.append(node.create_subscription(Odometry, MAPPING_ODOMETRY, receive_pose, mapping_qos))
    last_sent = time.monotonic()
    last_pose_sent = 0.0
    last_sample = 0.0
    last_mapping_frame = -math.inf
    try:
        # Exit on a data drought. The browser can reconnect while the layer is enabled.
        while rclpy.ok() and time.monotonic() - max(last_sent, last_pose_sent) < 8:
            rclpy.spin_once(node, timeout_sec=0.05)
            now = time.monotonic()
            if latest_pose and latest_pose[0] > last_pose_sent and now - last_pose_sent >= POSE_PERIOD:
                print(json.dumps(latest_pose[1], separators=(',', ':')))
                last_pose_sent = now
            if not frames or now - last_sent < FRAME_PERIOD:
                continue
            current = frame_tag()
            while frames and (frames[0][0] <= last_sample or now - frames[0][0] > MAX_FRAME_AGE or frames[0][1] != current):
                frames.popleft()
            if current is None:
                continue
            candidates = reversed(frames)
            if frame_mode == 'sensor':
                candidates = sorted(candidates, key=lambda item: sources.index(item[2]))
            for arrived, map_tag, source, message in candidates:
                if map_tag != current:
                    continue
                if source != MAPPING_TOPIC and now - last_mapping_frame < MAPPING_FALLBACK_DELAY:
                    continue
                transform = to_map(message) if frame_mode == 'map' else lambda x, y, z: (x, y, z)
                if transform is None:
                    continue
                points = voxel_points(message, transform)
                if not points:
                    continue
                if frame_tag() != current:
                    break
                frame = {
                    'frame': 'mapping' if source == MAPPING_TOPIC else frame_mode, 'topic': source,
                    'count': len(points)//3, 'xyz': base64.b64encode(points.tobytes()).decode('ascii'),
                }
                if frame_mode == 'map':
                    frame.update(mapId=current[0], mapRevision=current[1])
                elif source == MAPPING_TOPIC:
                    frame['coordinateFrame'] = message.header.frame_id.lstrip('/')
                print(json.dumps(frame, separators=(',', ':')))
                last_sent, last_sample = time.monotonic(), arrived
                if source == MAPPING_TOPIC:
                    last_mapping_frame = last_sent
                break
    finally:
        if tf_listener is not None:
            tf_listener.unregister()
        for subscription in subscriptions:
            node.destroy_subscription(subscription)
        node.destroy_node()
        rclpy.shutdown()


if __name__ == '__main__':
    topic = sys.argv[1]
    frame_mode = sys.argv[2] if len(sys.argv) > 2 else 'map'
    if topic not in TOPICS or frame_mode not in ('map', 'sensor') or (frame_mode == 'sensor' and topic != TOPICS[0]):
        sys.exit(1)
    signal.signal(signal.SIGPIPE, signal.SIG_DFL)
    read_scan(topic, frame_mode)
