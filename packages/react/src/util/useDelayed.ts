/** sap.ui.core.Control busyIndicatorDelay: how long a control waits before it shows its busy indicator. */
import { useEffect, useState } from 'react';

/** sap.ui.core.Control `busyIndicatorDelay` (default 1000 ms). */
export const BUSY_INDICATOR_DELAY = 1000;

/** `on` once it has been true for `delay` ms; false as soon as it is false (Control setBusy with busyIndicatorDelay). */
export function useDelayed(on: boolean, delay: number): boolean {
  const [shown, setShown] = useState(false);
  useEffect(() => {
    if (!on) { setShown(false); return undefined; }
    const h = setTimeout(() => setShown(true), delay);
    return () => clearTimeout(h);
  }, [on, delay]);
  return on && shown;
}
