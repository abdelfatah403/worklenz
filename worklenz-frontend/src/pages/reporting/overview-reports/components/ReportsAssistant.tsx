import { useTranslation } from 'react-i18next';
import AssistantChat from '@/components/assistant/AssistantChat';

/** Reports: custom reports and insights on request (read-only). */
const ReportsAssistant = () => {
  const { t } = useTranslation('assistant');
  return (
    <AssistantChat
      mode="reports"
      title={t('reportsTitle', { defaultValue: 'Ask for a report' })}
      subtitle={t('reportsSubtitle', { defaultValue: 'Custom reports and insights from the data you can see. Read only.' })}
      welcome={t('reportsWelcome', { defaultValue: 'Describe the report you need, or start from one of these:' })}
      placeholder={t('reportsPlaceholder', { defaultValue: 'Describe the report or insight you need…' })}
      suggestions={[
        {
          text: t('reportsSuggestionOverdue', { defaultValue: 'Overdue tasks by project' }),
          hint: t('reportsHintOverdue', { defaultValue: 'Chart and table, worst first' }),
        },
        {
          text: t('reportsSuggestionTime', { defaultValue: 'Hours logged this week by project' }),
          hint: t('reportsHintTime', { defaultValue: 'Totals and a comparison' }),
        },
        {
          text: t('reportsSuggestionRisk', { defaultValue: 'Which projects are at risk and why?' }),
          hint: t('reportsHintRisk', { defaultValue: 'Late work, blockers, deadlines' }),
        },
        {
          text: t('reportsSuggestionWorkload', { defaultValue: 'Open tasks per person' }),
          hint: t('reportsHintWorkload', { defaultValue: 'Who is overloaded' }),
        },
      ]}
    />
  );
};

export default ReportsAssistant;
