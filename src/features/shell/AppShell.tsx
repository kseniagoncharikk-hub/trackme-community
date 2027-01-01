import { useEffect, useState } from 'react'
import { Outlet, useLocation, useSearchParams } from 'react-router'
import { AUTH_ERRORS } from '@/features/auth/errors'
import { AuthScreen } from '@/features/auth/forms'
import { ActiveTimer } from '@/features/focus/ActiveTimer'
import { Bell } from '@/features/notifications/Bell'
import { TaskPanel } from '@/features/tasks/TaskPanel'
import { sound } from '@/lib/sound'
import { useAccountStore } from '@/stores/accountStore'
import { loadAll } from '@/stores/bootstrap'
import { Sidebar } from './Sidebar'

export function AppShell() {
  const [error, setError] = useState<string | null>(null)
  const [params, setParams] = useSearchParams()
  const { pathname } = useLocation()
  // The phone drawer is open for the page it was opened on; navigating closes it.
  const [navOpenOn, setNavOpenOn] = useState<string | null>(null)
  const navOpen = navOpenOn === pathname
  const taskId = params.get('task')
  const setTask = (id: string | null) =>
    setParams((p) => {
      if (id) p.set('task', id)
      else p.delete('task')
      return p
    })

  const gate = useAccountStore((s) => {
    if (!s.configured) return 'open'
    if (!s.loaded) return 'loading'
    // Only an account opens the app. Checked on the device, so it works offline once signed in.
    const signedIn = s.account !== null && s.status !== 'signed-out'
    return !signedIn || s.recovery || s.pendingChoice || s.otherAccount ? 'auth' : 'open'
  })
  const linkError = useAccountStore((s) => (s.account ? s.recoveryError : null))

  useEffect(() => {
    void sound.preload()
    loadAll().catch((e: unknown) => {
      console.error(e)
      setError('Не удалось открыть локальное хранилище, изменения не сохранятся. Проверьте, не запрещено ли браузеру хранить данные сайтов.')
    })
  }, [])

  if (gate === 'loading' && !error) return null
  if (gate === 'auth') return <AuthScreen />

  return (
    <div className="flex h-full">
      {navOpen ? (
        <button
          type="button"
          aria-label="Закрыть меню"
          onClick={() => setNavOpenOn(null)}
          className="fixed inset-0 z-30 bg-ink/20 animate-[fade-in_150ms_ease-out] md:hidden"
        />
      ) : null}
      <Sidebar open={navOpen} onClose={() => setNavOpenOn(null)} />

      <main className="min-w-0 flex-1 overflow-y-auto">
        <div className="sticky top-0 z-20 flex items-center border-b border-rule bg-paper px-2 pt-[env(safe-area-inset-top)] md:hidden">
          <button
            type="button"
            aria-label="Открыть меню"
            aria-expanded={navOpen}
            onClick={() => setNavOpenOn(pathname)}
            className="hover-tint grid size-11 place-items-center rounded-sm"
          >
            <span aria-hidden className="flex w-4 flex-col gap-[4px]">
              <span className="h-px bg-ink" />
              <span className="h-px bg-ink" />
              <span className="h-px bg-ink" />
            </span>
          </button>
          <span className="ml-1 font-semibold tracking-[-0.01em]">TrackMe</span>
          <Bell className="ml-1 h-11" />
          <ActiveTimer className="mr-2 ml-auto h-11" />
        </div>
        {linkError ? (
          <div role="alert" className="border-b border-rule-strong px-4 py-2 font-medium md:px-12">
            {AUTH_ERRORS[linkError]}
          </div>
        ) : null}
        {error ? (
          <div role="alert" className="border-b border-rule-strong px-4 py-2 font-medium md:px-12">
            {error}
          </div>
        ) : null}
        <div className="px-4 pt-6 pb-[calc(48px+env(safe-area-inset-bottom))] md:px-12 md:pt-16 md:pb-12">
          <Outlet />
        </div>
      </main>
      {taskId ? <TaskPanel taskId={taskId} onSelect={setTask} onClose={() => setTask(null)} /> : null}
    </div>
  )
}
