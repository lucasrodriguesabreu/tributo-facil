import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import './index.css'
import AdminArea from './area/AdminArea.tsx'
import ClientArea from './area/ClientArea.tsx'
import Landing from './landing/Landing.tsx'

const isArea = (prefix: string) => {
  const path = window.location.pathname
  return path === prefix || path.startsWith(`${prefix}/`)
}

const page = isArea('/admin') ? <AdminArea /> : isArea('/cliente') ? <ClientArea /> : <Landing />

createRoot(document.getElementById('root')!).render(<StrictMode>{page}</StrictMode>)
