import { CONNECTOR_RESOURCE, CONNECTOR_SUPABASE_URL } from '../src/data/connector/config.js'

export function GET() {
  const url = process.env.SUPABASE_URL ?? CONNECTOR_SUPABASE_URL
  const resource = process.env.TRACKME_MCP_URL ?? CONNECTOR_RESOURCE
  if (!url || !resource) return Response.json({ error: 'Connector is not configured' }, { status: 503, headers: { 'Cache-Control': 'no-store' } })
  return Response.json({ resource, authorization_servers: [`${url}/auth/v1`], bearer_methods_supported: ['header'] }, { headers: { 'Cache-Control': 'no-store' } })
}
