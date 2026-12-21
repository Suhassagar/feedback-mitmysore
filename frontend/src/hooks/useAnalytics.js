import { useState, useEffect, useCallback } from "react";
import apiClient from "../services/apiClient";
import { toast } from "react-hot-toast";
import { fetchWithCache, getCachedData, invalidateCache } from "../services/queryCache";

const EMPTY_ANALYTICS = {
  avgRating: "0.00",
  totalSubmitted: 0,
  totalStudents: 0,
  trendData: []
};

export function useAnalytics(dept_id, { enabled = true } = {}) {
  const cacheKey = dept_id ? `analytics:${String(dept_id).toUpperCase()}` : null;
  const cachedInitial = enabled && cacheKey ? getCachedData(cacheKey) : null;

  const [analytics, setAnalytics] = useState(cachedInitial || EMPTY_ANALYTICS);
  const [loading, setLoading] = useState(Boolean(enabled && !cachedInitial));

  const loadAnalytics = useCallback(async ({ force = false, silent = false } = {}) => {
    if (!dept_id || !cacheKey) return;
    if (!silent) {
      setLoading(!getCachedData(cacheKey) || force);
    }
    try {
      const data = await fetchWithCache(
        cacheKey,
        async () => {
          const res = await apiClient.get(`/analytics/department/${dept_id}`, { withCredentials: true });
          return res.data;
        },
        { force }
      );
      setAnalytics(data || EMPTY_ANALYTICS);
    } catch (err) {
      console.error("Error loading analytics:", err);
      toast.error("Failed to load department analytics");
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, [dept_id, cacheKey]);

  useEffect(() => {
    if (!enabled) return undefined;
    loadAnalytics();
    const handleFeedback = () => loadAnalytics({ force: true, silent: true });
    window.addEventListener("NEW_FEEDBACK_RECEIVED", handleFeedback);
    return () => window.removeEventListener("NEW_FEEDBACK_RECEIVED", handleFeedback);
  }, [enabled, loadAnalytics]);

  useEffect(() => {
    if (enabled || !cacheKey) return undefined;
    const handleFeedback = () => invalidateCache(cacheKey);
    window.addEventListener("NEW_FEEDBACK_RECEIVED", handleFeedback);
    return () => window.removeEventListener("NEW_FEEDBACK_RECEIVED", handleFeedback);
  }, [enabled, cacheKey]);

  return { analytics, loadAnalytics, loading };
}
