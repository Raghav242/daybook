import { createContext, useContext, useEffect } from 'react';

/** What the shell's Add button does on a page that owns its own editor (Meals, Budgets). */
export interface PageAdd { label: string; run: () => void }

export const PageAddContext = createContext<(action: PageAdd | undefined) => void>(() => {});

/** Point the shell's Add button at this page's own action while the page is shown. Pass a memoized value. */
export function usePageAdd(action: PageAdd | undefined) {
  const set = useContext(PageAddContext);
  useEffect(() => {
    set(action);
    return () => set(undefined);
  }, [set, action]);
}
