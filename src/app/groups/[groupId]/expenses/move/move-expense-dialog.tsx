'use client'
import {
  getArchivedGroups,
  getRecentGroups,
} from '@/app/groups/recent-groups-helpers'
import { Button } from '@/components/ui/button'
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog'
import { useGroups } from '@/contexts'
import { useOnline } from '@/lib/hooks'
import { ChevronRight } from 'lucide-react'
import { useTranslations } from 'next-intl'
import { useRouter } from 'next/navigation'

/** Where a move starts the form: the other group's create screen, filled in from this expense. */
export function moveHref(
  toGroupId: string,
  fromGroupId: string,
  expenseId: string,
) {
  const query = new URLSearchParams({
    moveFrom: fromGroupId,
    expense: expenseId,
  })
  return `/groups/${toGroupId}/expenses/create?${query}`
}

/**
 * Which group an expense moves to: the other groups on this device, as the group list has them,
 * archived ones last. Picking one opens the expense there to check before it moves.
 */
export function MoveExpenseDialog({
  open,
  onOpenChange,
  groupId,
  expenseId,
  title,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  groupId: string
  expenseId: string
  title: string
}) {
  const t = useTranslations('MoveExpense')
  const router = useRouter()
  const online = useOnline()
  const groups = useGroups()
  // The app's list, and this device's own while that is still loading — right after a page loads
  // it waits on the account, and an empty list then read as "no other group".
  const recentGroups =
    groups.recentGroups.length > 0 || !open
      ? groups.recentGroups
      : getRecentGroups()
  const archivedGroupIds =
    groups.recentGroups.length > 0 || !open
      ? groups.archivedGroupIds
      : new Set(getArchivedGroups())
  const others = recentGroups.filter((group) => group.id !== groupId)
  const ordered = [
    ...others.filter((group) => !archivedGroupIds.has(group.id)),
    ...others.filter((group) => archivedGroupIds.has(group.id)),
  ]

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-md" data-testid="move-expense-dialog">
        <DialogHeader>
          <DialogTitle>{t('title')}</DialogTitle>
          <DialogDescription>{t('description', { title })}</DialogDescription>
        </DialogHeader>
        {!online ? (
          <p className="text-sm text-muted-foreground">{t('offline')}</p>
        ) : ordered.length === 0 ? (
          <p className="text-sm text-muted-foreground">{t('noGroups')}</p>
        ) : (
          <ul className="-mx-2 flex max-h-[50vh] flex-col overflow-y-auto">
            {ordered.map((group) => (
              <li key={group.id}>
                <Button
                  variant="ghost"
                  className="h-12 w-full justify-between text-base font-normal"
                  onClick={() => {
                    onOpenChange(false)
                    router.push(moveHref(group.id, groupId, expenseId))
                  }}
                >
                  <span className="truncate">{group.name}</span>
                  <span className="flex items-center gap-2 text-xs text-muted-foreground">
                    {archivedGroupIds.has(group.id) && t('archived')}
                    <ChevronRight className="h-4 w-4" aria-hidden />
                  </span>
                </Button>
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  )
}
