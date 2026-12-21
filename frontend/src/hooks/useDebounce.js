import { useState, useEffect } from "react";

/**
 * Debounce a rapidly changing value (e.g., search box input) before triggering API calls.
 * @param {*} value
 * @param {number} delayMs
 */
export function useDebounce(value, delayMs = 350) {
  const [debouncedValue, setDebouncedValue] = useState(value);

  useEffect(() => {
    const timer = setTimeout(() => {
      setDebouncedValue(value);
    }, delayMs);

    return () => clearTimeout(timer);
  }, [value, delayMs]);

  return debouncedValue;
}
