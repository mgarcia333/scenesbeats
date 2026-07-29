export async function findUserById(env, id) {
  return env.DB.prepare('SELECT * FROM users WHERE id = ?').bind(id).first();
}

export async function findUserBySpotifyId(env, spotifyId) {
  return env.DB.prepare('SELECT * FROM users WHERE spotify_id = ?').bind(spotifyId).first();
}

export async function findUserByGoogleId(env, googleId) {
  return env.DB.prepare('SELECT * FROM users WHERE google_id = ?').bind(googleId).first();
}

export async function findUserByEmail(env, email) {
  return env.DB.prepare('SELECT * FROM users WHERE email = ?').bind(email).first();
}

export async function createUser(env, { name, email, password = null, avatar = null, spotify_id = null, google_id = null, letterboxd_username = null }) {
  const result = await env.DB.prepare(
    `INSERT INTO users (name, email, password, avatar, spotify_id, google_id, letterboxd_username)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  ).bind(name, email, password, avatar, spotify_id, google_id, letterboxd_username).run();

  return findUserById(env, result.meta.last_row_id);
}

export async function updateUser(env, id, fields) {
  const keys = Object.keys(fields);
  if (keys.length === 0) return findUserById(env, id);

  const setClause = keys.map((k) => `${k} = ?`).join(', ');
  const values = keys.map((k) => fields[k]);
  await env.DB.prepare(`UPDATE users SET ${setClause}, updated_at = CURRENT_TIMESTAMP WHERE id = ?`)
    .bind(...values, id)
    .run();

  return findUserById(env, id);
}

export async function touchLastSeen(env, id) {
  await env.DB.prepare('UPDATE users SET last_seen_at = CURRENT_TIMESTAMP WHERE id = ?').bind(id).run();
}

/**
 * Strips the password hash before a user row goes into a JSON response.
 * Laravel did this automatically via the User model's $hidden — D1 has no
 * such concept, so every route that serializes a user row must call this.
 */
export function sanitizeUser(user) {
  if (!user) return user;
  const { password: _password, ...rest } = user;
  return rest;
}
