import { useCallback, useReducer } from 'react';
import type { Project } from '../../../types/app';
import { extensionPanelReducer, initialExtensionPanelState, type ExtensionTabId } from './extensionPanelState';

export type { ExtensionTabId, StaticExtensionTabId } from './extensionPanelState';

/** Shared extension panel state, owned by AppContent for sidebar and main content. */
export function useExtensionPanel() {
  const [state, dispatch] = useReducer(extensionPanelReducer, initialExtensionPanelState);
  const openTab = useCallback((id: ExtensionTabId) => dispatch({ type: 'open-tab', id }), []);
  const openProjectFiles = useCallback((project: Project) => dispatch({ type: 'open-project', project }), []);
  const closeTab = useCallback((id: ExtensionTabId) => dispatch({ type: 'close-tab', id }), []);
  const toggleTab = useCallback((id: ExtensionTabId) => dispatch({ type: 'toggle-tab', id }), []);
  const setActiveTabId = useCallback((id: ExtensionTabId) => dispatch({ type: 'activate-tab', id }), []);
  const togglePanel = useCallback(() => dispatch({ type: 'toggle-panel' }), []);
  const closePanel = useCallback(() => dispatch({ type: 'close-panel' }), []);
  return { ...state, openTab, openProjectFiles, closeTab, toggleTab, setActiveTabId, togglePanel, closePanel };
}

export type ExtensionPanelController = ReturnType<typeof useExtensionPanel>;
