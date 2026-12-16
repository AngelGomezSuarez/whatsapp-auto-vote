<p align="center">
  <img src="public/mark.svg" width="72" height="72" alt="">
</p>
<h1 align="center">WhatsApp Auto Vote</h1>
<p align="center">Elige el grupo, la palabra clave y tu respuesta. El bot vota por ti cuando llega una encuesta que coincide.</p>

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
<p align="center"><sub>La demo usa datos ficticios. Puedes probarla sin instalar nada ni conectar tu WhatsApp.</sub></p>

En mi grupo de fútbol somos más de veinte, pero solo juegan los primeros quince que se apuntan. Creé **WhatsApp Auto Vote** para contestar a las convocatorias aunque no tenga el móvil a mano.

![Panel de la demo con las reglas de votación y la actividad reciente](docs/panel.png)

## Prueba el bot en dos pasos

1. [Abre la demo](https://autovoto-89e2d0a4.freemyip.com:26131/demo), pulsa **Simular encuesta** y después **Simular**. Con las reglas de ejemplo, el bot espera 2,5 segundos y vota «Sí». Puedes seguir el resultado en **Actividad reciente**.
2. Vuelve a simular una encuesta y cambia la pregunta a **¿Cena el sábado?**. Esta vez el bot no vota porque la pregunta no contiene ninguna de las palabras clave.

Cada pestaña tiene su propia demo. Pulsa **Restablecer** para empezar de nuevo. Ninguna simulación envía mensajes ni votos reales.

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

## ¿Qué puedes configurar?

- **Grupos.** Elige uno o varios grupos de WhatsApp.
- **Palabras clave.** Escribe, por ejemplo, `partido, fútbol, entrenamiento`. Basta con que aparezca una en la pregunta. Las tildes y las mayúsculas no importan.
- **Respuesta.** Vota la primera opción o busca una respuesta como «Voy». Si falta o hay varias coincidencias, el bot se abstiene.
- **Espera.** Elige entre 0 y 30 segundos. Puedes pausar la votación en cualquier momento.

![El bot detecta la encuesta, comprueba el grupo y el título, espera el retraso elegido, vota y registra los recibos disponibles.](docs/flujo.svg)

El bot solo responde a encuestas nuevas y evita repetir votos. Desde el móvil o el ordenador puedes revisar el historial y las estadísticas, tanto en modo claro como oscuro.

## ¿Cómo está hecho?

El panel está hecho con HTML, CSS y JavaScript. El bot funciona en un servidor con Node.js y Express, y guarda las reglas y el historial en SQLite. Así puede seguir funcionando con el ordenador apagado.

<details>
<summary><strong>Instalar el proyecto en tu ordenador</strong></summary>

Con Git, Node.js 24 LTS y npm instalados, abre una terminal y ejecuta estos comandos.

```sh
git clone https://github.com/AngelGomezSuarez/whatsapp-auto-vote.git
cd whatsapp-auto-vote
npm ci --include=optional
npm run demo
```

Abre [la demo local](http://localhost:3000/demo). Para detenerla, pulsa `Ctrl+C`.

Si quieres usar tu propia cuenta, ejecuta `npm run password` para crear una contraseña y luego `npm start`. Abre [tu panel local](http://localhost:3000), entra en **Conexión** y sigue las instrucciones de vinculación. Revisa las reglas antes de activar la votación real.

Puedes ejecutar las pruebas con `npm test`. Para alojar el bot en un servidor, sigue la [guía de Enzonic](docs/enzonic.md). El plan gratuito requiere renovación semanal.

</details>

## Antes de usarlo con tu cuenta

El panel privado requiere contraseña. Guarda en privado tus credenciales y la carpeta `data/`, que contiene la sesión de WhatsApp.

El proyecto usa una librería **no oficial**. WhatsApp puede restringir la cuenta por el uso de automatizaciones. Una confirmación de entrega indica que el voto llegó al dispositivo de al menos un participante. El resto del grupo puede verlo más tarde.

[Seguridad y configuración](docs/seguridad.md) · [Por qué un voto puede aparecer tarde](docs/diagnostico.md) · [Licencia MIT](LICENSE)
