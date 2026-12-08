/usr/bin/python3 -u - <<'PY'
import json
import math
import os
import signal
import time

import rclpy
from nav_msgs.msg import Odometry

rclpy.init()
node = rclpy.create_node('inspection_web_odometry')
last_received = time.monotonic()
last_sent = 0.0
map_root = '/var/opt/robot/data/maps'
# A closed SSH session should terminate the reader on its next write.
signal.signal(signal.SIGPIPE, signal.SIG_DFL)


def map_revision(directory):
    parts = []
    for name in ('occ_grid.pgm', 'occ_grid.yaml', 'full_cloud.pcd'):
        try:
            info = os.stat(os.path.join(directory, name))
            parts.append(str(info.st_mtime_ns) + ':' + str(info.st_size))
        except OSError:
            parts.append('-')
    return '.'.join(parts)


def receive(message):
    global last_received, last_sent
    position = message.pose.pose.position
    rotation = message.pose.pose.orientation
    norm = math.hypot(rotation.x, rotation.y, rotation.z, rotation.w)
    if not math.isfinite(norm) or norm == 0:
        return
    if not all(map(math.isfinite, (position.x, position.y, position.z))):
        return
    last_received = time.monotonic()
    if last_received - last_sent < 0.5:
        return
    x, y, z, w = (value / norm for value in (rotation.x, rotation.y, rotation.z, rotation.w))
    active = os.path.realpath(map_root + '/active')
    map_id = os.path.basename(active)
    if os.path.dirname(active) != map_root or map_id == 'active' or not os.path.isdir(active):
        map_id = None
    print(json.dumps({
        'frame': message.header.frame_id,
        'mapId': map_id,
        'mapRevision': map_revision(active) if map_id else None,
        'x': position.x, 'y': position.y, 'z': position.z,
        'roll': math.atan2(2 * (w * x + y * z), 1 - 2 * (x * x + y * y)),
        'pitch': math.asin(max(-1, min(1, 2 * (w * y - z * x)))),
        'yaw': math.atan2(2 * (w * z + x * y), 1 - 2 * (y * y + z * z)),
    }, allow_nan=False))
    last_sent = last_received


subscription = node.create_subscription(Odometry, '/ODOM', receive, 10)
try:
    while time.monotonic() - last_received < 6:
        rclpy.spin_once(node, timeout_sec=0.5)
finally:
    node.destroy_node()
    rclpy.shutdown()
PY
