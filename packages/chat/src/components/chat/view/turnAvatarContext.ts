import { createContext, useContext, type ReactNode } from 'react';

/** Host-injected assistant identity for turn headers; falls back to a neutral icon. */
export const TurnAvatarContext = createContext<ReactNode | null>(null);

export function useTurnAvatar(): ReactNode | null {
  return useContext(TurnAvatarContext);
}
