import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Edit3, FolderTree, MoreHorizontal, Trash2 } from 'lucide-react';
import type { TFunction } from 'i18next';

type ProjectActionsMenuProps = {
  onBrowse: () => void;
  onRemove: () => void;
  onRename: () => void;
  t: TFunction;
  /** Optional trigger override — mobile cards use bigger touch targets. */
  triggerClassName?: string;
};

/** 参考图 25 的项目行设计:文件夹 + 项目名常驻,次级操作(重命名/浏览
 *  文件/移除项目)收进「…」菜单。菜单经 portal 挂到 body,不受侧栏
 *  overflow 裁剪。 */
export default function ProjectActionsMenu({ onBrowse, onRemove, onRename, t, triggerClassName }: ProjectActionsMenuProps) {
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuRef = useRef<HTMLDivElement>(null);
  const [position, setPosition] = useState<{ top: number; left: number } | null>(null);

  useEffect(() => {
    if (!position) return;
    menuRef.current?.querySelector<HTMLButtonElement>('button')?.focus();
    const closeOutside = (event: PointerEvent) => {
      const target = event.target as Node;
      if (!triggerRef.current?.contains(target) && !menuRef.current?.contains(target)) setPosition(null);
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.stopPropagation();
        setPosition(null);
        triggerRef.current?.focus();
      }
    };
    const close = () => setPosition(null);
    document.addEventListener('pointerdown', closeOutside);
    document.addEventListener('keydown', closeOnEscape);
    window.addEventListener('scroll', close, true);
    window.addEventListener('resize', close);
    return () => {
      document.removeEventListener('pointerdown', closeOutside);
      document.removeEventListener('keydown', closeOnEscape);
      window.removeEventListener('scroll', close, true);
      window.removeEventListener('resize', close);
    };
  }, [position]);

  const label = t('tooltips.projectActions', { defaultValue: 'More actions' });
  return (
    <>
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-expanded={Boolean(position)}
        aria-haspopup="menu"
        title={label}
        className={triggerClassName ?? 'flex h-6 w-6 flex-shrink-0 cursor-pointer items-center justify-center rounded text-workbench-subtle hover:bg-workbench-muted hover:text-workbench-ink'}
        onKeyDown={(event) => event.stopPropagation()}
        onClick={(event) => {
          event.stopPropagation();
          if (position) return setPosition(null);
          const rect = event.currentTarget.getBoundingClientRect();
          setPosition({
            left: Math.max(8, Math.min(rect.right - 224, window.innerWidth - 232)),
            top: Math.max(8, Math.min(rect.bottom + 4, window.innerHeight - 96)),
          });
        }}
      >
        <MoreHorizontal className="h-4 w-4" />
      </button>
      {position && createPortal(
        <div
          ref={menuRef}
          role="group"
          aria-label={label}
          className="fixed z-[100] w-56 rounded-md border border-workbench-border bg-workbench-raised p-1 shadow-lg"
          style={position}
          onClick={(event) => event.stopPropagation()}
          onKeyDown={(event) => { if (event.key !== 'Escape') event.stopPropagation(); }}
        >
          <button type="button" onClick={() => { setPosition(null); onRename(); }}
            className="flex w-full items-center gap-2 rounded px-2 py-2 text-left text-xs text-workbench-ink hover:bg-workbench-muted">
            <Edit3 className="h-4 w-4" />
            {t('tooltips.renameProject')}
          </button>
          <button type="button" onClick={() => { setPosition(null); onBrowse(); }}
            className="flex w-full items-center gap-2 rounded px-2 py-2 text-left text-xs text-workbench-ink hover:bg-workbench-muted">
            <FolderTree className="h-4 w-4" />
            {t('tooltips.openFileTree', { defaultValue: 'Browse files' })}
          </button>
          <button type="button" onClick={() => { setPosition(null); onRemove(); }}
            className="flex w-full items-center gap-2 rounded px-2 py-2 text-left text-xs text-workbench-ink hover:bg-workbench-muted">
            <Trash2 className="h-4 w-4" />
            {t('tooltips.deleteProject')}
          </button>
        </div>,
        document.body,
      )}
    </>
  );
}
