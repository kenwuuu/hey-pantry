import { useEffect, useRef, useState } from 'react'
import { isGathering, parseRecipe, recipeDefinition, recipeIngredients } from '../../config/recipe'
import type { Recipe } from '../../contracts/recipe'
import { readRecipeStep, setAutomaticRecipeSpeech, stopReadingRecipe, useRecipeSpeech } from '../../state/recipeSpeech'
import { app, useApp } from '../../state/store'
import { Btn, Section } from '../common/primitives'

type DraftStep = { key: number; instruction: string; ingredients: string; duration: string }
const fieldClass = 'w-full rounded-[3px] border border-line-strong bg-ink-950 px-2 py-1 text-[12px] text-fg'
const labelClass = 'block space-y-1 text-[12px] text-fg-dim'
const newRecipeId = () => globalThis.crypto?.randomUUID?.() ?? `recipe-${Date.now()}-${Math.random().toString(36).slice(2)}`

function RecipeEditor({ initial, onClose, ready }: { initial: Recipe; onClose: () => void; ready: boolean }) {
  const serial = useRef(initial.steps.length)
  const [title, setTitle] = useState(initial.title)
  const [steps, setSteps] = useState<DraftStep[]>(() => initial.steps.map((step, index) => ({
    key: index + 1,
    instruction: step.instruction,
    ingredients: step.ingredients.map((ingredient) => `${ingredient.name} | ${ingredient.amount}`.trimEnd()).join('\n'),
    duration: String(step.durationS ?? ''),
  })))
  const [error, setError] = useState('')
  const [timedOut, setTimedOut] = useState(false)
  const [submitted, setSubmitted] = useState<{ recipe: Recipe; previousErrorId?: string } | null>(null)
  const recipe = useApp((s) => s.recipe?.definition)
  const serverError = useApp((s) => s.events.findLast((e) => e.kind === 'error' && e.source === 'recipe'))
  const saved = !!submitted && JSON.stringify(recipe) === JSON.stringify(submitted.recipe)
  const rejected = !!submitted && !!serverError && serverError.id !== submitted.previousErrorId && !saved
  const saving = !!submitted && !saved && !rejected && !timedOut && ready

  useEffect(() => {
    if (!saving) return
    const timeout = window.setTimeout(() => setTimedOut(true), 5000)
    return () => window.clearTimeout(timeout)
  }, [saving])

  const update = (key: number, patch: Partial<DraftStep>) => {
    setSubmitted(null)
    setSteps((current) => current.map((step) => step.key === key ? { ...step, ...patch } : step))
  }

  const save = () => {
    try {
      const draft = parseRecipe({ title, steps: steps.map((step) => ({
        instruction: step.instruction,
        durationS: step.duration.trim() ? Number(step.duration) : undefined,
        ingredients: step.ingredients.split('\n').map((line) => line.trim()).filter(Boolean).map((line) => {
          const separator = line.indexOf('|')
          return separator < 0 ? { name: line } : { name: line.slice(0, separator), amount: line.slice(separator + 1) }
        }),
      })) }, initial.id)
      setError('')
      setTimedOut(false)
      setSubmitted({ recipe: draft, previousErrorId: serverError?.id })
      app.get().send({ type: 'recipe.load', recipe: draft })
    } catch (e) {
      setSubmitted(null)
      setError(e instanceof Error ? e.message : 'Could not save recipe.')
    }
  }

  return (
    <div className="mt-3 space-y-2 border-t border-line pt-3">
      <label className={labelClass}>Recipe title
        <input className={fieldClass} value={title} onChange={(e) => { setTitle(e.target.value); setSubmitted(null) }} maxLength={120} />
      </label>
      {steps.map((step, index) => (
        <fieldset key={step.key} className="space-y-1.5 border border-line p-2">
          <legend className="px-1 text-[12px] text-fg-dim">Step {index + 1}</legend>
          <label className={labelClass}>Instruction
            <textarea className={fieldClass} rows={2} value={step.instruction} onChange={(e) => update(step.key, { instruction: e.target.value })} maxLength={2000} />
          </label>
          <details className="space-y-1.5 text-[12px] text-fg-dim">
            <summary>Ingredients and duration</summary>
            <label className={labelClass}>Ingredients, one per line (name | amount)
              <textarea className={fieldClass} rows={2} value={step.ingredients} onChange={(e) => update(step.key, { ingredients: e.target.value })} />
            </label>
            <label className={labelClass}>Duration in seconds
              <input type="number" min={1} max={86400} className={fieldClass} value={step.duration} onChange={(e) => update(step.key, { duration: e.target.value })} />
            </label>
          </details>
          {steps.length > 1 && <Btn onClick={() => { setSubmitted(null); setSteps((current) => current.filter((item) => item.key !== step.key)) }}>Remove step</Btn>}
        </fieldset>
      ))}
      <div className="flex flex-wrap gap-1">
        <Btn disabled={steps.length >= 100} onClick={() => {
          const key = ++serial.current
          setSubmitted(null)
          setSteps((current) => [...current, { key, instruction: '', ingredients: '', duration: '' }])
        }}>Add step</Btn>
        <Btn active disabled={!ready || saving} onClick={save}>Save recipe</Btn>
        <Btn onClick={onClose}>Close editor</Btn>
      </div>
      {(error || rejected) && <p role="alert" className="text-[12px] text-amber">{error || serverError?.message}</p>}
      {submitted && !error && !rejected && <p role="status" className="text-[12px] text-fg-dim">
        {saved ? 'Recipe saved.' : saving ? 'Saving recipe…' : timedOut ? 'Save confirmation timed out. Try again.' : 'Reconnect to confirm the save.'}
      </p>}
    </div>
  )
}

export function RecipeControls() {
  const progress = useApp((s) => s.recipe)
  const running = useApp((s) => s.providerStatus === 'running')
  const send = useApp((s) => s.send)
  const { supported, automatic, speaking, error: speechError } = useRecipeSpeech()
  const definition = recipeDefinition(progress)
  const ready = running && progress?.recipeId === definition.id
  const editingAvailable = ready && !!progress?.definition
  const step = progress?.stepIndex ?? 0
  const gathering = isGathering(progress)
  const ingredients = recipeIngredients(definition)
  const [draft, setDraft] = useState<Recipe | null>(null)
  const [importError, setImportError] = useState('')
  const fileInput = useRef<HTMLInputElement>(null)

  const importRecipe = async (file: File) => {
    try {
      if (file.size > 1024 * 1024) throw new Error('Choose a recipe JSON file smaller than 1 MB.')
      let value: unknown
      try {
        value = JSON.parse(await file.text())
      } catch {
        throw new Error('Choose a valid JSON recipe file.')
      }
      setDraft(parseRecipe(value, newRecipeId()))
      setImportError('')
    } catch (e) {
      setImportError(e instanceof Error ? e.message : 'Could not import recipe.')
    }
  }

  return (
    <Section title={`Recipe · ${definition.title}`} aside={
      <span aria-live="polite" aria-atomic="true" className="font-mono text-[11px] text-teal">
        {!progress ? '—' : gathering ? 'gather' : `${step + 1}/${definition.steps.length}`}
      </span>
    }>
      <div className="mb-1.5 flex flex-wrap gap-1">
        <Btn onClick={() => send({ type: 'recipe.previous' })} disabled={!ready || gathering}>Previous</Btn>
        <Btn onClick={() => { readRecipeStep(); send({ type: 'recipe.repeat' }) }} disabled={!ready}>Repeat</Btn>
        <Btn onClick={() => send({ type: 'recipe.next' })} disabled={!ready || (!gathering && step >= definition.steps.length - 1)}>{gathering ? 'Start cooking' : 'Next'}</Btn>
      </div>
      <div className="mb-2 flex flex-wrap items-center gap-x-2 gap-y-1 text-[12px] text-fg-dim">
        {speaking ? <Btn onClick={stopReadingRecipe}>Stop reading</Btn> : <Btn onClick={readRecipeStep} disabled={!ready || !supported}>Read aloud</Btn>}
        <label className="flex items-center gap-1.5">
          <input type="checkbox" checked={automatic} disabled={!ready || !supported} onChange={(e) => setAutomaticRecipeSpeech(e.target.checked)} />
          Speak on step change
        </label>
        {!supported && <span>This browser has no speech synthesis.</span>}
      </div>
      {speechError && <p role="alert" className="text-[12px] text-amber">{speechError}</p>}
      <div role="status" className="text-[12px] text-fg-dim">
        {!ready ? 'Waiting for recipe state.' : progress?.repeatId !== undefined && (
          <span key={progress.repeatId}>{gathering ? 'Repeated the ingredient list.' : `Repeated step ${step + 1}.`}</span>
        )}
      </div>
      <div className={gathering ? 'bg-cyan/8' : ''}>
        <button aria-current={progress && gathering ? 'step' : undefined} disabled={!ready}
          onClick={() => send({ type: 'recipe.gather' })}
          className={`flex w-full gap-2 px-1 py-[2px] text-left text-[12px] disabled:opacity-50 ${gathering ? 'text-fg' : 'text-fg-mute hover:text-fg-dim'}`}>
          <span className="font-mono text-[11px]">00</span>
          <span>Gather ingredients · {ingredients.length}</span>
        </button>
        {gathering && (
          <ul className="mb-1 ml-7 space-y-px pb-1 text-[12px]">
            {ingredients.map((i) => (
              <li key={i.name} className="flex gap-2">
                <span className="min-w-0 flex-1 truncate text-fg">{i.name}</span>
                <span className="shrink-0 font-mono text-[11px] text-fg-mute">{i.amount}</span>
              </li>
            ))}
          </ul>
        )}
      </div>
      <ol className="space-y-px">
        {definition.steps.map((s) => (
          <li key={s.index}>
            <button aria-current={progress && !gathering && s.index === step ? 'step' : undefined} disabled={!ready}
              onClick={() => send({ type: 'recipe.setStep', stepIndex: s.index })}
              className={`flex w-full gap-2 px-1 py-[2px] text-left text-[12px] disabled:opacity-50 ${!gathering && s.index === step ? 'bg-cyan/8 text-fg' : 'text-fg-mute hover:text-fg-dim'}`}>
              <span className="font-mono text-[11px]">{(s.index + 1).toString().padStart(2, '0')}</span>
              <span className={!gathering && s.index === step ? 'break-words' : 'truncate'}>{s.instruction}</span>
            </button>
          </li>
        ))}
      </ol>
      {!draft && <div className="mt-2 flex flex-wrap gap-1">
        <Btn disabled={!editingAvailable} onClick={() => setDraft(definition)}>Edit recipe</Btn>
        <Btn disabled={!editingAvailable} onClick={() => setDraft({ id: newRecipeId(), title: '', steps: [{ index: 0, instruction: '', ingredients: [] }] })}>New recipe</Btn>
        <Btn disabled={!editingAvailable} onClick={() => fileInput.current?.click()}>Import JSON</Btn>
      </div>}
      <input ref={fileInput} type="file" accept=".json,application/json" hidden aria-label="Recipe JSON file" onChange={(e) => {
        const file = e.target.files?.[0]
        e.target.value = ''
        if (file) void importRecipe(file)
      }} />
      {importError && <p className="mt-1 text-[12px] text-amber" role="alert">{importError}</p>}
      {draft && <RecipeEditor key={draft.id} initial={draft} ready={editingAvailable} onClose={() => setDraft(null)} />}
    </Section>
  )
}
