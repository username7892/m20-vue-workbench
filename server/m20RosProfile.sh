set -e
source /opt/ros/foxy/setup.bash

profile_file=$(mktemp /tmp/m20-inspection-rtps.XXXXXX.xml)
trap 'rm -f -- "$profile_file"' EXIT
cat > "$profile_file" <<'XML'
<?xml version="1.0" encoding="UTF-8"?>
<profiles xmlns="http://www.eprosima.com/XMLSchemas/fastRTPS_Profiles">
  <transport_descriptors><transport_descriptor>
    <transport_id>inspection_udp</transport_id><type>UDPv4</type>
  </transport_descriptor></transport_descriptors>
  <participant profile_name="inspection_udp" is_default_profile="true"><rtps>
    <userTransports><transport_id>inspection_udp</transport_id></userTransports>
    <useBuiltinTransports>false</useBuiltinTransports>
  </rtps></participant>
</profiles>
XML
export FASTRTPS_DEFAULT_PROFILES_FILE="$profile_file"
