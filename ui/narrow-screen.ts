import { useEffect, useState } from "preact/hooks";

/** スマホ扱いの幅。既存の狭い画面レイアウトと同じ境目。 */
export const NARROW_SCREEN_QUERY = "(max-width: 800px)";

export function isNarrowScreen(): boolean {
  return globalThis.matchMedia?.(NARROW_SCREEN_QUERY)?.matches ?? false;
}

export function useNarrowScreen(): boolean {
  const [narrow, setNarrow] = useState(isNarrowScreen);

  useEffect(() => {
    const mq = globalThis.matchMedia?.(NARROW_SCREEN_QUERY);
    if (!mq) return;
    const onChange = () => setNarrow(mq.matches);
    onChange();
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);

  return narrow;
}
