import type { FileDiffInfo } from '../../../git-panel/types/types';

/** 扩展栏打开文件时附带的可选上下文。 */
export type ExtensionFileOpenOptions = {
  /** 文件所属项目；省略时由调用方回退到当前选中的项目。 */
  projectId?: string;
  /** Review 标签使用：在编辑器里以 diff 形式展示的旧/新内容。 */
  diffInfo?: FileDiffInfo;
};

/**
 * Review 标签（GitPanel）打开文件的转接器。
 *
 * GitPanel 的 `onFileOpen(filePath, diffInfo?)` 与扩展栏的
 * `onFileOpen(filePath, options?)` 第二个参数含义不同，不能直接透传：
 * 之前的适配器写成 `(filePath) => onFileOpen(filePath)`，把 diffInfo 整个丢掉了，
 * 导致从 Review 标签打开的文件不显示改动。
 *
 * 这里始终不传 projectId —— Review 标签始终属于当前选中的项目，
 * 留空才能让下游回退到默认的当前项目。
 */
export function createReviewFileOpenHandler(
  onFileOpen: (filePath: string, options?: ExtensionFileOpenOptions) => void
): (filePath: string, diffInfo?: FileDiffInfo) => void {
  return (filePath, diffInfo) => {
    if (diffInfo) {
      onFileOpen(filePath, { diffInfo });
    } else {
      onFileOpen(filePath, {});
    }
  };
}
