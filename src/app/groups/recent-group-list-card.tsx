'use client'

import { GroupMark } from '@/components/group-mark'
import { useNavigate } from '@/components/offline-navigation'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { Skeleton } from '@/components/ui/skeleton'
import { useToast } from '@/components/ui/use-toast'
import { useGroupActions, useGroups, type RecentGroup } from '@/contexts'
import { Currency } from '@/lib/currency'
import { FROM_SHARE_PARAM, readPendingShareImage } from '@/lib/share-target'
import { cn, formatCurrency } from '@/lib/utils'
import { AppRouterOutput } from '@/trpc/routers/_app'
import { StarFilledIcon } from '@radix-ui/react-icons'
import {
  Cloud,
  CloudOff,
  History,
  Loader2,
  MoreHorizontal,
  Star,
  Users,
} from 'lucide-react'
import { useSession } from 'next-auth/react'
import { useLocale, useTranslations } from 'next-intl'
import Link from 'next/link'
import { useState } from 'react'

export function RecentGroupListCard({
  group,
  groupDetail,
  balance,
  currency,
  detailsUnavailable = false,
}: {
  group: RecentGroup
  groupDetail?: AppRouterOutput['groups']['list']['groups'][number]
  balance?: number
  currency?: Currency
  /** No details are coming (offline, nothing saved): leave the line out rather than a skeleton. */
  detailsUnavailable?: boolean
}) {
  const navigate = useNavigate()
  const locale = useLocale()
  const toast = useToast()
  const t = useTranslations('Groups')
  const groupFormT = useTranslations('GroupForm.Settings')
  const { data: session } = useSession()
  const [showUnsyncDialog, setShowUnsyncDialog] = useState(false)
  const [isSyncLoading, setIsSyncLoading] = useState(false)

  const { isSynced, isStarred, isArchived } = useGroups()
  const {
    starGroup,
    unstarGroup,
    archiveGroup,
    unarchiveGroup,
    deleteRecentGroup,
    syncGroup,
    unsyncGroup,
  } = useGroupActions()

  const groupIsSynced = isSynced(group.id)
  const groupIsStarred = isStarred(group.id)
  const groupIsArchived = isArchived(group.id)
  const canSync = !!session

  // A receipt shared from the OS lands on the group list, because the OS cannot know which group
  // it belongs to. Opening a group is the answer to that question, so carry the flag through.
  // Straight to the expenses, not the group's own address: that one is a redirect on the server,
  // and with no network the redirect is not there to follow.
  const openGroup = () => {
    const href = readPendingShareImage()
      ? `/groups/${group.id}/expenses?${FROM_SHARE_PARAM}=true`
      : `/groups/${group.id}/expenses`
    navigate(href)
  }

  const handleRemoveRecent = (event: React.MouseEvent) => {
    event.stopPropagation()

    if (groupIsSynced) {
      setShowUnsyncDialog(true)
    } else {
      deleteRecentGroup(group.id)
      toast.toast({
        title: t('RecentRemovedToast.title'),
        description: t('RecentRemovedToast.description'),
      })
    }
  }

  const handleUnsyncAndRemove = async () => {
    await unsyncGroup(group.id)
    deleteRecentGroup(group.id)

    setShowUnsyncDialog(false)
    toast.toast({
      title: t('Card.toast.unsyncRemoved.title'),
      description: t('Card.toast.unsyncRemoved.description'),
    })
  }

  const handleToggleSync = async (event: React.MouseEvent) => {
    event.stopPropagation()
    setIsSyncLoading(true)
    try {
      if (groupIsSynced) {
        await unsyncGroup(group.id)
      } else {
        await syncGroup(group.id)
      }
    } finally {
      setIsSyncLoading(false)
    }
  }

  return (
    <li key={group.id}>
      <Button
        variant="secondary"
        className="h-fit w-full py-3 rounded-lg border bg-card shadow-sm"
        asChild
      >
        <div
          className="text-base cursor-pointer"
          onClick={openGroup}
          role="button"
          tabIndex={0}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              openGroup()
            }
          }}
        >
          <div className="w-full flex flex-col gap-1">
            <div className="text-base flex gap-2 justify-between">
              <Link
                href={`/groups/${group.id}/expenses`}
                onClick={(event) => {
                  event.preventDefault()
                  openGroup()
                }}
                className="flex-1 overflow-hidden text-ellipsis flex items-center gap-3"
              >
                <GroupMark
                  group={{
                    id: group.id,
                    name: groupDetail?.name ?? group.name,
                    icon: groupDetail?.icon,
                  }}
                  size={36}
                />
                {/* The server's name once it has answered: this device's copy is whatever the
                    group was called when it was last opened here, so a rename by anyone else
                    did not show until then. */}
                <span className="truncate">
                  {groupDetail?.name ?? group.name}
                </span>
              </Link>
              <span className="flex-shrink-0 flex items-center">
                {/* Sync toggle button - only show when logged in */}
                {canSync && (
                  <Button
                    size="icon"
                    variant="ghost"
                    className="-my-3 -ml-3 -mr-1.5"
                    onClick={handleToggleSync}
                    disabled={isSyncLoading}
                    title={t(
                      groupIsSynced
                        ? 'Card.actions.unsyncTooltip'
                        : 'Card.actions.syncTooltip',
                    )}
                  >
                    {isSyncLoading ? (
                      <Loader2 className="w-4 h-4 animate-spin" />
                    ) : groupIsSynced ? (
                      <Cloud className="w-4 h-4 text-subtle-foreground" />
                    ) : (
                      <CloudOff className="w-4 h-4 text-muted-foreground" />
                    )}
                  </Button>
                )}
                <Button
                  size="icon"
                  variant="ghost"
                  className="-my-3 -ml-3 -mr-1.5"
                  title={
                    groupIsStarred
                      ? t('Card.actions.unfavoriteTooltip')
                      : t('Card.actions.favoriteTooltip')
                  }
                  onClick={async (event) => {
                    event.stopPropagation()
                    if (groupIsStarred) {
                      await unstarGroup(group.id)
                    } else {
                      await starGroup(group.id)
                    }
                  }}
                >
                  {groupIsStarred ? (
                    <StarFilledIcon className="w-4 h-4 text-star" />
                  ) : (
                    <Star className="w-4 h-4 text-muted-foreground" />
                  )}
                </Button>
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <Button
                      size="icon"
                      variant="ghost"
                      className="-my-3 -mr-3 -ml-1.5"
                      aria-label={t('Card.actions.more', { name: group.name })}
                    >
                      <MoreHorizontal className="w-4 h-4" />
                    </Button>
                  </DropdownMenuTrigger>
                  <DropdownMenuContent align="end">
                    <DropdownMenuItem
                      className="text-destructive"
                      onClick={handleRemoveRecent}
                    >
                      {t('removeRecent')}
                    </DropdownMenuItem>
                    <DropdownMenuItem
                      onClick={async (event) => {
                        event.stopPropagation()
                        if (groupIsArchived) {
                          await unarchiveGroup(group.id)
                        } else {
                          await archiveGroup(group.id)
                        }
                      }}
                    >
                      {t(groupIsArchived ? 'unarchive' : 'archive')}
                    </DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              </span>
            </div>
            <div className="text-muted-foreground font-normal text-xs">
              {groupDetail ? (
                <div className="w-full flex items-center justify-between">
                  <div className="flex items-center">
                    <Users className="w-3 h-3 inline mr-1" />
                    <span>{groupDetail._count.participants}</span>
                  </div>
                  {balance !== undefined && currency && (
                    <span
                      className={cn(
                        'font-semibold tabular-nums',
                        Math.abs(balance) < 1
                          ? 'text-muted-foreground'
                          : balance > 0
                          ? 'text-credit'
                          : 'text-debt',
                      )}
                    >
                      {Math.abs(balance) < 1
                        ? t('Card.settled')
                        : // Interpolated into a translated sentence, so it stays a string and
                          // stays in the body face. See the note in recent-group-list.tsx.
                          t(balance > 0 ? 'Card.owedToYou' : 'Card.youOwe', {
                            amount: formatCurrency(
                              currency,
                              Math.abs(balance),
                              locale,
                            ),
                          })}
                    </span>
                  )}
                  {/* When something last happened in the group, not when it was created: for a
                      household that date was the same for years. `updatedAt` is the newest
                      activity line, or the creation time while there is none. */}
                  <div
                    className="flex items-center"
                    title={t('Card.lastActivity', {
                      date: new Date(groupDetail.updatedAt).toLocaleDateString(
                        locale,
                        { dateStyle: 'medium' },
                      ),
                    })}
                  >
                    <History className="w-3 h-3 inline mx-1" />
                    <span>
                      {formatLastActivity(
                        new Date(groupDetail.updatedAt),
                        locale,
                      )}
                    </span>
                  </div>
                </div>
              ) : detailsUnavailable ? null : (
                <div className="flex justify-between">
                  <Skeleton className="h-4 w-6 rounded-full" />
                  <Skeleton className="h-4 w-24 rounded-full" />
                </div>
              )}
            </div>
          </div>
        </div>
      </Button>

      {/* Confirmation dialog for removing synced group */}
      <AlertDialog open={showUnsyncDialog} onOpenChange={setShowUnsyncDialog}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>{t('Card.unsyncDialog.title')}</AlertDialogTitle>
            <AlertDialogDescription>
              {t('Card.unsyncDialog.description')}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>{groupFormT('cancel')}</AlertDialogCancel>
            <AlertDialogAction onClick={handleUnsyncAndRemove}>
              {t('Card.unsyncDialog.actions.removeAndUnsync')}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  )
}

/**
 * "today", "yesterday", "3 days ago", "last month" — in the reader's language, from Intl, so no
 * new strings. Past a year the date itself says more than "2 years ago".
 */
function formatLastActivity(date: Date, locale: string) {
  const startOfDay = (d: Date) =>
    new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime()
  const days = Math.round(
    (startOfDay(new Date()) - startOfDay(date)) / 86_400_000,
  )
  const rtf = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' })
  if (days < 7) return rtf.format(-Math.max(days, 0), 'day')
  if (days < 30) return rtf.format(-Math.round(days / 7), 'week')
  if (days < 365) return rtf.format(-Math.round(days / 30), 'month')
  return date.toLocaleDateString(locale, { dateStyle: 'medium' })
}
