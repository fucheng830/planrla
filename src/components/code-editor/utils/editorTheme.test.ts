import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';

import {
  CODE_EDITOR_DEFAULTS,
  CODE_EDITOR_STORAGE_KEYS,
} from '../constants/settings';
import { resolveEditorTheme } from './editorTheme';

// REQ-074(orca item 27)② — 编辑态浅色黑底修复的主题解析纯函数。
// 根因:编辑器主题(codeEditorTheme)与 app 主题(documentElement.dark class)脱钩——
// 编辑器 localStorage 无值时默认 dark(oneDark 黑底),且 useCodeEditorSettings mount
// 即把默认值被动写进 localStorage,Archie 机器上 codeEditorTheme='dark' 已持久化,
// 只改默认值修不了存量。修复=读取时无显式值→跟随 app 主题,已有显式值(用户在设置里
// 选过)→尊重用户选择,迁移一次性判定放 useCodeEditorSettings。

const SOURCE = readFileSync(
  new URL('../view/CodeEditor.tsx', import.meta.url),
  'utf8',
);

test('REQ-074: 无显式 codeEditorTheme 时跟随 app 主题(浅色 app→浅色编辑器,不再黑底)', () => {
  assert.equal(resolveEditorTheme({ stored: null, appIsDark: false }), 'light');
  assert.equal(resolveEditorTheme({ stored: null, appIsDark: true }), 'dark');
});

test('REQ-074: 已有显式 theme(用户设置里选过)时尊重用户选择,不跟随 app', () => {
  assert.equal(resolveEditorTheme({ stored: 'light', appIsDark: false }), 'light');
  assert.equal(resolveEditorTheme({ stored: 'light', appIsDark: true }), 'light');
  assert.equal(resolveEditorTheme({ stored: 'dark', appIsDark: false }), 'dark');
  assert.equal(resolveEditorTheme({ stored: 'dark', appIsDark: true }), 'dark');
});

test('REQ-074: 非法存储值视同无显式值,回落跟随 app 主题', () => {
  assert.equal(resolveEditorTheme({ stored: 'nonsense', appIsDark: false }), 'light');
});

test('REQ-074: 默认值不再硬编码暗色(theme 键无默认暗色偏好)', () => {
  // 旧默认 isDarkMode:true 是黑底根因;新约定:theme 键无值→跟随 app,
  // 由 resolveEditorTheme 决定,settings 常量不再带 isDarkMode 默认。
  assert.equal('isDarkMode' in CODE_EDITOR_DEFAULTS, false);
  assert.equal(CODE_EDITOR_STORAGE_KEYS.theme, 'codeEditorTheme');
});

test('REQ-074: CodeEditor 打开 md 默认预览态(lazy initial 依 isMarkdownFile)', () => {
  // useState(false) 即默认源码态——Archie 截图问题①。
  assert.doesNotMatch(SOURCE, /useState\(false\)[^\n]*markdownPreview|markdownPreview[^\n]*useState\(false\)/);
  // 初始值 lazy 派生自 isMarkdownFile(md→true,非 md→false)。
  assert.match(SOURCE, /markdownPreview, setMarkdownPreview\] = useState\(\(\) => isMarkdownFile\)/);
  assert.match(SOURCE, /isMarkdownFile = isMarkdownFileName\(file\.name\)/);
});

test('REQ-074: CodeEditor 切换文件时 markdownPreview 随新文件重置', () => {
  // EditorSidebar 切 tab 不 remount(CodeEditor 同实例),lazy initial 不够——
  // md→非 md 或非 md→md 都必须复位,否则预览态粘在编辑器实例上。
  assert.match(
    SOURCE,
    /useEffect\(\(\) => \{\s*setMarkdownPreview\(isMarkdownFile\);\s*\}, \[isMarkdownFile\]\)/,
  );
});

test('REQ-074: CodeEditorSurface 仍用 CodeMirror 默认浅色(theme=undefined)+暗色 oneDark', () => {
  const surfaceSource = readFileSync(
    new URL('../view/subcomponents/CodeEditorSurface.tsx', import.meta.url),
    'utf8',
  );
  assert.match(surfaceSource, /theme=\{isDarkMode \? oneDark : undefined\}/);
});

test('REQ-074: useCodeEditorSettings 不再 mount 即把主题写入 localStorage(被动写入是存量黑底根因)', () => {
  const hookSource = readFileSync(
    new URL('../hooks/useCodeEditorSettings.ts', import.meta.url),
    'utf8',
  );
  // 旧代码 mount effect 无条件写 theme 键——只禁止该被动写入模式;
  // 用户显式操作(setTheme 回调)写入是合法路径。
  assert.doesNotMatch(
    hookSource,
    /useEffect\(\s*\(\) => \{\s*localStorage\.setItem\(CODE_EDITOR_STORAGE_KEYS\.theme/,
  );
  // 跟随 app:isDarkMode 由 app 主题(documentElement.dark class)派生
  assert.match(hookSource, /classList\.contains\('dark'\)/);
  // 存量迁移:一次性清掉历史被动写入的键
  assert.match(hookSource, /migrateLegacyEditorTheme/);
});

test('REQ-074: 设置面板读侧 theme=null 表示跟随应用,写侧 null 不落盘', () => {
  const controllerSource = readFileSync(
    new URL('../../settings/hooks/useSettingsController.ts', import.meta.url),
    'utf8',
  );
  // 读侧:仅 'light'/'dark' 显式值成立,其余(含 null/非法)→ null=跟随应用。
  assert.match(controllerSource, /getItem\('codeEditorTheme'\) === 'light'/);
  assert.match(controllerSource, /getItem\('codeEditorTheme'\) === 'dark'/);
  assert.match(controllerSource, /theme:\s*[\s\S]{0,200}?: null,/);
  // 写侧:null(跟随)→ removeItem;仅显式值才 setItem。
  assert.match(controllerSource, /removeItem\('codeEditorTheme'\)/);
  assert.doesNotMatch(
    controllerSource,
    /=== 'light' \? 'light' : 'dark'/,
  );
});

test('REQ-074: 设置面板 toggle 在跟随态显示 app 当前主题(而非恒 false)', () => {
  const tabSource = readFileSync(
    new URL('../../settings/view/tabs/AppearanceSettingsTab.tsx', import.meta.url),
    'utf8',
  );
  assert.match(tabSource, /resolveEditorThemeToggleChecked|isDarkMode/);
});

