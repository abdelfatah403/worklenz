import { describe, expect, it } from 'vitest';

import { toTwoPartName } from './two-part-name';

describe('toTwoPartName', () => {
  it('keeps the first two names', () => {
    expect(toTwoPartName('Ahmed Mohamed Ali Hassan')).toBe('Ahmed Mohamed');
    expect(toTwoPartName('أحمد محمد علي حسن')).toBe('أحمد محمد');
  });

  it('leaves shorter names as they are', () => {
    expect(toTwoPartName('Ahmed Mohamed')).toBe('Ahmed Mohamed');
    expect(toTwoPartName('Ahmed')).toBe('Ahmed');
    expect(toTwoPartName('yara@example.com')).toBe('yara@example.com');
  });

  it('returns an empty string when there is no name', () => {
    expect(toTwoPartName('')).toBe('');
    expect(toTwoPartName('   ')).toBe('');
    expect(toTwoPartName(null)).toBe('');
    expect(toTwoPartName(undefined)).toBe('');
  });

  it('ignores extra spaces', () => {
    expect(toTwoPartName('  Ahmed   Mohamed   Ali ')).toBe('Ahmed Mohamed');
  });

  it('counts a compound first name as one name', () => {
    expect(toTwoPartName('Abd El Rahman Alaa Omar')).toBe('Abd El Rahman Alaa');
    expect(toTwoPartName('Abdel Rahman Alaa Omar')).toBe('Abdel Rahman Alaa');
    expect(toTwoPartName('عبد الرحمن علاء عمر')).toBe('عبد الرحمن علاء');
    expect(toTwoPartName('أبو بكر محمد علي')).toBe('أبو بكر محمد');
  });

  it('counts a compound second name as one name', () => {
    expect(toTwoPartName('Mohamed El Sayed Ali')).toBe('Mohamed El Sayed');
    expect(toTwoPartName('محمد عبد الله حسن')).toBe('محمد عبد الله');
  });

  it('keeps an ending with the name before it', () => {
    expect(toTwoPartName('Nour El Din Ahmed Ali')).toBe('Nour El Din Ahmed');
    expect(toTwoPartName('Seif Eldin Mohamed Ali')).toBe('Seif Eldin Mohamed');
    expect(toTwoPartName('Menna Allah Mohamed Hassan')).toBe('Menna Allah Mohamed');
    expect(toTwoPartName('نور الدين أحمد علي')).toBe('نور الدين أحمد');
    expect(toTwoPartName('منة الله محمد حسن')).toBe('منة الله محمد');
  });

  it('does not treat such an ending as joined when it starts a compound', () => {
    expect(toTwoPartName('Abd Allah Mohamed Ali')).toBe('Abd Allah Mohamed');
    expect(toTwoPartName('عبد الله محمد علي')).toBe('عبد الله محمد');
  });

  it('keeps a name that ends on a joining word', () => {
    expect(toTwoPartName('Mohamed Abu')).toBe('Mohamed Abu');
  });
});
