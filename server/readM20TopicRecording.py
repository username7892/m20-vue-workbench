def record_topics(encoded_topics):
    import select
    import rclpy
    from rclpy.qos import qos_profile_sensor_data
    from rclpy.serialization import serialize_message
    from rosidl_runtime_py.utilities import get_message
    from sensor_msgs.msg import PointCloud2, PointField

    topics = json.loads(base64.b64decode(encoded_topics))
    output = sys.stdout.buffer
    envelope = struct.Struct('<IBQ')
    last_cloud = 0.0

    def send(index, payload, stamp):
        output.write(envelope.pack(len(payload), index, stamp))
        output.write(payload)
        output.flush()

    def callback(index, voxelize):
        def receive(message):
            nonlocal last_cloud
            stamp = time.time_ns()
            if voxelize:
                now = time.monotonic()
                if now - last_cloud < FRAME_PERIOD:
                    return
                points = voxel_points(message, lambda x, y, z: (x, y, z))
                if not points:
                    return
                last_cloud = now
                message = PointCloud2(header=message.header, width=len(points)//3, height=1,
                                      fields=[PointField(name=name, offset=i*4, datatype=7, count=1)
                                              for i, name in enumerate('xyz')],
                                      point_step=12, row_step=len(points)*4, data=points.tobytes(), is_dense=True)
            send(index, serialize_message(message), stamp)
        return receive

    rclpy.init()
    node = rclpy.create_node('inspection_workbench_topic_recorder')
    try:
        subscriptions = [node.create_subscription(get_message(topic['type']), topic['source'],
                         callback(index, topic.get('voxelize', False)), qos_profile_sensor_data)
                         for index, topic in enumerate(topics, 1)]
        send(0, b'', 0)
        while rclpy.ok() and not select.select([sys.stdin], [], [], 0)[0]:
            rclpy.spin_once(node, timeout_sec=0.1)
    finally:
        node.destroy_node()
        rclpy.shutdown()


signal.signal(signal.SIGPIPE, signal.SIG_DFL)
record_topics(sys.argv[1])
