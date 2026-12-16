import React, { useEffect, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';
import CustomAvatar from '@/components/CustomAvatar';
import { Input, type InputRef } from '@/shared/antd-imports';
import type { useSwitchTeam } from './useSwitchTeam';
import '../header.css';

/** Below this many teams, searching them is slower than looking. */
const SEARCHABLE_TEAMS = 7;

interface TeamListProps {
  team: ReturnType<typeof useSwitchTeam>;
  /** Called once a team is chosen, also when it is the current one. */
  onDone: () => void;
  rowClassName: string;
  autoFocusSearch?: boolean;
}

/** The teams to switch between, in the header's drop-down and in the phone menu. */
const TeamList: React.FC<TeamListProps> = ({ team, onDone, rowClassName, autoFocusSearch }) => {
  const { t } = useTranslation('navbar');
  const searchRef = useRef<InputRef>(null);
  const searchLabel = t('searchTeams', { defaultValue: 'Search teams...' });

  useEffect(() => {
    if (autoFocusSearch) searchRef.current?.focus();
  }, [autoFocusSearch]);

  return (
    <>
      {team.teams.length >= SEARCHABLE_TEAMS && (
        <Input
          ref={searchRef}
          className="team-list__search"
          allowClear
          placeholder={searchLabel}
          aria-label={searchLabel}
          value={team.searchQuery}
          onChange={event => team.setSearchQuery(event.target.value)}
        />
      )}
      {team.filteredTeams.length === 0 && (
        <p className="team-list__empty">{t('noTeamsFound', { defaultValue: 'No teams found' })}</p>
      )}
      {team.filteredTeams.map(item => {
        const active = team.isActiveTeam(item.id);
        return (
          <button
            key={item.id}
            type="button"
            className={`${rowClassName}${active ? ' is-active' : ''}`}
            aria-current={active || undefined}
            onClick={() => {
              onDone();
              if (!active) void team.switchTeam(item.id);
            }}
          >
            <CustomAvatar
              avatarName={item.name || ''}
              avatarUrl={item.logo_url || undefined}
              size={30}
            />
            <span className="header-menu__text">
              <strong>{item.name}</strong>
              <small>
                {[team.getRoleLabel(item), !item.owner && item.owns_by].filter(Boolean).join(' · ')}
              </small>
            </span>
            {active && <Check />}
          </button>
        );
      })}
    </>
  );
};

export default TeamList;
