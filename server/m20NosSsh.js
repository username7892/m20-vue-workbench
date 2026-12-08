const sshTarget = /^[a-z_][a-z0-9_.-]*@[a-z0-9][a-z0-9.-]*$/i
const sshOptions = ['-T', '-oBatchMode=yes', '-oStrictHostKeyChecking=yes', '-oConnectTimeout=5', '-oServerAliveInterval=5', '-oServerAliveCountMax=2']

export function m20NosSshArgs(env) {
  const via = env.M20_ODOM_SSH_VIA
  const host = env.M20_ODOM_SSH_HOST
  if (!host || !sshTarget.test(host) || (via && !sshTarget.test(via))) return null
  if (via) return [...sshOptions, via, 'exec ssh', ...sshOptions, host]

  const directOptions = [...sshOptions]
  if (env.M20_ODOM_SSH_IDENTITY_FILE) {
    directOptions.push('-F', '/dev/null', '-oIdentitiesOnly=yes', '-i', env.M20_ODOM_SSH_IDENTITY_FILE)
  }
  if (env.M20_ODOM_SSH_KNOWN_HOSTS) {
    directOptions.push('-o', `UserKnownHostsFile=${env.M20_ODOM_SSH_KNOWN_HOSTS}`)
  }
  return [...directOptions, host]
}
