import { useState, useEffect, useCallback } from "react";
import apiClient from "../services/apiClient";
import { toast } from "react-hot-toast";
import { fetchWithCache, getCachedData } from "../services/queryCache";

export function useFaculties(dept_id) {
  const cacheKey = dept_id ? `faculties:${String(dept_id).toUpperCase()}` : null;
  const cachedInitial = cacheKey ? getCachedData(cacheKey) : null;

  const [faculties, setFaculties] = useState(cachedInitial || []);
  const [loading, setLoading] = useState(!cachedInitial);

  const loadFaculties = useCallback(async ({ force = false, silent = false } = {}) => {
    if (!dept_id || !cacheKey) return;
    if (!silent && (!getCachedData(cacheKey) || force)) {
      setLoading(true);
    }
    try {
      const facsWithRatings = await fetchWithCache(
        cacheKey,
        async () => {
          const res = await apiClient.get(`/faculty/by-dept/${dept_id}`, { withCredentials: true });
          const facs = res.data || [];

          const mapped = facs.map((f) => {
            const ratingNum = parseFloat(f.avg_rating);
            const hasFeedback = (f.total_feedback && parseInt(f.total_feedback, 10) > 0) || ratingNum > 0;
            return {
              ...f,
              avgRating: hasFeedback ? ratingNum.toFixed(2) : "N/A"
            };
          });

          mapped.sort((a, b) => {
            if (a.avgRating === "N/A") return 1;
            if (b.avgRating === "N/A") return -1;
            return parseFloat(b.avgRating) - parseFloat(a.avgRating);
          });
          return mapped;
        },
        { force }
      );

      setFaculties(facsWithRatings || []);
    } catch (err) {
      console.error("Error fetching faculties:", err);
      toast.error("Failed to load faculty data");
    } finally {
      if (!silent) {
        setLoading(false);
      }
    }
  }, [dept_id, cacheKey]);

  useEffect(() => {
    loadFaculties();
    const handleFeedback = () => loadFaculties({ force: true, silent: true });
    window.addEventListener("NEW_FEEDBACK_RECEIVED", handleFeedback);
    return () => window.removeEventListener("NEW_FEEDBACK_RECEIVED", handleFeedback);
  }, [loadFaculties]);

  return { faculties, loadFaculties, loading };
}
