import { spawn } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { statfs } from 'node:fs/promises'
import { createTopicBag } from './m20TopicBag.js'

const read = name => readFileSync(new URL(name, import.meta.url), 'utf8')
const scan = read('./readM20LiveScan.py').split("\nif __name__ == '__main__':")[0]
const python = scan + '\n' + read('./readM20TopicRecording.py')
const profile = read('./m20RosProfile.sh')
const signatureSize = 13
const maxFrameSize = 32 * 1024 * 1024

async function record({ ssh, topics, directory }) {
  const bag = createTopicBag(directory, topics)
  const encoded = Buffer.from(JSON.stringify(topics)).toString('base64')
  const script = `${profile}
source /home/user/fibocom_ws/install/setup.bash
reader_file=$(mktemp /tmp/m20-topic-recorder.XXXXXX.py)
trap 'rm -f -- "$reader_file" "$profile_file"' EXIT
cat >"$reader_file" <<'PY'
${python}
PY
/usr/bin/python3 -u "$reader_file" '${encoded}'
`
  const child = spawn('ssh', [...ssh, 'bash -s'], { stdio: ['pipe', 'pipe', 'pipe'] })
  const exit = new Promise(resolve => child.once('close', resolve))
  const counts = topics.map(() => 0)
  let ready = false, stopping = false, bytes = 0, error = '', diagnostics = ''
  let stopTimer, progressTimer
  let buffer = Buffer.alloc(0)
  const stop = () => {
    if (stopping) return
    stopping = true
    child.stdin.end()
    stopTimer = setTimeout(() => child.kill('SIGTERM'), 6000)
  }
  const onCommand = msg => { if (msg === 'stop') stop() }
  process.on('message', onCommand)
  process.once('disconnect', stop)
  child.on('error', () => { error = '无法连接 106 的 ROS 录制程序' })
  child.stdin.on('error', () => {})
  child.stderr.on('data', data => { diagnostics = (diagnostics + data.toString()).slice(-1200) })
  const startupTimer = setTimeout(() => { if (!ready) { error = '106 的录制订阅启动超时'; stop() } }, 14000)
  child.stdin.write(script)
  try {
    async function progress() {
      try {
        bag.flush()
        const { bavail, bsize } = await statfs(directory)
        if (bavail * bsize < bytes * 1.05 + 128 * 1024 * 1024) {
          error = 'GOS 剩余空间已接近压缩所需容量，录制已停止'
          stop()
        }
        if (process.connected) process.send({ kind: 'progress', ready, bytes, counts })
      } catch { error = '写入录制数据失败'; stop() }
    }
    progressTimer = setInterval(() => { void progress() }, 1000)
    for await (const chunk of child.stdout) {
      buffer = buffer.length ? Buffer.concat([buffer, chunk]) : chunk
      let offset = 0
      while (buffer.length - offset >= signatureSize) {
        const length = buffer.readUInt32LE(offset)
        const index = buffer[offset + 4]
        if (length > maxFrameSize || index > topics.length || (index === 0) !== (length === 0)) throw new Error('106 点云和图像录制流格式无效')
        const end = offset + signatureSize + length
        if (end > buffer.length) break
        if (index === 0) {
          ready = true
          if (process.connected) process.send({ kind: 'progress', ready, bytes, counts })
        } else {
          bag.write(index, buffer.readBigUInt64LE(offset + 5), buffer.subarray(offset + signatureSize, end))
          counts[index - 1]++
          bytes += length
        }
        offset = end
      }
      buffer = buffer.subarray(offset)
    }
    const code = await exit
    if (!ready && !error) error = '106 未能启动录制订阅'
    else if (code !== 0 && !error) error = '106 的录制连接中断，已保留收到的数据'
    if (diagnostics && code !== 0) console.error('M20 topic recorder:', diagnostics.trim())
    return { error, bytes, counts }
  } catch (failure) {
    child.kill('SIGTERM')
    await exit
    return { error: failure.message, bytes, counts }
  } finally {
    clearTimeout(startupTimer)
    clearTimeout(stopTimer)
    clearInterval(progressTimer)
    process.off('message', onCommand)
    process.off('disconnect', stop)
    bag.close()
  }
}

process.once('message', async config => {
  let result
  try { result = await record(config) }
  catch (error) { result = { error: error.message } }
  if (process.connected) process.send({ kind: 'finished', ...result }, () => process.disconnect())
})
