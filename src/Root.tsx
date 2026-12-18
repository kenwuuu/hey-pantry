import { lazy, Suspense } from 'react'

const App = lazy(() => import('./App.tsx'))
const CounterScan = lazy(() => import('./counter/CounterScan.tsx'))

export default function Root() {
  const isCounter = window.location.pathname.replace(/\/$/, '') === '/counter'
  return (
    <Suspense fallback={<p className="p-5 text-fg-dim">Loading Hey Pantry…</p>}>
      {isCounter ? <CounterScan /> : <App />}
    </Suspense>
  )
}
