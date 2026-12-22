import React, { useState, useRef, useEffect } from 'react';
import { Plus } from 'lucide-react';
import { Badge, Button, Input, InputRef, Select } from '@/shared/antd-imports';
import { useTranslation } from 'react-i18next';
import { nanoid } from '@reduxjs/toolkit';

import { useAppSelector } from '@/hooks/useAppSelector';
import { useAppDispatch } from '@/hooks/useAppDispatch';
import {
  IGroupBy,
  fetchEnhancedKanbanGroups,
} from '@/features/enhanced-kanban/enhanced-kanban.slice';
import { statusApiService } from '@/api/taskAttributes/status/status.api.service';
import { createStatus, fetchStatuses } from '@/features/taskAttributes/taskStatusSlice';
import { ALPHA_CHANNEL } from '@/shared/constants';
import logger from '@/utils/errorLogger';
import { phasesApiService } from '@/api/taskAttributes/phases/phases.api.service';
import { useAuthService } from '@/hooks/useAuth';
import useIsProjectManager from '@/hooks/useIsProjectManager';

const EnhancedKanbanCreateSection: React.FC = () => {
  const { t } = useTranslation('kanban-board');

  const { projectId, project } = useAppSelector(state => state.projectReducer);
  const groupBy = useAppSelector(state => state.enhancedKanbanReducer.groupBy);
  const { statusCategories, status: existingStatuses } = useAppSelector(
    state => state.taskStatusReducer
  );
  const isGuestProjectMember = Boolean(project?.is_guest);

  const dispatch = useAppDispatch();
  const isOwnerorAdmin = useAuthService().isOwnerOrAdmin();
  const isProjectManager = useIsProjectManager();

  const [isAdding, setIsAdding] = useState(false);
  const [sectionName, setSectionName] = useState('');
  const [selectedCategoryId, setSelectedCategoryId] = useState<string>('');
  const inputRef = useRef<InputRef>(null);
  const formRef = useRef<HTMLDivElement>(null);

  // Focus input when adding
  useEffect(() => {
    if (isAdding && inputRef.current) {
      inputRef.current.focus();
      inputRef.current.select();
    }
  }, [isAdding]);

  // Close on outside click
  useEffect(() => {
    if (!isAdding) return;
    const handleClickOutside = (event: MouseEvent) => {
      if (formRef.current && !formRef.current.contains(event.target as Node)) {
        setIsAdding(false);
        setSectionName('');
        setSelectedCategoryId('');
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, [isAdding]);

  // Don't show for priority/assignee grouping, guest project members, or users without permissions
  if (
    groupBy === IGroupBy.PRIORITY ||
    groupBy === IGroupBy.ASSIGNEE ||
    isGuestProjectMember ||
    (!isOwnerorAdmin && !isProjectManager)
  ) {
    return null;
  }

  const getUniqueSectionName = (baseName: string): string => {
    // Check if the base name already exists
    const existingNames = existingStatuses
      .map(status => status.name?.toLowerCase())
      .filter(Boolean);

    if (!existingNames.includes(baseName.toLowerCase())) {
      return baseName;
    }

    // If the base name exists, add a number suffix while respecting the 50-char limit
    let counter = 1;
    let newName = '';

    do {
      const suffix = ` (${counter})`;
      const trimmedBaseName = baseName.trim();
      let namePrefix = trimmedBaseName;
      if (groupBy === IGroupBy.STATUS) {
        namePrefix = Array.from(trimmedBaseName)
          .slice(0, Math.max(1, 50 - Array.from(suffix).length))
          .join('');
      }
      newName = `${namePrefix}${suffix}`;
      counter++;
    } while (existingNames.includes(newName.toLowerCase()));

    return newName;
  };

  const handleAddSection = async () => {
    setIsAdding(true);
    setSectionName('');
    // Default to first category if available
    if (
      statusCategories &&
      statusCategories.length > 0 &&
      typeof statusCategories[0].id === 'string'
    ) {
      setSelectedCategoryId(statusCategories[0].id);
    } else {
      setSelectedCategoryId('');
    }
  };

  const handleCreateSection = async () => {
    if (!sectionName.trim() || !projectId) return;
    const name = getUniqueSectionName(sectionName.trim());
    if (groupBy === IGroupBy.STATUS && selectedCategoryId) {
      const body = {
        name,
        project_id: projectId,
        category_id: selectedCategoryId,
      };
      try {
        const response = await dispatch(
          createStatus({ body, currentProjectId: projectId })
        ).unwrap();
        if (response.done && response.body) {
          dispatch(fetchEnhancedKanbanGroups(projectId));
          dispatch(fetchStatuses(projectId));
        }
      } catch (error) {
        logger.error('Failed to create status:', error);
      }
    }
    if (groupBy === IGroupBy.PHASE) {
      try {
        const response = await phasesApiService.addPhaseOption(projectId, name);
        if (response.done && response.body) {
          dispatch(fetchEnhancedKanbanGroups(projectId));
        }
      } catch (error) {
        logger.error('Failed to create phase:', error);
      }
    }
    setIsAdding(false);
    setSectionName('');
    setSelectedCategoryId('');
  };

  const handleInputKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      handleCreateSection();
    } else if (e.key === 'Escape') {
      setIsAdding(false);
      setSectionName('');
      setSelectedCategoryId('');
    }
  };

  const addLabel =
    groupBy === IGroupBy.PHASE
      ? t('addPhase', { defaultValue: 'Add phase' })
      : t('addStatus', { defaultValue: 'Add status' });

  if (!isAdding) {
    return (
      <button type="button" className="kb-add-group" onClick={handleAddSection}>
        <Plus size={17} aria-hidden />
        {addLabel}
      </button>
    );
  }

  return (
    <div ref={formRef} className="kb-new kb-new-group">
      <Input
        ref={inputRef}
        value={sectionName}
        maxLength={50}
        placeholder={addLabel}
        aria-label={addLabel}
        onChange={e => setSectionName(e.target.value)}
        onKeyDown={handleInputKeyDown}
      />
      {/* Which kind of status it is (to do, doing, done) */}
      {groupBy === IGroupBy.STATUS && !!statusCategories?.length && (
        <Select
          value={selectedCategoryId || undefined}
          onChange={setSelectedCategoryId}
          // Inside this box, so picking one doesn't count as a click outside
          getPopupContainer={trigger => trigger.parentElement as HTMLElement}
          aria-label={t('changeCategory')}
          options={statusCategories
            .filter(category => typeof category.id === 'string')
            .map(category => ({
              value: category.id,
              label: <Badge color={category.color_code} text={category.name} />,
            }))}
        />
      )}
      <div className="kb-new__actions">
        <Button
          size="small"
          onClick={() => {
            setIsAdding(false);
            setSectionName('');
            setSelectedCategoryId('');
          }}
        >
          {t('cancel')}
        </Button>
        <Button
          type="primary"
          size="small"
          onClick={handleCreateSection}
          disabled={!sectionName.trim()}
        >
          {addLabel}
        </Button>
      </div>
    </div>
  );
};

export default React.memo(EnhancedKanbanCreateSection);
