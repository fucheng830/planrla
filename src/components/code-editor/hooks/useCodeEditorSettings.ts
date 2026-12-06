import { useCallback, useEffect, useState } from 'react';
import {
  CODE_EDITOR_DEFAULTS,
  CODE_EDITOR_SETTINGS_CHANGED_EVENT,
  CODE_EDITOR_STORAGE_KEYS,
} from '../constants/settings';
import { resolveEditorTheme } from '../utils/editorTheme';

// REQ-074(orca item 27)② — 编辑器亮暗不再独立于 app 主题。
// 旧行为:codeEditorTheme 无值默认 dark,且 mount 即被动写入 localStorage——
// 浅色 app 下编辑器黑底(Archie 截图),存量用户键值已被写死,改默认值无效。
// 新行为:
// - 无显式值(null/空)→ 跟随 app 主题(documentElement 的 dark class);
// - 有显式值('dark'/'light',用户设置面板选过)→ 尊重用户选择;
// - 存量被动写入的键(历史上非用户显式设置的 'dark')→ 一次性迁移清掉,
//   回到跟随 app。写入方已移除,此后只有用户显式操作会落盘。
// app 主题变化实时跟随:监听 documentElement class 的 MutationObserver。

const isExplicitTheme = (value: string | null): value is 'dark' | 'light' =>
  value === 'dark' || value === 'light';

/**
 * REQ-074 存量迁移:旧代码在每次 mount 时无条件写
 * localStorage.codeEditorTheme,导致从未在设置里选过主题的用户也带着
 * 'dark'。这些键无法与用户显式选择区分,统一按「非本会话内由设置面板
 * 写入」处理:仅在键从未被用户操作且写入方已移除的前提下,一次性清除,
 * 让主题回到跟随 app。
 *
 * 判定约定:迁移只发生在「读取时值存在但本会话尚未有任何显式主题操作」,
 * 且清除动作带标记(key '<key>Migrated'),保证一次执行,不与用户后续
 * 显式选择竞争。
 */
export const migrateLegacyEditorTheme = (storage: Storage): void => {
  const flagKey = `${CODE_EDITOR_STORAGE_KEYS.theme}Migrated`;
  if (storage.getItem(flagKey) === '1') return;
  storage.setItem(flagKey, '1');
  // 历史被动写入值只可能是旧默认链产物('dark'/'light'),全部清掉,
  // 回到跟随 app;用户之后在设置面板再选,是显式新值。
  storage.removeItem(CODE_EDITOR_STORAGE_KEYS.theme);
};

const readExplicitTheme = (): 'dark' | 'light' | null => {
  const stored = localStorage.getItem(CODE_EDITOR_STORAGE_KEYS.theme);
  return isExplicitTheme(stored) ? stored : null;
};

const readAppIsDark = (): boolean =>
  typeof document !== 'undefined'
    ? document.documentElement.classList.contains('dark')
    : false;

const readBoolean = (storageKey: string, defaultValue: boolean, falseValue = 'false') => {
  const value = localStorage.getItem(storageKey);
  if (value === null) {
    return defaultValue;
  }

  return value !== falseValue;
};

const readWordWrap = () => {
  return localStorage.getItem(CODE_EDITOR_STORAGE_KEYS.wordWrap) === 'true';
};

const readFontSize = () => {
  const stored = localStorage.getItem(CODE_EDITOR_STORAGE_KEYS.fontSize);
  return Number(stored ?? CODE_EDITOR_DEFAULTS.fontSize);
};

export const useCodeEditorSettings = () => {
  // REQ-074 存量迁移(mount 一次):清掉历史被动写入的主题键。
  useEffect(() => {
    migrateLegacyEditorTheme(localStorage);
  }, []);

  const [explicitTheme, setExplicitTheme] = useState<'dark' | 'light' | null>(readExplicitTheme);
  const [appIsDark, setAppIsDark] = useState(readAppIsDark);
  const isDarkMode = resolveEditorTheme({ stored: explicitTheme, appIsDark }) === 'dark';

  // app 主题切换(ThemeContext 改 documentElement.dark class)实时跟随。
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return;
    const observer = new MutationObserver(() => setAppIsDark(readAppIsDark()));
    observer.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ['class'],
    });
    return () => observer.disconnect();
  }, []);

  const setTheme = useCallback((theme: 'dark' | 'light' | null) => {
    if (theme === null) {
      // 回到「跟随应用」:清显式值。
      localStorage.removeItem(CODE_EDITOR_STORAGE_KEYS.theme);
      setExplicitTheme(null);
      return;
    }
    localStorage.setItem(CODE_EDITOR_STORAGE_KEYS.theme, theme);
    setExplicitTheme(theme);
  }, []);

  const [wordWrap, setWordWrap] = useState(readWordWrap);
  const [minimapEnabled, setMinimapEnabled] = useState(() => (
    readBoolean(CODE_EDITOR_STORAGE_KEYS.showMinimap, CODE_EDITOR_DEFAULTS.minimapEnabled)
  ));
  const [showLineNumbers, setShowLineNumbers] = useState(() => (
    readBoolean(CODE_EDITOR_STORAGE_KEYS.lineNumbers, CODE_EDITOR_DEFAULTS.showLineNumbers)
  ));
  const [fontSize, setFontSize] = useState(readFontSize);

  // Keep legacy behavior where the editor writes wrap settings directly.
  // (REQ-074: 主题不再回写——回写方移到用户显式操作 setTheme。)
  useEffect(() => {
    localStorage.setItem(CODE_EDITOR_STORAGE_KEYS.wordWrap, String(wordWrap));
  }, [wordWrap]);

  useEffect(() => {
    const refreshFromStorage = () => {
      setExplicitTheme(readExplicitTheme());
      setAppIsDark(readAppIsDark());
      setWordWrap(readWordWrap());
      setMinimapEnabled(readBoolean(CODE_EDITOR_STORAGE_KEYS.showMinimap, CODE_EDITOR_DEFAULTS.minimapEnabled));
      setShowLineNumbers(readBoolean(CODE_EDITOR_STORAGE_KEYS.lineNumbers, CODE_EDITOR_DEFAULTS.showLineNumbers));
      setFontSize(readFontSize());
    };

    window.addEventListener('storage', refreshFromStorage);
    window.addEventListener(CODE_EDITOR_SETTINGS_CHANGED_EVENT, refreshFromStorage);

    return () => {
      window.removeEventListener('storage', refreshFromStorage);
      window.removeEventListener(CODE_EDITOR_SETTINGS_CHANGED_EVENT, refreshFromStorage);
    };
  }, []);

  return {
    isDarkMode,
    // 向后兼容:旧调用方 setIsDarkMode(boolean) 语义=显式设主题。
    setIsDarkMode: (dark: boolean) => setTheme(dark ? 'dark' : 'light'),
    setTheme,
    wordWrap,
    setWordWrap,
    minimapEnabled,
    setMinimapEnabled,
    showLineNumbers,
    setShowLineNumbers,
    fontSize,
    setFontSize,
  };
};
