import { initials } from '@/domain/sharing'

interface AvatarProps {
  /** Unknown person (e.g. their profile hasn't synced yet): an empty circle. */
  user: { name: string; avatar?: string } | undefined
  size?: 16 | 20 | 28 | 48
  /** The signed-in person: an accent outline, so «this is mine» reads at a glance. */
  mine?: boolean
  className?: string
}

const SIZE = {
  16: 'size-4 text-[8px]',
  20: 'size-5 text-[9px]',
  28: 'size-7 text-mono-s',
  48: 'size-12 text-ui',
} as const

/** A photo, or initials on the active sidebar tone: people stay in the monochrome palette. */
export function Avatar({ user, size = 20, mine, className = '' }: AvatarProps) {
  const ring = mine ? 'outline outline-1 outline-offset-1 outline-accent' : ''
  const base = `inline-grid shrink-0 place-items-center overflow-hidden rounded-full ${SIZE[size]} ${ring} ${className}`
  // Only an inline picture: an address would load from someone else's server for everyone who sees it.
  if (user?.avatar?.startsWith('data:image/')) return <img src={user.avatar} alt="" title={user.name} className={`${base} object-cover`} />
  return (
    <span aria-hidden title={user?.name} className={`${base} bg-side-active font-semibold leading-none text-ink-2`}>
      {user ? initials(user.name) : ''}
    </span>
  )
}
