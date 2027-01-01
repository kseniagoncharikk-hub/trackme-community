import { useState } from 'react'
import { formatClock } from '@/lib/formatDate'
import { useAccountStore, type SyncStatus } from '@/stores/accountStore'
import { Button } from '@/ui/Button'
import { ConfirmDialog } from '@/ui/ConfirmDialog'
import { ProfileRows } from './ProfileRows'
import { Row, Section } from './rows'

/** Signing in happens on the screen in front of the app; here only the account in use. */
export function AccountSection() {
  const account = useAccountStore((s) => s.account)
  if (!account) return null
  return (
    <Section title="Аккаунт">
      <SignedIn email={account.email} />
    </Section>
  )
}

function statusText(status: SyncStatus, lastSyncedAt: Date | null): string {
  switch (status) {
    case 'syncing':
      return 'Синхронизация…'
    case 'offline':
      return 'Нет сети. Изменения сохраняются здесь и уйдут, когда сеть появится.'
    case 'error':
      return 'Не удалось синхронизироваться. Попробуем ещё раз через минуту.'
    case 'signed-out':
      return 'Нужно войти заново.'
    case 'idle':
      return lastSyncedAt ? `Всё сохранено в облаке, ${formatClock(lastSyncedAt)}` : 'Ещё не синхронизировалось.'
  }
}

function SignedIn({ email }: { email: string }) {
  const status = useAccountStore((s) => s.status)
  const lastSyncedAt = useAccountStore((s) => s.lastSyncedAt)
  const syncNow = useAccountStore((s) => s.syncNow)
  const pendingChanges = useAccountStore((s) => s.pendingChanges)
  const signOut = useAccountStore((s) => s.signOut)
  const [leaving, setLeaving] = useState<{ pending: number } | null>(null)

  return (
    <>
      <Row label="Вы вошли" hint="Задачи синхронизируются между всеми устройствами с этим аккаунтом.">
        <span className="mono text-mono">{email}</span>
      </Row>
      <ProfileRows />
      <Row label="Синхронизация">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
          <span role="status" className={status === 'error' ? 'font-medium' : 'text-ink-2'}>
            {statusText(status, lastSyncedAt)}
          </span>
          <Button disabled={status === 'syncing'} onClick={() => void syncNow()}>
            Синхронизировать
          </Button>
        </div>
      </Row>
      <Row label="Выход" hint="Задачи останутся в аккаунте, а с этого устройства сотрутся. Настройки устройства останутся.">
        <Button onClick={async () => setLeaving({ pending: await pendingChanges() })}>Выйти</Button>
      </Row>
      <ConfirmDialog
        open={leaving !== null}
        title="Выйти из аккаунта?"
        description={
          leaving?.pending
            ? `Ещё не отправлено изменений: ${leaving.pending}. Попробуем отправить их перед выходом, но без сети они пропадут.`
            : 'Задачи останутся в аккаунте, с этого устройства они сотрутся.'
        }
        confirmLabel="Выйти"
        onOpenChange={(open) => !open && setLeaving(null)}
        onConfirm={() => void signOut()}
      />
    </>
  )
}
