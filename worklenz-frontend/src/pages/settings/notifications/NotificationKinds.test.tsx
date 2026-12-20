import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (_key: string, options: { defaultValue: string }) => options.defaultValue }),
}));

import { NotificationKinds } from './NotificationKinds';

const setup = (props: Partial<React.ComponentProps<typeof NotificationKinds>> = {}) => {
  const onChange = vi.fn();
  render(<NotificationKinds preferences={{}} isEmailOn disabled={false} onChange={onChange} {...props} />);
  return onChange;
};

describe('NotificationKinds', () => {
  it('has everything on until it is switched off', () => {
    const onChange = setup({ preferences: { chatProject: { app: false } } });
    expect(screen.getByRole('switch', { name: "Messages in projects I'm in: In the app" })).not.toBeChecked();
    const comments = screen.getByRole('switch', { name: 'Comments on my tasks: Email' });
    expect(comments).toBeChecked();
    fireEvent.click(comments);
    expect(onChange).toHaveBeenCalledWith('taskComments', 'email', false);
  });

  it('offers email only where one is sent, and not while email is off', () => {
    setup({ isEmailOn: false });
    expect(screen.queryByRole('switch', { name: 'Personal messages: Email' })).toBeNull();
    expect(screen.getByRole('switch', { name: 'Comments on my tasks: Email' })).toBeDisabled();
    expect(screen.getByRole('switch', { name: 'Comments on my tasks: In the app' })).toBeEnabled();
  });
});
