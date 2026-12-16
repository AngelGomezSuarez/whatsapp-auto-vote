# Configuración, privacidad y seguridad

## Ajustes

El punto de entrada es `index.js`. Las variables definidas por el sistema tienen prioridad sobre `.env`. El simulador local de desarrollo se elige con `npm run demo`, no carga ese archivo y usa SQLite en memoria. Nunca pongas credenciales en el código.

| Ajuste | Uso |
| --- | --- |
| `SERVER_PORT`, `PORT` | Se usa el primero disponible. El valor local por defecto es 3000. |
| `DATA_DIR` | Carpeta privada y persistente, por defecto `data` en el directorio de trabajo. Usa una carpeta dedicada, ajena a la web. |
| `ADMIN_PASSWORD_HASH` | Opcional. Reemplaza el hash de `data/admin.hash`. Acepta el formato de `npm run password`, nunca una contraseña en texto plano. |
| `PANEL_ORIGIN` | Origen HTTPS exacto, con puerto si no es 443 y sin barra final. Sin él solo se escucha en la interfaz local. En Enzonic es obligatorio. |
| `TLS_CERT_FILE`, `TLS_KEY_FILE` | Certificado PEM con cadena y clave del servidor. Por defecto `data/panel.crt` y `data/panel.key`. |
| `TLS_PFX_FILE`, `TLS_PFX_PASSWORD` | Alternativa PKCS#12. Si indicas el archivo se usa en lugar de PEM. Guarda la contraseña del contenedor como secreto si está cifrado. |

El [acceso directo opcional](enzonic.md#acceso-directo-desde-móvil-u-ordenador) usa `PUBLIC_HOST`, `PUBLIC_TARGET` y `ACME_AGREE_TOS=yes`. Esos tres valores del entorno tienen prioridad sobre `data/directo.env`. Para el token usa `PUBLIC_DNS_TOKEN_FILE` con la ruta de un archivo privado. Si se omite, se lee `PUBLIC_DNS_TOKEN` del archivo privado `data/directo.env` o, en su defecto, el contenido de `data/dns.token`. No pases el token como variable de entorno, argumento ni parámetro de la URL.

Se aceptan hasta 50 grupos y 20 expresiones de 60 caracteres, con 240 caracteres en total. Las expresiones buscan subcadenas. Para una respuesta concreta se compara la opción completa y se descartan coincidencias ambiguas. Para la primera opción se usa la posición aunque el texto sea negativo. La espera va de 0 a 30 segundos y empieza en 2,5 segundos. El valor inicial es una preferencia de uso, no una garantía de mejor entrega.

La configuración activa persiste después de reiniciar. En la primera importación se recuperan el grupo, las palabras y las reservas de la versión anterior. La votación se deja pausada para revisar las reglas. Un cambio de cuenta también requiere revisión. El almacenamiento privado puede conservar actividad de la cuenta anterior.

## Aislamiento de la demo pública

`GET /demo` devuelve el mismo documento HTML a todos los visitantes, incluso cuando el navegador ya tiene una sesión privada. El controlador no consulta esa sesión ni los almacenes reales. El servidor aplica una política CSP con `sandbox` sin `allow-same-origin`, de modo que el navegador le asigna un origen opaco. Solo se permiten los bloques de JavaScript y CSS cuyas huellas coinciden con la política. Se bloquean conexiones de red desde los scripts, envíos de formularios e inclusión en marcos.

La demostración usa la vista del panel y las mismas reglas de selección, con grupos y recibos ficticios en memoria. Cada pestaña tiene su propia simulación. Restablecer cancela las tareas pendientes y recupera las reglas iniciales. La preferencia de tema de la demo no se escribe en el almacenamiento privado. El enlace de salida abre una página nueva del panel y vuelve a comprobar la sesión.

El modo local de desarrollo `npm run demo` mantiene también el simulador anterior en la raíz, con datos ficticios en el proceso Node y escucha solo en la interfaz local. Nunca se debe publicar ese servidor de desarrollo. Para la demo pública se despliega la aplicación normal con `dist/demo.html` ya generado y se conserva la autenticación privada. No sirvas ese HTML por separado sin las cabeceras de `src/demo-page.js`.

Ejecuta `npm test` para verificar el contenido, la política y los permisos. `npm run test:browser` comprueba dos pestañas reales de Chromium con y sin una sesión de prueba, los permisos de almacenamiento y red, una encuesta, el restablecimiento y la salida.

## Auditoría del panel y del proceso

| Riesgo revisado | Control aplicado |
| --- | --- |
| Contraseña reutilizada como token o expuesta en consola | El programa nuevo ignora la clave antigua. Scrypt con sal aleatoria, N=65536, r=8 y p=2, comparación en tiempo constante y una sola verificación simultánea. |
| Abuso del inicio de sesión | Cinco fallos por IP o 30 en total en una ventana de 15 minutos. Los contadores son locales y se pierden al reiniciar. |
| Robo o persistencia de sesión | Sesiones aleatorias en memoria, máximo ocho, cookie HttpOnly y SameSite Strict. En HTTPS se exige Secure y prefijo __Host-. Caducan a los 30 minutos de inactividad o a las 8 horas. El sondeo automático no renueva el plazo. Cerrar sesión o reiniciar revoca el acceso. Cada sesión se vincula al nombre de su panel. Ambos accesos comparten el límite de intentos. |
| Acceso desde otra web | Origen y host controlados, petición JSON con cabecera propia, sin CORS y sin confiar en X-Forwarded-Proto. CSP sin scripts externos, sin marcos, sin caché. |
| Archivos privados y texto malicioso | Lista cerrada de recursos públicos. Los textos se insertan con textContent. Límites de tamaño y validación de tipos. La selección de grupos se contrasta con WhatsApp. |
| Filtraciones por diagnóstico | No se imprime el cuerpo de mensajes, códigos, contraseñas ni errores nativos. El código de vinculación se devuelve solo a la solicitud autenticada y se oculta en un minuto. Su vigencia real depende de WhatsApp. |
| Doble envío o fallo de disco | Reserva única en SQLite antes de esperar y enviar. Si falla el almacenamiento se suspenden los votos. Un tiempo de espera agotado queda como resultado desconocido. El bot nunca vuelve a enviar ese voto por un recibo tardío. |
| Desconexión | Se deja actuar al cliente nativo. Hay supervisión de la conexión y espera progresiva. Cierre de sesión, otra sesión activa, suspensión, versión antigua o rechazo requieren revisión. |
| Dependencias | Versiones fijadas y lockfile. Ejecuta `npm audit --omit=dev` y revisa cambios antes de actualizar. El análisis npm no cubre todo el binario de Go ni las decisiones del servicio de WhatsApp. |

## Qué se guarda y qué se descarta

- El token DNS permite redirigir el dominio y solicitar certificados. Protege el archivo de configuración, la clave de cuenta y la cadena con clave privada de `data/acme/`. Si el token se filtra, deja de usar el dominio afectado, revisa los certificados y rota las credenciales por un canal de confianza.
- La sesión de WhatsApp permanece en `whatsmeow-session.db`. Protege la carpeta entera y sus archivos auxiliares como si fueran credenciales. SQLite no cifra el disco por sí solo.
- `auto-vote.sqlite` contiene configuración, grupos, actividad privada y huellas de identificación. El panel muestra las últimas 100 entradas y calcula estadísticas sobre las últimas 500. Los títulos, nombres y respuestas pueden ser sensibles. Los ficheros antiguos quedan intactos, incluso los registros de versiones anteriores.
- Se aceptan solo creaciones de grupo de otras personas, posteriores al alta o cambio de reglas y de hasta 60 segundos de antigüedad. Se descarta el segundo incompleto de alta por la resolución del reloj. Conviene mantener el reloj sincronizado. Se ignoran historial, ediciones reconocibles, cuestionarios y encuestas cerradas.
- Las reservas caducan a los 30 días. La clave combina grupo e ID de creación. Los recibos se vinculan al grupo e ID de salida. Si se observa un voto manual a tiempo se cancela el pendiente. Un evento que no se comunica al bot o que llega después de empezar a enviar no permite cancelar.
- Hay un máximo de 32 operaciones simultáneas. Una pausa, cambio de reglas, desconexión o reinicio puede sacrificar un voto pendiente para evitar un duplicado. El cliente WhatsApp puede efectuar recuperaciones internas del protocolo.
- `GET /health` es público y conserva los campos `ok` y `wa`. El estado de almacenamiento fallido produce HTTP 503. Una respuesta 200 no garantiza entrega. En HTTP el monitor sigue expuesto a manipulación en tránsito.

## Mantenimiento

Si la clave anterior viajó por HTTP o apareció en consola, considérala comprometida. Usa otra, revisa dispositivos vinculados y revoca accesos desconocidos. Rota la contraseña con `npm run password` y reinicia. Si utilizas la variable de hash, reemplázala también. Las copias antiguas y los archivos previos conservan sus propios secretos. Guarda las copias fuera de Git y limita el acceso a la cuenta del proveedor.

No compartas `data`, capturas reales, trazas de red, claves TLS ni diagnósticos sin revisar. Las pruebas son locales y defensivas. No certifican la seguridad del proveedor, de un móvil, del binario completo ni del protocolo privado de WhatsApp.
