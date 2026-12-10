import sqlite3
from contextlib import closing
from datetime import date
from pathlib import Path
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class InventoryItem(BaseModel):
    model_config = ConfigDict(allow_inf_nan=False)

    id: str = Field(min_length=1)
    name: str = Field(min_length=1)
    quantity: float = Field(ge=0)
    unit: Literal['g', 'kg', 'ml', 'l', 'pcs', 'tsp', 'tbsp', 'cup']
    reorderAt: float
    cabinetId: str = Field(min_length=1)
    shelf: int = Field(ge=0, lt=2**63 - 1, strict=True)
    openedOn: date | None
    expiresOn: date | None
    updatedAt: str


ITEM_COLUMNS = '''
    id, name, quantity, unit, reorder_at AS reorderAt, location_id AS cabinetId,
    shelf, opened_on AS openedOn, expires_on AS expiresOn, updated_at AS updatedAt
'''


class InventoryStore:
    def __init__(self, path: Path):
        self.path = path

    def connect(self) -> sqlite3.Connection:
        connection = sqlite3.connect(self.path)
        connection.row_factory = sqlite3.Row
        connection.execute('PRAGMA foreign_keys = ON')
        return connection

    def initialize(self) -> None:
        self.path.parent.mkdir(parents=True, exist_ok=True)
        schema = Path(__file__).with_name('schema.sql').read_text(encoding='utf-8')
        with closing(self.connect()) as connection:
            connection.executescript(schema)
            # Databases created before the gather phase keep their session; it resumes cooking.
            columns = {row['name'] for row in connection.execute('PRAGMA table_info(cooking_session)')}
            if 'phase' not in columns:
                connection.execute(
                    "ALTER TABLE cooking_session ADD COLUMN phase TEXT NOT NULL DEFAULT 'cook' "
                    "CHECK (phase IN ('gather', 'cook'))"
                )
                connection.commit()

    def list(self) -> list[dict]:
        with closing(self.connect()) as connection:
            return [dict(row) for row in connection.execute(
                f'SELECT {ITEM_COLUMNS} FROM inventory_item ORDER BY id'
            )]

    def upsert(self, item: InventoryItem) -> dict:
        with closing(self.connect()) as connection, connection:
            connection.execute('BEGIN IMMEDIATE')
            previous = connection.execute(
                'SELECT quantity FROM inventory_item WHERE id = ?', (item.id,)
            ).fetchone()
            # The browser owns cabinet IDs. Register a location on its first use.
            connection.execute('''
                INSERT INTO location (id, label, shelves) VALUES (?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET shelves = max(location.shelves, excluded.shelves)
            ''', (item.cabinetId, item.cabinetId, item.shelf + 1))
            saved = connection.execute(f'''
                INSERT INTO inventory_item (
                    id, name, quantity, unit, reorder_at, location_id, shelf, opened_on, expires_on
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    name = excluded.name, quantity = excluded.quantity, unit = excluded.unit,
                    reorder_at = excluded.reorder_at, location_id = excluded.location_id,
                    shelf = excluded.shelf, opened_on = excluded.opened_on,
                    expires_on = excluded.expires_on, updated_at = excluded.updated_at
                RETURNING {ITEM_COLUMNS}
            ''', (
                item.id, item.name, item.quantity, item.unit, item.reorderAt,
                item.cabinetId, item.shelf,
                item.openedOn.isoformat() if item.openedOn else None,
                item.expiresOn.isoformat() if item.expiresOn else None,
            )).fetchone()
            delta = item.quantity - (previous['quantity'] if previous else 0)
            if delta:
                connection.execute(
                    "INSERT INTO inventory_event (item_id, delta, source) VALUES (?, ?, 'ui')",
                    (item.id, delta),
                )
            return dict(saved)

    def remove(self, item_id: str) -> bool:
        with closing(self.connect()) as connection, connection:
            return connection.execute('DELETE FROM inventory_item WHERE id = ?', (item_id,)).rowcount > 0
