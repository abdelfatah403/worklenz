import React, { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation } from 'react-router-dom';

import { Modal, notification } from '@/shared/antd-imports';
import { useAppSelector } from '@/hooks/useAppSelector';
import { useGetPersonalTodosQuery } from '@/api/home-page/personal-todos.api.service';
import TodoAddBox, { TodoAddBoxHandle } from './TodoAddBox';
import './todo-list.css';

/** Fired by "+ New › To-do" (and anything else) to open the quick add window. */
export const QUICK_TODO_EVENT = 'worklenz:quick-todo';

export const openQuickTodo = () => window.dispatchEvent(new Event(QUICK_TODO_EVENT));

const isTyping = (el: EventTarget | null) => {
  const node = el as HTMLElement | null;
  if (!node) return false;
  if (node.isContentEditable) return true;
  return /^(INPUT|TEXTAREA|SELECT)$/.test(node.tagName) || !!node.closest?.('[contenteditable="true"], .ant-select, .ant-picker');
};

/**
 * Adds a to-do from any page: press T (when not typing) or use + New › To-do. The Todo List page
 * has its own box, so T there jumps to it instead.
 */
const TodoQuickCapture: React.FC = () => {
  const { t } = useTranslation('home');
  const location = useLocation();
  const themeMode = useAppSelector(state => state.themeReducer.mode);
  const [open, setOpen] = useState(false);
  const boxRef = useRef<TodoAddBoxHandle>(null);
  const onTodoPage = location.pathname.startsWith('/worklenz/home/todo');
  const { data } = useGetPersonalTodosQuery(undefined, { skip: !open });
  const lists = data?.body?.lists ?? [];

  // Focus as soon as the box exists, so the first letters typed are not lost to the opening animation.
  useEffect(() => {
    if (!open) return;
    const id = window.setTimeout(() => boxRef.current?.focus(), 30);
    return () => window.clearTimeout(id);
  }, [open]);

  useEffect(() => {
    const show = () => setOpen(true);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 't' && e.key !== 'T') return;
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || e.repeat) return;
      if (isTyping(e.target) || document.querySelector('.ant-modal-wrap:not([style*="display: none"]) .ant-modal')) return;
      if (onTodoPage) {
        e.preventDefault();
        (document.querySelector('.todo-page .todo-add__input') as HTMLInputElement | null)?.focus();
        return;
      }
      e.preventDefault();
      setOpen(true);
    };
    window.addEventListener(QUICK_TODO_EVENT, show);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener(QUICK_TODO_EVENT, show);
      window.removeEventListener('keydown', onKey);
    };
  }, [onTodoPage]);

  return (
    <Modal
      open={open}
      onCancel={() => setOpen(false)}
      footer={null}
      closable={false}
      width={560}
      className="todo-quick"
      destroyOnHidden
      title={null}
      // The window takes focus as it opens; hand it to the box once it is in.
      afterOpenChange={isOpen => isOpen && boxRef.current?.focus()}
      aria-label={t('todoPage.quickTitle')}
    >
      <div className={`todo-quick__body${themeMode === 'dark' ? ' todo-quick__body--dark' : ''}`}>
        <TodoAddBox
          ref={boxRef}
          lists={lists}
          autoFocus
          compact
          onEscape={() => setOpen(false)}
          onAdded={todo => {
            setOpen(false);
            notification.success({
              message: t('todoPage.addedToast', { name: todo.name }),
              placement: 'bottomRight',
              duration: 3,
            });
          }}
        />
        <div className="todo-quick__foot">
          <span>{t('todoPage.quickHint')}</span>
          <Link to="/worklenz/home/todo" onClick={() => setOpen(false)}>
            {t('todoPage.openTodoList')}
          </Link>
        </div>
      </div>
    </Modal>
  );
};

export default TodoQuickCapture;
