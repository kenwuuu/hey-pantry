import { useEffect } from 'react'
import { app, useApp, type PanelId } from '../../state/store'

/**
 * A panel that can fill the browser window (not the screen). It stays mounted
 * and only changes position, so the 3D view and the camera stream keep running.
 */
export function Maximizable({ id, className, children }: { id: PanelId; className?: string; children: React.ReactNode }) {
  const max = useApp((s) => s.maximized === id)
  return <div className={max ? 'fixed inset-0 z-[70] flex flex-col bg-ink-950' : className}>{children}</div>
}

export function MaximizeButton({ id, className = '' }: { id: PanelId; className?: string }) {
  const max = useApp((s) => s.maximized === id)
  return (
    <button
      type="button"
      onClick={() => app.set({ maximized: max ? null : id })}
      title={max ? 'Restore (Esc)' : 'Fill the window'}
      aria-label={max ? 'Restore panel size' : 'Fill the window'}
      className={`pointer-events-auto grid h-6 w-6 shrink-0 place-items-center rounded-[3px] text-fg-dim hover:bg-ink-800 hover:text-fg ${className}`}
    >
      <svg width="13" height="13" viewBox="0 0 13 13" fill="none" stroke="currentColor" strokeWidth="1.4" strokeLinecap="round" strokeLinejoin="round">
        {max ? (
          <path d="M5 1.5V5H1.5M8 1.5V5h3.5M5 11.5V8H1.5M8 11.5V8h3.5" />
        ) : (
          <path d="M1.5 4.5v-3h3M11.5 4.5v-3h-3M1.5 8.5v3h3M11.5 8.5v3h-3" />
        )}
      </svg>
    </button>
  )
}

/** Esc restores a maximized panel (layout editing takes the first Esc). */
export function useMaximizeKeys() {
  useEffect(() => {
    const down = (e: KeyboardEvent) => {
      if (e.key !== 'Escape' || !app.get().maximized || app.get().layoutEdit) return
      const t = e.target as HTMLElement | null
      if (t && (t.tagName === 'INPUT' || t.tagName === 'TEXTAREA' || t.isContentEditable)) return
      app.set({ maximized: null })
    }
    window.addEventListener('keydown', down)
    return () => window.removeEventListener('keydown', down)
  }, [])
}
