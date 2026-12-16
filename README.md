# WhatsApp Auto Vote

**[Abrir el panel de WhatsApp Auto Vote](https://autovoto-89e2d0a4.freemyip.com:26131/)** · Acceso privado con contraseña.

Empecé este proyecto para las encuestas de los partidos de fútbol. Ahora puedes elegir los grupos, las palabras que te interesan y qué respuesta quieres dar. Si la opción elegida falta o es ambigua, el bot deja la encuesta sin tocar.

![Panel de WhatsApp Auto Vote con datos inventados](docs/panel.png)

[Modo oscuro](docs/oscuro.png) · [Vista móvil](docs/movil.png) · [Acceso privado](docs/acceso.png)

## Probarlo sin WhatsApp

Usa Node.js 24 LTS y npm. También he probado Node 22.13 en Linux x64. El binario de WhatsApp se distribuye como dependencia opcional por plataforma.

```sh
npm ci --include=optional
npm run demo
```

Abre [localhost:3000](http://localhost:3000) y pulsa **Simular encuesta**. Prueba a cambiar «Sí» por «Voy», guardar y simular una pregunta con «No, Voy». La demo solo escucha en tu equipo, usa grupos ficticios y se reinicia al cerrarla. No abre la sesión real.

## Usarlo en privado

1. Ejecuta `npm run password` en una terminal. Escribe una contraseña nueva de 15 a 128 caracteres.
2. Ejecuta `npm start` y entra en el panel local. Para alojarlo fuera de tu equipo sigue la [guía de Enzonic](docs/enzonic.md).
3. En **Conexión**, solicita el código con tu número internacional. En el móvil abre **Dispositivos vinculados** y elige vincular con número de teléfono. Si ya hay sesión, omite este paso.
4. Selecciona los grupos y escribe palabras o frases separadas por comas. Basta que el título contenga una. Elige la primera opción o un texto concreto. Al buscar se ignoran tildes y mayúsculas.
5. Ajusta la espera, guarda y activa el interruptor cuando quieras que empiece a votar de verdad.

Para abrir el panel con el ordenador apagado puedes configurar el [acceso HTTPS desde el móvil](docs/enzonic.md#acceso-directo-desde-móvil-u-ordenador). El servidor gestiona el certificado con DNS-01. En el plan gratuito de Enzonic hay que seguir renovando el alojamiento cada semana.

Solo se procesan encuestas nuevas de otras personas. Un envío puede quedar sin confirmar. En ese caso no se repite. **Con entrega** significa que llegó al menos un recibo externo. El orden de aparición en los móviles puede variar.

## Por dentro

- Node.js y Express sirven la interfaz de HTML, CSS y JavaScript, sin compilación ni navegador en el servidor.
- La librería de Go whatsmeow se ejecuta mediante `@whatsmeow-node/whatsmeow-node`. La sesión y el registro de votos tienen bases SQLite separadas.
- `npm test` comprueba reglas, persistencia, recibos, acceso, TLS y reconexión. Una prueba cifra y descifra votos ficticios con el binario real, sin conectar con WhatsApp. OpenSSL permite ejecutar la prueba HTTPS.

[Configuración y seguridad](docs/seguridad.md) · [Cómo funciona el voto y qué puede retrasarlo](docs/diagnostico.md) · [Licencia MIT](LICENSE)

**Aviso.** Es una librería no oficial. WhatsApp puede cambiar el protocolo, restringir el uso de automatizaciones o bloquear la cuenta. Respeta las [condiciones de WhatsApp](https://www.whatsapp.com/legal/terms-of-service) y los acuerdos del grupo. No se garantiza la entrega, el orden ni una plaza en un partido.
