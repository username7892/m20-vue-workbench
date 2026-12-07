import type { Rfid } from './types'

/** The overview displays only the newest received result, never accumulated history. */
export function latestRfidTags(reading: Rfid): Rfid[] {
  const candidates = (reading.tags?.length ? reading.tags : reading.status === 'TAG_FOUND' ? [reading] : [])
  const timestamp = (tag: Rfid) => Date.parse(tag.receivedAt || reading.receivedAt || '')
  // Find the newest acquisition before filtering, so a newer excluded tag cannot revive an old one.
  const times = candidates.map(timestamp).filter(Number.isFinite)
  const newest = times.length ? Math.max(...times) : null
  const unique = new Map<string, Rfid>()
  for (const tag of candidates) {
    const epc = tag.epc?.replace(/\s+/g, '').toUpperCase()
    if (epc?.endsWith('E0F') && (newest === null || timestamp(tag) === newest)) unique.set(epc, {...tag, epc})
  }
  return [...unique.values()]
}
