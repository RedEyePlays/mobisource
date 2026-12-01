// Inline line icons — the set from docs/design/mobisource-ui-reference.html
// (lucide-style, 16px, 1.75 stroke). No icon package.
import type { ReactNode } from 'react'

function Svg({ children, size = 16 }: { children: ReactNode; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.75"
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
      className="shrink-0"
    >
      {children}
    </svg>
  )
}

type P = { size?: number }

export const IconHome = ({ size }: P = {}) => (
  <Svg size={size}><path d="M3 10.5 12 3l9 7.5V20a1 1 0 0 1-1 1h-5v-6H9v6H4a1 1 0 0 1-1-1z" /></Svg>
)
export const IconCart = ({ size }: P = {}) => (
  <Svg size={size}>
    <circle cx="9" cy="20" r="1.4" />
    <circle cx="18" cy="20" r="1.4" />
    <path d="M2.5 3.5h3l2.4 11.2a1.5 1.5 0 0 0 1.5 1.2h8.4a1.5 1.5 0 0 0 1.5-1.1L21 8H6.3" />
  </Svg>
)
export const IconList = ({ size }: P = {}) => (
  <Svg size={size}><path d="M8 6h13M8 12h13M8 18h13M3.5 6h.01M3.5 12h.01M3.5 18h.01" /></Svg>
)
export const IconCash = ({ size }: P = {}) => (
  <Svg size={size}>
    <rect x="2.5" y="6" width="19" height="12" rx="2" />
    <circle cx="12" cy="12" r="2.5" />
  </Svg>
)
export const IconBox = ({ size }: P = {}) => (
  <Svg size={size}>
    <path d="M21 8 12 3 3 8v8l9 5 9-5z" />
    <path d="m3 8 9 5 9-5M12 13v8" />
  </Svg>
)
export const IconCheck = ({ size }: P = {}) => (
  <Svg size={size}>
    <path d="M9 11l3 3 8-8" />
    <path d="M20 12v7a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h11" />
  </Svg>
)
export const IconTruck = ({ size }: P = {}) => (
  <Svg size={size}>
    <path d="M3 6h11v10H3zM14 9h4l3 3v4h-7" />
    <circle cx="7" cy="18" r="1.6" />
    <circle cx="17" cy="18" r="1.6" />
  </Svg>
)
export const IconLayers = ({ size }: P = {}) => (
  <Svg size={size}>
    <path d="m12 3 9 5-9 5-9-5z" />
    <path d="m3 13 9 5 9-5" />
  </Svg>
)
export const IconPhone = ({ size }: P = {}) => (
  <Svg size={size}>
    <rect x="6" y="2.5" width="12" height="19" rx="2.5" />
    <path d="M11 18h2" />
  </Svg>
)
export const IconWrench = ({ size }: P = {}) => (
  <Svg size={size}><path d="M14.7 6.3a4 4 0 0 0-5.4 5.4L3.5 17.5l3 3 5.8-5.8a4 4 0 0 0 5.4-5.4l-2.6 2.6-2.4-.4-.4-2.4z" /></Svg>
)
export const IconTag = ({ size }: P = {}) => (
  <Svg size={size}>
    <path d="M20.6 13.4 13.4 20.6a2 2 0 0 1-2.8 0L3 13V3h10l7.6 7.6a2 2 0 0 1 0 2.8z" />
    <circle cx="7.5" cy="7.5" r="1.2" />
  </Svg>
)
export const IconGrid = ({ size }: P = {}) => (
  <Svg size={size}>
    <rect x="3" y="3" width="7" height="7" rx="1" />
    <rect x="14" y="3" width="7" height="7" rx="1" />
    <rect x="3" y="14" width="7" height="7" rx="1" />
    <rect x="14" y="14" width="7" height="7" rx="1" />
  </Svg>
)
export const IconUsers = ({ size }: P = {}) => (
  <Svg size={size}>
    <circle cx="9" cy="8" r="3.5" />
    <path d="M2.5 20a6.5 6.5 0 0 1 13 0" />
    <path d="M16 4.5a3.5 3.5 0 0 1 0 7M21.5 20a6.5 6.5 0 0 0-4-6" />
  </Svg>
)
export const IconFactory = ({ size }: P = {}) => (
  <Svg size={size}><path d="M3 21V10l6 4V10l6 4V6l6-3v18z" /></Svg>
)
export const IconReceipt = ({ size }: P = {}) => (
  <Svg size={size}>
    <path d="M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2z" />
    <path d="M9 8h6M9 12h6" />
  </Svg>
)
export const IconChart = ({ size }: P = {}) => (
  <Svg size={size}><path d="M3 20h18M7 16v-5M12 16V7M17 16v-8" /></Svg>
)
export const IconSettings = ({ size }: P = {}) => (
  <Svg size={size}>
    <circle cx="12" cy="12" r="3" />
    <path d="M19.4 15a1.6 1.6 0 0 0 .3 1.8l.1.1a2 2 0 1 1-2.8 2.8l-.1-.1a1.6 1.6 0 0 0-2.7 1.1V21a2 2 0 1 1-4 0v-.1a1.6 1.6 0 0 0-2.7-1.1l-.1.1a2 2 0 1 1-2.8-2.8l.1-.1A1.6 1.6 0 0 0 3.6 15H3a2 2 0 1 1 0-4h.1a1.6 1.6 0 0 0 1.1-2.7l-.1-.1a2 2 0 1 1 2.8-2.8l.1.1A1.6 1.6 0 0 0 9.7 4.4V3a2 2 0 1 1 4 0v.1a1.6 1.6 0 0 0 2.7 1.1l.1-.1a2 2 0 1 1 2.8 2.8l-.1.1a1.6 1.6 0 0 0 1.1 2.7H21a2 2 0 1 1 0 4h-.1a1.6 1.6 0 0 0-1.5 1z" />
  </Svg>
)
export const IconSearch = ({ size }: P = {}) => (
  <Svg size={size}>
    <circle cx="11" cy="11" r="7" />
    <path d="m20 20-3.5-3.5" />
  </Svg>
)
export const IconScan = ({ size }: P = {}) => (
  <Svg size={size}><path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3M7 12h10" /></Svg>
)
export const IconPlus = ({ size }: P = {}) => (
  <Svg size={size}><path d="M12 5v14M5 12h14" /></Svg>
)
export const IconMore = ({ size }: P = {}) => (
  <Svg size={size}>
    <circle cx="5" cy="12" r="1" />
    <circle cx="12" cy="12" r="1" />
    <circle cx="19" cy="12" r="1" />
  </Svg>
)
export const IconChevronRight = ({ size }: P = {}) => (
  <Svg size={size}><path d="m9 6 6 6-6 6" /></Svg>
)
export const IconChevronLeft = ({ size }: P = {}) => (
  <Svg size={size}><path d="m15 6-6 6 6 6" /></Svg>
)
export const IconChevronDown = ({ size }: P = {}) => (
  <Svg size={size}><path d="m6 9 6 6 6-6" /></Svg>
)
export const IconAlert = ({ size }: P = {}) => (
  <Svg size={size}>
    <path d="M12 3 2 20h20z" />
    <path d="M12 10v4M12 17h.01" />
  </Svg>
)
export const IconPause = ({ size }: P = {}) => (
  <Svg size={size}><path d="M9 5v14M15 5v14" /></Svg>
)
export const IconPrint = ({ size }: P = {}) => (
  <Svg size={size}>
    <path d="M6 9V3h12v6M6 18H4a1 1 0 0 1-1-1v-6a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2v6a1 1 0 0 1-1 1h-2" />
    <path d="M6 14h12v7H6z" />
  </Svg>
)
export const IconFilter = ({ size }: P = {}) => (
  <Svg size={size}><path d="M3 5h18l-7 8v6l-4 2v-8z" /></Svg>
)
export const IconClose = ({ size }: P = {}) => (
  <Svg size={size}><path d="M18 6 6 18M6 6l12 12" /></Svg>
)
/** Money group (Expenses/Reports) — the reference's receipt glyph. */
export const IconDollar = IconReceipt
