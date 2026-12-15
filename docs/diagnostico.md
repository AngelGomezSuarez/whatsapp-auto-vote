# Por qué un voto puede aparecer tarde

La respuesta de WhatsApp, la sincronización de los dispositivos propios y los recibos de terceros miden cosas distintas. Encontré un defecto reproducible en la preparación del voto de grupo. Falta comprobar qué efecto tiene sobre los tiempos de los clientes oficiales.

## La referencia a la encuesta

En [whatsmeow-node 0.8.0](https://github.com/nicastelo/whatsmeow-node/blob/385483ee534cdce584e3e2ec2fa1512f0832def8/cmd/whatsmeow-node/commands_extra.go#L158-L214), `sendPollVote()` pasa al binario el grupo, autor, ID, fecha y opciones. El binario reconstruye la información del mensaje sin asignar `IsGroup`. En Go, el valor por defecto es falso.

[El código que construye la clave](https://github.com/tulir/whatsmeow/blob/45cfce066cd2/msgsecret.go#L295-L336) solo incluye `participant` si `IsGroup` es verdadero. Este campo identifica al **creador de la encuesta**. Al descifrar un voto de grupo sobre la encuesta de otra persona, [whatsmeow busca ese campo](https://github.com/tulir/whatsmeow/blob/45cfce066cd2/msgsecret.go#L70-L91). Si falta, falla antes de comprobar el contenido cifrado.

Para conservar la información de grupo se puede usar [`encryptPollVote()`](https://github.com/nicastelo/whatsmeow-node/blob/385483ee534cdce584e3e2ec2fa1512f0832def8/cmd/whatsmeow-node/commands_extra.go#L2403-L2437), que [acepta la marca de grupo](https://github.com/nicastelo/whatsmeow-node/blob/385483ee534cdce584e3e2ec2fa1512f0832def8/cmd/whatsmeow-node/commands_extra.go#L2519-L2552), validar el resultado y pasar el objeto `pollUpdateMessage` una sola vez a `sendRawMessage()`. Esta ruta conserva el cifrado de la librería y evita probar un segundo envío cuando hay dudas.

### Prueba sin cuenta

`node --test test/poll-wire.test.mjs` arranca el binario local con SQLite temporal e identidades inventadas. La prueba reproduce la información incompleta del helper mediante `encryptPollVote()`. Omite la conexión y cualquier operación de envío. Se comprobó el resultado con Node 24 y el binario Linux x64 de 0.8.0.

| Identidad del autor | Sin la marca de grupo | Con la marca de grupo |
| --- | --- | --- |
| Número de teléfono (PN) | Falta el participante. Falla al interpretar su JID | Se recupera el hash original |
| Identificador interno (LID) | Falta el participante. Falla al interpretar su JID | Se recupera el hash original |

Este resultado demuestra la diferencia en whatsmeow. Un móvil puede resolver el autor usando datos locales, rechazar el voto o comportarse de otra forma. La prueba tampoco mide la red, la entrega ni la posición en una lista de asistentes.

## Qué conservar al procesar una encuesta

- El [esquema de mensajes](https://github.com/tulir/whatsmeow/blob/45cfce066cd2/proto/waE2E/WAWebProtobufsE2E.proto#L1814-L1872) distingue la creación, sus variantes y las actualizaciones de voto. V4 lleva otro mensaje dentro. Un voto, una opción añadida o una cita de una encuesta anterior no equivale a una creación.
- [Los eventos de Node](https://github.com/nicastelo/whatsmeow-node/blob/385483ee534cdce584e3e2ec2fa1512f0832def8/cmd/whatsmeow-node/events.go#L178-L238) separan el historial de los mensajes ordinarios. Las fechas viajan en segundos Unix. La conexión puede recuperar mensajes pendientes. El puente omite campos internos como el número de reintentos, así que también hacen falta filtros de antigüedad y deduplicación persistente.
- El ID de creación junto con el grupo distingue la encuesta. El ID que devuelve el envío distingue el voto. Se usan para tareas diferentes.
- La búsqueda puede ignorar acentos y mayúsculas. El hash SHA-256 se calcula sobre los bytes UTF-8 del texto exacto de la opción, incluidos espacios y emojis. En el JSON de protobuf los bytes se representan en base64.
- El secreto original se [guarda con el mensaje](https://github.com/tulir/whatsmeow/blob/45cfce066cd2/message.go#L964-L986). [La derivación HKDF](https://github.com/tulir/whatsmeow/blob/45cfce066cd2/msgsecret.go#L47-L68) incluye el ID original, al autor, al votante y el tipo de operación. La librería [elige PN o LID](https://github.com/tulir/whatsmeow/blob/45cfce066cd2/msgsecret.go#L364-L385) y [cifra con GCM](https://github.com/tulir/whatsmeow/blob/45cfce066cd2/msgsecret.go#L144-L165). Conviene preservar los identificadores originales y la base de sesión. Cambiar manualmente el sufijo de una identidad o borrar la base puede impedir el descifrado.

## Cómo interpretar las señales

| Señal | Qué indica |
| --- | --- |
| Respuesta de envío con ID | El servidor aceptó el mensaje. |
| Recibo `sender` | Lo recibió otro dispositivo de la propia cuenta. |
| `read-self` | Lectura propia en otro dispositivo. |
| Cadena vacía explícita en `type` | Señal de entrega a un dispositivo. |
| `read` | Señal de lectura. Puede llegar sin un recibo de entrega previo. |
| `retry` | Un dispositivo comunicó un problema de descifrado. La librería puede tramitar la recuperación. |
| Tiempo agotado, desconexión durante el envío o ausencia de recibos | El resultado de la fase pendiente queda sin confirmar. Repetir el envío podría duplicar el voto. |

[Definición de recibos](https://github.com/tulir/whatsmeow/blob/45cfce066cd2/types/presence.go#L34-L62) · [Recibos agrupados y recuperación](https://github.com/tulir/whatsmeow/blob/45cfce066cd2/receipt.go#L22-L103) · [Campos que recibe JavaScript](https://github.com/nicastelo/whatsmeow-node/blob/385483ee534cdce584e3e2ec2fa1512f0832def8/cmd/whatsmeow-node/events.go#L62-L77)

Los recibos pueden agrupar varios ID. Hay que correlacionar el chat y el ID del voto saliente. Un tipo ausente o desconocido no equivale a la cadena vacía. La primera señal observada tampoco demuestra cuándo apareció el voto en pantalla. Incluso una lectura deja abierta la posibilidad de que falle la interpretación del contenido. Contar eventos como personas distintas sobreestimaría la cobertura.

## Dónde se puede acumular la espera

1. **Antes del envío.** El retraso configurado permite cancelar acciones pendientes. No hay evidencia de que esperar dos o tres segundos arregle un problema criptográfico.
2. **Hasta la respuesta.** [SendMessage](https://github.com/tulir/whatsmeow/blob/45cfce066cd2/send.go#L164-L168) prepara participantes y dispositivos, espera su turno, cifra y espera la respuesta del servidor. El temporizador [de Node](https://github.com/nicastelo/whatsmeow-node/blob/385483ee534cdce584e3e2ec2fa1512f0832def8/ts/src/process.ts#L69-L88) retira la petición pendiente sin cancelar el trabajo de Go. El valor inicial de 30 segundos es inferior a [los 75 segundos de Go](https://github.com/tulir/whatsmeow/blob/45cfce066cd2/request.go#L150), que solo cubren la espera de respuesta.
3. **Distribución.** El [cifrado de grupo y la distribución de claves](https://github.com/tulir/whatsmeow/blob/45cfce066cd2/send.go#L778-L817) son otra capa. [Un error de cifrado para un dispositivo](https://github.com/tulir/whatsmeow/blob/45cfce066cd2/send.go#L1334-L1352) puede quedar en un aviso y el resto del envío continuar. [Una discrepancia de participantes](https://github.com/tulir/whatsmeow/blob/45cfce066cd2/send.go#L455-L475) también puede generar un aviso tras la aceptación. El puente usa [un registrador desactivado](https://github.com/nicastelo/whatsmeow-node/blob/385483ee534cdce584e3e2ec2fa1512f0832def8/cmd/whatsmeow-node/commands.go#L50-L52). No se puede deducir que se haya producido ninguno de esos avisos en un envío concreto.
4. **Dispositivos.** Conexiones intermitentes, segundo plano, sesiones desfasadas, rotación de claves o una sincronización pendiente son hipótesis. También puede retrasarse el propio recibo.

## Versiones e incidencias revisadas el 15 de diciembre de 2026

La versión estable más reciente consultada en [npm](https://www.npmjs.com/package/@whatsmeow-node/whatsmeow-node) fue 0.8.0, publicada el 28 de septiembre. [El módulo Go incluido](https://github.com/nicastelo/whatsmeow-node/blob/385483ee534cdce584e3e2ec2fa1512f0832def8/go.mod#L1-L10) corresponde al 27 de septiembre. Express tenía disponibles 4.22.3 y 5.3.0. Cambiar de versión de Express no afecta al protocolo de voto.

| Referencia | Estado observado y alcance |
| --- | --- |
| [whatsmeow-node #61](https://github.com/nicastelo/whatsmeow-node/issues/61) | Abierta. Aviso automático de actualización de Go. No encontré un informe abierto específico del helper en el puente. |
| [whatsmeow #1384](https://github.com/tulir/whatsmeow/issues/1384) y [#1027](https://github.com/tulir/whatsmeow/issues/1027) | Abiertas. Fallos comunicados al distribuir claves de grupo y migrar identidades PN/LID. Ninguna demuestra la causa de este retraso. |
| [#1077](https://github.com/tulir/whatsmeow/issues/1077) | Abierta. Lentitud en grupos de 700 a 1000 miembros. La escala es muy distinta. |
| [#659](https://github.com/tulir/whatsmeow/issues/659) y [#1217](https://github.com/tulir/whatsmeow/issues/1217) | Cerradas. Visibilidad desigual de encuestas creadas y un informe sobre el descifrado de votos con identidades distintas, respectivamente. |
| [Cambio del 4 de mayo](https://github.com/tulir/whatsmeow/commit/5d16908e96e4c260b538ee8183ea9bb74865331b) y [#1339](https://github.com/tulir/whatsmeow/pull/1339) | La selección de la identidad del votante ya está incluida. El cambio del 25 de noviembre corrige el descifrado de opciones añadidas después de crear la encuesta y queda fuera de 0.8.0. |

Mantener la librería actual conserva la sesión y permite validar el cambio por separado. Un adaptador propio en Go permitiría exponer tiempos por fase y contadores de errores sin datos personales. Requeriría mantener un binario adicional. [Baileys](https://github.com/WhiskeySockets/Baileys/issues/2158) también tiene informes sobre descifrado de votos y exige migrar el acceso. [whatsapp-web.js](https://github.com/wwebjs/whatsapp-web.js) depende de Puppeteer y un navegador. Su coste en memoria lo hace menos atractivo con 512 MB. Ninguna alternativa garantiza que todos los dispositivos muestren el voto al mismo tiempo.

## Cómo comprobar la entrega real

Solo con autorización expresa, utilizar un grupo de prueba y una encuesta nueva sin consecuencias. Preparar dos observadores de cuentas distintas y un dispositivo propio, con relojes sincronizados. Registrar tiempos relativos de detección, inicio de envío, respuesta, sincronización propia, primer recibo y aparición en cada pantalla. Anotar por separado si la aplicación estaba en primer plano y si el dispositivo tenía conexión. No guardar teléfonos, títulos, códigos ni identificadores. Si falta un recibo, esperar y conservar el estado incierto. No volver a votar en la misma encuesta. Comparar varias encuestas independientes antes de concluir que cambió la fiabilidad.
