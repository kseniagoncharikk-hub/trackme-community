import { createBrowserRouter, Navigate } from 'react-router'
import { CalendarPage } from '@/features/calendar/CalendarPage'
import { FeedbackPage } from '@/features/feedback/FeedbackPage'
import { ListPage } from '@/features/lists/ListPage'
import { SmartListPage } from '@/features/lists/SmartListPage'
import { TagPage } from '@/features/lists/TagPage'
import { SettingsPage } from '@/features/settings/SettingsPage'
import { InvitePage } from '@/features/sharing/InvitePage'
import { AppShell } from '@/features/shell/AppShell'
import { ConnectorConsent } from '@/features/auth/ConnectorConsent'

export const router = createBrowserRouter([
  {
    element: <AppShell />,
    children: [
      { path: 'oauth/consent', element: <ConnectorConsent /> },
      { index: true, element: <Navigate to="/smart/inbox" replace /> },
      { path: 'smart/:smartId', element: <SmartListPage /> },
      { path: 'calendar', element: <CalendarPage /> },
      { path: 'list/:listId', element: <ListPage /> },
      { path: 'tag/:tagId', element: <TagPage /> },
      { path: 'settings', element: <SettingsPage /> },
      { path: 'feedback', element: <FeedbackPage /> },
      { path: 'invite/:token', element: <InvitePage /> },
      { path: '*', element: <Navigate to="/smart/inbox" replace /> },
    ],
  },
])
