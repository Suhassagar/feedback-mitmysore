import axios from 'axios';

// Dynamic fallback: if running on Vercel/production, auto-route to Render backend
export const API_BASE_URL =
  import.meta.env.VITE_API_URL ||
  (typeof window !== 'undefined' &&
   window.location.hostname !== 'localhost' &&
   window.location.hostname !== '127.0.0.1'
    ? 'https://mit-feedback-api.onrender.com'
    : 'http://localhost:8081');

const apiClient = axios.create({
  baseURL: API_BASE_URL,
  withCredentials: true,
  timeout: 45000, // 45s runway to accommodate Render free-tier cold starts
  headers: {
    'Content-Type': 'application/json',
  },
});

// Custom interceptor to bypass Brave's privacy mask & attach dual-layer student token
apiClient.interceptors.request.use(async (config) => {
  try {
    if (typeof navigator !== 'undefined' && navigator.brave && await navigator.brave.isBrave()) {
      config.headers['X-Browser-Override'] = 'Brave';
    }
  } catch {
    // Ignore error if browser doesn't support it
  }

  // Dual-Layer Auth: Auto-attach student ephemeral token for Safari / iOS ITP resilience
  try {
    if (typeof window !== 'undefined' && window.sessionStorage) {
      const studentToken = window.sessionStorage.getItem('student_auth_token');
      if (studentToken) {
        config.headers['X-Session-Token'] = studentToken;
        config.headers['Authorization'] = `Bearer ${studentToken}`;
      }
    }
  } catch {
    // Ignore storage errors in restricted private browsing
  }

  return config;
});

// Response Interceptor for global error handling
apiClient.interceptors.response.use(
  (response) => response,
  async (error) => {
    const config = error.config;
    const isAuthAttempt = config?.url && (
      config.url.includes('/auth/student-login') ||
      config.url.includes('/auth/admin-login') ||
      config.url.includes('/auth/department-login') ||
      config.url.includes('/auth/faculty-login') ||
      config.url.includes('/auth/check-session')
    );

    // Render Cold-Start Resilience: retry initial non-auth read requests once if server is spinning up
    if (config && !config._retry && !isAuthAttempt && (error.code === 'ECONNABORTED' || [502, 503, 504].includes(error.response?.status))) {
      config._retry = true;
      console.warn("[ApiClient] Server spin-up detected, auto-retrying request in 2.5s...");
      await new Promise((r) => setTimeout(r, 2500));
      return apiClient(config);
    }

    if (!isAuthAttempt && error.response) {
      if (error.response.status === 401) {
        console.warn("Unauthorized access");
        // For student feedback evaluation, do not destroy in-memory progress with hard browser reload
        const isStudentRoute = typeof window !== 'undefined' && (
          window.location.pathname.startsWith('/feedback') ||
          window.location.pathname.startsWith('/student')
        );
        if (!isStudentRoute) {
          localStorage.removeItem('role');
          localStorage.removeItem('dept_id');
          window.location.href = '/';
        }
      }
      if (error.response.status === 403) {
        console.warn("Forbidden access");
      }
    }
    return Promise.reject(error);
  }
);

export default apiClient;
