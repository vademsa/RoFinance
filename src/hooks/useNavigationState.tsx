import { createContext, useContext, useLayoutEffect, useState, useSyncExternalStore, type Dispatch, type ReactNode, type SetStateAction } from 'react';
import { browserHistoryPort, NavigationHistory, type HistoryField } from '../lib/navigationHistory';

const Context = createContext<NavigationHistory | null>(null);
const noopSubscribe = () => () => {};
export function NavigationHistoryProvider({ children }: { children: ReactNode }) {
  const [controller] = useState(() => new NavigationHistory(browserHistoryPort()));
  useLayoutEffect(() => controller.start(), [controller]);
  return <Context.Provider value={controller}>{children}</Context.Provider>;
}
export const useNavigationHistory = () => useContext(Context);

// A useState-compatible UI field. Only view/overlay transitions add entries;
// context and form edits update the in-memory snapshot without adding entries.
export function useNavigationState<T>(key: string, initial: T | (() => T), kind: HistoryField['kind'] = 'overlay', enabled = true): [T, Dispatch<SetStateAction<T>>] {
  const available = useNavigationHistory();
  const controller = enabled ? available : null;
  const [fallback, setFallback] = useState(initial);
  controller?.register(key, fallback, { kind });
  const value = useSyncExternalStore(controller?.subscribe || noopSubscribe, () => controller ? controller.get(key) as T : fallback, () => fallback);
  return [value, controller ? update => controller.set(key, update) : setFallback];
}
