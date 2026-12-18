import { lazy, Suspense } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import { PetView } from './PetView'
import { Drawer } from './Drawer'
import { AgentOverlay } from '../../agent/AgentOverlay'

const Studio = lazy(() => import('./studio/Studio').then((m) => ({ default: m.Studio })))

const view = window.luna.view
document.documentElement.classList.add(view)
createRoot(document.getElementById('root')!).render(
  view === 'drawer' ? (
    <Drawer />
  ) : view === 'overlay' ? (
    <AgentOverlay />
  ) : view === 'studio' ? (
    <Suspense fallback={null}>
      <Studio />
    </Suspense>
  ) : (
    <PetView />
  )
)
