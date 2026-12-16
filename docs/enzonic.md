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

Con la versión 3.1 puedes abrir el panel desde el navegador sin ejecutar nada en el ordenador. Mantén el certificado privado como acceso de respaldo. El servidor selecciona el certificado según el nombre solicitado (SNI). Se conserva el puerto asignado por Enzonic.

Si ya tienes un dominio y un certificado público, basta con el origen HTTPS y sus archivos PEM. También puedes habilitar un segundo nombre con [FreeMyIP](https://freemyip.com/help) y [Let's Encrypt](https://letsencrypt.org/docs/challenge-types/). La validación DNS-01 funciona sin abrir los puertos 80 y 443. La aplicación no solicita certificados durante la demo.

1. Reserva un nombre aleatorio en [FreeMyIP](https://freemyip.com/), sin datos personales. Dedícalo al panel. Guarda el token de actualización en privado y no compartas la URL que lo contiene. FreeMyIP no requiere cuenta ni tarjeta y no garantiza disponibilidad. El nombre del certificado quedará en registros públicos de transparencia.
2. En **Red** busca el nombre del nodo sin protocolo ni puerto. Debe resolver a una única IPv4 pública. Si la dirección es fija también puedes indicar directamente la IPv4.
3. Revisa el [acuerdo de suscripción de Let's Encrypt](https://letsencrypt.org/repository/). Si lo aceptas, crea en el gestor HTTPS del servidor el archivo privado `data/directo.env` con estas cuatro líneas. Reemplaza los ejemplos y pon solo el valor del token, sin la URL.

```dotenv
PUBLIC_HOST=ejemplo.freemyip.com
PUBLIC_TARGET=nodo.example.org
PUBLIC_DNS_TOKEN=REEMPLAZAR
ACME_AGREE_TOS=yes
```

4. Arranca la versión nueva. El primer certificado puede tardar varios minutos. Cuando aparezca **HTTPS directo · certificado instalado**, abre `https://ejemplo.freemyip.com:PUERTO/` con tu nombre y el puerto real. Omite el puerto si es 443. Revisa el certificado desde otra red, comprueba el inicio de sesión y guarda la dirección en favoritos. Si aparece una advertencia, no introduzcas la contraseña.
5. Comprueba que `/api/status` sin sesión devuelve 401 y que `/health` sigue respondiendo. Habilitar el acceso web no cambia las reglas de votación. Mantén la renovación semanal de Enzonic.

El servidor actualiza la IPv4 cada hora y desactiva AAAA al empezar para evitar que un móvil se conecte a otro equipo. Antes de validar el reto espera que aparezca el TXT correcto. FreeMyIP comparte el TXT con los subdominios. No lo uses para otros certificados. La renovación comienza en el último tercio de vigencia y limita los reintentos de emisión a uno cada seis horas. Si falla, se conserva el certificado válido hasta su vencimiento. El panel de escritorio sigue siendo independiente. Los archivos de cuenta y claves de `data/acme/` son privados.

Si la dirección falla, comprueba que el DNS A corresponde al nodo, que no queda AAAA, que el nodo admite conexiones al puerto, que el token pertenece a ese nombre y que puede salir por HTTPS y consultar TXT. Para desactivar el segundo acceso, retira de forma segura su configuración y reinicia. Conserva el token para gestionar o retirar el subdominio.

### Actualizar desde wav3.js o wav31.js

El paquete `whatsapp-auto-vote-3.2.0-enzonic.tar.gz` incluye la demostración compilada. Requiere una instalación con `wav3/private/panel.pfx`, `wav3/private/admin.hash` y la sesión en `data/`. Para prepararlo desde el código revisado ejecuta `npm ci --include=optional` y después `sh scripts/paquete.sh` en la raíz con GNU tar. El resultado estará en `dist/`.

1. Comprueba la copia privada, los recursos, el acceso de respaldo y el nombre del archivo de arranque vigente. Verifica que no existan ya `wav32.js` ni `wav32/` en la raíz.
2. Sube el archivo comprimido al gestor HTTPS y extráelo en la raíz. El paquete contiene solo código público, licencia, dependencias declaradas y el HTML de la demo. Conserva todas las versiones previas, sus credenciales y la carpeta de datos.
3. Cambia **MAIN_FILE** a `wav32.js`, guarda y reinicia una vez. Se instalan las dependencias de producción en la nueva carpeta y se reutilizan los certificados y la sesión existentes. Si falla la preparación, el iniciador intenta volver a `wav31.js` o a `wav3.js` si falta el primero.
4. Comprueba `/health`, el certificado y el acceso privado. En una pestaña independiente abre `/demo` y simula una encuesta. El historial de prueba debe desaparecer al recargar la demo. No actives la votación privada como prueba.
5. Si el arranque o la verificación falla, restaura el valor previo de **MAIN_FILE**, guarda, reinicia y verifica la salud. Nunca ejecutes ambas versiones a la vez.

## Puesta en marcha y vuelta atrás

1. Conserva el servidor anterior hasta tener preparadas credenciales, TLS y una forma de volver al archivo anterior. Detén el proceso para sustituir archivos. Ten en cuenta la programación existente para evitar dos instancias a la vez. No cambies la renovación ni la vigilancia.
2. Primero genera la demo con `npm run build` en tu equipo de desarrollo. En la raíz del servidor coloca `dist/demo.html`, `package.json`, `package-lock.json`, `index.js`, `vote-rules.mjs`, `src/` y `public/`. Conserva `data/` donde está. Configura los ajustes de entorno en **Arranque** o en un archivo `.env` privado. Comprueba que no hay una orden que reemplace tus archivos en el arranque.
3. Usa `MAIN_FILE=index.js` y la instalación de producción con `npm ci --omit=dev --include=optional --ignore-scripts`. Usa `node index.js` para el paquete precompilado. El navegador de pruebas y esbuild solo se necesitan en desarrollo. Se escucha en `0.0.0.0` y se usa `SERVER_PORT`. No inicies dos clientes con la misma sesión.
4. Comprueba la salud por HTTP, el certificado por HTTPS, el acceso privado, los grupos y la reconexión de la sesión guardada. El primer arranque migra las reglas en pausa. Antes de habilitar, revisa la cuenta, los grupos y las opciones. No hace falta enviar un voto para comprobar el panel.
5. Si falla, detén la versión nueva, restaura el código y la configuración de arranque anteriores. Mantén la sesión actual si es válida. Restaura los datos completos desde una copia coherente solo si hace falta y con el servicio detenido. Comprueba `/health`, la sesión, la programación y el monitor. Restaurar una copia antigua podría perder reservas de votos posteriores.

El arranque cada cinco minutos y la vigilancia externa son ajustes del alojamiento y del monitor, independientes de este repositorio. No hay que duplicarlos ni usar el monitor para evitar que el proveedor aplique sus límites.
