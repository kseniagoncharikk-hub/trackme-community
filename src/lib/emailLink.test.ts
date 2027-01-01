import { describe, expect, it } from 'vitest'
import { emailLinkKind } from './emailLink'

describe('emailLinkKind', () => {
  it.each([
    ['/', '', 'none'],
    ['/', '#section', 'none'],
    ['/settings', '#access_token=a&refresh_token=b&type=recovery', 'recovery'],
    ['/', '#access_token=a&refresh_token=b&type=signup', 'confirmed'],
    ['/settings', '#error=access_denied&error_code=otp_expired', 'recovery'],
    ['/', '#error=access_denied&error_code=otp_expired', 'confirm-failed'],
  ])('%s %s', (pathname, hash, kind) => {
    expect(emailLinkKind(pathname, hash)).toBe(kind)
  })
})
