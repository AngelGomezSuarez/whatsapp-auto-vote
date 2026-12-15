import { randomBytes } from 'node:crypto'
import { existsSync, mkdirSync, renameSync, writeFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { stdin, stderr } from 'node:process'
import { createInterface } from 'node:readline/promises'
import { Writable } from 'node:stream'
import { hashPassword } from '../src/auth.js'

async function askPassword() {
  if (!stdin.isTTY || !stderr.isTTY) {
    throw new Error('Ejecuta npm run password en una terminal interactiva.')
  }
  // El terminal recibe las teclas en modo raw. La salida de readline se descarta.
  const muted = new Writable({ write(_chunk, _encoding, done) { done() } })
  const rl = createInterface({ input: stdin, output: muted, terminal: true, historySize: 0 })
  const cancel = new AbortController()
  rl.once('SIGINT', () => rl.close())
  rl.once('close', () => cancel.abort())
  const ask = prompt => {
    stderr.write(prompt)
    return rl.question('', { signal: cancel.signal })
  }
  try {
    const first = await ask('Nueva contraseña (15 a 128 caracteres, entrada oculta) > ')
    if (first !== await ask('\nRepite la contraseña > ')) {
      throw new Error('Las contraseñas no coinciden.')
    }
    return first
  } finally {
    rl.close()
    stderr.write('\n')
  }
}

function save(hash) {
  const dir = resolve(process.env.DATA_DIR || 'data')
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const temp = join(dir, '.admin-' + randomBytes(16).toString('hex'))
  try {
    writeFileSync(temp, hash + '\n', { flag: 'wx', mode: 0o600, flush: true })
    renameSync(temp, join(dir, 'admin.hash'))
  } finally {
    rmSync(temp, { force: true })
  }
}

try {
  if (existsSync('.env')) process.loadEnvFile()
  const hash = await hashPassword(await askPassword())
  save(hash)
  console.log('Hash guardado en admin.hash. Reinicia el servidor para aplicar el cambio.')
  if (process.env.ADMIN_PASSWORD_HASH) {
    console.warn('ADMIN_PASSWORD_HASH tiene prioridad sobre el archivo. Actualiza o elimina esa variable.')
  }
} catch (error) {
  console.error(error.name === 'AbortError' ? 'Operación cancelada.'
    : error.code ? 'No se pudo configurar la contraseña. Revisa la carpeta de datos y los permisos.'
      : error.message)
  process.exitCode = 1
}
