export function PhoneInput({ mobile = false, ...props }) {
  return <input type="tel" inputMode="numeric" autoComplete="tel-national"
    pattern={mobile ? '03[0-9]{9}' : '[0-9]{11}'}
    title={mobile ? 'Enter an 11-digit mobile number starting with 03.' : 'Enter exactly 11 digits.'}
    placeholder="03001234567" {...props}/>;
}
