import { beforeEach, describe, expect, it, vi } from 'vitest'
import { consentRepository } from './consent'

const mocks = vi.hoisted(() => ({ details: vi.fn(), approve: vi.fn(), deny: vi.fn(), rpc: vi.fn() }))
vi.mock('@supabase/supabase-js', () => ({
  createClient: () => ({
    auth: { oauth: { getAuthorizationDetails: mocks.details, approveAuthorization: mocks.approve, denyAuthorization: mocks.deny } },
    rpc: mocks.rpc,
  }),
}))

const id = 'auth-request'
const local = 'http://127.0.0.1:49152/callback'
const chatgpt = 'https://chatgpt.com/connector/oauth/example'
const redirect = (uri: string, query = '?code=fixture&state=state') => ({ data: { redirect_url: uri + query }, error: null })

beforeEach(() => {
  vi.resetAllMocks()
  mocks.rpc.mockResolvedValue({ error: null })
})

describe('MCP consent', () => {
  it('only admits Dictator after consent and before returning the code', async () => {
    let finishApproval: (value: ReturnType<typeof redirect>) => void = () => {}
    mocks.approve.mockReturnValue(new Promise((resolve) => { finishApproval = resolve }))
    const pending = consentRepository.decide(id, true, local)
    expect(mocks.rpc).not.toHaveBeenCalled()
    finishApproval(redirect(local))
    expect(await pending).toBe(local + '?code=fixture&state=state')
    expect(mocks.rpc).toHaveBeenCalledWith('connector_admit_dictator', { p_authorization_id: id })
  })

  it('withholds the callback if the database refuses admission', async () => {
    mocks.approve.mockResolvedValue(redirect(local))
    mocks.rpc.mockResolvedValue({ error: { message: 'not permitted' } })
    await expect(consentRepository.decide(id, true, local)).rejects.toThrow('не может подключить')
  })

  it.each(['https://external.example/callback', 'http://127.0.0.1:49153/callback', 'http://127.0.0.1:49152/other'])(
    'rejects a callback different from the one requested by Dictator (%s)',
    async (uri) => {
      mocks.approve.mockResolvedValue(redirect(uri))
      await expect(consentRepository.decide(id, true, local)).rejects.toThrow('Недопустимый адрес')
      expect(mocks.rpc).not.toHaveBeenCalled()
    },
  )

  it('preserves ChatGPT approval, Dictator denial and already-consented redirects', async () => {
    mocks.approve.mockResolvedValue(redirect(chatgpt))
    mocks.deny.mockResolvedValue(redirect(local, '?error=access_denied&state=state'))
    mocks.details.mockResolvedValue(redirect(local))
    expect(await consentRepository.decide(id, true, chatgpt)).toBe(chatgpt + '?code=fixture&state=state')
    expect(await consentRepository.decide(id, false, local)).toBe(local + '?error=access_denied&state=state')
    expect(await consentRepository.details(id)).toEqual({ redirect: local + '?code=fixture&state=state' })
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
})
