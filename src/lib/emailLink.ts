/** Where the password reset link returns to; the confirmation link returns to the front page. */
export const RESET_PATH = '/settings'

export type EmailLink = 'none' | 'recovery' | 'confirmed' | 'confirm-failed'

/** Which email the address bar came from. A failed link has no type in it, only the page it returns to tells. */
export function emailLinkKind(pathname: string, hash: string): EmailLink {
  const params = new URLSearchParams(hash.replace(/^#/, ''))
  if (params.has('error_code')) return pathname === RESET_PATH ? 'recovery' : 'confirm-failed'
  if (!params.has('access_token')) return 'none'
  return params.get('type') === 'signup' ? 'confirmed' : 'recovery'
}
