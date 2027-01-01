import { createClient } from '@supabase/supabase-js'
import { SUPABASE_KEY, SUPABASE_URL } from '../sync/config'

function isDictatorCallback(uri: string) {
  const port = /^http:\/\/127\.0\.0\.1:([1-9][0-9]{0,4})\/callback$/.exec(uri)?.[1]
  return port !== undefined && Number(port) <= 65535
}

function safeRedirect(uri: string, expected?: string) {
  const url = new URL(uri)
  const callback = `${url.origin}${url.pathname}`
  if (url.username || url.password || url.hash
    || (url.protocol !== 'https:' && !isDictatorCallback(callback))
    || (expected && isDictatorCallback(expected) && expected !== callback)) {
    throw new Error('Недопустимый адрес возврата. Начните подключение заново.')
  }
  return uri
}

// Uses the same persisted Auth session as the tracker; never exposes tokens to the UI.
function client() {
  if (!SUPABASE_URL || !SUPABASE_KEY) throw new Error('Для подключения требуется сервер TrackMe')
  return createClient(SUPABASE_URL, SUPABASE_KEY, { auth: { detectSessionInUrl: false, autoRefreshToken: false } })
}
export const consentRepository = {
  async details(id: string) {
    const { data, error } = await client().auth.oauth.getAuthorizationDetails(id)
    if (error) throw new Error('Не удалось открыть запрос доступа. Вернитесь в помощник и начните подключение заново.')
    if (!data) throw new Error('Запрос доступа не найден')
    if ('redirect_url' in data) return { redirect: safeRedirect(data.redirect_url) }
    return {
      name: data.client.name,
      email: data.user.email,
      callback: data.redirect_uri,
      native: isDictatorCallback(data.redirect_uri),
    }
  },
  async decide(id: string, approve: boolean, callback: string) {
    const supabase = client()
    const oauth = supabase.auth.oauth
    const { data, error } = approve
      ? await oauth.approveAuthorization(id, { skipBrowserRedirect: true })
      : await oauth.denyAuthorization(id, { skipBrowserRedirect: true })
    if (error || !data) throw new Error('Не удалось сохранить решение. Попробуйте снова.')
    const redirect = safeRedirect(data.redirect_url, callback)
    if (approve && isDictatorCallback(callback)) {
      const { error: admissionError } = await supabase.rpc('connector_admit_dictator', { p_authorization_id: id })
      if (admissionError) throw new Error('Этот аккаунт не может подключить Dictator. Проверьте аккаунт и начните подключение заново.')
    }
    return redirect
  },
}
