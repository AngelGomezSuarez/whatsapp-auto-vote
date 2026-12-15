/** Reglas puras para filtrar las encuestas entrantes, sin depender de WhatsApp. */
export const normalize = value => value.normalize('NFD')
  .replace(/\p{M}/gu, '').toLocaleLowerCase('es').trim();

export const groupId = id => typeof id === 'string' && /^\d{1,24}(?:-\d{1,24})?@g\.us$/.test(id);
export const personId = id => typeof id === 'string' && /^\d{1,24}(?::\d{1,5})?@(?:lid|s\.whatsapp\.net)$/.test(id);
export const validText = (value, limit) => typeof value === 'string' && value.length <= limit &&
  !/[\p{Cc}\p{Cs}]/u.test(value) && !!normalize(value);
export const fields = (data, keys) => !!data && typeof data === 'object' && !Array.isArray(data) &&
  Object.keys(data).length === keys.length && keys.every(key => Object.hasOwn(data, key));

export function validate(data) {
  const fail = message => { throw Object.assign(new Error(message), { status: 400 }); };
  if (!fields(data, ['groups', 'keywords', 'mode', 'answer', 'delayMs', 'enabled']) ||
      typeof data.enabled !== 'boolean') fail('Configuración incorrecta.');
  const { groups, keywords, mode, answer, delayMs, enabled } = data;
  if (!Array.isArray(groups) || groups.length > 50 || !groups.every(groupId) ||
      groups.length !== new Set(groups).size || (enabled && !groups.length)) {
    fail('Elige entre 1 y 50 grupos distintos para activar el bot.');
  }
  if (!validText(keywords, 240) || keywords.split(',').length > 20 ||
      !keywords.split(',').every(word => validText(word.trim(), 60))) {
    fail('Usa hasta 20 palabras o frases separadas por comas, sin dejar huecos.');
  }
  if (!['first', 'match'].includes(mode) || typeof answer !== 'string' || answer.length > 100 ||
      (mode === 'match' && !validText(answer, 100))) fail('Revisa la respuesta elegida.');
  if (!Number.isInteger(delayMs) || delayMs < 0 || delayMs > 30_000) {
    fail('El retraso debe estar entre 0 y 30 segundos.');
  }
  return { enabled, groups, keywords: keywords.trim(), mode, answer: mode === 'match' ? answer.trim() : '', delayMs };
}

export function extractPoll(message) {
  if (!message || typeof message !== 'object' || message.pollUpdateMessage ||
      message.editedMessage || message.protocolMessage || message.secretEncryptedMessage) return null;
  if ('pollCreationMessageV4' in message) {
    const inner = message.pollCreationMessageV4?.message;
    if (!inner || typeof inner !== 'object' || 'pollCreationMessageV4' in inner ||
        Object.keys(message).some(k => k.startsWith('pollCreationMessage') && k !== 'pollCreationMessageV4')) return null;
    return extractPoll(inner);
  }
  const source = message;
  const polls = ['pollCreationMessage', 'pollCreationMessageV2', 'pollCreationMessageV3',
    'pollCreationMessageV5', 'pollCreationMessageV6'].map(key => source[key]).filter(Boolean);
  if (polls.length !== 1) return null;
  const [poll] = polls;
  if (!['POLL', 0, undefined].includes(poll.pollType) || poll.correctAnswer) return null;
  const title = poll.name ?? poll.pollName;
  if (typeof title !== 'string' || !title.trim() || title.length > 1024 ||
      !Array.isArray(poll.options) || poll.options.length < 2 || poll.options.length > 100) return null;
  const options = poll.options.map(o => typeof o === 'string' ? o : o?.optionName ?? o?.name);
  if (options.some(o => typeof o !== 'string' || !normalize(o) || o.length > 1024) ||
      new Set(options).size !== options.length) return null;
  return { title: title.trim(), options, endTime: Number(poll.endTime ?? 0) };
}

export function shouldVote({ config, info, message, since, now = Date.now() }) {
  if (!config?.enabled || info?.isFromMe !== false || info.isGroup !== true ||
      !groupId(info.chat) || !config.groups.includes(info.chat) || !personId(info.sender) ||
      !validText(info.id, 180) || !Number.isSafeInteger(info.timestamp) || !Number.isFinite(since)) return null;
  // El servidor marca segundos enteros. Descartar el segundo incompleto de alta.
  const created = info.timestamp * 1000;
  if (created < since || created < now - 60_000 || created > now + 5_000) return null;
  const poll = extractPoll(message);
  if (!poll || !Number.isSafeInteger(poll.endTime) || (poll.endTime && poll.endTime * 1000 <= now)) return null;
  const keywords = config.keywords.split(',').map(normalize).filter(Boolean);
  const title = normalize(poll.title);
  if (!keywords.some(keyword => title.includes(keyword))) return null;
  // El hash del voto usa el texto EXACTO. Nunca quitar espacios ni tildes al enviarlo.
  const matches = config.mode === 'first' ? poll.options.slice(0, 1)
    : poll.options.filter(o => normalize(o) === normalize(config.answer));
  if (matches.length !== 1) return null;
  return { title: poll.title, option: matches[0], id: info.id, chat: info.chat,
    sender: info.sender, timestamp: info.timestamp, endTime: poll.endTime };
}
