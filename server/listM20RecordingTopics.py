import json
import time

import rclpy
from rosidl_runtime_py.utilities import get_message

rclpy.init()
node = rclpy.create_node('inspection_workbench_topic_catalog')
try:
    end = time.monotonic() + 2
    while time.monotonic() < end:
        rclpy.spin_once(node, timeout_sec=0.1)
    topics = []
    for name, types in sorted(node.get_topic_names_and_types()):
        if len(types) != 1 or not node.count_publishers(name):
            continue
        try:
            get_message(types[0])
        except (AttributeError, ImportError, ValueError):
            continue
        topics.append([name, types[0]])
    print(json.dumps(topics))
finally:
    node.destroy_node()
    rclpy.shutdown()
