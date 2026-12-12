import React, { useState, useRef, useEffect, useMemo, useCallback } from 'react';
import { createPortal } from 'react-dom';
import { UserAddOutlined } from '@/shared/antd-imports';
import { Avatar, Checkbox } from '@/components';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import {
  setIsFromAssigner,
  toggleProjectMemberDrawer,
} from '@/features/projects/singleProject/members/projectMembersSlice';
import useIsProjectManager from '@/hooks/useIsProjectManager';
import { useAuthStatus } from '@/hooks/useAuthStatus';
import { IPhaseAssigneeCandidate, ITaskPhase } from '@/types/tasks/taskPhase.types';
import { phasesApiService } from '@/api/taskAttributes/phases/phases.api.service';
import { fetchPhasesByProjectId } from '@/features/projects/singleProject/phase/phases.slice';
import { useTranslation } from 'react-i18next';
import { usePhaseAssigneeCandidates } from '@/hooks/usePhaseAssigneeCandidates';

interface PhaseAssigneeSelectorProps {
  phase: ITaskPhase;
  projectId: string;
  isDarkMode?: boolean;
  isOpen: boolean;
  onClose: () => void;
  triggerRef?: React.RefObject<HTMLDivElement | null>;
}

const PhaseAssigneeSelector: React.FC<PhaseAssigneeSelectorProps> = ({
  phase,
  projectId,
  isDarkMode = false,
  isOpen,
  onClose,
  triggerRef,
}) => {
  const initialAssigneeIds = useMemo(
    () =>
      phase.default_assignee_ids && phase.default_assignee_ids.length > 0
        ? phase.default_assignee_ids
        : phase.default_assignee_id
          ? [phase.default_assignee_id]
          : [],
    [phase.default_assignee_ids, phase.default_assignee_id]
  );

  const [searchQuery, setSearchQuery] = useState('');
  const [dropdownPosition, setDropdownPosition] = useState({ top: 0, left: 0 });
  const [selectedAssigneeIds, setSelectedAssigneeIds] = useState<string[]>(initialAssigneeIds);
  const dropdownRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);

  const dispatch = useAppDispatch();
  const { isAdmin } = useAuthStatus();
  const isProjectManager = useIsProjectManager();
  const { t } = useTranslation('phases-drawer');

  // Any active, non-guest member of the team can be assigned to a phase, not only project members.
  const { candidates, isLoading, hasError, reload } = usePhaseAssigneeCandidates(projectId, isOpen);

  const filteredMembers = useMemo(
    () => orderCandidates(filterCandidates(candidates, searchQuery), initialAssigneeIds),
    [candidates, searchQuery, initialAssigneeIds]
  );

  const updateDropdownPosition = useCallback(() => {
    const buttonElement = triggerRef?.current;
    if (buttonElement) {
      const rect = buttonElement.getBoundingClientRect();
      const dropdownHeight = dropdownRef.current?.offsetHeight || 300;

      const spaceBelow = window.innerHeight - rect.bottom;
      const spaceAbove = rect.top;

      const shouldOpenUpward = spaceBelow < dropdownHeight && spaceAbove >= dropdownHeight;

      if (shouldOpenUpward) {
        setDropdownPosition({
          top: Math.max(0, rect.top + window.scrollY - dropdownHeight - 4),
          left: rect.left + window.scrollX,
        });
      } else {
        setDropdownPosition({
          top: rect.bottom + window.scrollY + 4,
          left: rect.left + window.scrollX,
        });
      }
    }
  }, [triggerRef]);

  // Close dropdown when clicking outside
  useEffect(() => {
    const handleClickOutside = (event: MouseEvent) => {
      if (
        dropdownRef.current &&
        !dropdownRef.current.contains(event.target as Node)
      ) {
        onClose();
      }
    };

    if (isOpen) {
      document.addEventListener('mousedown', handleClickOutside);
      // Use RAF to ensure DOM is ready before positioning
      requestAnimationFrame(() => {
        updateDropdownPosition();
        // Focus search input
        setTimeout(() => {
          searchInputRef.current?.focus();
        }, 50);
      });

      return () => {
        document.removeEventListener('mousedown', handleClickOutside);
      };
    }
  }, [isOpen, updateDropdownPosition, onClose]);

  const handleMemberToggle = async (memberId: string) => {
    if (!memberId || !projectId) return;

    const prevIds = selectedAssigneeIds;
    const nextIds = prevIds.includes(memberId)
      ? prevIds.filter(id => id !== memberId)
      : [...prevIds, memberId];

    try {
      setSelectedAssigneeIds(nextIds);

      // Call API to update phase default assignees
      await phasesApiService.updateDefaultAssignee(phase.id, projectId, nextIds);

      // Refresh phase data from backend
      dispatch(fetchPhasesByProjectId(projectId));
    } catch (error) {
      console.error('Error updating phase assignees:', error);
      // Reset state on error
      setSelectedAssigneeIds(prevIds);
    }
  };

  const handleInviteProjectMemberDrawer = () => {
    onClose();
    dispatch(setIsFromAssigner(true));
    dispatch(toggleProjectMemberDrawer());
  };

  // Sync the selection with the phase whenever the dropdown opens or the phase changes
  useEffect(() => {
    if (isOpen) {
      setSelectedAssigneeIds(initialAssigneeIds);
    }
  }, [isOpen, initialAssigneeIds]);

  if (!isOpen) return null;

  return createPortal(
    <div
      ref={dropdownRef}
      onClick={e => e.stopPropagation()}
      className={`
        fixed z-[9999999] w-72 rounded-md shadow-lg border
        ${isDarkMode ? 'bg-gray-800 border-gray-600' : 'bg-white border-gray-200'}
      `}
      style={{
        top: `${dropdownPosition.top}px`,
        left: `${dropdownPosition.left}px`,
      }}
    >
      {/* Search Header */}
      <div className={`p-3 border-b ${isDarkMode ? 'border-gray-600' : 'border-gray-200'}`}>
        <input
          ref={searchInputRef}
          type="text"
          value={searchQuery}
          onChange={e => setSearchQuery(e.target.value)}
          placeholder={t('searchMembers', { defaultValue: 'Search members...' })}
          className={`
            w-full px-3 py-2 text-xs rounded border
            ${
              isDarkMode
                ? 'bg-gray-700 border-gray-600 text-gray-100 placeholder-gray-400 focus:border-blue-500'
                : 'bg-white border-gray-300 text-gray-900 placeholder-gray-500 focus:border-blue-500'
            }
            focus:outline-none focus:ring-1 focus:ring-blue-500
          `}
        />
      </div>

      {/* Members List */}
      <div className="max-h-48 overflow-y-auto" aria-busy={isLoading}>
        {isLoading && candidates.length === 0 ? (
          <div
            className={`p-4 text-center text-xs ${isDarkMode ? 'text-gray-400' : 'text-gray-500'}`}
            role="status"
          >
            {t('loadingMembers', { defaultValue: 'Loading members...' })}
          </div>
        ) : hasError && candidates.length === 0 ? (
          <div
            className={`p-4 text-center text-xs ${isDarkMode ? 'text-gray-400' : 'text-gray-500'}`}
            role="alert"
          >
            <div>{t('loadMembersError', { defaultValue: 'Could not load members' })}</div>
            <button
              type="button"
              className={`mt-2 px-2 py-1 rounded font-medium ${
                isDarkMode ? 'text-blue-400 hover:bg-gray-700' : 'text-blue-600 hover:bg-blue-50'
              }`}
              onClick={reload}
            >
              {t('retry', { defaultValue: 'Retry' })}
            </button>
          </div>
        ) : filteredMembers.length > 0 ? (
          filteredMembers.map(member => (
            <div
              key={member.id}
              className={`
                flex items-center gap-3 px-3 py-2 cursor-pointer transition-colors
                ${
                  member.pending_invitation
                    ? 'opacity-50 cursor-not-allowed'
                    : isDarkMode
                      ? 'hover:bg-gray-700/50'
                      : 'hover:bg-gray-50'
              }
            `}
              onClick={() => {
                if (!member.pending_invitation) {
                  handleMemberToggle(member.id || '');
                }
              }}
            >
              <div className="flex-shrink-0" onClick={e => e.stopPropagation()}>
                <Checkbox
                  checked={Boolean(member.id && selectedAssigneeIds.includes(member.id))}
                  onChange={() => handleMemberToggle(member.id || '')}
                  disabled={member.pending_invitation}
                  isDarkMode={isDarkMode}
                />
              </div>

              <Avatar
                src={member.avatar_url || undefined}
                name={member.name || member.email || ''}
                size={28}
                isDarkMode={isDarkMode}
              />

              <div className="flex-1 min-w-0">
                <div className="flex items-center gap-1 min-w-0">
                  <span
                    className={`text-xs font-medium truncate ${isDarkMode ? 'text-gray-100' : 'text-gray-900'}`}
                  >
                    {member.name || member.email}
                  </span>
                  {!member.is_project_member && (
                    // Native title: an antd Tooltip would open behind this portal (z-index).
                    <span
                      className={`flex-shrink-0 rounded px-1 text-[10px] leading-4 border ${
                        isDarkMode
                          ? 'border-gray-500 text-gray-300'
                          : 'border-gray-300 text-gray-600'
                      }`}
                      title={t('phaseOnlyHint', {
                        defaultValue:
                          'Not a project member. They will see only the phases they are assigned to.',
                      })}
                    >
                      {t('phaseOnlyTag', { defaultValue: 'Phase only' })}
                    </span>
                  )}
                </div>
                <div
                  className={`text-xs truncate ${isDarkMode ? 'text-gray-500' : 'text-gray-600'}`}
                >
                  {member.email}
                  {member.pending_invitation && (
                    <span className="text-red-400 ml-1">
                      {t('pendingMemberLabel', { defaultValue: '(Pending)' })}
                    </span>
                  )}
                </div>
              </div>
            </div>
          ))
        ) : (
          <div
            className={`p-4 text-center ${isDarkMode ? 'text-gray-400' : 'text-gray-500'}`}
          >
            <div className="text-xs">{t('noMembersFound', { defaultValue: 'No members found' })}</div>
          </div>
        )}
      </div>

      {/* Footer - Invite Member */}
      {(isAdmin || isProjectManager) && (
        <div className={`p-3 border-t ${isDarkMode ? 'border-gray-600' : 'border-gray-200'}`}>
          <button
            className={`
              w-full flex items-center justify-center gap-2 px-3 py-2 text-xs rounded font-medium
              transition-colors
              ${
                isDarkMode
                  ? 'text-blue-400 hover:bg-gray-700'
                  : 'text-blue-600 hover:bg-blue-50'
              }
            `}
            onClick={handleInviteProjectMemberDrawer}
          >
            <UserAddOutlined />
            {t('inviteMember', { defaultValue: 'Invite member' })}
          </button>
        </div>
      )}
    </div>,
    document.body
  );
};

// Helper functions
const filterCandidates = (
  candidates: IPhaseAssigneeCandidate[],
  searchQuery: string
): IPhaseAssigneeCandidate[] => {
  const query = searchQuery.trim().toLowerCase();
  if (!query) return candidates;
  return candidates.filter(
    candidate =>
      (candidate.name || '').toLowerCase().includes(query) ||
      (candidate.email || '').toLowerCase().includes(query)
  );
};

/** Selected first, then project members, then the rest; pending invitations last. */
const orderCandidates = (
  candidates: IPhaseAssigneeCandidate[],
  selectedIds: string[]
): IPhaseAssigneeCandidate[] => {
  const selected = new Set(selectedIds);
  const rank = (candidate: IPhaseAssigneeCandidate) =>
    (selected.has(candidate.id) ? 0 : 4) +
    (candidate.is_project_member ? 0 : 2) +
    (candidate.pending_invitation ? 1 : 0);
  return [...candidates].sort((a, b) => rank(a) - rank(b));
};

export default PhaseAssigneeSelector;
