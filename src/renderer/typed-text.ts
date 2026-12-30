import { createContext, useContext, useLayoutEffect, useReducer } from 'react';

/** Lets a field deep inside a card take part in the question that comes before its text is lost. Elsewhere nobody counts. */
export const TypedText = createContext<(change: number) => void>(() => undefined);

/** How many fields below hold text that nobody saved yet, and what counts them. */
export const useTypedFields = () => useReducer((count: number, change: number) => count + change, 0);

/** Says whether this field holds text that would be gone together with the card. */
export function useTypedText(typed: boolean) {
  const count = useContext(TypedText);
  useLayoutEffect(() => {
    if (!typed) return;
    count(1);
    return () => count(-1);
  }, [count, typed]);
}
