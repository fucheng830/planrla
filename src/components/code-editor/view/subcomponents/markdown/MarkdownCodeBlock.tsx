import { useState } from 'react';
import type { ComponentProps } from 'react';
import { Prism as SyntaxHighlighter } from 'react-syntax-highlighter';
import { oneDark as prismOneDark, oneLight as prismOneLight  } from 'react-syntax-highlighter/dist/esm/styles/prism';

import { copyTextToClipboard } from '../../../../../utils/clipboard';
import { useCodeEditorSettings } from '../../../hooks/useCodeEditorSettings';

type MarkdownCodeBlockProps = {
  inline?: boolean;
  node?: unknown;
} & ComponentProps<'code'>;

export default function MarkdownCodeBlock({
  inline,
  className,
  children,
  node: _node,
  ...props
}: MarkdownCodeBlockProps) {
  const { isDarkMode: isDark } = useCodeEditorSettings();
  const [copied, setCopied] = useState(false);
  const rawContent = Array.isArray(children) ? children.join('') : String(children ?? '');
  const looksMultiline = /[\r\n]/.test(rawContent);
  const shouldRenderInline = inline || !looksMultiline;

  if (shouldRenderInline) {
    return (
      <code
        className={`whitespace-pre-wrap break-words ${className || ''}`}
        {...props}
      >
        {children}
      </code>
    );
  }

  const languageMatch = /language-(\w+)/.exec(className || '');
  const language = languageMatch ? languageMatch[1] : 'text';

  // REQ-072 — 代码块对齐 Orca:圆角 8px、内边距 14px 18px、深浅色各自底色
  // (浅色用 oneLight 语法主题,深色维持 oneDark),语言标签/复制按钮走 token。
  return (
    <div className="group relative my-2">
      {language !== 'text' && (
        <div className="absolute left-4 top-2.5 z-10 text-[10px] font-medium uppercase tracking-wide text-muted-foreground/70">{language}</div>
      )}

      <button
        type="button"
        onClick={() =>
          copyTextToClipboard(rawContent).then((success) => {
            if (success) {
              setCopied(true);
              setTimeout(() => setCopied(false), 2000);
            }
          })}
        className="absolute right-3 top-2.5 z-10 rounded-md border border-border bg-card px-2 py-1 text-xs text-muted-foreground opacity-0 transition-opacity hover:bg-accent hover:text-foreground group-hover:opacity-100"
      >
        {copied ? 'Copied!' : 'Copy'}
      </button>

      <SyntaxHighlighter
        language={language}
        style={isDark ? prismOneDark : prismOneLight}
        customStyle={{
          margin: 0,
          borderRadius: '8px',
          fontSize: '0.875rem',
          border: '1px solid var(--md-hr-ink, transparent)',
          background: 'var(--md-code-bg-strong, transparent)',
          padding: language !== 'text' ? '2rem 1rem 1rem 1rem' : '1rem',
        }}
      >
        {rawContent}
      </SyntaxHighlighter>
    </div>
  );
}
