import assert from 'node:assert/strict'
import { once } from 'node:events'
import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { encryptVote } from '../src/poll.js'
import { createClient } from '@whatsmeow-node/whatsmeow-node'

// Prueba sin red con el binario de 0.8.0. Todos los identificadores, las claves
// y el dispositivo son ficticios. Solo usa init, cifrado y descifrado locales.
async function closeClient(client) {
  // El hijo usa unref(). Mantener el bucle de Node 22 hasta que libere SQLite.
  const controller = new AbortController()
  const timeout = setTimeout(() => controller.abort(), 6500)
  try {
    const exit = once(client, 'exit', { signal: controller.signal })
    client.close()
    await exit
  } finally { clearTimeout(timeout) }
}

test('la clave de un voto de grupo necesita el autor de la encuesta (PN y LID)', {
  skip: !process.getBuiltinModule?.('node:sqlite') && 'Requiere node:sqlite',
  timeout: 15000
}, async t => {
  const { DatabaseSync } = await import('node:sqlite')
  const dir = await mkdtemp(join(tmpdir(), 'poll-offline-'))
  t.after(() => rm(dir, { recursive: true, force: true, maxRetries: 3 }))
  const store = join(dir, 'fixture.db')
  const empty = createClient({ store })
  try {
    assert.deepEqual(await empty.init(), {})
  } finally {
    await closeClient(empty)
  }

  const chat = '10@g.us'
  const id = 'POLL-SYNTHETIC'
  const timestamp = Math.floor(Date.now() / 1000)
  const ownJid = '11:1@s.whatsapp.net'
  const identities = [
    ['21@s.whatsapp.net', '11@s.whatsapp.net'],
    ['22@lid', '12@lid']
  ]

  // Estructura de la base temporal que crea el binario distribuido con 0.8.0.
  const db = new DatabaseSync(store)
  try {
    db.prepare(`INSERT INTO whatsmeow_device (
      jid, lid, registration_id, noise_key, identity_key, signed_pre_key,
      signed_pre_key_id, signed_pre_key_sig, adv_key, adv_details, adv_account_sig,
      adv_account_sig_key, adv_device_sig
    ) VALUES (?, ?, 1, randomblob(32), randomblob(32), randomblob(32),
      1, randomblob(64), randomblob(32), randomblob(32), randomblob(64),
      randomblob(32), randomblob(64))`).run(ownJid, '12:1@lid')
    const insert = db.prepare(`INSERT INTO whatsmeow_message_secrets
      (our_jid, chat_jid, sender_jid, message_id, key) VALUES (?, ?, ?, ?, randomblob(32))`)
    for (const [sender] of identities) insert.run(ownJid, chat, sender, id)
  } finally {
    db.close()
  }

  const client = createClient({ store })
  const vote = { selectedOptions: [createHash('sha256').update(' Sí ⚽').digest('base64')] }
  try {
    assert.equal((await client.init()).jid, ownJid)
    for (const [sender, voter] of identities) {
      const poll = { chat, sender, id, timestamp, isFromMe: false }
      const received = { chat, sender: voter, id: 'VOTE-SYNTHETIC', timestamp, isFromMe: true, isGroup: true }
      // El helper reconstruye los campos de la encuesta sin la marca de grupo.
      const incomplete = await client.encryptPollVote(poll, vote)
      assert.equal(incomplete.pollCreationMessageKey.participant, undefined)
      await assert.rejects(client.decryptPollVote(received, { pollUpdateMessage: incomplete }), /failed to parse JID/)

      const { pollUpdateMessage: complete } = await encryptVote(client, { ...poll, option: ' Sí ⚽' })
      assert.deepEqual(complete.pollCreationMessageKey, {
        ID: id, remoteJID: chat, fromMe: false, participant: sender
      })
      assert.deepEqual(await client.decryptPollVote(received, { pollUpdateMessage: complete }), vote)
    }
  } finally {
    await closeClient(client)
  }
})
