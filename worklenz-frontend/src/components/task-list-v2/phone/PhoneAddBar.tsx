import React, { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { Plus } from 'lucide-react';
import useCreateTaskInGroup from '@/hooks/useCreateTaskInGroup';
import { Task } from '@/types/task-management.types';
import { isSoftwareProjectType } from '@/lib/project/software-project';
import { useAppSelector } from '@/hooks/useAppSelector';

export interface PhoneAddGroup {
  id: string;
  name: string;
  color: string;
}

interface PhoneAddBarProps {
  groups: PhoneAddGroup[];
  /** The group in view: new tasks go there unless another one is picked. */
  viewedGroupId: string | null;
  groupType: string;
  projectId: string;
  /** Software boards filtered to one sprint: new tasks join it, so they stay in view. */
  phaseId?: string;
  onCreated?: (task: Task, groupId: string) => void;
}

/** Phones: the "Add a task" box along the bottom of the screen. */
const PhoneAddBar: React.FC<PhoneAddBarProps> = ({
  groups,
  viewedGroupId,
  groupType,
  projectId,
  phaseId,
  onCreated,
}) => {
  const { t } = useTranslation('phone-task-list');
  const projectType = useAppSelector(state => state.projectReducer.project?.project_type);
  const [name, setName] = useState('');
  const [focused, setFocused] = useState(false);
  const [pickedGroupId, setPickedGroupId] = useState<string | null>(null);
  const { createTask, creatingTask } = useCreateTaskInGroup();
  const inputRef = useRef<HTMLInputElement>(null);

  const group =
    groups.find(item => item.id === (pickedGroupId ?? viewedGroupId)) ?? groups[0];
  if (!group) return null;

  const submit = (event: React.FormEvent) => {
    event.preventDefault();
    if (!name.trim()) {
      inputRef.current?.focus();
      return;
    }
    createTask({
      name,
      projectId,
      groupType,
      groupValue: group.id,
      issueType: isSoftwareProjectType(projectType) ? 'task' : undefined,
      phaseId,
      onCreated: task => {
        setName('');
        onCreated?.(task, group.id);
      },
    });
  };

  return createPortal(
    <form className="pt-add" onSubmit={submit}>
      {focused && groups.length > 1 && (
        <div
          className="pt-add__groups"
          role="radiogroup"
          aria-label={t('addTo', { defaultValue: 'Add to' })}
        >
          {groups.map(item => (
            <button
              key={item.id}
              type="button"
              role="radio"
              aria-checked={item.id === group.id}
              className={item.id === group.id ? 'is-selected' : undefined}
              // Keep the keyboard open
              onPointerDown={event => event.preventDefault()}
              onMouseDown={event => event.preventDefault()}
              onClick={() => setPickedGroupId(item.id)}
            >
              <i style={{ background: item.color }} aria-hidden />
              {item.name}
            </button>
          ))}
        </div>
      )}
      <div className="pt-add__box">
        <input
          ref={inputRef}
          value={name}
          maxLength={250}
          enterKeyHint="done"
          placeholder={t('addTaskTo', { defaultValue: 'Add a task to {{group}}', group: group.name })}
          aria-label={t('addTaskTo', { defaultValue: 'Add a task to {{group}}', group: group.name })}
          onChange={event => setName(event.target.value)}
          onFocus={() => {
            // Typing scrolls the page: stay on the group that was in view
            setPickedGroupId(group.id);
            setFocused(true);
          }}
          onBlur={() => {
            setFocused(false);
            if (!name.trim()) setPickedGroupId(null);
          }}
        />
        <button
          type="submit"
          disabled={creatingTask}
          aria-label={t('addTask', { defaultValue: 'Add task' })}
          onMouseDown={event => event.preventDefault()}
        >
          <Plus size={20} />
        </button>
      </div>
    </form>,
    document.body
  );
};

export default PhoneAddBar;
