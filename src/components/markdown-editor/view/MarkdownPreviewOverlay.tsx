// src/components/markdown-editor/view/MarkdownPreviewOverlay.tsx
//
// REQ-072 复验（Archie 2026-12-05）— 对话内点 .md 引用的纯 Markdown 预览浮层。
// 与 MarkdownEditorPanel（完整编辑器：目录树+CodeMirror+AI 选段改）不同：
// 这里只有「极简头部（文件名+关闭）+ .md-prose 渲染正文」，只读。
// 复用 REQ-047 的 readFile API 与 REQ-072 的 .md-prose Orca 样式；不换渲染库。

import { useCallback, useEffect, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { FileText, X } from 'lucide-react';

import MarkdownPreview from '../../code-editor/view/subcomponents/markdown/MarkdownPreview';

type MarkdownPreviewOverlayProps = {
  /** 项目根相对 POSIX 路径（也接受绝对路径，readFile 两种都认）。 */
  filePath: string;
  /** DB projectId（readFile 用它组 /api/projects/:id/file）。 */
  projectId: string;
  onClose: () => void;
};

type LoadState =
  | { phase: 'loading' }
  | { phase: 'error'; message: string }
  | { phase: 'ready'; content: string };

/**
 * 纯预览浮层（portal）。Esc/遮罩点击/X 关闭；无目录树、无编辑工具栏、
 * 无 AI 选段改——阅读场景轻量入口，Archie 复验要求。
 */
export function MarkdownPreviewOverlay({ filePath, projectId, onClose }: MarkdownPreviewOverlayProps) {
  const { t } = useTranslation('markdownEditor');
  const [state, setState] = useState<LoadState>({ phase: 'loading' });

  const fileName = filePath.replace(/\\/g, '/').split('/').pop() || filePath;

  useEffect(() => {
    let cancelled = false;
    setState({ phase: 'loading' });
    (async () => {
      try {
        const res = await import('../../../utils/api').then((m) => m.api.readFile(projectId, filePath));
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = (await res.json()) as { content?: string };
        if (!cancelled) setState({ phase: 'ready', content: data.content ?? '' });
      } catch (e) {
        if (!cancelled) setState({ phase: 'error', message: e instanceof Error ? e.message : String(e) });
      }
    })();
    return () => { cancelled = true; };
  }, [filePath, projectId]);

  useEffect(() => {
    const handler = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [onClose]);

  const stop = useCallback((e: React.MouseEvent) => e.stopPropagation(), []);

  if (typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="modal-backdrop fixed inset-0 z-[9998] flex items-center justify-center bg-background/70 p-4 backdrop-blur-sm"
      onClick={onClose}
      data-md-preview-overlay
    >
      <div
        className="flex h-[86vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-border bg-card shadow-lg"
        onClick={stop}
        role="dialog"
        aria-label={`${fileName} preview`}
      >
        {/* 极简头部:文件名 + 关闭(无编辑工具栏/无目录树) */}
        <div className="flex flex-shrink-0 items-center justify-between border-b border-border px-4 py-2.5">
          <div className="flex min-w-0 items-center gap-2">
            <FileText className="h-4 w-4 flex-shrink-0 text-muted-foreground" />
            <span className="truncate text-sm font-medium" title={filePath}>{fileName}</span>
            <span className="flex-shrink-0 rounded bg-muted px-1.5 py-0.5 text-[10px] uppercase tracking-wide text-muted-foreground">
              {t('previewBadge', { defaultValue: 'Preview' })}
            </span>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label={t('close')}
            className="ds-focus-ring flex h-7 w-7 flex-shrink-0 items-center justify-center rounded-md text-muted-foreground hover:bg-accent hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* 正文:.md-prose Orca 排版,只读渲染 */}
        <div className="min-h-0 flex-1 overflow-y-auto bg-background">
          {state.phase === 'loading' && (
            <div className="flex h-full items-center justify-center text-sm text-muted-foreground">
              {t('loading')}
            </div>
          )}
          {state.phase === 'error' && (
            <div className="flex h-full flex-col items-center justify-center gap-2 px-6 text-center">
              <span className="text-sm text-destructive">{t('loadError')}: {state.message}</span>
            </div>
          )}
          {state.phase === 'ready' && (
            <div className="md-prose mx-auto max-w-4xl px-8 py-6">
              <MarkdownPreview content={state.content} />
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body,
  );
}

export default MarkdownPreviewOverlay;
