import { useEffect, useRef, useState } from 'react'

interface TurnstileApi {
  render: (container: HTMLElement, options: {
    sitekey: string
    language: string
    theme: 'auto'
    size: 'flexible'
    retry: 'never'
    callback: (token: string) => void
    'error-callback': () => void
    'expired-callback': () => void
    'timeout-callback': () => void
    'unsupported-callback': () => void
  }) => string
  remove: (id: string) => void
}

declare global {
  interface Window {
    turnstile?: TurnstileApi
  }
}

// Share the script between forms, but give each form its own challenge.
let loading: Promise<TurnstileApi> | undefined

function loadTurnstile(): Promise<TurnstileApi> {
  if (window.turnstile) return Promise.resolve(window.turnstile)
  if (loading) return loading

  loading = new Promise<TurnstileApi>((resolve, reject) => {
    const script = document.createElement('script')
    const fail = () => {
      clearTimeout(timer)
      script.remove()
      reject(new Error('Turnstile unavailable'))
    }
    const timer = window.setTimeout(fail, 15000)
    script.src = 'https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit'
    script.async = true
    script.onerror = fail
    script.onload = () => {
      if (!window.turnstile) return fail()
      clearTimeout(timer)
      resolve(window.turnstile)
    }
    document.head.append(script)
  }).catch((error: unknown) => {
    loading = undefined
    throw error
  })
  return loading
}

export function Turnstile({ sitekey, onToken }: { sitekey: string; onToken: (token: string | undefined) => void }) {
  const container = useRef<HTMLDivElement>(null)
  const [attempt, setAttempt] = useState(0)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    const element = container.current
    if (!element) return
    let active = true
    let widget: string | undefined
    const fail = () => {
      if (!active) return
      active = false
      onToken(undefined)
      setError('Не удалось пройти проверку. Проверьте соединение и попробуйте ещё раз.')
    }
    const refresh = () => {
      if (!active) return
      onToken(undefined)
      setAttempt((value) => value + 1)
    }
    void loadTurnstile()
      .then((api) => {
        if (!active) return
        widget = api.render(element, {
          sitekey,
          theme: 'auto',
          size: 'flexible',
          language: 'ru',
          retry: 'never',
          callback: (token) => {
            if (active) onToken(token)
          },
          'error-callback': fail,
          'unsupported-callback': fail,
          'expired-callback': refresh,
          'timeout-callback': fail,
        })
      })
      .catch(fail)

    return () => {
      active = false
      if (widget !== undefined) window.turnstile?.remove(widget)
    }
  }, [attempt, onToken, sitekey])

  return (
    <>
      <div ref={container} className="w-full min-w-0" hidden={!!error} />
      {error ? (
        <div className="text-ui">
          <p role="alert" className="font-medium">{error}</p>
          <button
            type="button"
            className="mt-1 underline decoration-1 underline-offset-2"
            onClick={() => {
              setError(null)
              setAttempt((value) => value + 1)
            }}
          >
            Повторить проверку
          </button>
        </div>
      ) : null}
    </>
  )
}
