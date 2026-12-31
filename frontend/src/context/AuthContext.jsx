import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import apiClient, { API_BASE_URL } from '../services/apiClient';
import LoadingFallback from '../components/ui/LoadingFallback';
import { toast } from 'react-hot-toast';
import { io } from 'socket.io-client';
import { clearAllCache } from '../services/queryCache';

const AuthContext = createContext(null);

export const AuthProvider = ({ children }) => {
  const [user, setUser] = useState(null);
  const [loading, setLoading] = useState(true);
  const lastActivityRef = useRef(Date.now());

  const checkSession = async () => {
    try {
      const res = await apiClient.get('/auth/check-session');
      if (res.data.success) {
        setUser(res.data.user);
        lastActivityRef.current = Date.now();
      } else {
        setUser(null);
      }
    } catch {
      setUser(null);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    checkSession();
  }, []);

  const login = (userData) => {
    clearAllCache();
    setUser(userData);
    lastActivityRef.current = Date.now();
  };

  const logout = async (options = {}) => {
    try {
      if (!options?.skipApi) {
        await apiClient.post('/auth/logout', { reason: options?.reason || 'MANUAL' });
      }
    } catch (err) {
      console.error("Logout failed", err);
    } finally {
      clearAllCache();
      sessionStorage.removeItem('student_auth_token');
      sessionStorage.removeItem('student_usn');
      sessionStorage.removeItem('active_feedback_session_id');
      sessionStorage.removeItem('feedback_anonymity_acknowledged');
      sessionStorage.removeItem('feedback_student_seed');
      sessionStorage.removeItem('feedback_start_time_local');
      sessionStorage.removeItem('feedback_min_time_sec');
      sessionStorage.removeItem('session_current_cycle');
      sessionStorage.removeItem('session_total_cycles');
      setUser(null);
    }
  };

  // 1. Maintain WebSocket presence connection for active logged-in staff user
  // Enables server to track active tabs and perform 5s grace-period tab-close auto-logout
  useEffect(() => {
    if (!user || user.role === 'student') return;
    const socket = io(API_BASE_URL, { withCredentials: true });
    return () => {
      socket.disconnect();
    };
  }, [user]);

  // 2. Strict 24-Minute Inactivity Auto-Logout Tracker
  useEffect(() => {
    if (!user) return;

    const INACTIVITY_LIMIT_MS = 24 * 60 * 1000; // 24 minutes

    // Throttled activity event listener to avoid high CPU overhead
    let lastRecorded = 0;
    const updateActivity = () => {
      const now = Date.now();
      if (now - lastRecorded > 1000) {
        lastActivityRef.current = now;
        lastRecorded = now;
      }
    };

    const activityEvents = ['mousemove', 'mousedown', 'keydown', 'scroll', 'touchstart'];
    activityEvents.forEach((ev) => window.addEventListener(ev, updateActivity, { passive: true }));

    // Check periodically if 24 minutes of zero movement/interaction have elapsed
    const timerInterval = setInterval(() => {
      if (Date.now() - lastActivityRef.current >= INACTIVITY_LIMIT_MS) {
        toast.error("You have been logged out due to 24 minutes of inactivity.", {
          id: "inactivity-logout-toast",
          duration: 7000
        });
        logout({ reason: 'INACTIVITY_TIMEOUT_24M' });
      }
    }, 15000);

    return () => {
      activityEvents.forEach((ev) => window.removeEventListener(ev, updateActivity));
      clearInterval(timerInterval);
    };
  }, [user]);

  if (loading) {
    return <LoadingFallback message="Connecting to portal..." />;
  }

  return (
    <AuthContext.Provider value={{ user, login, logout, loading, checkSession }}>
      {children}
    </AuthContext.Provider>
  );
};

export const useAuth = () => useContext(AuthContext);
