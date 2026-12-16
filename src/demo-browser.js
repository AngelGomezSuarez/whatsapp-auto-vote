import { createPanel } from '../public/panel.js'
import { createSimulation } from './simulation.js'

const simulation = createSimulation(() => panel.refresh())
const panel = createPanel(simulation.api, { isolated: true })
document.getElementById('resetDemo').onclick = () => {
  simulation.reset()
  panel.resetView()
}
window.addEventListener('pagehide', () => simulation.dispose(), { once: true })
panel.refresh()
