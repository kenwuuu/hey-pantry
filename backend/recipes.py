from contextlib import closing
from pathlib import Path
from typing import Annotated

from pydantic import BaseModel, Field, StringConstraints, model_validator

from .inventory import InventoryStore


Title = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=120)]
Instruction = Annotated[str, StringConstraints(strip_whitespace=True, min_length=1, max_length=2000)]
Amount = Annotated[str, StringConstraints(strip_whitespace=True, max_length=80)]


class Ingredient(BaseModel):
    name: Title
    amount: Amount = ''


class RecipeStep(BaseModel):
    index: int = 0
    instruction: Instruction
    ingredients: list[Ingredient] = Field(default_factory=list, max_length=30)
    durationS: int | None = Field(default=None, strict=True, ge=1, le=86400)


class Recipe(BaseModel):
    id: Title
    title: Title
    steps: list[RecipeStep] = Field(min_length=1, max_length=100)

    @model_validator(mode='after')
    def number_steps(self):
        for index, step in enumerate(self.steps):
            step.index = index
        return self


DEMO_RECIPE = Recipe.model_validate_json(
    (Path(__file__).resolve().parents[1] / 'src/config/shrimp-fried-rice.json').read_bytes(),
)


class RecipeStore:
    def __init__(self, database: InventoryStore):
        self.database = database

    def load(self) -> tuple[Recipe, int, str]:
        with closing(self.database.connect()) as connection:
            row = connection.execute('SELECT recipe_json, step_index, phase FROM cooking_session WHERE id = 1').fetchone()
        if row is None:
            return DEMO_RECIPE, 0, 'gather'
        recipe = Recipe.model_validate_json(row['recipe_json'])
        return recipe, min(row['step_index'], len(recipe.steps) - 1), row['phase']

    def save(self, recipe: Recipe, step_index: int, phase: str) -> None:
        with closing(self.database.connect()) as connection, connection:
            connection.execute('''
                INSERT INTO cooking_session (id, recipe_json, step_index, phase) VALUES (1, ?, ?, ?)
                ON CONFLICT(id) DO UPDATE SET
                    recipe_json = excluded.recipe_json, step_index = excluded.step_index, phase = excluded.phase
            ''', (recipe.model_dump_json(), step_index, phase))
