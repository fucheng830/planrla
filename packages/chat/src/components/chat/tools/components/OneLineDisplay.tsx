import React, { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { FileText, Search, Terminal, type LucideIcon } from 'lucide-react';
import { copyTextToClipboard } from '../../../../utils/clipboard';
import { ToolStatusBadge } from './ToolStatusBadge';
import type { ToolStatus } from './ToolStatusBadge';

type ActionType = 'copy' | 'open-file' | 'jump-to-results' | 'none';

interface OneLineDisplayProps {
  toolName: string;
  icon?: string;
  label?: string;
  value: string;
  secondary?: string;
  action?: ActionType;
  onAction?: () => void;
  style?: string;
  wrapText?: boolean;
  colorScheme?: {
    primary?: string;
    secondary?: string;
    background?: string;
    border?: string;
    icon?: string;
  };
  resultId?: string;
  toolResult?: any;
  toolId?: string;
  status?: ToolStatus;
  category?: string;
}

const dotColorMap: Record<string, string> = {
  // ZCode 轨迹色标 token:深浅两态由 CSS 变量切换,不再硬编码 Tailwind 色板。
  edit: 'bg-[hsl(var(--traj-tool))]',
  search: 'bg-[hsl(var(--traj-search))]',
  bash: 'bg-[hsl(var(--traj-bash))]',
  todo: 'bg-[hsl(var(--traj-reasoning))]',
  task: 'bg-[hsl(var(--traj-reasoning))]',
  agent: 'bg-[hsl(var(--traj-agent))]',
  plan: 'bg-[hsl(var(--traj-reasoning))]',
  skill: 'bg-[hsl(var(--traj-reasoning))]',
  question: 'bg-primary',
  default: 'bg-border',
};

const categoryIconMap: Record<string, LucideIcon> = {
  read: FileText,
  search: Search,
  bash: Terminal,
};

const ToolIconBadge: React.FC<{ icon: LucideIcon }> = ({ icon: Icon }) => (
  <span className="flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-[5px] bg-primary/10 text-primary">
    <Icon className="h-3.5 w-3.5" aria-hidden="true" />
  </span>
);

const CardShell: React.FC<{ children: React.ReactNode; className?: string }> = ({ children, className = '' }) => (
  <div className={`group my-2 overflow-hidden rounded-[10px] border border-border bg-card shadow-sm ${className}`}>
    {children}
  </div>
);

const CardHeader: React.FC<{ dotColor?: string; icon: LucideIcon; toolName: string; label?: string; children?: React.ReactNode }> = ({
  dotColor,
  icon,
  toolName,
  label,
  children,
}) => (
  <div className="flex items-center gap-[9px] border-b border-border bg-card px-3 py-2 text-[13px]">
    <ToolIconBadge icon={icon} />
    {dotColor && <span className={`h-2 w-2 flex-shrink-0 rounded-full ${dotColor}`} />}
    <span className="flex-shrink-0 font-mono text-xs font-semibold text-muted-foreground">{label || toolName}</span>
    {children}
  </div>
);

/**
 * Unified one-line display for simple tool inputs and results
 * Used by: Bash, Read, Grep/Glob (minimized), TodoRead, etc.
 */
export const OneLineDisplay: React.FC<OneLineDisplayProps> = ({
  toolName,
  icon,
  label,
  value,
  secondary,
  action = 'none',
  onAction,
  style,
  colorScheme = {
    primary: 'text-foreground',
    secondary: 'text-muted-foreground',
    background: '',
    border: 'border-border',
    icon: 'text-muted-foreground',
  },
  toolResult,
  toolId,
  status,
  category,
}) => {
  const { t } = useTranslation('chat');
  const displayLabel = toolName === 'Skill'
    ? t('tools.callSkill', { defaultValue: label || toolName })
    : label || toolName;
  const [copied, setCopied] = useState(false);
  // 长命令默认截断为一行（收起态），点击命令区才展开全文。
  // wrapText 配置不再决定初始态——否则一条多行 curl 就占三四行。
  const [expanded, setExpanded] = useState(false);
  const isTerminal = style === 'terminal';

  const handleAction = async () => {
    if (action === 'copy' && value) {
      const didCopy = await copyTextToClipboard(value);
      if (!didCopy) return;
      setCopied(true);
      setTimeout(() => setCopied(false), 2000);
    } else if (onAction) {
      onAction();
    }
  };

  const dotColor = dotColorMap[category || 'default'] || dotColorMap.default;
  const CategoryIcon = icon === 'terminal'
    ? Terminal
    : categoryIconMap[category || ''] || FileText;

  const renderCopyButton = () => (
    <button
      onClick={handleAction}
      className="ml-auto flex-shrink-0 text-muted-foreground transition-all hover:text-foreground"
      title={t('codeBlock.copy')}
      aria-label={t('codeBlock.copy')}
    >
      {copied ? (
        <svg className="h-3 w-3 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M5 13l4 4L19 7" />
        </svg>
      ) : (
        <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
          <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M8 16H6a2 2 0 01-2-2V6a2 2 0 012-2h8a2 2 0 012 2v2m-6 12h8a2 2 0 002-2v-8a2 2 0 00-2-2h-8a2 2 0 00-2 2v8a2 2 0 002 2z" />
        </svg>
      )}
    </button>
  );

  // Terminal style: dark card with a command block
  if (isTerminal) {
    return (
      <CardShell>
        <CardHeader dotColor={dotColor} icon={CategoryIcon} toolName={toolName} label={displayLabel}>
          {status && <ToolStatusBadge status={status} className="ml-auto" />}
          {action === 'copy' && renderCopyButton()}
        </CardHeader>
        <div className="px-3 py-2">
          <div className="rounded bg-gray-900 px-3 py-2 dark:bg-black">
            <code
              onClick={() => setExpanded((v) => !v)}
              title={expanded
                ? t('toolDisplay.collapseCommand', { defaultValue: '点击收起' })
                : t('toolDisplay.expandCommand', { defaultValue: '点击展开完整命令' })}
              className={`block cursor-pointer font-mono text-xs text-green-400 ${expanded ? 'whitespace-pre-wrap break-all' : 'truncate'}`}
            >
              <span className="select-none text-green-600 dark:text-green-500">$ </span>{value}
            </code>
          </div>
          {secondary && (
            <div className="mt-1.5 text-[11px] italic text-muted-foreground/60">
              {secondary}
            </div>
          )}
        </div>
      </CardShell>
    );
  }

  // File open style
  if (action === 'open-file') {
    const displayName = value.split('/').pop() || value;
    return (
      <CardShell>
        <div className="flex items-center gap-[9px] px-3 py-2 text-[13px]">
          <ToolIconBadge icon={CategoryIcon} />
          <span className={`h-2 w-2 flex-shrink-0 rounded-full ${dotColor}`} />
          <span className="flex-shrink-0 font-mono text-xs font-semibold text-muted-foreground">{displayLabel}</span>
          <span className="text-xs text-muted-foreground/40">/</span>
          <button
            onClick={handleAction}
            className="min-w-0 flex-1 truncate text-left text-xs text-muted-foreground transition-colors hover:text-primary hover:underline"
            title={value}
          >
            {displayName}
          </button>
          {status && <ToolStatusBadge status={status} className="ml-auto" />}
        </div>
      </CardShell>
    );
  }

  // Search / jump-to-results style
  if (action === 'jump-to-results') {
    return (
      <CardShell>
        <div className="flex items-center gap-[9px] px-3 py-2 text-[13px]">
          <ToolIconBadge icon={CategoryIcon} />
          <span className={`h-2 w-2 flex-shrink-0 rounded-full ${dotColor}`} />
          <span className="flex-shrink-0 font-mono text-xs font-semibold text-muted-foreground">{displayLabel}</span>
          <span className="text-xs text-muted-foreground/40">/</span>
          <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={value}>
            {value}
          </span>
          {secondary && (
            <span className="flex-shrink-0 text-xs italic text-muted-foreground/60">
              {secondary}
            </span>
          )}
          {status && <ToolStatusBadge status={status} className="ml-auto" />}
          {toolResult && (
            <a
              href={`#tool-result-${toolId}`}
              className="ml-1 flex flex-shrink-0 items-center gap-0.5 text-[11px] text-primary transition-colors hover:text-primary/80"
            >
              <svg className="h-3 w-3" fill="none" stroke="currentColor" viewBox="0 0 24 24">
                <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M19 9l-7 7-7-7" />
              </svg>
            </a>
          )}
        </div>
      </CardShell>
    );
  }

  // Default one-line style
  return (
    <CardShell>
      <div className={`flex items-center gap-[9px] px-3 py-2 text-[13px] ${colorScheme.background || ''}`}>
        <ToolIconBadge icon={CategoryIcon} />
        <span className={`h-2 w-2 flex-shrink-0 rounded-full ${dotColor}`} />
        {(label || toolName) && (
          <span className="flex-shrink-0 font-mono text-xs font-semibold text-muted-foreground">{label || toolName}</span>
        )}
        {(label || toolName) && (
          <span className="flex-shrink-0 font-mono text-xs font-semibold text-muted-foreground">{displayLabel}</span>
        )}
        {(label || toolName) && (
          <span className="text-xs text-muted-foreground/40">/</span>
        )}
        <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground" title={value}>
          {value}
        </span>
        {secondary && (
          <span className={`flex-shrink-0 text-xs ${colorScheme.secondary} italic`}>
            {secondary}
          </span>
        )}
        {status && <ToolStatusBadge status={status} className="ml-auto" />}
        {action === 'copy' && renderCopyButton()}
      </div>
    </CardShell>
  );
};
