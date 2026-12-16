<p align="center">
  <img src="public/mark.svg" width="72" height="72" alt="">
</p>
<h1 align="center">WhatsApp Auto Vote</h1>
<p align="center">Vota automáticamente en encuestas de grupo de WhatsApp según las reglas que tú elijas.</p>

<p align="center">
  <img alt="Versión 3.2.0" src="https://img.shields.io/badge/versi%C3%B3n-3.2.0-007d57">
  <img alt="Node.js 22.13 o superior" src="https://img.shields.io/badge/Node.js-22.13%2B-3C873A?logo=nodedotjs&amp;logoColor=white">
  <img alt="Express 4" src="https://img.shields.io/badge/Express-4-344650?logo=express&amp;logoColor=white">
  <img alt="SQLite" src="https://img.shields.io/badge/SQLite-003B57?logo=sqlite&amp;logoColor=white">
  <a href="LICENSE"><img alt="Licencia MIT" src="https://img.shields.io/badge/licencia-MIT-007d57"></a>
</p>

<p align="center">
  <a href="https://autovoto-89e2d0a4.freemyip.com:26131/demo"><img height="32" alt="Probar aplicación" src="https://img.shields.io/badge/%E2%96%B6%20Probar%20aplicaci%C3%B3n-007d57?style=for-the-badge"></a>
  &nbsp;
  <a href="https://autovoto-89e2d0a4.freemyip.com:26131/"><img height="32" alt="Acceso privado" src="https://img.shields.io/badge/Acceso%20privado-26343e?style=for-the-badge"></a>
</p>
<p align="center"><sub>Prueba la demo en el navegador, sin instalar nada ni vincular una cuenta de WhatsApp.</sub></p>

![Panel de la demo con reglas de votación, estadísticas y actividad ficticia](docs/panel.png)

En mi grupo de fútbol somos más de veinte y solo juegan los primeros quince que confirman. Hice este bot para responder a las convocatorias cuando no tengo el móvil a mano. Al probarlo, empecé a investigar **por qué algunos compañeros veían mi voto antes que otros**.

## Prueba una convocatoria

1. [Abre la demo](https://autovoto-89e2d0a4.freemyip.com:26131/demo). Selecciona **Fútbol 7**, escribe `partido, entrenamiento` en **Palabras clave** y elige **Texto exacto** con la respuesta `Voy`.
2. Guarda los cambios y comprueba que el voto automático esté activado. Pulsa **Simular encuesta**, elige el mismo grupo y escribe `¿Partido el viernes?` con las opciones `No, Voy`.
3. En **Actividad reciente**, abre la encuesta para ver cuándo se envió «Voy». Repite la prueba con `¿Cena el viernes?`. Esta vez el bot se abstiene porque falta una palabra clave.

Cada pestaña tiene su propia simulación con tiempos y recibos ficticios. Pulsa **Restablecer demo** para empezar de nuevo o **Salir** para volver al acceso privado.

<details>
<summary><strong>Ver más capturas</strong> · Simulación, modo oscuro, móvil y acceso privado</summary>

### Simular una encuesta

![Formulario de la demo para elegir grupo, pregunta y opciones](docs/simulacion.png)

### Modo oscuro

![Panel de votación en modo oscuro con datos de ejemplo](docs/oscuro.png)

<table>
  <tr><th width="36%">Vista móvil</th><th>Acceso privado</th></tr>
  <tr>
    <td valign="top"><a href="docs/movil.png"><img alt="Resumen de la demo en un móvil" src="docs/movil.png"></a></td>
    <td valign="top"><a href="docs/acceso.png"><img alt="Inicio de sesión y botón para probar la aplicación" src="docs/acceso.png"></a></td>
  </tr>
</table>
</details>

## Cómo decide el bot

![El bot detecta la encuesta, comprueba el grupo y el título, espera el retraso elegido, vota y registra los recibos disponibles.](docs/flujo.svg)

| Regla | Comportamiento |
| --- | --- |
| Grupos | Admite hasta 50. Solo procesa encuestas nuevas de otras personas en los grupos seleccionados. |
| Palabras clave | Puedes indicar hasta 20 frases separadas por comas. Basta con que el título contenga una de ellas. |
| Respuesta | Elige la primera opción o busca el texto completo. Si el texto falta o coincide con varias opciones, se abstiene. La búsqueda en títulos y respuestas ignora mayúsculas y tildes. |
| Espera y pausa | El retraso se ajusta entre 0 y 30 segundos. Pausar el bot o cambiar las reglas cancela los votos que siguen esperando. |
| Duplicados | Reserva la encuesta en SQLite antes del envío. Si el resultado queda en duda, el bot evita repetirlo. |

El panel actualiza las estadísticas y permite filtrar el historial. **Enviado** indica que el servidor respondió con un identificador. **Sincronizado** corresponde a otro dispositivo propio. **Con entrega** indica al menos una confirmación externa. Nada de esto demuestra que todos los participantes ya vean el voto.

[Investigación sobre el cifrado, los recibos y los retrasos de entrega](docs/diagnostico.md)

## Arquitectura

La demo pública y el bot usan las mismas reglas de selección de [`vote-rules.mjs`](vote-rules.mjs). La diferencia está en quién genera la encuesta y dónde termina la respuesta.

| Componente | Tecnología y responsabilidad |
| --- | --- |
| Panel | HTML, CSS y JavaScript en [`public/`](public/). Interfaz adaptable, temas claro y oscuro, configuración y actividad. |
| Demo pública | [`src/simulation.js`](src/simulation.js) simula grupos, encuestas y recibos en el navegador. esbuild empaqueta la demo para servirla aislada. |
| API privada | Node.js y Express en [`src/web.js`](src/web.js). Control de sesión, validación de entradas y acceso a la configuración. |
| Votación | [`src/engine.js`](src/engine.js) coordina la espera, el envío y los recibos. [`src/whatsapp.js`](src/whatsapp.js) gestiona la conexión y la reconexión con `@whatsmeow-node/whatsmeow-node`. |
| Persistencia | [`src/store.js`](src/store.js) guarda reglas, reservas e historial en SQLite. La sesión de WhatsApp tiene su propia base de datos. |

## Instalación local

Usa **Node.js 24 LTS** (mínimo 22.13), npm y Git. Mantén las dependencias opcionales para instalar los binarios adecuados a tu sistema.

```sh
git clone https://github.com/AngelGomezSuarez/whatsapp-auto-vote.git
cd whatsapp-auto-vote
npm ci --include=optional
npm test
npm run demo
```

Abre [localhost:3000/demo](http://localhost:3000/demo) para probar la versión que se ejecuta en el navegador. En [localhost:3000](http://localhost:3000) tienes también un simulador local de desarrollo con SQLite en memoria. Ambos usan datos ficticios. Pulsa `Ctrl+C` para detener el servidor.

Las pruebas cubren reglas, persistencia, recibos, acceso y aislamiento de la demo. Una prueba cifra y descifra votos ficticios con el binario nativo. Instala OpenSSL para ejecutar también las pruebas de HTTPS. Para probar dos pestañas y una sesión privada ficticia, ejecuta `npm run test:browser` con Chromium instalado. Puedes indicar su ejecutable en `CHROME_BIN`.

### Usar tu propia cuenta

1. Ejecuta `npm run password` y elige una contraseña de 15 a 128 caracteres.
2. Inicia el servidor con `npm start` y abre [el panel local](http://localhost:3000).
3. En **Conexión**, solicita el código con tu número internacional. En el móvil, abre **Dispositivos vinculados** y elige vincular con número de teléfono. Si ya hay sesión, omite este paso.
4. Guarda tus reglas. **Activar el bot en el panel privado permite enviar votos reales.**

### Desplegar y actualizar en Enzonic

Usa el puerto `SERVER_PORT` asignado por el proveedor. Configura `PANEL_ORIGIN` con el origen HTTPS exacto y guarda las claves y los datos en una carpeta privada persistente. Si despliegas desde el código fuente, ejecuta `npm run build` para generar `dist/demo.html`. El paquete de actualización incluye la demo compilada.

Antes de actualizar, crea una copia privada y conserva el arranque anterior. Comprueba `/health`, el acceso privado y `/demo` tras reiniciar. Evita ejecutar dos instancias con la misma sesión. El plan gratuito requiere **renovación manual semanal**.

[Guía de despliegue y vuelta atrás](docs/enzonic.md) · [Variables de ejemplo](.env.example) · [Acceso HTTPS desde el móvil](docs/enzonic.md#acceso-directo-desde-móvil-u-ordenador)

## Seguridad y privacidad

- **Demo pública.** El navegador la ejecuta en un entorno aislado mediante CSP `sandbox`. Los cambios viven en la memoria de la pestaña. La simulación no consulta la API privada ni envía votos o mensajes a WhatsApp.
- **Panel privado.** Usa HTTPS en remoto, contraseñas protegidas con scrypt, sesiones con caducidad y límites de intentos de acceso.
- **Datos sensibles.** Mantén fuera de Git la carpeta `data/`, el archivo `.env`, las claves, las bases de datos y los registros. Las capturas de este repositorio usan datos inventados.

[Configuración, auditoría de seguridad y mantenimiento](docs/seguridad.md)

## Limitaciones

La integración con WhatsApp es **no oficial**. El protocolo puede cambiar y WhatsApp puede restringir o bloquear la cuenta. Respeta las [condiciones del servicio](https://www.whatsapp.com/legal/terms-of-service) y los acuerdos del grupo.

Una desconexión o un reinicio pueden dejar una encuesta sin respuesta. El orden de aparición depende también de la red y de los dispositivos. El bot no garantiza la entrega ni una plaza en el partido.

## Licencia

[MIT](LICENSE) · Puedes usar, modificar y distribuir el código conservando el aviso de licencia.
