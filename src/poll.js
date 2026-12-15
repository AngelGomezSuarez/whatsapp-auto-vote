import { createHash } from 'node:crypto';

// En 0.8.0 sendPollVote reconstruye MessageInfo sin IsGroup. El propio
// cifrador de whatsmeow sí admite el contexto completo en encryptPollVote.
export async function encryptVote(client, { chat, sender, id, timestamp, option }) {
  const selected = createHash('sha256').update(option, 'utf8').digest('base64');
  const update = await client.encryptPollVote(
    { chat, sender, id, timestamp, isGroup: true, isFromMe: false },
    { selectedOptions: [selected] }
  );
  const key = update?.pollCreationMessageKey;
  if (key?.remoteJID !== chat || key.ID !== id || key.participant !== sender ||
      key.fromMe !== false || !update.vote?.encPayload || !update.vote?.encIV) {
    throw new Error('El voto cifrado no identifica la encuesta de grupo.');
  }
  return { pollUpdateMessage: update };
}
