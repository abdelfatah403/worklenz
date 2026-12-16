import React, { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Checkbox, Flex, Input, Spin, Typography } from '@/shared/antd-imports';
import { CircleX, Search } from 'lucide-react';
import { ITeamChatPerson } from '@/types/home/team-chat.types';
import { PersonAvatar } from './ConversationListItem';

interface PeoplePickerProps {
  people: ITeamChatPerson[];
  loading: boolean;
  /** With a selection the rows are checkboxes; without one, a click picks that person. */
  selectedIds?: string[];
  onPick: (person: ITeamChatPerson) => void;
  disabled?: boolean;
}

/** Searchable list of team members, for one person or for several. */
const PeoplePicker: React.FC<PeoplePickerProps> = ({
  people,
  loading,
  selectedIds,
  onPick,
  disabled,
}) => {
  const { t } = useTranslation('home-inbox');
  const [search, setSearch] = useState('');

  const visible = useMemo(() => {
    const query = search.trim().toLowerCase();
    return query
      ? people.filter(
          person =>
            (person.name || '').toLowerCase().includes(query) ||
            (person.job_title || '').toLowerCase().includes(query)
        )
      : people;
  }, [people, search]);

  return (
    <>
      <Input
        placeholder={t('searchPeople', { defaultValue: 'Search people' })}
        prefix={<Search size={16} style={{ opacity: 0.45 }} />}
        value={search}
        onChange={event => setSearch(event.target.value)}
        allowClear={{ clearIcon: <CircleX size={14} style={{ display: 'block' }} /> }}
        variant="filled"
        style={{ borderRadius: 999 }}
      />
      <div className="wl-people">
        {loading ? (
          <Flex justify="center" style={{ padding: 24 }}>
            <Spin />
          </Flex>
        ) : visible.length === 0 ? (
          <Flex justify="center" style={{ padding: 24 }}>
            <Typography.Text type="secondary">
              {t('noPeopleFound', { defaultValue: 'No people found' })}
            </Typography.Text>
          </Flex>
        ) : (
          visible.map(person => {
            const isSelected = selectedIds?.includes(person.id);
            return (
              <button
                key={person.id}
                type="button"
                className="wl-people__row"
                disabled={disabled}
                aria-pressed={selectedIds ? isSelected : undefined}
                onClick={() => onPick(person)}
              >
                <PersonAvatar name={person.name} avatarUrl={person.avatar_url} size={40} />
                <span className="wl-people__body">
                  <span className="wl-people__name">{person.name}</span>
                  {person.job_title && (
                    <span className="wl-people__detail">{person.job_title}</span>
                  )}
                </span>
                {selectedIds && (
                  <Checkbox checked={isSelected} tabIndex={-1} style={{ pointerEvents: 'none' }} />
                )}
              </button>
            );
          })
        )}
      </div>
    </>
  );
};

export default PeoplePicker;
