export function nowIso() {
  return new Date().toISOString();
}

export function withinLastDays(dateString, days) {
  const now = Date.now();
  const target = new Date(dateString).getTime();
  const diff = now - target;
  return diff <= days * 24 * 60 * 60 * 1000;
}
