const API_BASE = '';

function getToken() {
  return localStorage.getItem('token');
}

async function request(url, options = {}) {
  const headers = {
    ...(options.body instanceof FormData ? {} : { 'Content-Type': 'application/json' }),
    ...(options.headers || {})
  };

  const token = getToken();
  if (token) headers.Authorization = `Bearer ${token}`;

  const response = await fetch(`${API_BASE}${url}`, { ...options, headers });
  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.message || 'Request failed.');
  }

  return data;
}

export const api = {
  login: (payload) => request('/api/auth/login', { method: 'POST', body: JSON.stringify(payload) }),
  me: () => request('/api/users/me'),
  getUsers: (params = {}) => request(`/api/users?${new URLSearchParams(params)}`),
  createUser: (payload) => request('/api/users', { method: 'POST', body: JSON.stringify(payload) }),
  updateUser: (id, payload) => request(`/api/users/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  deleteUser: (id) => request(`/api/users/${id}`, { method: 'DELETE' }),
  getIncidents: (params = {}) => request(`/api/incidents?${new URLSearchParams(params)}`),
  getIncident: (id) => request(`/api/incidents/${id}`),
  getStats: () => request('/api/incidents/stats/summary'),
  draftFromUpload: (formData) => request('/api/incidents/draft-from-upload', { method: 'POST', body: formData }),
  draftsFromFolder: (formData) => request('/api/incidents/drafts-from-folder', { method: 'POST', body: formData }),
  createIncident: (payload) => request('/api/incidents', { method: 'POST', body: JSON.stringify(payload) }),
  updateIncident: (id, payload) => request(`/api/incidents/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  uploadAttachments: (id, formData) => request(`/api/incidents/${id}/attachments`, { method: 'POST', body: formData }),
  toggleStep: (id, stepId, payload) => request(`/api/incidents/${id}/steps/${stepId}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  updateStatus: (id, payload) => request(`/api/incidents/${id}/status`, { method: 'PATCH', body: JSON.stringify(payload) }),
  updateClaim: (id, payload) => request(`/api/incidents/${id}/claim`, { method: 'PATCH', body: JSON.stringify(payload) }),
  addIncidentNote: (id, payload) => request(`/api/incidents/${id}/notes`, { method: 'POST', body: JSON.stringify(payload) }),
  deleteIncident: (id) => request(`/api/incidents/${id}`, { method: 'DELETE' }),
  getAutomationLogs: () => request('/api/automation/logs'),
  getAutomationSettings: () => request('/api/automation/settings'),
  getGoogleDriveStatus: () => request('/api/automation/google/status'),
  getGoogleAuthUrl: () => request('/api/automation/google/auth-url'),
  syncGoogleDrive: (payload = {}) => request('/api/automation/google/sync', { method: 'POST', body: JSON.stringify(payload) }),
  updateAutomationSettings: (payload = {}) => request('/api/automation/settings', { method: 'PUT', body: JSON.stringify(payload) }),
  runAutomation: (payload = {}) => request('/api/automation/run', { method: 'POST', body: JSON.stringify(payload) }),
  getKnowledge: (params = {}) => request(`/api/knowledge?${new URLSearchParams(params)}`),
  createKnowledge: (payload) => request('/api/knowledge', { method: 'POST', body: JSON.stringify(payload) }),
  updateKnowledge: (id, payload) => request(`/api/knowledge/${id}`, { method: 'PUT', body: JSON.stringify(payload) }),
  getKnowledgeAssist: (incidentId) => request(`/api/knowledge/assist/${incidentId}`),
  askKnowledge: (payload) => request('/api/knowledge/ask', { method: 'POST', body: JSON.stringify(payload) }),
  portalLookup: (params = {}) => request(`/api/portal/lookup?${new URLSearchParams(params)}`),
  portalDraftFromUpload: (formData) => request('/api/portal/draft-from-upload', { method: 'POST', body: formData }),
  portalCreateIncident: (formData) => request('/api/portal/incidents', { method: 'POST', body: formData }),
  portalSubmitFeedback: (id, payload) => request(`/api/portal/feedback/${id}`, { method: 'PATCH', body: JSON.stringify(payload) })
};
