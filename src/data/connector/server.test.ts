import { beforeEach, describe, expect, it, vi } from 'vitest'
import { createInput } from '../../domain/connector'
import { handleConnector } from './server'

const mocks = vi.hoisted(() => ({ claims: vi.fn(), rpc: vi.fn() }))
vi.mock('@supabase/supabase-js', () => ({ createClient: () => ({ auth: { getClaims: mocks.claims }, rpc: mocks.rpc }) }))
const config = { url: 'https://project.supabase.co', key: 'public', owner: 'owner', resource: 'https://trackme.example/api/mcp' }
const input = { requestId: 'request-1', spaceId: 'space', listId: 'list', title: 'Отчёт' }
const call = (method: string, params?: unknown, token = 'valid') => handleConnector(new Request(config.resource, {
  method: 'POST', headers: { 'content-type': 'application/json', ...(token ? { authorization: `Bearer ${token}` } : {}) },
  body: JSON.stringify({ jsonrpc: '2.0', id: 1, method, params }),
}), config)
beforeEach(() => {
  vi.clearAllMocks()
  mocks.claims.mockResolvedValue({ data: { claims: { sub: 'owner', iss: `${config.url}/auth/v1`, aud: config.resource, role: 'trackme_connector', client_id: 'client' } }, error: null })
  mocks.rpc.mockResolvedValue({ data: { id: 'task', title: 'Отчёт' }, error: null })
})
describe('personal MCP boundary', () => {
  it('advertises authentication without invoking data operations', async () => {
    const response = await call('tools/list', undefined, '')
    expect(response.status).toBe(401)
    expect(response.headers.get('www-authenticate')).toContain('/.well-known/oauth-protected-resource/api/mcp')
    expect(mocks.claims).not.toHaveBeenCalled()
  })
  it('does not accept a regular app token or a token for another resource', async () => {
    mocks.claims.mockResolvedValue({ data: { claims: { sub: 'owner', iss: `${config.url}/auth/v1`, aud: 'authenticated', role: 'authenticated' } } })
    expect((await call('tools/list')).status).toBe(401)
  })
  it('rejects authentication failures without crashing the endpoint', async () => {
    mocks.claims.mockRejectedValue(new Error('Invalid JWT'))
    expect((await call('tools/list')).status).toBe(401)
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
  it('uses the SQL allowlist when no extra owner restriction is configured', async () => {
    const response = await handleConnector(new Request(config.resource, {
      method: 'POST', headers: { authorization: 'Bearer valid', 'content-type': 'application/json' },
      body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }),
    }), { ...config, owner: '' })
    expect(response.status).toBe(200)
    const body = await response.json()
    expect(body.result.tools[0].securitySchemes).toEqual([{ type: 'oauth2', scopes: [] }])
  })
  it('does not expose deletion or updates', async () => {
    const body = await (await call('tools/list')).json()
    expect(body.result.tools.map((t: { name: string }) => t.name)).toEqual(['list_lists', 'search_tasks', 'create_task'])
    expect((await (await call('tools/call', { name: 'delete_task' })).json()).error.code).toBe(-32602)
    expect(mocks.rpc).not.toHaveBeenCalled()
  })
  it('passes the same normalized request key on retries', async () => {
    for (let i = 0; i < 2; i++) await call('tools/call', { name: 'create_task', arguments: input })
    expect(mocks.rpc.mock.calls[0]).toEqual(mocks.rpc.mock.calls[1])
    expect(mocks.rpc).toHaveBeenCalledWith('connector_create_task', { p_input: createInput(input) })
  })
  it('reports RPC failure as a tool error, not success', async () => {
    mocks.rpc.mockResolvedValue({ data: null, error: { message: 'denied' } })
    expect((await (await call('tools/call', { name: 'create_task', arguments: input })).json()).result.isError).toBe(true)
  })
  it('rejects ownership injection and invalid calendar values', () => {
    expect(() => createInput({ ...input, createdBy: 'someone' })).toThrow()
    expect(() => createInput({ ...input, dueDate: '2026-02-30' })).toThrow()
    expect(() => createInput({ ...input, dueTime: '12:00' })).toThrow()
    expect(() => createInput({ ...input, priority: '3' })).toThrow()
    expect(() => createInput({ ...input, title: '  ' })).toThrow()
  })
})
