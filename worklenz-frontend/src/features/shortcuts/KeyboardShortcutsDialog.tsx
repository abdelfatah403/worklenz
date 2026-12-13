import React, { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import { Modal, Typography, theme } from '@/shared/antd-imports';
import { isMacPlatform } from '@/utils/keyboard-shortcuts';
import { SHORTCUTS, SHORTCUT_GROUPS, ShortcutId, formatShortcut } from './shortcuts-registry';
import { taskListUi, useShortcutsHelpOpen } from './task-list-ui.store';

interface KeyboardShortcutsDialogProps {
  /** Shortcuts that exist but are not available to this user here (shown greyed out). */
  unavailable?: ShortcutId[];
}

/**
 * "Keyboard shortcuts" help, generated from the shortcuts registry: what is listed here is exactly
 * what the key handlers listen for.
 */
export const KeyboardShortcutsDialog: React.FC<KeyboardShortcutsDialogProps> = ({ unavailable = [] }) => {
  const { t } = useTranslation('clipboard');
  const { token } = theme.useToken();
  const open = useShortcutsHelpOpen();
  const isMac = useMemo(() => isMacPlatform(), []);
  const thenWord = t('shortcuts.then', { defaultValue: 'then' });

  return (
    <Modal
      open={open}
      onCancel={() => taskListUi.setHelpOpen(false)}
      footer={null}
      width={760}
      title={t('shortcuts.title', { defaultValue: 'Keyboard shortcuts' })}
      destroyOnHidden
    >
      <Typography.Paragraph type="secondary" style={{ marginBottom: 16 }}>
        {t('shortcuts.intro', {
          defaultValue:
            'Shortcuts work by key position, so they are the same on every keyboard layout. They are off while you type in a field.',
        })}
      </Typography.Paragraph>
      <div
        data-testid="shortcuts-dialog"
        style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(320px, 1fr))', gap: '8px 32px' }}
      >
        {SHORTCUT_GROUPS.map(group => {
          const items = SHORTCUTS.filter(shortcut => shortcut.group === group.group);
          if (!items.length) return null;
          return (
            <section key={group.group} aria-label={t(group.labelKey, { defaultValue: group.defaultLabel })} style={{ marginBottom: 12 }}>
              <Typography.Title level={5} style={{ marginBottom: 8 }}>
                {t(group.labelKey, { defaultValue: group.defaultLabel })}
              </Typography.Title>
              <dl style={{ margin: 0 }}>
                {items.map(shortcut => {
                  const disabled = unavailable.includes(shortcut.id);
                  return (
                    <div
                      key={shortcut.id}
                      data-shortcut-id={shortcut.id}
                      style={{
                        display: 'flex',
                        justifyContent: 'space-between',
                        alignItems: 'center',
                        gap: 12,
                        padding: '4px 0',
                        borderBottom: `1px solid ${token.colorBorderSecondary}`,
                        opacity: disabled ? 0.45 : 1,
                      }}
                    >
                      <dt style={{ fontWeight: 400, color: token.colorText }}>
                        {t(shortcut.labelKey, { defaultValue: shortcut.defaultLabel })}
                      </dt>
                      <dd style={{ margin: 0, whiteSpace: 'nowrap' }}>
                        <kbd
                          style={{
                            fontFamily: 'inherit',
                            fontSize: 12,
                            padding: '2px 6px',
                            borderRadius: 6,
                            border: `1px solid ${token.colorBorder}`,
                            background: token.colorFillTertiary,
                            color: token.colorText,
                          }}
                        >
                          {formatShortcut(shortcut.id, isMac, thenWord)}
                        </kbd>
                      </dd>
                    </div>
                  );
                })}
              </dl>
            </section>
          );
        })}
      </div>
    </Modal>
  );
};

export default KeyboardShortcutsDialog;
