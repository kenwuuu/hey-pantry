import type { KitchenConfig } from '../contracts/kitchen'
import type { ClientMessage, ServerMessage } from '../contracts/protocol'
import type { DataProvider, ProviderCommand, ProviderListeners } from '../contracts/provider'
import { FrameDeriver } from './derive'

let seq = 0

/**
 * Live provider: connects to the FastAPI backend over WebSocket
 * (docs/backend-integration.md). Reconnects with backoff. Frames that omit
 * derived sections are completed client-side with the shared spatial code,
 * so the UI is identical whether the backend is minimal or complete.
 */
export class HardwareProvider implements DataProvider {
  readonly kind = 'hardware' as const
  readonly capabilities = { simulation: false, faultInjection: false, utteranceInjection: true }
  private ws: WebSocket | null = null
  private l!: ProviderListeners
  private deriver = new FrameDeriver()
  private retry = 0
  private stopped = false
  private retryTimer: ReturnType<typeof setTimeout> | null = null
  readonly url: string

  constructor(url: string) {
    this.url = url
  }

  start(config: KitchenConfig, listeners: ProviderListeners) {
    this.l = listeners
    this.stopped = false
    this.deriver.setConfig(config)
    this.connect()
  }

  stop() {
    this.stopped = true
    if (this.retryTimer) clearTimeout(this.retryTimer)
    this.ws?.close()
    this.ws = null
    this.l?.status('idle')
  }

  send(command: ProviderCommand) {
    if (command.type.startsWith('sim.')) return
    if (command.type === 'config.update') this.deriver.setConfig(command.config)
    if (command.type === 'projection.rasterMappings') {
      this.deriver.setRasterMappings(command.mappings)
      return
    }
    if (command.type === 'projection.pin' && this.deriver.pinFixedSurface(command.surfaceId)) return
    if (command.type === 'selection.context') this.deriver.setTaskSurfaces(command.taskSurfaceIds)
    const msg: ClientMessage = { v: 1, type: 'command', command }
    if (this.ws?.readyState === WebSocket.OPEN) this.ws.send(JSON.stringify(msg))
    else if (command.type === 'selection.context') return // automatic, resent on the next change
    else this.local('error', `Command ${command.type} not sent: backend not connected`)
  }

  private connect() {
    this.l.status('connecting', this.url)
    let ws: WebSocket
    try {
      ws = new WebSocket(this.url)
    } catch (e) {
      this.l.status('error', e instanceof Error ? e.message : 'invalid URL')
      return
    }
    this.ws = ws
    ws.onopen = () => {
      this.retry = 0
      this.l.status('running', this.url)
      this.local('system', `Connected to ${this.url}`)
    }
    ws.onmessage = (ev) => {
      if (this.stopped || this.ws !== ws) return
      let msg: ServerMessage
      try {
        msg = JSON.parse(String(ev.data)) as ServerMessage
      } catch {
        this.local('error', 'Malformed message from backend')
        return
      }
      this.dispatch(msg)
    }
    ws.onclose = () => {
      if (this.stopped) return
      this.l.status('disconnected', `retrying in ${Math.min(10, 2 ** this.retry)} s`)
      this.retryTimer = setTimeout(() => this.connect(), Math.min(10, 2 ** this.retry++) * 1000)
    }
    ws.onerror = () => this.local('error', `WebSocket error on ${this.url}`)
  }

  private dispatch(msg: ServerMessage) {
    switch (msg.type) {
      case 'hello':
        this.local('system', `Backend ${msg.backend} (protocol v${msg.v})`)
        if (msg.config) this.deriver.setBackendConfig(msg.config)
        break
      case 'telemetry':
        this.l.frame(this.deriver.complete(msg.frame))
        break
      case 'event':
        this.l.event(msg.event)
        break
      case 'voice':
        this.l.voice(msg.command)
        break
      case 'recipe':
        this.l.recipe(msg.progress)
        break
      case 'inventory.changed':
        this.l.inventoryChanged()
        break
    }
  }

  private local(kind: 'system' | 'error', message: string) {
    this.l.event({ id: `hw${++seq}`, t: performance.now(), wallMs: Date.now(), kind, level: kind === 'error' ? 'error' : 'info', source: 'provider.ws', message })
  }
}
