import { useQueryClient } from "@tanstack/react-query";
import { useEffect } from "react";

/** Refetches whatever is on screen when a report changes. Bursts are folded into one refetch. */
export function useLiveUpdates() {
  const queries = useQueryClient();
  useEffect(() => {
    const source = new EventSource("/api/v1/events");
    let timer: ReturnType<typeof setTimeout> | undefined;
    source.onmessage = () => {
      timer ??= setTimeout(() => {
        timer = undefined;
        void queries.invalidateQueries({ predicate: (q) => q.queryKey[0] !== "config" });
      }, 800);
    };
    return () => {
      source.close();
      clearTimeout(timer);
    };
  }, [queries]);
}
