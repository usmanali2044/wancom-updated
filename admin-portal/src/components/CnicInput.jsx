import { useLayoutEffect, useRef } from 'react';

const digitsOnly = (value) => value.replace(/[^0-9]/g, '');

function formatCnic(digits, inserting) {
  let value = digits.slice(0, 5);
  if (digits.length > 5 || (inserting && digits.length === 5)) value += '-' + digits.slice(5, 12);
  if (digits.length > 12 || (inserting && digits.length === 12)) value += '-' + digits.slice(12);
  return value;
}

export function CnicInput({ value, onChange, ...props }) {
  const input = useRef(null);
  const caret = useRef(null);

  useLayoutEffect(() => {
    if (caret.current !== null) {
      input.current.setSelectionRange(caret.current, caret.current);
      caret.current = null;
    }
  }, [value]);

  function update(event) {
    const field = event.currentTarget;
    const inserted = !event.nativeEvent.inputType?.startsWith('delete');
    const digits = digitsOnly(field.value).slice(0, 13);
    const nextValue = formatCnic(digits, inserted);
    const digitsBeforeCaret = digitsOnly(field.value.slice(0, field.selectionStart)).length;
    const prefix = formatCnic(digits.slice(0, digitsBeforeCaret), inserted);
    const position = Math.min(prefix.length, nextValue.length);
    if (nextValue === value) {
      field.value = value;
      field.setSelectionRange(position, position);
      return;
    }
    caret.current = position;
    onChange(nextValue);
  }

  return <input {...props} ref={input} type="text" inputMode="numeric" autoComplete="off"
    placeholder="12345-1234567-1" pattern="[0-9]{5}-[0-9]{7}-[0-9]" title="Enter 13 digits"
    value={value} onChange={update}/>;
}
