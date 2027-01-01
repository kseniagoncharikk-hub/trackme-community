/** Community Edition is local-only unless a separate Supabase project is explicitly configured. */
const offline = import.meta.env.MODE === 'offline' || import.meta.env.MODE === 'fake'
const test = import.meta.env.MODE === 'test'
export const SUPABASE_URL = offline ? '' : test ? 'https://project.example' : (import.meta.env.VITE_SUPABASE_URL ?? '').trim().replace(/\/$/, '')
export const SUPABASE_KEY = offline ? '' : test ? 'sb_publishable_TEST_ONLY' : (import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY ?? '').trim()
