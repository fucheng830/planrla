import type { CodeEditorFile } from '../types/types';

export const getEditorFileKey = (file: Pick<CodeEditorFile, 'path' | 'projectId'>): string => JSON.stringify([file.projectId ?? '', file.path]);

export function upsertEditorFile(files: CodeEditorFile[], file: CodeEditorFile): CodeEditorFile[] {
  const index = files.findIndex((existing) => getEditorFileKey(existing) === getEditorFileKey(file));
  if (index < 0) return [...files, file];
  return files.map((existing, i) => i === index ? { ...existing, diffInfo: file.diffInfo } : existing);
}
