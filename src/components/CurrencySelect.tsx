import { Option, TripSelect } from '@/components/ui/Select';
import { currencies, type Currency } from '@/types/currency';

const names = new Intl.DisplayNames('zh-CN', { type: 'currency' });

export function CurrencySelect({ label, value, onChange, disabled }: {
  label: string;
  value: Currency;
  onChange: (currency: Currency) => void;
  disabled?: boolean;
}) {
  return (
    <TripSelect className="w-36 shrink-0 text-xs" aria-label={label}
      value={value} disabled={disabled} onValueChange={code => onChange(code as Currency)}>
      {currencies.map(code => <Option key={code} value={code}>{code} {names.of(code)}</Option>)}
    </TripSelect>
  );
}
