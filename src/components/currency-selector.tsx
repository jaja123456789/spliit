import { ChevronDown, Loader2 } from 'lucide-react'

import { Button, ButtonProps } from '@/components/ui/button'
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
} from '@/components/ui/command'
import {
  Drawer,
  DrawerContent,
  DrawerTitle,
  DrawerTrigger,
} from '@/components/ui/drawer'
import {
  Popover,
  PopoverContent,
  PopoverTrigger,
} from '@/components/ui/popover'
import { Currency } from '@/lib/currency'
import { useMediaQuery, useMobilePopoverState } from '@/lib/hooks'
import { useTranslations } from 'next-intl'
import { forwardRef, useEffect, useState } from 'react'

type Props = {
  currencies: Currency[]
  onValueChange: (currencyCode: Currency['code']) => void
  /** Currency code to be selected by default. Overwriting this value will update current selection, too. */
  defaultValue: Currency['code']
  isLoading: boolean
  /**
   * Replaces the default outline button. The expense form uses the currency symbol beside the
   * amount as the trigger, because that is the thing the currency applies to; a full-width combobox
   * makes no sense there.
   */
  renderTrigger?: (currency: Currency) => React.ReactNode
  /**
   * Codes to offer first, in this order, under "Suggested" — in place of the fixed "Most common"
   * five, which had nothing to do with the group. See `suggestedCurrencyCodes`.
   */
  suggestedCodes?: string[]
  /** Passed to the default trigger, so a form label can point at it (`FormControl` sets these). */
  id?: string
  'aria-describedby'?: string
  'aria-invalid'?: boolean
}

export function CurrencySelector({
  currencies,
  onValueChange,
  defaultValue,
  isLoading,
  renderTrigger,
  suggestedCodes,
  ...triggerProps
}: Props) {
  const [open, setOpen] = useState(false)
  const [value, setValue] = useState<string>(defaultValue)
  const isDesktop = useMediaQuery('(min-width: 1024px)')
  useMobilePopoverState(open, setOpen, isDesktop)

  // allow overwriting currently selected currency from outside
  useEffect(() => {
    setValue(defaultValue)
    onValueChange(defaultValue)
  }, [defaultValue])

  const selectedCurrency =
    currencies.find((currency) => (currency.code ?? '') === value) ??
    currencies[0]

  if (isDesktop) {
    return (
      <Popover open={open} onOpenChange={setOpen}>
        <PopoverTrigger asChild>
          {renderTrigger?.(selectedCurrency) ?? (
            <CurrencyButton
              currency={selectedCurrency}
              open={open}
              isLoading={isLoading}
              {...triggerProps}
            />
          )}
        </PopoverTrigger>
        <PopoverContent className="p-0" align="start">
          <CurrencyCommand
            currencies={currencies}
            suggestedCodes={suggestedCodes}
            onValueChange={(code) => {
              setValue(code)
              onValueChange(code)
              setOpen(false)
            }}
          />
        </PopoverContent>
      </Popover>
    )
  }

  return (
    <Drawer open={open} onOpenChange={setOpen}>
      <DrawerTrigger asChild>
        {renderTrigger?.(selectedCurrency) ?? (
          <CurrencyButton
            currency={selectedCurrency}
            open={open}
            isLoading={isLoading}
            {...triggerProps}
          />
        )}
      </DrawerTrigger>
      <DrawerContent className="p-0">
        <DrawerTitle className="sr-only">Select Currency</DrawerTitle>
        <CurrencyCommand
          currencies={currencies}
          suggestedCodes={suggestedCodes}
          onValueChange={(id) => {
            setValue(id)
            onValueChange(id)
            setOpen(false)
          }}
        />
      </DrawerContent>
    </Drawer>
  )
}

function CurrencyCommand({
  currencies,
  suggestedCodes,
  onValueChange,
}: {
  currencies: Currency[]
  suggestedCodes?: string[]
  onValueChange: (currencyId: Currency['code']) => void
}) {
  const currencyGroup = (currency: Currency) => {
    switch (currency.code) {
      case 'USD':
      case 'EUR':
      case 'JPY':
      case 'GBP':
      case 'CNY':
        return 'common'
      default:
        if (currency.code === '') return 'custom'
        return 'other'
    }
  }
  const t = useTranslations('Currencies')
  const suggested = (suggestedCodes ?? []).flatMap(
    (code) => currencies.find((currency) => currency.code === code) ?? [],
  )
  // Suggested first, in their own order; then the rest as before, without the ones above.
  const currenciesByGroup = currencies
    .filter((currency) => !suggested.includes(currency))
    .reduce<Record<string, Currency[]>>(
      (acc, currency) => {
        const group =
          suggested.length > 0 && currencyGroup(currency) === 'common'
            ? 'other'
            : currencyGroup(currency)
        return { ...acc, [group]: (acc[group] ?? []).concat([currency]) }
      },
      suggested.length > 0 ? { suggested } : {},
    )

  return (
    <Command>
      <CommandInput placeholder={t('search')} className="text-base" />
      <CommandEmpty>{t('noCurrency')}</CommandEmpty>
      <div className="w-full max-h-[300px] overflow-y-auto">
        {Object.entries(currenciesByGroup).map(
          ([group, groupCurrencies], index) => (
            <CommandGroup key={index} heading={t(`${group}.heading`)}>
              {groupCurrencies.map((currency) => (
                <CommandItem
                  key={currency.code}
                  value={`${currency.code} ${currency.name} ${currency.symbol}`}
                  onSelect={(currentValue) => {
                    onValueChange(currency.code)
                  }}
                >
                  <CurrencyLabel currency={currency} />
                </CommandItem>
              ))}
            </CommandGroup>
          ),
        )}
      </div>
    </Command>
  )
}

type CurrencyButtonProps = {
  currency: Currency
  open: boolean
  isLoading: boolean
}
const CurrencyButton = forwardRef<HTMLButtonElement, CurrencyButtonProps>(
  (
    { currency, open, isLoading, ...props }: ButtonProps & CurrencyButtonProps,
    ref,
  ) => {
    const iconClassName = 'ml-2 h-4 w-4 shrink-0 opacity-50'
    return (
      <Button
        variant="outline"
        role="combobox"
        aria-expanded={open}
        className="flex w-full justify-between"
        ref={ref}
        {...props}
      >
        <CurrencyLabel currency={currency} />
        {isLoading ? (
          <Loader2 className={`animate-spin ${iconClassName}`} />
        ) : (
          <ChevronDown className={iconClassName} />
        )}
      </Button>
    )
  },
)
CurrencyButton.displayName = 'CurrencyButton'

function CurrencyLabel({ currency }: { currency: Currency }) {
  const flagUrl = `https://flagcdn.com/h24/${
    currency?.code.length ? currency.code.slice(0, 2).toLowerCase() : 'un'
  }.png`
  return (
    <div className="flex items-center gap-3">
      <img src={flagUrl} className="w-4" alt="" />
      {currency.name}
      {currency.code ? ` (${currency.code})` : ''}
    </div>
  )
}
