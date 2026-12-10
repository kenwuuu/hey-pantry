import type { InventoryItem } from '../contracts/inventory'

/** Days offset from "today" as an ISO date, so the seed always has fresh/expiring/expired items. */
function day(offset: number): string {
  const d = new Date()
  d.setDate(d.getDate() + offset)
  return d.toISOString().slice(0, 10)
}

let n = 0
const item = (p: Omit<InventoryItem, 'id' | 'updatedAt'>): InventoryItem => ({ ...p, id: `inv-${(++n).toString().padStart(3, '0')}`, updatedAt: new Date().toISOString() })

/** Seed data imported from the former Airtable "Pantry" base layout. */
export function seedInventory(): InventoryItem[] {
  n = 0
  return [
    item({ name: 'Smoked paprika', quantity: 38, unit: 'g', reorderAt: 15, cabinetId: 'U3', shelf: 1, openedOn: day(-60), expiresOn: day(240) }),
    item({ name: 'Ground cumin', quantity: 12, unit: 'g', reorderAt: 15, cabinetId: 'U3', shelf: 1, openedOn: day(-140), expiresOn: day(40) }),
    item({ name: 'Chili flakes', quantity: 25, unit: 'g', reorderAt: 10, cabinetId: 'U3', shelf: 0, openedOn: day(-30), expiresOn: day(300) }),
    item({ name: 'Sea salt', quantity: 420, unit: 'g', reorderAt: 100, cabinetId: 'U3', shelf: 0, openedOn: day(-90), expiresOn: null }),
    item({ name: 'White pepper', quantity: 30, unit: 'g', reorderAt: 10, cabinetId: 'U3', shelf: 0, openedOn: day(-25), expiresOn: day(360) }),
    item({ name: 'Black pepper', quantity: 55, unit: 'g', reorderAt: 20, cabinetId: 'U3', shelf: 0, openedOn: day(-45), expiresOn: day(400) }),
    item({ name: 'Olive oil', quantity: 0.35, unit: 'l', reorderAt: 0.25, cabinetId: 'U4', shelf: 0, openedOn: day(-21), expiresOn: day(160) }),
    item({ name: 'Vegetable oil', quantity: 0.9, unit: 'l', reorderAt: 0.25, cabinetId: 'U4', shelf: 0, openedOn: day(-14), expiresOn: day(200) }),
    item({ name: 'Red wine vinegar', quantity: 0.4, unit: 'l', reorderAt: 0.1, cabinetId: 'U4', shelf: 0, openedOn: day(-100), expiresOn: day(500) }),
    item({ name: 'Honey', quantity: 280, unit: 'g', reorderAt: 100, cabinetId: 'U4', shelf: 1, openedOn: day(-200), expiresOn: null }),
    item({ name: 'Crushed tomatoes', quantity: 2, unit: 'pcs', reorderAt: 2, cabinetId: 'P1', shelf: 2, openedOn: null, expiresOn: day(520) }),
    item({ name: 'Chickpeas', quantity: 3, unit: 'pcs', reorderAt: 1, cabinetId: 'P1', shelf: 2, openedOn: null, expiresOn: day(610) }),
    item({ name: 'Jasmine rice', quantity: 1.6, unit: 'kg', reorderAt: 0.5, cabinetId: 'P1', shelf: 3, openedOn: day(-50), expiresOn: day(380) }),
    item({ name: 'Rolled oats', quantity: 0.2, unit: 'kg', reorderAt: 0.3, cabinetId: 'P1', shelf: 3, openedOn: day(-70), expiresOn: day(5) }),
    item({ name: 'Plain flour', quantity: 1.1, unit: 'kg', reorderAt: 0.4, cabinetId: 'P1', shelf: 4, openedOn: day(-35), expiresOn: day(150) }),
    item({ name: 'Yellow onion', quantity: 4, unit: 'pcs', reorderAt: 2, cabinetId: 'P1', shelf: 0, openedOn: null, expiresOn: day(18) }),
    item({ name: 'Garlic', quantity: 1, unit: 'pcs', reorderAt: 1, cabinetId: 'P1', shelf: 0, openedOn: null, expiresOn: day(25) }),
    item({ name: 'Espresso beans', quantity: 340, unit: 'g', reorderAt: 250, cabinetId: 'U1', shelf: 1, openedOn: day(-9), expiresOn: day(20) }),
    item({ name: 'Green tea', quantity: 18, unit: 'pcs', reorderAt: 10, cabinetId: 'U1', shelf: 1, openedOn: day(-40), expiresOn: day(200) }),
    item({ name: 'Brown sugar', quantity: 0, unit: 'g', reorderAt: 200, cabinetId: 'U1', shelf: 0, openedOn: day(-120), expiresOn: null }),
    item({ name: 'Dinner plates', quantity: 8, unit: 'pcs', reorderAt: 0, cabinetId: 'U2', shelf: 0, openedOn: null, expiresOn: null }),
    item({ name: 'Glasses', quantity: 10, unit: 'pcs', reorderAt: 0, cabinetId: 'U2', shelf: 1, openedOn: null, expiresOn: null }),
    item({ name: 'Baking soda', quantity: 150, unit: 'g', reorderAt: 50, cabinetId: 'U5', shelf: 1, openedOn: day(-300), expiresOn: day(-12) }),
    item({ name: 'Vanilla extract', quantity: 40, unit: 'ml', reorderAt: 20, cabinetId: 'U5', shelf: 1, openedOn: day(-80), expiresOn: day(700) }),
    item({ name: 'Cocoa powder', quantity: 210, unit: 'g', reorderAt: 100, cabinetId: 'U5', shelf: 0, openedOn: day(-15), expiresOn: day(330) }),
    item({ name: 'Soy sauce', quantity: 0.5, unit: 'l', reorderAt: 0.15, cabinetId: 'U6', shelf: 0, openedOn: day(-55), expiresOn: day(90) }),
    item({ name: 'Oyster sauce', quantity: 0.25, unit: 'l', reorderAt: 0.1, cabinetId: 'U6', shelf: 1, openedOn: day(-40), expiresOn: day(120) }),
    item({ name: 'Sesame oil', quantity: 0.08, unit: 'l', reorderAt: 0.1, cabinetId: 'U6', shelf: 0, openedOn: day(-160), expiresOn: day(9) }),
    item({ name: 'Shrimp', quantity: 450, unit: 'g', reorderAt: 200, cabinetId: 'fridge', shelf: 0, openedOn: null, expiresOn: day(2) }),
    item({ name: 'Frozen peas and carrots', quantity: 500, unit: 'g', reorderAt: 150, cabinetId: 'fridge', shelf: 0, openedOn: day(-10), expiresOn: day(180) }),
    item({ name: 'Green onions', quantity: 6, unit: 'pcs', reorderAt: 3, cabinetId: 'fridge', shelf: 3, openedOn: null, expiresOn: day(5) }),
    item({ name: 'Eggs', quantity: 6, unit: 'pcs', reorderAt: 6, cabinetId: 'fridge', shelf: 2, openedOn: null, expiresOn: day(12) }),
    item({ name: 'Feta', quantity: 150, unit: 'g', reorderAt: 80, cabinetId: 'fridge', shelf: 1, openedOn: day(-3), expiresOn: day(4) }),
    item({ name: 'Parsley', quantity: 1, unit: 'pcs', reorderAt: 1, cabinetId: 'fridge', shelf: 3, openedOn: null, expiresOn: day(-1) }),
    item({ name: 'Red pepper', quantity: 2, unit: 'pcs', reorderAt: 1, cabinetId: 'fridge', shelf: 3, openedOn: null, expiresOn: day(6) }),
  ]
}
