import { create } from 'zustand'
import { consentRepository } from '@/data/connector/consent'

interface ConsentState {
  id: string; name: string; email: string; callback: string; native: boolean
  redirect: string; error: string; busy: boolean
  load(id: string): Promise<void>
  decide(approve: boolean): Promise<void>
}
export const useConnectorStore = create<ConsentState>((set, get) => ({
  id: '', name: '', email: '', callback: '', native: false, redirect: '', error: '', busy: false,
  async load(id) {
    set({ id, name: '', email: '', callback: '', native: false, redirect: '', error: '', busy: true })
    try {
      if (!id) throw new Error('Нет запроса на подключение. Начните подключение из помощника.')
      const data = await consentRepository.details(id)
      if (get().id !== id) return
      set(data)
    } catch (e) { if (get().id === id) set({ error: e instanceof Error ? e.message : 'Ошибка подключения' }) }
    finally { if (get().id === id) set({ busy: false }) }
  },
  async decide(approve) {
    const { id, busy, callback } = get()
    if (busy || !id || !callback) return
    set({ busy: true, error: '' })
    try {
      const redirect = await consentRepository.decide(id, approve, callback)
      if (get().id === id) set({ redirect })
    } catch (e) { if (get().id === id) set({ error: e instanceof Error ? e.message : 'Ошибка подключения' }) }
    finally { if (get().id === id) set({ busy: false }) }
  },
}))
