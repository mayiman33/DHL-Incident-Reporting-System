export const state = {
  user: null,
  incidents: [],
  stats: null,
  users: [],
  currentIncident: null,
  draftResult: null,
  batchDraftResults: null,
  knowledgeItems: [],
  portalResults: [],
  editingUser: null,
  editingKnowledge: null,
  askAnswer: null,
  droppedFiles: [],
  portalFiles: []
};

export function setAuth(token, user) {
  localStorage.setItem('token', token);
  localStorage.setItem('user', JSON.stringify(user));
  state.user = user;
}

export function clearAuth() {
  localStorage.removeItem('token');
  localStorage.removeItem('user');
  state.user = null;
}

export function loadStoredUser() {
  const raw = localStorage.getItem('user');
  if (!raw) return null;
  try {
    const user = JSON.parse(raw);
    state.user = user;
    return user;
  } catch {
    return null;
  }
}
