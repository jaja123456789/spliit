'use client'
import { useToast } from '@/components/ui/use-toast'
import { readActiveUser } from '@/lib/active-user'
import { RuntimeFeatureFlags } from '@/lib/featureFlags'
import { isRetryableError } from '@/lib/network-error'
import { enqueueExpense } from '@/lib/outbox'
import { randomId } from '@/lib/utils'
import { trpc } from '@/trpc/client'
import { useTranslations } from 'next-intl'
import Link from 'next/link'
import { useRouter, useSearchParams } from 'next/navigation'
import { useMemo, useState } from 'react'
import { ExpenseForm } from './expense-form'
import { movedExpenseValues } from './move/moved-expense-values'

export function CreateExpenseForm({
  groupId,
  runtimeFeatureFlags,
}: {
  groupId: string
  expenseId?: string
  runtimeFeatureFlags: RuntimeFeatureFlags
}) {
  const { data: groupData } = trpc.groups.get.useQuery({ groupId })
  const group = groupData?.group

  const { data: categoriesData } = trpc.categories.list.useQuery()
  const categories = categoriesData?.categories

  const searchParams = useSearchParams()
  // "Duplicate" on an expense opens this form as a copy of it.
  const duplicateOf = searchParams.get('duplicate')
  const { data: templateData, isError: templateMissing } =
    trpc.groups.expenses.get.useQuery(
      { groupId, expenseId: duplicateOf ?? '' },
      { enabled: !!duplicateOf, retry: false },
    )
  const template = duplicateOf ? templateData?.expense : undefined
  // Asked alongside the group, not by the shortcuts once the form is up: arriving half a second
  // later, they pushed the title field down under a finger already reaching for it.
  // "Move to another group" opens this form in the group it goes to, filled in from the expense in
  // the group it leaves.
  const moveFrom = searchParams.get('moveFrom')
  const moveExpenseId = searchParams.get('expense')
  const isMove = !!moveFrom && !!moveExpenseId && moveFrom !== groupId
  const { data: fromGroupData } = trpc.groups.get.useQuery(
    { groupId: moveFrom ?? '' },
    { enabled: isMove },
  )
  const { data: movingData, isError: movingMissing } =
    trpc.groups.expenses.get.useQuery(
      { groupId: moveFrom ?? '', expenseId: moveExpenseId ?? '' },
      { enabled: isMove, retry: false },
    )
  const fromGroup = fromGroupData?.group
  const moving = movingData?.expense
  const moved = useMemo(() => {
    if (!isMove || !group || !fromGroup || !moving) return undefined
    // You, if you have said who you are here (and are still in the group); else the first person.
    const you = readActiveUser(group.id)
    const defaultPayer =
      group.participants.find(({ id }) => id === you)?.id ??
      group.participants[0]?.id ??
      ''
    return {
      ...movedExpenseValues(moving, fromGroup, group, defaultPayer),
      fromGroupName: fromGroup.name,
    }
  }, [isMove, group, fromGroup, moving])
  const { mutateAsync: moveExpenseMutateAsync } =
    trpc.groups.expenses.move.useMutation()
  const tMove = useTranslations('MoveExpense')

  const { isPending: shortcutsPending } =
    trpc.groups.expenses.shortcuts.useQuery(
      { groupId },
      { enabled: !duplicateOf && !isMove },
    )

  const { mutateAsync: createExpenseMutateAsync } =
    trpc.groups.expenses.create.useMutation()

  const utils = trpc.useUtils()
  // Drawn once per form and never changed: state rather than a ref, so render may read it.
  const [newExpenseId] = useState(randomId)
  const router = useRouter()
  const { toast } = useToast()
  const tOffline = useTranslations('Offline')

  if (!group || !categories || (!duplicateOf && !isMove && shortcutsPending))
    return null
  // The form reads its starting values once, so it waits for the expense it copies. One that has
  // gone since — deleted on another phone — leaves an ordinary blank form.
  if (duplicateOf && !template && !templateMissing) return null

  if (isMove) {
    // Moved already, or deleted, on another phone: say so rather than open a blank form, which
    // would read as the move having lost it.
    if (movingMissing)
      return (
        <div className="mx-auto max-w-md px-4 py-16 text-center text-sm text-muted-foreground">
          <p>{tMove('gone')}</p>
          <Link
            href={`/groups/${moveFrom}/expenses`}
            className="mt-4 inline-block text-foreground underline"
          >
            {fromGroup?.name ?? tMove('back')}
          </Link>
        </div>
      )
    if (!moved) return null
    return (
      <ExpenseForm
        key={`move-${moveExpenseId}`}
        group={group}
        categories={categories}
        moved={moved}
        onSubmit={async (expenseFormValues, participantId) => {
          // One request that has to get through: no outbox, and the form says why when it fails.
          await moveExpenseMutateAsync({
            groupId,
            fromGroupId: moveFrom!,
            expenseId: moveExpenseId!,
            newExpenseId: newExpenseId,
            expenseFormValues,
            participantId,
            fromParticipantId: readActiveUser(moveFrom!) ?? undefined,
          })
          utils.groups.invalidate()
          toast({ title: tMove('moved', { group: group.name }) })
          router.push(`/groups/${group.id}/expenses`)
        }}
        runtimeFeatureFlags={runtimeFeatureFlags}
        newExpenseId={newExpenseId}
      />
    )
  }

  return (
    <ExpenseForm
      // A different starting point is a different form, not a change to this one.
      key={template?.id ?? 'new'}
      group={group}
      categories={categories}
      template={template}
      onSubmit={async (expenseFormValues, participantId, options) => {
        // One id for this form, not one per press: a second tap on Create while the first is
        // still redirecting sends the same expense again, which the server answers with the one it
        // already made. A fresh id each time made two. It is also how the outbox sends it again
        // without making two.
        const expenseId = newExpenseId
        const queue = () => {
          enqueueExpense({
            id: expenseId,
            groupId,
            values: expenseFormValues,
            participantId,
            guessCategory: options?.guessCategory,
          })
          toast({
            title: tOffline('queued'),
            description: tOffline('queuedDescription'),
          })
        }
        if (!navigator.onLine) {
          queue()
        } else {
          try {
            await createExpenseMutateAsync({
              groupId,
              expenseFormValues,
              participantId,
              expenseId,
              guessCategory: options?.guessCategory,
            })
          } catch (error) {
            // A refusal is the form's to show. A request that never arrived, or that a struggling
            // server could not answer, waits its turn: it carries its id, so it is created once.
            if (!isRetryableError(error)) throw error
            queue()
          }
        }
        // Everything about the group, not just the list: the totals above it, Stats, Balances and
        // Activity are their own queries and were left showing the group without this expense.
        utils.groups.invalidate()
        // The list itself, not the group's address: that redirects, and a redirect is not saved
        // for offline use.
        router.push(`/groups/${group.id}/expenses`)
      }}
      runtimeFeatureFlags={runtimeFeatureFlags}
      newExpenseId={newExpenseId}
    />
  )
}
