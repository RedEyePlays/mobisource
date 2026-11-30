// Small inline SVGs — no icon library dependency. Each is a single 20x20
// stroke glyph, sized by the caller via width/height on the wrapping element.
import type { ReactNode } from 'react'

function Svg({ children }: { children: ReactNode }) {
  return (
    <svg
      width="20"
      height="20"
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {children}
    </svg>
  )
}

export function IconHome() {
  return (
    <Svg>
      <path d="M3 11.5 12 4l9 7.5" />
      <path d="M5.5 10v9.5a1 1 0 0 0 1 1H9a1 1 0 0 0 1-1V16a1 1 0 0 1 1-1h2a1 1 0 0 1 1 1v3.5a1 1 0 0 0 1 1h2.5a1 1 0 0 0 1-1V10" />
    </Svg>
  )
}

export function IconCart() {
  return (
    <Svg>
      <circle cx="9" cy="20" r="1.4" fill="currentColor" stroke="none" />
      <circle cx="18" cy="20" r="1.4" fill="currentColor" stroke="none" />
      <path d="M2.5 3.5h2.3l2.1 11.2a1.7 1.7 0 0 0 1.7 1.4h8.6a1.7 1.7 0 0 0 1.7-1.4l1.3-6.9H6" />
    </Svg>
  )
}

export function IconBox() {
  return (
    <Svg>
      <path d="M3.5 7.5 12 3.5l8.5 4v9L12 20.5l-8.5-4Z" />
      <path d="M3.5 7.5 12 11l8.5-3.5" />
      <path d="M12 11v9.5" />
    </Svg>
  )
}

export function IconPhone() {
  return (
    <Svg>
      <rect x="6.5" y="2.5" width="11" height="19" rx="2.3" />
      <path d="M10.3 18.2h3.4" />
    </Svg>
  )
}

export function IconTag() {
  return (
    <Svg>
      <path d="M3.5 12.3 12.3 3.5h5.2a3 3 0 0 1 3 3v5.2L11.7 20.5a1.6 1.6 0 0 1-2.3 0L3.5 14.6a1.6 1.6 0 0 1 0-2.3Z" />
      <circle cx="16" cy="8" r="1.4" fill="currentColor" stroke="none" />
    </Svg>
  )
}

export function IconUsers() {
  return (
    <Svg>
      <circle cx="9" cy="8.5" r="3" />
      <path d="M3.5 19.5c0-3 2.5-5 5.5-5s5.5 2 5.5 5" />
      <path d="M15.5 6a3 3 0 0 1 0 5.8" />
      <path d="M17 14.7c2.4.5 3.8 2.3 3.8 4.8" />
    </Svg>
  )
}

export function IconDollar() {
  return (
    <Svg>
      <path d="M12 2.5v19" />
      <path d="M16.5 6.5c0-1.7-2-2.7-4.5-2.7s-4.5 1.1-4.5 2.9c0 4 9 1.8 9 5.9 0 1.9-2.2 2.9-4.5 2.9s-4.7-1-4.7-2.9" />
    </Svg>
  )
}

export function IconMore() {
  return (
    <Svg>
      <circle cx="5" cy="12" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="12" cy="12" r="1.5" fill="currentColor" stroke="none" />
      <circle cx="19" cy="12" r="1.5" fill="currentColor" stroke="none" />
    </Svg>
  )
}

export function IconSettings() {
  return (
    <Svg>
      <circle cx="12" cy="12" r="3" />
      <path d="M12 3.5v2.4M12 18.1v2.4M4.9 7l2.1 1.2M17 15.8l2.1 1.2M4.9 17l2.1-1.2M17 8.2l2.1-1.2M3.5 12h2.4M18.1 12h2.4" />
    </Svg>
  )
}

export function IconChevronLeft() {
  return (
    <Svg>
      <path d="M15 5 8 12l7 7" />
    </Svg>
  )
}

export function IconClose() {
  return (
    <Svg>
      <path d="M6 6l12 12M18 6 6 18" />
    </Svg>
  )
}
