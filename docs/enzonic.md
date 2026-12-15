# Despliegue en Enzonic

El [plan gratuito de Node.js](https://enzonic.com/free/nodejs) anuncia 512 MB de RAM, 50 % de CPU y 1 GB de almacenamiento. Revisa las condiciones actuales del panel y renueva a mano cada siete días. El programa funciona en el servidor con el ordenador apagado mientras el plan esté activo. No instala agentes, túneles ni servicios externos y no automatiza la renovación. Consulta las [condiciones del proveedor](https://enzonic.com/terms).

## Antes de cambiar nada

1. Comprueba que `/health` responde y anota en privado el estado, el puerto, la versión de Node, el archivo de inicio y la programación existente.
2. Crea una copia privada desde **Copias de seguridad** y espera a que termine. Antes de migrar una sesión, lo más seguro es obtener también una copia coherente con el proceso detenido. Conserva toda la carpeta de datos y los archivos auxiliares de SQLite. No descargues una base en escritura como si fuera una copia completa.
3. En una carpeta aparte ejecuta `npm ci --include=optional`, `npm test` y `npm run demo`. Usa Node 24 LTS. Verifica Linux x64 o ARM64 compatible, espacio libre y permiso de ejecución para el binario nativo. No subas node_modules desde Windows.
4. Genera una contraseña nueva localmente con `npm run password`. El archivo `data/admin.hash` es privado. Deja los secretos fuera del repositorio y no los pases en los argumentos del comando de inicio.

## Acceso HTTPS sin pagar

El puerto HTTP de un nodo compartido no es adecuado para iniciar sesión. La aplicación sirve el panel remoto exclusivamente por TLS y admite el monitor HTTP en el mismo puerto. No necesita instalar un proxy en Enzonic.

### Con certificado privado, sin comprar un dominio

En el equipo de administración, desde la raíz del proyecto, ejecuta `./scripts/certificado.ps1` en Windows PowerShell si la política de tu equipo lo permite. Se generan un certificado y una clave privada en un PFX. No se modifica la confianza del sistema. Con OpenSSL también se puede elegir el formato PEM.

```sh
openssl req -x509 -newkey rsa:3072 -nodes -days 365 -keyout data/panel.key -out data/panel.crt -subj "/CN=panel.autovote.test" -addext "subjectAltName=DNS:panel.autovote.test"
```

- En el servidor, usa el gestor de archivos HTTPS o SFTP para colocar **solo** el hash nuevo y el material TLS correspondiente en la carpeta privada. Con PowerShell se necesita `panel.pfx` y la variable `TLS_PFX_FILE=data/panel.pfx`. En PEM se necesitan `panel.key` y `panel.crt`. Nunca publiques el PFX ni la clave. Los archivos generados no llevan contraseña de exportación.
- Define `PANEL_ORIGIN=https://panel.autovote.test:PUERTO` con el puerto numérico asignado, sin barra final. Omite el sufijo para el puerto 443. Es el nombre interno del certificado y no requiere registrar un dominio.
- En el ordenador conserva el certificado público original `data/panel.crt` y protege la clave por separado. Tras desplegar ejecuta `npm run panel -- HOST:PUERTO` con la dirección de **Red** de Enzonic. Abre [127.0.0.1:3099](http://127.0.0.1:3099) en ese mismo equipo. El navegador se comunica localmente con el cliente, que exige TLS y comprueba la huella exacta del certificado en la conexión a Enzonic. Solo admite las operaciones del panel. Ciérralo al terminar. El bot sigue en el servidor.
- La clave y el certificado se renuevan antes del vencimiento anual y deben sustituirse juntos. Guarda la huella mediante un canal de confianza. Si la verificación falla, detén el acceso. No ignores advertencias del navegador.

### Acceso directo desde móvil u ordenador

Necesitas un nombre exclusivo con certificado válido. Si ya controlas un dominio, [Let's Encrypt con DNS-01](https://letsencrypt.org/docs/challenge-types/) permite emitir un certificado sin abrir los puertos 80 y 443. Instala la cadena y la clave PEM en el servidor, configura el origen exacto y planifica la renovación. No se presupone que el proveedor incluya certificado gratuito en el nodo compartido. El cliente de escritorio solo escucha en tu equipo y no da acceso remoto al móvil.

## Puesta en marcha y vuelta atrás

1. Conserva el servidor anterior hasta tener preparadas credenciales, TLS y una forma de volver al archivo anterior. Detén el proceso para sustituir archivos. Ten en cuenta la programación existente para evitar dos instancias a la vez. No cambies la renovación ni la vigilancia.
2. En la raíz coloca `package.json`, `package-lock.json`, `index.js`, `vote-rules.mjs`, `src/` y `public/`. Conserva `data/` donde está. Configura los ajustes de entorno en **Arranque** o en un archivo `.env` privado. Comprueba que no hay una orden que reemplace tus archivos en el arranque.
3. Usa `MAIN_FILE=index.js` y la instalación automática de npm con dependencias opcionales. Se escucha en `0.0.0.0` y se usa `SERVER_PORT`. No inicies dos clientes con la misma sesión.
4. Comprueba la salud por HTTP, el certificado por HTTPS, el acceso privado, los grupos y la reconexión de la sesión guardada. El primer arranque migra las reglas en pausa. Antes de habilitar, revisa la cuenta, los grupos y las opciones. No hace falta enviar un voto para comprobar el panel.
5. Si falla, detén la versión nueva, restaura el código y la configuración de arranque anteriores. Mantén la sesión actual si es válida. Restaura los datos completos desde una copia coherente solo si hace falta y con el servicio detenido. Comprueba `/health`, la sesión, la programación y el monitor. Restaurar una copia antigua podría perder reservas de votos posteriores.

El arranque cada cinco minutos y la vigilancia externa son ajustes del alojamiento y del monitor, independientes de este repositorio. No hay que duplicarlos ni usar el monitor para evitar que el proveedor aplique sus límites.
