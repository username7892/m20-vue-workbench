import { DatabaseSync } from 'node:sqlite'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'

const databaseName = 'patrol_0.db3'

export function createTopicBag(directory, topics) {
  const db = new DatabaseSync(join(directory, databaseName))
  try {
    db.exec(`CREATE TABLE topics (id INTEGER PRIMARY KEY, name TEXT NOT NULL, type TEXT NOT NULL,
      serialization_format TEXT NOT NULL, offered_qos_profiles TEXT NOT NULL);
      CREATE TABLE messages (id INTEGER PRIMARY KEY, topic_id INTEGER NOT NULL, timestamp INTEGER NOT NULL, data BLOB NOT NULL);
      CREATE INDEX timestamp_idx ON messages(timestamp);`)
    const addTopic = db.prepare("INSERT INTO topics VALUES (?, ?, ?, 'cdr', '')")
    topics.forEach((topic, index) => addTopic.run(index + 1, topic.name, topic.type))
    const insert = db.prepare('INSERT INTO messages (topic_id, timestamp, data) VALUES (?, ?, ?)')
    let open = false
    return {
      write(index, timestamp, data) {
        if (!open) { db.exec('BEGIN'); open = true }
        insert.run(index, timestamp, data)
      },
      flush() {
        if (open) { db.exec('COMMIT'); open = false }
      },
      close() { try { this.flush() } finally { db.close() } },
    }
  } catch (error) { db.close(); throw error }
}

export async function writeBagMetadata(directory) {
  const db = new DatabaseSync(join(directory, databaseName), { readOnly: true })
  try {
    const range = db.prepare('SELECT MIN(timestamp) AS first, MAX(timestamp) AS last FROM messages')
    range.setReadBigInts(true)
    const { first, last } = range.get()
    const topics = db.prepare(`SELECT topics.name, topics.type, COUNT(messages.id) AS count
      FROM topics LEFT JOIN messages ON messages.topic_id=topics.id GROUP BY topics.id ORDER BY topics.id`).all()
    const total = topics.reduce((sum, topic) => sum + topic.count, 0)
    if (!total) return { total, topics }

    const fields = [
      'rosbag2_bagfile_information:',
      '  version: 4',
      '  storage_identifier: sqlite3',
      '  duration:',
      `    nanoseconds: ${last - first}`,
      '  starting_time:',
      `    nanoseconds_since_epoch: ${first}`,
      `  message_count: ${total}`,
      '  relative_file_paths:',
      `    - ${databaseName}`,
      '  compression_format: ""',
      '  compression_mode: ""',
      '  topics_with_message_count:',
    ]
    for (const topic of topics) fields.push(
      '    - topic_metadata:',
      `        name: ${JSON.stringify(topic.name)}`,
      `        type: ${JSON.stringify(topic.type)}`,
      '        serialization_format: cdr',
      '        offered_qos_profiles: ""',
      `      message_count: ${topic.count}`,
    )
    await writeFile(join(directory, 'metadata.yaml'), fields.join('\n') + '\n')
    return { total, topics }
  } finally { db.close() }
}
