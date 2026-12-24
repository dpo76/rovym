// Remembers, in this browser only, that this Hevy user agreed to the bodyweight comparison.
// Stored under the username so a different account on the same browser is asked again.
const KEY = 'rovym_bodyweight_ok';

export function bodyweightAllowed(username: string | null): boolean {
  try { return !!username && localStorage.getItem(KEY) === username; } catch { return false; }
}

/** Without a username or working storage, the choice lasts for this visit only. */
export function allowBodyweight(username: string | null): void {
  try { if (username) localStorage.setItem(KEY, username); } catch { /* storage blocked */ }
}

export function forgetBodyweight(): void {
  try { localStorage.removeItem(KEY); } catch { /* storage blocked */ }
}
