import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { ConfigProvider, Form, theme } from 'antd';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { EDITABLE_PROJECT_TYPE_DEFINITIONS, ProjectTypeField } from './ProjectTypeField';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    t: (_key: string, options?: { defaultValue?: string }) => options?.defaultValue ?? _key,
  }),
}));

afterEach(cleanup);

const renderField = (projectType: string, disabled = false) => {
  let formInstance: ReturnType<typeof Form.useForm>[0] | undefined;
  const Host = () => {
    const [form] = Form.useForm();
    formInstance = form;
    return (
      <ConfigProvider theme={{ algorithm: theme.defaultAlgorithm }}>
        <Form form={form} initialValues={{ project_type: projectType }}>
          <ProjectTypeField disabled={disabled} />
        </Form>
      </ConfigProvider>
    );
  };
  render(<Host />);
  return () => formInstance!;
};

describe('ProjectTypeField', () => {
  it('offers General and the eight real-estate types, but not Software', () => {
    expect(EDITABLE_PROJECT_TYPE_DEFINITIONS.map(definition => definition.value)).toEqual([
      'general',
      'apartments',
      'villas',
      'apartments_villas',
      'mall',
      'residential_tower',
      'commercial_tower',
      'apartments_mall',
      'lands',
    ]);
  });

  it('shows the current type with its colored dot', () => {
    renderField('villas');
    expect(screen.getByText('Villas')).toBeTruthy();
    expect(screen.getByTestId('project-type-dot').style.background).toBe('rgb(37, 155, 104)');
  });

  it('writes the chosen type to the form', async () => {
    const getForm = renderField('general');
    fireEvent.mouseDown(screen.getByRole('combobox'));
    fireEvent.click(await screen.findByTitle('Lands'));
    await waitFor(() => expect(getForm().getFieldValue('project_type')).toBe('lands'));
  });

  it('is read-only without the settings permission', () => {
    renderField('mall', true);
    expect((screen.getByRole('combobox') as HTMLInputElement).disabled).toBe(true);
  });
});
