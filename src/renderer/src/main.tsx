import { createRoot } from 'react-dom/client'
import './styles.css'
import { PetView } from './PetView'
import { Drawer } from './Drawer'

const view = window.luna.view
document.documentElement.classList.add(view)
createRoot(document.getElementById('root')!).render(view === 'drawer' ? <Drawer /> : <PetView />)
