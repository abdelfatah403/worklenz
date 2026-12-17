import { useTranslation } from 'react-i18next';
import { CompassOutlined, Form, Input, WhatsAppOutlined } from '@/shared/antd-imports';
import type { Rule } from 'antd/es/form';

import { isValidOptionalExternalUrl } from '@/utils/external-link';
import SettingsCard from '../components/settings-card';

interface ProjectLinksCardProps {
  disabled: boolean;
  /** Owner/Admin or a Project Manager of this project: only they see and edit the WhatsApp link. */
  canManageWhatsappGroup: boolean;
}

/** Project-wide links: the WhatsApp group (managers only) and the interactive tour (everyone). */
export const ProjectLinksCard = ({ disabled, canManageWhatsappGroup }: ProjectLinksCardProps) => {
  const { t } = useTranslation('project-drawer');

  const urlRules: Rule[] = [
    {
      validator: (_, value: string | undefined) =>
        isValidOptionalExternalUrl(value)
          ? Promise.resolve()
          : Promise.reject(
              new Error(
                t('projectLinks.invalidUrl', {
                  defaultValue: 'Enter a full link starting with https://',
                })
              )
            ),
    },
  ];

  return (
    <SettingsCard
      title={t('projectLinks.title', { defaultValue: 'Project links' })}
      description={t('projectLinks.description', {
        defaultValue: 'Quick links shown in the project header.',
      })}
    >
      {canManageWhatsappGroup ? (
        <Form.Item
          name="whatsapp_group_url"
          label={t('projectLinks.whatsappGroup', { defaultValue: 'WhatsApp group link' })}
          extra={t('projectLinks.whatsappGroupHelp', {
            defaultValue: 'Only admins and the project managers of this project can see this link.',
          })}
          rules={urlRules}
        >
          <Input
            prefix={<WhatsAppOutlined aria-hidden />}
            placeholder="https://chat.whatsapp.com/..."
            disabled={disabled}
            maxLength={2048}
            allowClear
          />
        </Form.Item>
      ) : null}

      <Form.Item
        name="interactive_tour_url"
        label={t('projectLinks.interactiveTour', { defaultValue: 'Interactive tour link' })}
        extra={t('projectLinks.interactiveTourHelp', {
          defaultValue: 'Everyone with access to the project can open this link.',
        })}
        rules={urlRules}
        style={{ marginBottom: 0 }}
      >
        <Input
          prefix={<CompassOutlined aria-hidden />}
          placeholder="https://"
          disabled={disabled}
          maxLength={2048}
          allowClear
        />
      </Form.Item>
    </SettingsCard>
  );
};
