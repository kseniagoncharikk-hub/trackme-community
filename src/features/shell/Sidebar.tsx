import { useState } from 'react'
import { todayKey } from '@/domain/date'
import { ActiveTimer } from '@/features/focus/ActiveTimer'
import { FeedbackDialog } from '@/features/feedback/FeedbackDialog'
import { Bell } from '@/features/notifications/Bell'
import { countActive, DEFAULT_FILTER, type ViewScope } from '@/domain/smartLists'
import { useFeedbackStore } from '@/stores/feedbackStore'
import { useListsStore } from '@/stores/listsStore'
import { useViewer } from '@/stores/sharingStore'
import { useTasksStore } from '@/stores/tasksStore'
import { SidebarButton, SidebarItem } from '@/ui/SidebarItem'
import { Brand } from '@/ui/Brand'
import { ListsTree } from './ListsTree'
import { SharedSection } from './SharedSection'
import { TagsSection } from './TagsSection'

const TODAY: ViewScope = { kind: 'tasks', filter: DEFAULT_FILTER }
const INBOX: ViewScope = { kind: 'inbox' }

interface SidebarProps {
  /** Phone drawer state; ignored from md up, where the sidebar is always shown. */
  open: boolean
  onClose: () => void
}

export function Sidebar({ open, onClose }: SidebarProps) {
  const tasks = useTasksStore((s) => s.tasks)
  const inboxListId = useListsStore((s) => s.inboxId) ?? undefined
  const viewer = useViewer()
  const feedback = useFeedbackStore()
  const [feedbackOpen, setFeedbackOpen] = useState(false)
  const ctx = { today: todayKey(), inboxListId, viewer }

  return (
    <aside
      onKeyDown={(e) => e.key === 'Escape' && onClose()}
      className={`fixed inset-y-0 left-0 z-40 flex w-[280px] shrink-0 flex-col bg-side px-3 pt-[calc(16px+env(safe-area-inset-top))] pb-[calc(12px+env(safe-area-inset-bottom))] transition-[transform,visibility] duration-150 ease-out md:visible md:static md:z-auto md:w-[232px] md:translate-x-0 md:pt-4 md:pb-3 ${
        open ? 'visible translate-x-0' : 'invisible -translate-x-full'
      }`}
    >
      <div className="flex items-center justify-between pr-1 pb-6 pl-5">
        <span className="flex items-center gap-1">
          <Brand className="text-[15px] leading-5" />
          {/* On a phone the bell sits in the top bar, which stays visible. */}
          <Bell className="h-6 max-md:hidden" />
        </span>
        <ActiveTimer className="h-6 max-md:hidden" />
      </div>

      <nav aria-label="Списки задач" className="flex flex-1 flex-col overflow-y-auto">
        {/* The rest of the old smart lists are filters of «Сегодня» now. */}
        <SidebarItem to="/smart/today" label="Сегодня" count={countActive(tasks, TODAY, ctx)} marked />
        <SidebarItem to="/smart/inbox" label="Входящие" count={countActive(tasks, INBOX, ctx)} />
        <SidebarItem to="/calendar" label="Календарь" />
        <ListsTree />
        <SharedSection />
        <TagsSection />
      </nav>

      <div className="mt-3 border-t border-rule pt-3">
        {feedback.owner ? <SidebarItem to="/feedback" label="Обращения" count={feedback.newCount} /> : null}
        {feedback.available ? (
          <SidebarButton
            label="Обратная связь"
            onClick={() => {
              setFeedbackOpen(true)
              onClose()
            }}
          />
        ) : null}
        <SidebarItem to="/settings" label="Настройки" />
      </div>
      {feedback.available ? <FeedbackDialog open={feedbackOpen} onClose={() => setFeedbackOpen(false)} /> : null}
    </aside>
  )
}
