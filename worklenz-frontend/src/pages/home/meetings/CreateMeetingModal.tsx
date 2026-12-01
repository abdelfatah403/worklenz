import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Alert,
  Button,
  Flex,
  Form,
  Input,
  InputNumber,
  Modal,
  Space,
  TextArea,
  Typography,
  ClockCircleOutlined,
} from '@/shared/antd-imports';
import { VideoCameraOutlined } from '@ant-design/icons';
import { ICreateMeetingRequest } from '@/types/meetings/meetings.types';

interface CreateMeetingModalProps {
  open: boolean;
  isSubmitting: boolean;
  onCancel: () => void;
  onSubmit: (values: ICreateMeetingRequest) => Promise<void>;
}

interface CreateMeetingFormValues {
  title: string;
  description?: string;
  durationMinutes: number;
}

const DURATION_PRESETS = [
  { minutes: 30, labelKey: 'preset30Min', fallback: '30 min' },
  { minutes: 60, labelKey: 'preset1Hour', fallback: '1 hour' },
  { minutes: 120, labelKey: 'preset2Hours', fallback: '2 hours' },
  { minutes: 180, labelKey: 'preset3Hours', fallback: '3 hours' },
  { minutes: 240, labelKey: 'preset4Hours', fallback: '4 hours' },
] as const;

export const CreateMeetingModal: React.FC<CreateMeetingModalProps> = ({
  open,
  isSubmitting,
  onCancel,
  onSubmit,
}) => {
  const { t } = useTranslation('meetings');
  const [form] = Form.useForm<CreateMeetingFormValues>();
  const [selectedDuration, setSelectedDuration] = useState<number>(60);

  const handleClose = () => {
    form.resetFields();
    setSelectedDuration(60);
    onCancel();
  };

  const handleFinish = async (values: CreateMeetingFormValues) => {
    await onSubmit({
      title: values.title.trim(),
      description: values.description?.trim() || undefined,
      durationMinutes: values.durationMinutes,
    });
    form.resetFields();
    setSelectedDuration(60);
  };

  const handlePresetClick = (minutes: number) => {
    setSelectedDuration(minutes);
    form.setFieldValue('durationMinutes', minutes);
  };

  return (
    <Modal
      open={open}
      onCancel={handleClose}
      footer={null}
      destroyOnHidden
      width={520}
      title={
        <Space size={8}>
          <VideoCameraOutlined />
          <span>{t('createModalTitle', { defaultValue: 'Create Meeting Room' })}</span>
        </Space>
      }
    >
      <Form<CreateMeetingFormValues>
        form={form}
        layout="vertical"
        initialValues={{ durationMinutes: 60 }}
        onFinish={handleFinish}
        requiredMark="optional"
      >
        <Form.Item
          name="title"
          label={t('roomTitleLabel', { defaultValue: 'Room Name' })}
          rules={[
            {
              required: true,
              whitespace: true,
              message: t('roomTitleRequired', { defaultValue: 'Please enter a room name' }),
            },
            {
              max: 120,
              message: t('roomTitleMax', {
                defaultValue: 'Room name must be 120 characters or fewer',
              }),
            },
          ]}
        >
          <Input
            size="middle"
            maxLength={120}
            placeholder={t('roomTitlePlaceholder', {
              defaultValue: 'e.g. Daily Standup or Sprint Planning',
            })}
            autoFocus
          />
        </Form.Item>

        <Form.Item
          label={
            <Space size={6}>
              <ClockCircleOutlined />
              <span>{t('durationLabel', { defaultValue: 'Room Duration (Auto-Delete)' })}</span>
            </Space>
          }
          required
        >
          <Flex wrap="wrap" gap={8} style={{ marginBottom: 10 }}>
            {DURATION_PRESETS.map(preset => (
              <Button
                key={preset.minutes}
                size="small"
                type={selectedDuration === preset.minutes ? 'primary' : 'default'}
                onClick={() => handlePresetClick(preset.minutes)}
              >
                {t(preset.labelKey, { defaultValue: preset.fallback })}
              </Button>
            ))}
          </Flex>

          <Form.Item
            name="durationMinutes"
            noStyle
            rules={[
              {
                required: true,
                message: t('durationRequired', { defaultValue: 'Please choose a duration' }),
              },
            ]}
          >
            <InputNumber
              min={5}
              max={720}
              step={15}
              style={{ width: '100%' }}
              addonAfter={t('minutesUnit', { defaultValue: 'minutes' })}
              onChange={val => {
                if (typeof val === 'number') {
                  setSelectedDuration(val);
                }
              }}
            />
          </Form.Item>

          <Typography.Text type="secondary" style={{ display: 'block', marginTop: 6, fontSize: 12 }}>
            {t('durationHint', {
              defaultValue:
                'This room and all active connections will be automatically deleted once the selected duration ends.',
            })}
          </Typography.Text>
        </Form.Item>

        <Form.Item
          name="description"
          label={t('descriptionLabel', { defaultValue: 'Agenda / Description (Optional)' })}
        >
          <TextArea
            rows={3}
            maxLength={500}
            showCount
            placeholder={t('descriptionPlaceholder', {
              defaultValue: 'Optional notes or agenda for participants...',
            })}
          />
        </Form.Item>

        <Alert
          type="info"
          showIcon
          style={{ marginBottom: 20 }}
          message={t('adminApprovalNotice', {
            defaultValue:
              'You will be the room admin. Anyone who wants to join must be approved by you before entering.',
          })}
        />

        <Flex justify="flex-end" gap={8}>
          <Button onClick={handleClose} disabled={isSubmitting}>
            {t('cancelButton', { defaultValue: 'Cancel' })}
          </Button>
          <Button type="primary" htmlType="submit" loading={isSubmitting}>
            {t('createAndStartButton', { defaultValue: 'Create Room' })}
          </Button>
        </Flex>
      </Form>
    </Modal>
  );
};
