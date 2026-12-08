export type QuantityUnit = 'g' | 'kg' | 'ml' | 'l' | 'pcs' | 'tsp' | 'tbsp' | 'cup'

/**
 * Inventory record. Mirrors the SQLite `inventory_item` table (backend/schema.sql);
 * replaces the Airtable "Pantry" base.
 */
export interface InventoryItem {
  id: string
  name: string
  quantity: number
  unit: QuantityUnit
  /** Below this the item reports as low stock. */
  reorderAt: number
  /** Cabinet id where the item is stored. */
  cabinetId: string
  /** Shelf index inside the cabinet, 0 = bottom. */
  shelf: number
  /** ISO dates (YYYY-MM-DD). */
  openedOn: string | null
  expiresOn: string | null
  updatedAt: string
}

export type StockStatus = 'ok' | 'low' | 'out' | 'expiring' | 'expired'
