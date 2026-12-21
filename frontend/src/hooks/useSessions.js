import { useState, useEffect, useCallback } from "react";
import apiClient from "../services/apiClient";
import { toast } from "react-hot-toast";
import { fetchWithCache, getCachedData } from "../services/queryCache";

export function useSessions(dept_id) {
  const cacheKey = dept_id ? `sessions:${String(dept_id).toUpperCase()}` : null;
  const cachedInitial = cacheKey ? getCachedData(cacheKey) : null;

  const [sessions, setSessions] = useState(cachedInitial || []);
  const [loading, setLoading] = useState(!cachedInitial);

  const loadSessions = useCallback(async (options) => {
    if (!dept_id || !cacheKey) return;
    const silent = Boolean(options && typeof options === 'object' && options.silent === true);
    const force = Boolean(options && typeof options === 'object' && options.force === true);
    if (!silent && (!getCachedData(cacheKey) || force)) {
      setLoading(true);
    }
    try {
      const data = await fetchWithCache(
        cacheKey,
        async () => {
          const res = await apiClient.get(`/get-sessions?dept=${dept_id}`, { withCredentials: true });
          return res.data;
        },
        { force }
      );
      setSessions(data || []);
    } catch (err) {
      console.error("Error loading sessions:", err);
      toast.error("Failed to load sessions data");
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, [dept_id, cacheKey]);

  useEffect(() => {
    loadSessions();
    const handleFeedback = () => loadSessions({ silent: true, force: true });
    window.addEventListener("NEW_FEEDBACK_RECEIVED", handleFeedback);
    return () => window.removeEventListener("NEW_FEEDBACK_RECEIVED", handleFeedback);
  }, [loadSessions]);

  return { sessions, setSessions, loadSessions, loading };
}
