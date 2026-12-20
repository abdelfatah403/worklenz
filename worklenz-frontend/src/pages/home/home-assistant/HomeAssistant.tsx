import { useTranslation } from 'react-i18next';
import AssistantChat from '@/components/assistant/AssistantChat';
import { useAuthService } from '@/hooks/useAuth';
import { HomeWidgetMenuButton } from '../home-widgets/HomeWidgetMenuButton';
import { useHomeWidget } from '../home-widgets/HomeWidgetContext';

/** Home: an assistant for each person's own work, with a short summary of the day. A widget: it can be moved,
 * removed (its "..." menu, or dragged by its header) and made taller or shorter from its bottom edge. */
const HomeAssistant = () => {
  const { t } = useTranslation('assistant');
  const widget = useHomeWidget();
  const firstName = useAuthService().getCurrentSession()?.name?.split(' ')[0] ?? '';
  return (
    <div className="home-assistant">
      <AssistantChat
        mode="home"
        autoSummary
        collapsible
        resizable
        headerExtra={widget ? <HomeWidgetMenuButton /> : null}
        title={t('homeTitle', { defaultValue: 'Assistant' })}
        subtitle={t('homeSubtitle', {
          defaultValue: 'Your day at a glance. It sees and changes only what you can.',
        })}
        welcome={t('homeWelcome', { name: firstName, defaultValue: 'What do you need, {{name}}?' })}
        placeholder={t('homePlaceholder', {
          defaultValue: 'Ask for an update, a new task or project, or what to do next…',
        })}
        suggestions={[
          {
            text: t('homeSuggestionNext', { defaultValue: 'What should I work on now?' }),
            hint: t('homeHintNext', { defaultValue: 'Your most urgent tasks first' }),
          },
          {
            text: t('homeSuggestionOverdue', { defaultValue: 'Which of my tasks are overdue?' }),
            hint: t('homeHintOverdue', { defaultValue: 'With their projects and due dates' }),
          },
          {
            text: t('homeSuggestionUpdate', { defaultValue: 'Give me an update on my projects' }),
            hint: t('homeHintUpdate', { defaultValue: 'Progress and what is stuck' }),
          },
          {
            text: t('homeSuggestionCreate', { defaultValue: 'Create a task for me' }),
            hint: t('homeHintCreate', { defaultValue: 'You confirm before it is saved' }),
          },
        ]}
      />
    </div>
  );
};

export default HomeAssistant;
