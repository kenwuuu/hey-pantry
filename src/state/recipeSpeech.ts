import { create } from 'zustand'
import { isGathering, recipeDefinition, recipeIngredients } from '../config/recipe'
import { voiceAudio } from '../voiceviz/voiceAudio'
import { app, useApp } from './store'

const supported = typeof window !== 'undefined' && 'speechSynthesis' in window && 'SpeechSynthesisUtterance' in window

export const useRecipeSpeech = create(() => ({ supported, automatic: false, speaking: false, error: '' }))
let active: SpeechSynthesisUtterance | null = null

function instruction(state: ReturnType<typeof app.get>): string | undefined {
  if (!state.recipe) return undefined
  const recipe = recipeDefinition(state.recipe)
  if (isGathering(state.recipe)) {
    const list = recipeIngredients(recipe).map((i) => (i.amount ? `${i.amount} ${i.name}` : i.name)).join(', ')
    return `Gather the ingredients for ${recipe.title}: ${list}.`
  }
  return recipe.steps[state.recipe.stepIndex]?.instruction
}

export function stopReadingRecipe() {
  active = null
  if (supported) window.speechSynthesis.cancel()
  useRecipeSpeech.setState({ speaking: false })
}

export function readRecipeStep() {
  const text = instruction(app.get())
  if (text) readAloud(text)
}

export function readAloud(text: string) {
  if (!supported || !text) return
  stopReadingRecipe()
  const utterance = new SpeechSynthesisUtterance(text)
  active = utterance
  voiceAudio.trackUtterance(utterance, text)
  useRecipeSpeech.setState({ speaking: true, error: '' })
  utterance.onend = () => {
    if (active !== utterance) return
    active = null
    useRecipeSpeech.setState({ speaking: false })
  }
  utterance.onerror = (event) => {
    if (active !== utterance) return
    active = null
    useRecipeSpeech.setState({
      speaking: false,
      error: event.error === 'canceled' || event.error === 'interrupted' ? '' : 'The browser could not read aloud. Check that a system voice is available.',
    })
  }
  window.speechSynthesis.speak(utterance)
}

export function setAutomaticRecipeSpeech(automatic: boolean) {
  useRecipeSpeech.setState({ automatic })
  if (automatic) readRecipeStep()
  else stopReadingRecipe()
}

useApp.subscribe((state, previous) => {
  if (state.recipe === previous.recipe) return
  if (!state.recipe) {
    if (active) stopReadingRecipe()
    return
  }
  if (!useRecipeSpeech.getState().automatic) return
  if (state.recipe.recipeId !== previous.recipe?.recipeId || state.recipe.stepIndex !== previous.recipe.stepIndex || state.recipe.phase !== previous.recipe.phase ||
    instruction(state) !== instruction(previous)) readRecipeStep()
})
