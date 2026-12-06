// REQ-074(orca item 27)② — 编辑器主题解析。
// 根因:编辑器主题(codeEditorTheme)与 app 主题(documentElement 的 dark class)
// 两套存储脱钩——编辑器 localStorage 无值时默认 dark(oneDark 黑底),浅色 app 下
// 打开编辑器就是黑底;且旧 useCodeEditorSettings mount 即把默认 dark 被动写进
// localStorage,存量用户(如 Archie)已持久化 'dark',只改默认值无效。
//
// 新约定:
// - stored === 'dark' | 'light'(用户在设置面板显式选过)→ 尊重用户选择;
// - 其余(null/空/非法值,含历史上被被动写入前的无值状态)→ 跟随 app 主题。
//   存量被动写入的 'dark' 无法与用户显式选择区分,由 useCodeEditorSettings
//   的迁移逻辑处理:写入方已移除,theme 键仅在用户显式操作时落盘。

export type EditorTheme = 'dark' | 'light';

export function resolveEditorTheme(args: {
  stored: string | null;
  appIsDark: boolean;
}): EditorTheme {
  const { stored, appIsDark } = args;
  if (stored === 'dark' || stored === 'light') {
    return stored;
  }
  return appIsDark ? 'dark' : 'light';
}
