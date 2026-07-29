import { withRetry } from './aiUtils.js';
import { parseLetterboxdRss } from './routes/movie.js';

const MODEL = 'llama-3.3-70b-versatile';

async function callGroqApi(env, prompt, { temperature = 0.7 } = {}) {
  if (!env.GROQ_API_KEY) throw new Error('GROQ_API_KEY is missing.');

  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODEL,
      messages: [{ role: 'user', content: prompt }],
      temperature,
      response_format: { type: 'json_object' },
    }),
  });

  if (!res.ok) {
    const error = new Error(res.status === 429 ? 'QUOTA_EXCEEDED' : `Groq API error: ${res.status}`);
    error.status = res.status;
    throw error;
  }

  const data = await res.json();
  const responseText = data.choices?.[0]?.message?.content || '';

  // Robust JSON extraction, same as the old Gemini path — Groq's JSON mode
  // is reliable but this is a cheap safety net against stray markdown fences.
  const jsonMatch = responseText.match(/\{[\s\S]*\}/);
  const text = jsonMatch ? jsonMatch[0].trim() : responseText.replace(/```json|```/gi, '').trim();

  console.log('✅ Groq responded successfully.');
  return text;
}

export const groqGenerate = async (env, prompt, options = {}) =>
  withRetry(() => callGroqApi(env, prompt, options), { retries: 2, delay: 1500, context: 'Groq' });

export async function fetchLetterboxdContext(username) {
  if (!username) return '';
  try {
    const res = await fetch(`https://letterboxd.com/${username}/rss/`, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ScenesBeatsBot/1.0)' },
    });
    if (!res.ok) return '';

    const movies = parseLetterboxdRss(await res.text());
    return movies
      .slice(0, 10)
      .map((m, i) => `${i + 1}. ${m.title} (${m.year}) - Nota: ${m.rating || 'Sin nota'}`)
      .join('\n');
  } catch (error) {
    console.error('Error fetching Letterboxd context:', error.message);
    return '';
  }
}
