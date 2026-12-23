import { useState } from 'react';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { expect, it, vi } from 'vitest';

import { NumberInput } from '@/components/number-input';

function Field({ onChange }: { onChange: (value: number) => void }) {
  const [value, setValue] = useState(2300);
  return <NumberInput aria-label="Calories" value={value} onChange={(next) => { setValue(next); onChange(next); }} />;
}

it('can be emptied and retyped without a leading zero', async () => {
  const onChange = vi.fn();
  render(<Field onChange={onChange} />);
  const field = screen.getByLabelText<HTMLInputElement>('Calories');

  await userEvent.clear(field);
  expect(field.value).toBe('');
  expect(onChange).not.toHaveBeenCalled();

  await userEvent.type(field, '2100');
  expect(field.value).toBe('2100');
  expect(onChange).toHaveBeenLastCalledWith(2100);
});

it('brings back the last number when it is left empty', async () => {
  render(<Field onChange={vi.fn()} />);
  const field = screen.getByLabelText<HTMLInputElement>('Calories');
  await userEvent.clear(field);
  await userEvent.tab();
  expect(field.value).toBe('2300');
});
