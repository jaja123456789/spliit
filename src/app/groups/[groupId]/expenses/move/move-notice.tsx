'use client'
import { useOnline } from '@/lib/hooks'
import { ArrowRightLeft } from 'lucide-react'
import { useFormatter, useTranslations } from 'next-intl'
import { MovedExpense } from './moved-expense-values'

/**
 * Above a moved expense's form: where it comes from, and everything the move changed on the way —
 * people left out or added, a payer standing in, a split made even, a currency converted. Money
 * moves between people when someone is left out or added, so none of it is left to be noticed.
 */
export function MoveNotice({
  moved,
  groupName,
  date,
  rate,
}: {
  moved: MovedExpense
  /** The group it is moving to. */
  groupName: string
  /** The expense's date, whose rate converts it. */
  date: Date
  /** That rate, once known. */
  rate?: number
}) {
  const t = useTranslations('MoveExpense')
  const format = useFormatter()
  const online = useOnline()
  const { summary, fromGroupName, values } = moved
  const list = (names: string[]) => format.list(names, { type: 'conjunction' })

  const lines = [
    summary.blocked && t('blocked', { group: groupName }),
    summary.leftOut.length > 0 &&
      t('leftOut', { group: groupName, names: list(summary.leftOut) }),
    summary.added.length > 0 &&
      t('added', {
        group: groupName,
        from: fromGroupName,
        names: list(summary.added),
      }),
    summary.payerFallback &&
      t('payerFallback', { group: groupName, name: summary.payerFallback }),
    summary.splitReset && t('splitReset'),
    summary.conversion &&
      (summary.conversion.rateKept
        ? t('conversionKept', {
            from: summary.conversion.from,
            to: summary.conversion.to,
          })
        : t('conversion', {
            from: summary.conversion.from,
            to: summary.conversion.to,
            date: format.dateTime(date, { dateStyle: 'medium' }),
          })) +
        (rate
          ? ` ${t('conversionRate', {
              from: summary.conversion.from,
              to: summary.conversion.to,
              rate: format.number(rate, { maximumSignificantDigits: 6 }),
            })}`
          : ''),
    summary.recurring && t('recurring', { group: groupName }),
    !online && t('offline'),
  ].filter((line): line is string => !!line)

  return (
    <div
      className="mb-4 rounded-lg border bg-card p-4 text-sm"
      data-testid="move-notice"
    >
      <div className="flex items-start gap-3">
        <ArrowRightLeft
          className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground"
          aria-hidden
        />
        <div className="space-y-2">
          <p className="font-medium">
            {t('noticeTitle', { title: values.title, group: fromGroupName })}
          </p>
          {lines.length > 0 && (
            <ul className="list-disc space-y-1 pl-4 text-muted-foreground">
              {lines.map((line) => (
                <li key={line}>{line}</li>
              ))}
            </ul>
          )}
          <p className="text-muted-foreground">
            {t('noticeCheck', { group: fromGroupName })}
          </p>
        </div>
      </div>
    </div>
  )
}
