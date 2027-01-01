import { useEffect } from 'react'
import { useSearchParams } from 'react-router'
import { useConnectorStore } from '@/stores/connectorStore'

export function ConnectorConsent() {
  const [params] = useSearchParams()
  const id = params.get('authorization_id') ?? ''
  const { name, email, callback, native, redirect, error, busy, load, decide } = useConnectorStore()
  useEffect(() => { void load(id) }, [id, load])
  return <section className="max-w-[440px]">
    <h1 className="border-b border-rule-strong pb-6 text-display">Подключение</h1>
    <p className="mt-6 text-body">{name ? `Разрешить «${name}» доступ к TrackMe?` : 'Подключение помощника к TrackMe'}</p>
    <p className="mt-4 text-ink-2">Помощник сможет читать ваши синхронизированные списки и задачи, включая доступные вам общие списки, и создавать задачи там, где у вас есть право редактирования. Изменение и удаление существующих задач недоступны.</p>
    {native && !redirect && <div className="mt-4 break-words text-ink-2">
      <p>Аккаунт TrackMe: {email}</p>
      <p>Адрес возврата: {callback}</p>
      <p className="mt-2">Разрешайте доступ, только если сами только что запустили подключение в Dictator на этом Mac. Имя локального клиента задаёт само приложение.</p>
    </div>}
    {error && <p role="alert" className="mt-4">{error}</p>}
    {busy && <p role="status" className="mt-4 text-ink-2">Загрузка…</p>}
    {redirect ? <a className="mt-6 inline-block underline" href={redirect}>Вернуться в помощник</a> : name && <div className="mt-6 flex gap-4">
      <button disabled={busy} className="bg-ink px-4 py-2 text-paper disabled:opacity-50" onClick={() => void decide(true)}>Разрешить доступ</button>
      <button disabled={busy} className="px-4 py-2 underline disabled:opacity-50" onClick={() => void decide(false)}>Отказать</button>
    </div>}
  </section>
}
