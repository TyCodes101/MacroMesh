'use client';

import { useState, type InputHTMLAttributes } from 'react';

type NumberInputProps = Omit<InputHTMLAttributes<HTMLInputElement>, 'type' | 'value' | 'defaultValue' | 'onChange'> & {
  value: number;
  onChange: (value: number) => void;
};

/** A number field that can be emptied while typing. Leaving it empty brings back the last number instead of saving a zero. */
export function NumberInput({ value, onChange, onBlur, ...props }: NumberInputProps) {
  const [typed, setTyped] = useState<string | null>(null);

  return (
    <input
      inputMode="decimal"
      step="any"
      {...props}
      type="number"
      value={typed ?? String(value)}
      onChange={(event) => {
        const text = event.target.value;
        setTyped(text);
        if (text.trim() && Number.isFinite(Number(text))) onChange(Number(text));
      }}
      onBlur={(event) => {
        setTyped(null);
        onBlur?.(event);
      }}
    />
  );
}
