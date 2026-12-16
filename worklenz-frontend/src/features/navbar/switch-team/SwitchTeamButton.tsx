import { memo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronsUpDown } from 'lucide-react';
import CustomAvatar from '@/components/CustomAvatar';
import { useMobileNavVars } from '@/components/mobile-nav/useMobileNavVars';
import { useTooltipTheme } from '@/hooks/useTooltipTheme';
import { Dropdown, Tooltip } from '@/shared/antd-imports';
import TeamList from './TeamList';
import { useSwitchTeam } from './useSwitchTeam';
import '../header.css';

const SwitchTeamButton = () => {
  const { t } = useTranslation('navbar');
  const { tooltipProps } = useTooltipTheme();
  const vars = useMobileNavVars();
  const team = useSwitchTeam();
  const [isOpen, setIsOpen] = useState(false);

  const activeTeam = team.teams.find(item => team.isActiveTeam(item.id));

  const handleOpenChange = (open: boolean) => {
    setIsOpen(open);
    if (!open) team.setSearchQuery('');
  };

  return (
    <Dropdown
      open={isOpen}
      onOpenChange={handleOpenChange}
      destroyOnHidden
      popupRender={() => (
        <div
          className="header-menu header-menu--teams"
          style={vars}
          onKeyDown={event => {
            if (event.key === 'Escape') handleOpenChange(false);
          }}
        >
          <div className="header-menu__scroll">
            <TeamList
              team={team}
              rowClassName="header-menu__row"
              autoFocusSearch
              onDone={() => handleOpenChange(false)}
            />
          </div>
        </div>
      )}
      trigger={['click']}
      placement="bottomLeft"
    >
      <Tooltip title={t('switchTeamTooltip')} trigger={'hover'} {...tooltipProps}>
        <button type="button" className="header-team" style={vars} aria-expanded={isOpen}>
          <CustomAvatar
            avatarName={team.teamName || ''}
            avatarUrl={activeTeam?.logo_url || undefined}
            size={24}
          />
          <span className="header-team__name">{team.teamName}</span>
          <ChevronsUpDown size={15} />
        </button>
      </Tooltip>
    </Dropdown>
  );
};

export default memo(SwitchTeamButton);
