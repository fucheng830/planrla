export const CODE_EDITOR_STORAGE_KEYS = {
  theme: 'codeEditorTheme',
  wordWrap: 'codeEditorWordWrap',
  showMinimap: 'codeEditorShowMinimap',
  lineNumbers: 'codeEditorLineNumbers',
  fontSize: 'codeEditorFontSize',
} as const;

// REQ-074(orca item 27)② — 主题不再有硬编码暗色默认:无显式值时由
// resolveEditorTheme 跟随 app 主题(浅色 app→浅色编辑器)。旧默认
// isDarkMode:true 是浅色主题下编辑态黑底的根因。
export const CODE_EDITOR_DEFAULTS = {
  wordWrap: false,
  minimapEnabled: true,
  showLineNumbers: true,
  fontSize: '12',
} as const;

export const CODE_EDITOR_SETTINGS_CHANGED_EVENT = 'codeEditorSettingsChanged';
