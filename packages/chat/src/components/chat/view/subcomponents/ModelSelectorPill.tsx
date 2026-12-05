import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronDown } from 'lucide-react';

import SessionProviderLogo from '../../../llm-logo-provider/SessionProviderLogo';
import type {
  LLMProvider,
  ProviderModelOption,
  ProviderModelsDefinition,
  ProviderReasoningEffort,
} from '../../../../types/app';

/** REQ-072: 模型值推断强度后缀（`<id>|reasoning=<effort>`，与 server 侧约定一致）。 */
const REASONING_SUFFIX_PATTERN = /\|reasoning=([A-Za-z0-9_-]*)$/;

const splitModelReasoningSuffix = (rawValue: string): { model: string; reasoning: string | null } => {
  const match = REASONING_SUFFIX_PATTERN.exec(rawValue);
  if (!match) return { model: rawValue, reasoning: null };
  return { model: rawValue.slice(0, match.index), reasoning: match[1] || null };
};

const PROVIDER_NAMES: Record<LLMProvider, string> = {
  claude: 'Claude',
  cursor: 'Cursor',
  codex: 'Codex',
  gemini: 'Gemini',
  opencode: 'OpenCode',
  kimi: 'Kimi',
  zcode: 'ZCode',
};

type ModelSelectorPillProps = {
  provider: LLMProvider;
  currentModel: string;
  catalog: Partial<Record<LLMProvider, ProviderModelsDefinition>>;
  onSelect: (provider: LLMProvider, model: string) => void;
};

/** Codex 输入器右下角模型选择胶囊(REQ-070 对齐 Orca):ghost 触发器 + w-96 命令面板弹层。 */
export default function ModelSelectorPill({ provider, currentModel, catalog, onSelect }: ModelSelectorPillProps) {
  const { t } = useTranslation('chat');
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const panelRef = useRef<HTMLDivElement>(null);
  const [panelStyle, setPanelStyle] = useState<{ bottom: number; left: number } | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [highlightIndex, setHighlightIndex] = useState(0);

  const toggleOpen = () => {
    if (!open && rootRef.current) {
      const rect = rootRef.current.getBoundingClientRect();
      // fixed 定位绕开输入器 overflow:hidden 的裁剪;面板底边贴按钮上方 8px(沿用 REQ-060 方案)
      setPanelStyle({ bottom: window.innerHeight - rect.top + 8, left: rect.right - 384 });
    }
    setOpen((v) => !v);
  };

  // REQ-070:ArrowDown 从触发器打开并聚焦搜索框,焦点随即入面板
  const onTriggerKeyDown = (event: React.KeyboardEvent<HTMLButtonElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      if (!open) toggleOpen();
    }
  };

  useEffect(() => {
    if (!open) {
      setSearchQuery('');
      setHighlightIndex(0);
      return;
    }
    searchRef.current?.focus();
  }, [open]);

  useEffect(() => {
    if (!open) return;
    const onDocClick = (event: MouseEvent) => {
      if (
        rootRef.current &&
        !rootRef.current.contains(event.target as Node)
      ) {
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', onDocClick);
    return () => document.removeEventListener('mousedown', onDocClick);
  }, [open]);

  const options = useMemo(() => catalog[provider]?.OPTIONS ?? [], [catalog, provider]);
  const filteredOptions = useMemo(() => {
    const query = searchQuery.trim().toLowerCase();
    if (!query) return options;
    return options.filter(
      (o) =>
        o.label.toLowerCase().includes(query) ||
        (o.description ?? '').toLowerCase().includes(query),
    );
  }, [options, searchQuery]);

  // REQ-072: currentModel 可带 `|reasoning=<effort>` 后缀（分段器写回）。
  const currentBaseModel = useMemo(
    () => splitModelReasoningSuffix(currentModel).model,
    [currentModel],
  );
  const currentReasoning = useMemo(
    () => splitModelReasoningSuffix(currentModel).reasoning,
    [currentModel],
  );

  const currentLabel = useMemo(
    () => options.find((o) => o.value === currentBaseModel)?.label || currentBaseModel,
    [options, currentBaseModel],
  );

  // REQ-072: 当前选中模型的推断强度档位；无档位（空数组/缺失）时整段隐藏。
  // 目录行 value 可能带 size 后缀（glm/glm-5.3-flash[1m]），直配失败时剥后缀再匹配（与 server 合并层同约定）。
  const currentReasoningEfforts = useMemo<ProviderReasoningEffort[]>(() => {
    const direct = options.find((o) => o.value === currentBaseModel);
    if (direct) return direct.reasoningEfforts ?? [];
    const baseId = currentBaseModel.replace(/\[[^\]]+\]$/, '');
    const base = baseId !== currentBaseModel ? options.find((o) => o.value === baseId) : undefined;
    return base?.reasoningEfforts ?? [];
  }, [options, currentBaseModel]);

  useEffect(() => {
    setHighlightIndex((previous) =>
      previous < filteredOptions.length ? previous : 0,
    );
  }, [filteredOptions.length]);

  const confirmOption = (option: ProviderModelOption) => {
    // REQ-072: 切模型保留已有推断强度后缀（同模型在代理目录有档位时）。
    const efforts = option.reasoningEfforts ?? [];
    const keepReasoning = currentReasoning && efforts.some((e) => e.value === currentReasoning);
    onSelect(provider, keepReasoning ? `${option.value}|reasoning=${currentReasoning}` : option.value);
    setOpen(false);
    triggerRef.current?.focus();
  };

  // REQ-072: 分段器单选写回——同一 active-model 存储通道（onSelect），value 带 reasoning 后缀。
  const selectReasoningEffort = (effort: ProviderReasoningEffort) => {
    onSelect(provider, `${currentBaseModel}|reasoning=${effort.value}`);
  };

  // REQ-070:↑↓ 循环选择、Enter 确认、Escape 关闭回触发器
  const handlePanelKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowDown') {
      event.preventDefault();
      setHighlightIndex((previous) =>
        filteredOptions.length === 0 ? 0 : (previous + 1) % filteredOptions.length,
      );
      return;
    }
    if (event.key === 'ArrowUp') {
      event.preventDefault();
      setHighlightIndex((previous) =>
        filteredOptions.length === 0
          ? 0
          : (previous - 1 + filteredOptions.length) % filteredOptions.length,
      );
      return;
    }
    if (event.key === 'Enter') {
      event.preventDefault();
      const chosen = filteredOptions[highlightIndex];
      if (chosen) confirmOption(chosen);
      return;
    }
    if (event.key === 'Escape') {
      event.preventDefault();
      event.stopPropagation();
      setOpen(false);
      triggerRef.current?.focus();
    }
  };

  // REQ-072: 目录动态化后描述直接来自 option（settings 档位语义/代理目录），组件不再持 value→文案映射。
  const modelDescription = (option: ProviderModelOption): string => option.description ?? '';

  return (
    <div ref={rootRef} className="relative">
      <button
        ref={triggerRef}
        type="button"
        onClick={toggleOpen}
        onKeyDown={onTriggerKeyDown}
        aria-haspopup="listbox"
        aria-expanded={open}
        title={PROVIDER_NAMES[provider] ?? provider}
        className="flex h-7 items-center gap-1 rounded-full px-2 text-xs text-muted-foreground transition-colors hover:text-foreground"
      >
        <SessionProviderLogo provider={provider} className="h-3.5 w-3.5 shrink-0" />
        <span className="max-w-[140px] truncate font-medium">{PROVIDER_NAMES[provider] ?? provider}</span>
        <span className="max-w-[160px] truncate">{currentLabel}</span>
        <ChevronDown className="h-3 w-3 shrink-0 opacity-60" />
      </button>

      {open && (
        <div
          ref={panelRef}
          data-model-selector-panel
          onKeyDown={handlePanelKeyDown}
          className="fixed z-[60] flex max-h-[min(480px,calc(100vh-120px))] w-96 max-w-[calc(100vw-16px)] flex-col overflow-hidden rounded-xl border border-border bg-popover shadow-[0_8px_32px_hsl(0_0%_0%/0.14)]"
          style={panelStyle ? { bottom: panelStyle.bottom, left: Math.max(8, panelStyle.left) } : undefined}
        >
          <div className="p-1 pb-0">
            <input
              ref={searchRef}
              type="text"
              value={searchQuery}
              onChange={(event) => {
                setSearchQuery(event.target.value);
                setHighlightIndex(0);
              }}
              placeholder={t('input.modelSearchPlaceholder')}
              className="w-full rounded-md bg-transparent px-2 py-1.5 text-sm text-foreground outline-none placeholder:text-muted-foreground"
            />
          </div>
          <div className="min-h-0 flex-1 overflow-y-auto p-1" role="listbox" aria-label={t('input.modelSearchPlaceholder')}>
            {filteredOptions.length === 0 ? (
              <div className="px-2.5 py-1.5 text-xs text-muted-foreground" role="presentation">
                {t('providerSelection.noModels', { defaultValue: '暂无可用模型' })}
              </div>
            ) : (
              filteredOptions.map((o, index) => {
                const isSelected = o.value === currentBaseModel;
                const isHighlighted = index === highlightIndex;
                return (
                  <button
                    key={o.value}
                    type="button"
                    role="option"
                    aria-current={isSelected ? 'true' : undefined}
                    data-current={isSelected ? 'true' : undefined}
                    onMouseEnter={() => setHighlightIndex(index)}
                    onClick={() => confirmOption(o)}
                    className={`flex w-full flex-col gap-0.5 rounded-md px-2.5 py-1 text-left text-xs leading-4 transition-colors ${
                      isHighlighted ? 'bg-accent' : ''
                    } ${isSelected ? 'data-[current=true]:bg-accent' : ''}`}
                  >
                    <span className="flex min-w-0 items-center gap-2">
                      <span className="min-w-0 truncate text-foreground">{o.label}</span>
                      {isSelected && (
                        <Check className="ml-auto h-3 w-3 shrink-0 text-muted-foreground" />
                      )}
                    </span>
                    <span className="min-w-0 truncate text-[11px] leading-3.5 text-muted-foreground">
                      {modelDescription(o) || o.description}
                    </span>
                  </button>
                );
              })
            )}
          </div>
          {currentReasoningEfforts.length > 0 && (
            <div
              data-model-selector-efforts
              className="shrink-0 border-t border-border bg-popover p-1"
            >
              <div className="px-2.5 pb-1 text-[11px] text-muted-foreground">
                {t('input.modelReasoningLabel')}
              </div>
              <div role="radiogroup" aria-label={t('input.modelReasoningLabel')} className="flex flex-wrap gap-1 px-1 pb-1">
                {currentReasoningEfforts.map((effort) => {
                  const isEffortChecked = currentReasoning === effort.value
                    || (effort.default === true && !currentReasoning);
                  return (
                    <button
                      key={effort.value}
                      type="button"
                      role="radio"
                      aria-checked={isEffortChecked ? 'true' : 'false'}
                      onClick={() => selectReasoningEffort(effort)}
                      className={`rounded-full px-2 py-0.5 text-[11px] leading-4 transition-colors ${
                        isEffortChecked
                          ? 'bg-accent text-foreground'
                          : 'text-muted-foreground hover:text-foreground'
                      }`}
                    >
                      {effort.label}
                    </button>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
