import { createRoot } from 'react-dom/client'
import { App } from './App'
import { start } from './lib/store'
import './style.css'

createRoot(document.getElementById('root')!).render(<App />)
start()
