import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import '../index.css'
import VoiceVizDemo from './VoiceVizDemo.tsx'

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <VoiceVizDemo />
  </StrictMode>,
)
