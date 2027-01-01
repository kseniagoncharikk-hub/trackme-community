import { handleConnector } from '../src/data/connector/server.js'
import { CONNECTOR_RESOURCE, CONNECTOR_SUPABASE_KEY, CONNECTOR_SUPABASE_URL } from '../src/data/connector/config.js'

export const POST = (req: Request) => handleConnector(req, {
  url: process.env.SUPABASE_URL ?? CONNECTOR_SUPABASE_URL,
  key: process.env.SUPABASE_PUBLISHABLE_KEY ?? CONNECTOR_SUPABASE_KEY,
  owner: process.env.TRACKME_CONNECTOR_OWNER_ID ?? '',
  resource: process.env.TRACKME_MCP_URL ?? CONNECTOR_RESOURCE,
})
export const GET = POST
export const DELETE = POST
export const OPTIONS = POST
