// REQ-074(orca item 27)① — md 默认预览态的文件名判定。
// 从 CodeEditor 内联 useMemo 抽出:初始 preview 值与切文件重置共用同一来源,
// CodeEditor.tsx 里的 isMarkdownFile useMemo 也复用它(单一事实来源)。
export function isMarkdownFileName(fileName: string): boolean {
  const extension = fileName.split('.').pop()?.toLowerCase();
  return extension === 'md' || extension === 'markdown';
}
