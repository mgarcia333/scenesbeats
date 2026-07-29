import { withRetry } from './aiUtils.js';
import { parseLetterboxdRss } from './routes/movie.js';

const PRIMARY_MODEL = 'gemini-2.0-flash';

async function callGeminiApi(env, prompt, generationConfig) {
  if (!env.GEMINI_API_KEY) throw new Error('GEMINI_API_KEY is missing.');

  const modelName = generationConfig.model || PRIMARY_MODEL;
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${modelName}:generateContent?key=${env.GEMINI_API_KEY}`;

  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      contents: [{ role: 'user', parts: [{ text: prompt }] }],
      generationConfig: {
        temperature: 0.75,
        responseMimeType: 'application/json',
        maxOutputTokens: 1000,
        ...generationConfig,
      },
    }),
  });

  if (!res.ok) {
    const error = new Error(res.status === 429 ? 'QUOTA_EXCEEDED' : `Gemini API error: ${res.status}`);
    error.status = res.status;
    throw error;
  }

  const data = await res.json();
  const responseText = data.candidates?.[0]?.content?.parts?.[0]?.text || '';

  const jsonMatch = responseText.match(/\{[\s\S]*\}/);
  const text = jsonMatch ? jsonMatch[0].trim() : responseText.replace(/```json|```/gi, '').trim();

  console.log(`✅ Gemini responded with model: ${modelName}`);
  return text;
}

export const geminiGenerate = async (env, prompt, generationConfig = {}) =>
  withRetry(() => callGeminiApi(env, prompt, generationConfig), { retries: 2, delay: 1500, context: 'Gemini' });

async function callGroqApi(env, prompt) {
  if (!env.GROQ_API_KEY) throw new Error('GROQ_API_KEY is missing.');

  console.log('🚀 Attempting Groq (Llama 3.3)...');
  const res = await fetch('https://api.groq.com/openai/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${env.GROQ_API_KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'llama-3.3-70b-versatile',
      messages: [{ role: 'user', content: prompt }],
      temperature: 0.7,
      response_format: { type: 'json_object' },
    }),
  });

  if (!res.ok) throw new Error(`Groq API error: ${res.status}`);
  const data = await res.json();
  console.log('✅ Groq responded successfully.');
  return data.choices[0].message.content;
}

export const groqGenerate = async (env, prompt) =>
  withRetry(() => callGroqApi(env, prompt), { retries: 2, delay: 2000, context: 'Groq' });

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
