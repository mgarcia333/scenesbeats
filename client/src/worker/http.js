export function json(data, init = {}) {
  const headers = new Headers(init.headers || {});
  headers.set('Content-Type', 'application/json');
  return new Response(JSON.stringify(data), { ...init, headers });
}

export function errorResponse(message, status = 400, headers) {
  return json({ error: message }, { status, headers });
}
