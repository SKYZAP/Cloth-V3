import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './styles.css'
import { App } from './App'
import { ErrorBoundary } from './components/ErrorBoundary'
import { WindowButtons } from './components/WindowButtons'
import { buttonsTopRight } from './lib/platform'

document.documentElement.classList.toggle('window-buttons', buttonsTopRight)

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary label="window">
      <App />
    </ErrorBoundary>
    {buttonsTopRight && <WindowButtons />}
  </StrictMode>
)
