import { useMemo, useState } from 'react'
import type { InventoryItem, QuantityUnit, StockStatus } from '../../contracts/inventory'
import { newItemId } from '../../inventory/repository'
import { daysUntil, stockStatus } from '../../inventory/status'
import { inventoryRepo, reloadInventory, resetLocalInventory } from '../../state/runtime'
import { app, useApp } from '../../state/store'
import { locationLabel } from '../../spatial/surfaces'
import { Btn, Empty, Prov, Section } from '../common/primitives'
import { StageTitle } from './Stage'

export const STATUS_STYLE: Record<StockStatus, { cls: string; label: string }> = {
  ok: { cls: 'text-teal border-teal/40', label: 'OK' },
  low: { cls: 'text-amber border-amber/40', label: 'LOW' },
  out: { cls: 'text-rose border-rose/40', label: 'OUT' },
  expiring: { cls: 'text-amber border-amber/40', label: 'EXPIRING' },
  expired: { cls: 'text-rose border-rose/40', label: 'EXPIRED' },
}

const UNITS: QuantityUnit[] = ['g', 'kg', 'ml', 'l', 'pcs', 'tsp', 'tbsp', 'cup']

function StatusChip({ s }: { s: StockStatus }) {
  return <span className={`border px-1 font-mono text-[10px] tracking-wider ${STATUS_STYLE[s].cls}`}>{STATUS_STYLE[s].label}</span>
}

function shelfCount(cfg: ReturnType<typeof app.get>['config'], id: string): number {
  const c = cfg.cabinets.find((x) => x.id === id)
  if (c) return Math.max(1, Math.round(c.height / 0.36))
  return id === 'fridge' ? 4 : 1
}

/** Every place an item can live: cabinets plus storage appliances. */
function useLocations() {
  const cfg = useApp((s) => s.config)
  return useMemo(() => [...cfg.cabinets.map((c) => c.id), ...cfg.appliances.filter((a) => a.kind === 'fridge').map((a) => a.id)], [cfg])
}

export function InventoryPanel() {
  const cfg = useApp((s) => s.config)
  const items = useApp((s) => s.inventory)
  const focus = useApp((s) => s.focusCabinetId)
  const highlight = useApp((s) => s.frame?.selection.highlightId ?? null)
  const locations = useLocations()
  const shown = focus ?? highlight
  const inCab = items.filter((i) => i.cabinetId === shown)
  const shelves = shown ? shelfCount(cfg, shown) : 0

  return (
    <div>
      <Section title="Cabinet contents" aside={<span className="font-mono text-[10.5px] text-fg-mute">click a cabinet in the twin</span>}>
        {shown ? (
          <div>
            <div className="mb-1.5 flex items-baseline gap-2 font-mono">
              <span className="text-[14px] text-cyan">{locationLabel(cfg, shown)}</span>
              <span className="text-[11px] text-fg-mute">
                {inCab.length} items · {shelves} shelves {highlight === shown && !focus ? '· located by voice' : ''}
              </span>
              <div className="flex-1" />
              {focus && (
                <button className="font-mono text-[11px] text-fg-mute hover:text-fg" onClick={() => app.set({ focusCabinetId: null })}>
                  ✕
                </button>
              )}
            </div>
            {/* elevation view: top shelf first */}
            <div className="border border-line">
              {Array.from({ length: shelves }, (_, k) => shelves - 1 - k).map((shelf) => {
                const onShelf = inCab.filter((i) => i.shelf === shelf)
                return (
                  <div key={shelf} className="flex min-h-[34px] items-end gap-1 border-b border-line-strong/70 px-1.5 pb-1 pt-1.5 last:border-b-0">
                    <span className="mb-0.5 w-4 shrink-0 font-mono text-[10px] text-fg-mute">S{shelf + 1}</span>
                    <div className="flex flex-wrap gap-1">
                      {onShelf.map((i) => {
                        const st = stockStatus(i)
                        return (
                          <div key={i.id} className={`border px-1.5 py-[2px] font-mono text-[11px] ${STATUS_STYLE[st].cls}`} title={`${i.name}: ${i.quantity} ${i.unit} · ${STATUS_STYLE[st].label}`}>
                            <span className="text-fg">{i.name}</span> <span className="tnum">{i.quantity}</span>
                            <span className="text-fg-mute">{i.unit}</span>
                          </div>
                        )
                      })}
                      {!onShelf.length && <span className="font-mono text-[10.5px] text-fg-mute/60">empty</span>}
                    </div>
                  </div>
                )
              })}
            </div>
          </div>
        ) : (
          <Empty>Select a cabinet in the 3D twin or the list below.</Empty>
        )}
      </Section>

      <Section title="Locations" aside={<Prov p="DER" />}>
        <div className="grid grid-cols-3 gap-1">
          {locations.map((id) => {
            const its = items.filter((i) => i.cabinetId === id)
            if (!its.length && !cfg.cabinets.find((c) => c.id === id)?.projectable) return null
            const flagged = its.filter((i) => stockStatus(i) !== 'ok').length
            return (
              <button
                key={id}
                onClick={() => app.set({ focusCabinetId: id })}
                className={`border px-1.5 py-1 text-left font-mono text-[11px] ${shown === id ? 'border-cyan/50 text-cyan' : 'border-line text-fg-dim hover:text-fg'}`}
              >
                {locationLabel(cfg, id)}
                <span className="ml-1 text-fg-mute">{its.length}</span>
                {flagged > 0 && <span className="ml-1 text-amber">!{flagged}</span>}
              </button>
            )
          })}
        </div>
      </Section>

      <Section title="Stock summary" aside={<Prov p="DER" />}>
        {(Object.keys(STATUS_STYLE) as StockStatus[]).map((s) => {
          const n = items.filter((i) => stockStatus(i) === s).length
          return (
            <div key={s} className="flex items-center gap-2 py-[2px] font-mono text-[11.5px]">
              <StatusChip s={s} />
              <div className="h-[3px] flex-1 bg-ink-700">
                <div className={`h-full ${s === 'ok' ? 'bg-teal' : s === 'low' || s === 'expiring' ? 'bg-amber' : 'bg-rose'}`} style={{ width: `${items.length ? (n / items.length) * 100 : 0}%` }} />
              </div>
              <span className="tnum w-6 text-right text-fg">{n}</span>
            </div>
          )
        })}
      </Section>

      <Section title="Storage backend">
        <div className="font-mono text-[11px] leading-snug text-fg-dim">
          <div>
            repository: <span className="text-cyan">{inventoryRepo.kind === 'local' ? 'LocalInventoryRepository (browser)' : 'HttpInventoryRepository → FastAPI / SQLite'}</span>
          </div>
          <div className="mt-1 text-fg-mute">Replaces the Airtable “Pantry” base. Schema: backend/schema.sql. REST: GET/PUT/DELETE /api/inventory.</div>
        </div>
        {inventoryRepo.kind === 'local' && (
          <div className="mt-2">
            <Btn onClick={resetLocalInventory}>Reset seed data</Btn>
          </div>
        )}
      </Section>
    </div>
  )
}

type SortKey = 'name' | 'cabinetId' | 'quantity' | 'expiresOn' | 'status'

export function InventoryStage() {
  const cfg = useApp((s) => s.config)
  const items = useApp((s) => s.inventory)
  const focus = useApp((s) => s.focusCabinetId)
  const locations = useLocations()
  const [q, setQ] = useState('')
  const [statusFilter, setStatusFilter] = useState<StockStatus | 'all'>('all')
  const [onlyFocus, setOnlyFocus] = useState(false)
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'cabinetId', dir: 1 })
  const [editing, setEditing] = useState<string | null>(null)

  const rows = useMemo(() => {
    const order: StockStatus[] = ['expired', 'out', 'expiring', 'low', 'ok']
    return items
      .filter((i) => (!q || i.name.toLowerCase().includes(q.toLowerCase())) && (statusFilter === 'all' || stockStatus(i) === statusFilter) && (!onlyFocus || !focus || i.cabinetId === focus))
      .sort((a, b) => {
        const k = sort.key
        const av = k === 'status' ? order.indexOf(stockStatus(a)) : k === 'expiresOn' ? (a.expiresOn ?? '9999') : a[k]
        const bv = k === 'status' ? order.indexOf(stockStatus(b)) : k === 'expiresOn' ? (b.expiresOn ?? '9999') : b[k]
        return (av < bv ? -1 : av > bv ? 1 : a.name.localeCompare(b.name)) * sort.dir
      })
  }, [items, q, statusFilter, onlyFocus, focus, sort])

  const save = async (it: InventoryItem) => {
    await inventoryRepo.upsert(it)
    await reloadInventory()
    app.pushEvent({ id: `inv-${Date.now()}`, t: app.get().frame?.t ?? 0, wallMs: Date.now(), kind: 'command', level: 'info', source: 'inventory', message: `Updated ${it.name}`, data: { qty: it.quantity, unit: it.unit, location: it.cabinetId } })
  }
  const remove = async (it: InventoryItem) => {
    await inventoryRepo.remove(it.id)
    await reloadInventory()
  }
  const add = async () => {
    const it: InventoryItem = {
      id: newItemId(),
      name: 'New item',
      quantity: 1,
      unit: 'pcs',
      reorderAt: 0,
      cabinetId: focus ?? 'P1',
      shelf: 0,
      openedOn: null,
      expiresOn: null,
      updatedAt: new Date().toISOString(),
    }
    await inventoryRepo.upsert(it)
    await reloadInventory()
    setEditing(it.id)
  }
  const exportCsv = () => {
    const head = ['id', 'name', 'quantity', 'unit', 'reorder_at', 'location', 'shelf', 'opened_on', 'expires_on', 'status']
    const lines = items.map((i) => [i.id, i.name, i.quantity, i.unit, i.reorderAt, i.cabinetId, i.shelf, i.openedOn ?? '', i.expiresOn ?? '', stockStatus(i)].map((x) => `"${String(x).replace(/"/g, '""')}"`).join(','))
    const blob = new Blob([[head.join(','), ...lines].join('\n')], { type: 'text/csv' })
    const a = document.createElement('a')
    a.href = URL.createObjectURL(blob)
    a.download = 'hey-pantry-inventory.csv'
    a.click()
    URL.revokeObjectURL(a.href)
  }
  const th = (key: SortKey, label: string, cls = '') => (
    <th className={`cursor-pointer py-1.5 font-normal hover:text-fg-dim ${cls}`} onClick={() => setSort((s) => ({ key, dir: s.key === key ? ((-s.dir) as 1 | -1) : 1 }))}>
      {label}
      {sort.key === key ? (sort.dir === 1 ? ' ▴' : ' ▾') : ''}
    </th>
  )

  return (
    <div className="flex h-full min-h-0 flex-col">
      <StageTitle
        aside={
          <div className="flex items-center gap-1.5">
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="search…" className="w-28 border border-line bg-ink-850 px-1.5 py-[1px] font-mono text-[11px] text-fg outline-none focus:border-cyan/50" />
            <select value={statusFilter} onChange={(e) => setStatusFilter(e.target.value as StockStatus | 'all')} className="border border-line bg-ink-850 px-1 py-[1px] font-mono text-[11px] text-fg-dim">
              <option value="all">all status</option>
              {(Object.keys(STATUS_STYLE) as StockStatus[]).map((s) => (
                <option key={s} value={s}>
                  {s}
                </option>
              ))}
            </select>
            {focus && (
              <Btn active={onlyFocus} onClick={() => setOnlyFocus((v) => !v)}>
                only {locationLabel(cfg, focus)}
              </Btn>
            )}
            <Btn onClick={add}>+ Item</Btn>
            <Btn onClick={exportCsv}>CSV</Btn>
          </div>
        }
      >
        inventory · {rows.length}/{items.length}
      </StageTitle>
      <div className="min-h-0 flex-1 overflow-y-auto">
        <table className="w-full font-mono text-[11.5px]">
          <thead className="sticky top-0 z-10 bg-ink-900 text-left text-[10.5px] uppercase tracking-wider text-fg-mute">
            <tr>
              {th('name', 'item', 'px-2.5')}
              {th('quantity', 'qty', 'text-right pr-2')}
              <th className="font-normal">unit</th>
              {th('cabinetId', 'location')}
              <th className="font-normal">shelf</th>
              <th className="font-normal">opened</th>
              {th('expiresOn', 'expires')}
              {th('status', 'status')}
              <th />
            </tr>
          </thead>
          <tbody>
            {rows.map((i) =>
              editing === i.id ? (
                <EditRow key={i.id} item={i} locations={locations} onCancel={() => setEditing(null)} onSave={async (n) => { await save(n); setEditing(null) }} />
              ) : (
                <tr
                  key={i.id}
                  className={`border-t border-line/60 hover:bg-ink-800 ${focus === i.cabinetId ? 'bg-cyan/4' : ''}`}
                  onDoubleClick={() => setEditing(i.id)}
                >
                  <td className="px-2.5 py-[3px] text-fg">{i.name}</td>
                  <td className="tnum pr-2 text-right text-fg">{i.quantity}</td>
                  <td className="text-fg-mute">{i.unit}</td>
                  <td>
                    <button className="text-cyan hover:underline" onClick={() => app.set({ focusCabinetId: i.cabinetId })}>
                      {locationLabel(cfg, i.cabinetId)}
                    </button>
                  </td>
                  <td className="text-fg-dim">S{i.shelf + 1}</td>
                  <td className="text-fg-dim">{i.openedOn ?? '—'}</td>
                  <td className="text-fg-dim">
                    {i.expiresOn ?? '—'}
                    {i.expiresOn && <span className="ml-1 text-fg-mute">({daysUntil(i.expiresOn)}d)</span>}
                  </td>
                  <td>
                    <StatusChip s={stockStatus(i)} />
                  </td>
                  <td className="pr-2 text-right whitespace-nowrap">
                    <button className="px-1 text-fg-mute hover:text-fg" title="Use one unit" onClick={() => save({ ...i, quantity: Math.max(0, +(i.quantity - 1).toFixed(3)) })}>
                      −
                    </button>
                    <button className="px-1 text-fg-mute hover:text-fg" title="Add one unit" onClick={() => save({ ...i, quantity: +(i.quantity + 1).toFixed(3) })}>
                      +
                    </button>
                    <button className="px-1 text-fg-mute hover:text-cyan" onClick={() => setEditing(i.id)}>
                      edit
                    </button>
                    <button className="px-1 text-fg-mute hover:text-rose" onClick={() => remove(i)}>
                      del
                    </button>
                  </td>
                </tr>
              ),
            )}
          </tbody>
        </table>
      </div>
    </div>
  )
}

function EditRow({ item, locations, onSave, onCancel }: { item: InventoryItem; locations: string[]; onSave: (i: InventoryItem) => void; onCancel: () => void }) {
  const [d, setD] = useState(item)
  const inp = 'w-full border border-cyan/40 bg-ink-850 px-1 py-[1px] text-fg outline-none'
  return (
    <tr className="border-t border-cyan/30 bg-cyan/5">
      <td className="px-2.5 py-1">
        <input className={inp} value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} autoFocus />
      </td>
      <td className="pr-2">
        <input className={`${inp} text-right`} type="number" step="any" value={d.quantity} onChange={(e) => setD({ ...d, quantity: Number(e.target.value) })} />
      </td>
      <td>
        <select className={inp} value={d.unit} onChange={(e) => setD({ ...d, unit: e.target.value as QuantityUnit })}>
          {UNITS.map((u) => (
            <option key={u}>{u}</option>
          ))}
        </select>
      </td>
      <td>
        <select className={inp} value={d.cabinetId} onChange={(e) => setD({ ...d, cabinetId: e.target.value })}>
          {locations.map((l) => (
            <option key={l}>{l}</option>
          ))}
        </select>
      </td>
      <td>
        <input className={inp} type="number" min={1} value={d.shelf + 1} onChange={(e) => setD({ ...d, shelf: Math.max(0, Number(e.target.value) - 1) })} />
      </td>
      <td>
        <input className={inp} type="date" value={d.openedOn ?? ''} onChange={(e) => setD({ ...d, openedOn: e.target.value || null })} />
      </td>
      <td>
        <input className={inp} type="date" value={d.expiresOn ?? ''} onChange={(e) => setD({ ...d, expiresOn: e.target.value || null })} />
      </td>
      <td>
        <label className="flex items-center gap-1 text-fg-mute" title="Reorder threshold">
          ≤<input className={inp} type="number" step="any" value={d.reorderAt} onChange={(e) => setD({ ...d, reorderAt: Number(e.target.value) })} />
        </label>
      </td>
      <td className="pr-2 text-right whitespace-nowrap">
        <button className="px-1 text-teal" onClick={() => onSave(d)}>
          save
        </button>
        <button className="px-1 text-fg-mute" onClick={onCancel}>
          cancel
        </button>
      </td>
    </tr>
  )
}
