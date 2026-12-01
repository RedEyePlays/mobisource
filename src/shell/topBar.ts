import { createContext } from 'react'

/** The shell's top-bar slot. PageHeader portals its title, summary and actions into it. */
export const TopBarContext = createContext<HTMLElement | null>(null)
