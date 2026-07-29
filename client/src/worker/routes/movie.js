import { json, errorResponse } from '../http.js';

function extractTag(xml, tag) {
  // Tag may carry attributes (Letterboxd's <guid isPermaLink="false">…</guid>).
  const match = xml.match(new RegExp(`<${tag}(?:\\s[^>]*)?>([\\s\\S]*?)<\\/${tag}>`));
  return match ? decodeXmlEntities(match[1].trim()) : null;
}

function decodeXmlEntities(str) {
  return str
    .replace(/&amp;/g, '&')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&#(\d+);/g, (_, code) => String.fromCharCode(Number(code)))
    .replace(/&#x([0-9a-fA-F]+);/g, (_, code) => String.fromCharCode(parseInt(code, 16)));
}

/**
 * Regex-based Letterboxd RSS parser — avoids depending on xml2js (a Node
 * library not guaranteed to behave well in the Workers runtime). The feed's
 * shape is fixed and simple enough that this is reliable in practice.
 */
export function parseLetterboxdRss(xml) {
  return xml
    .split('<item>')
    .slice(1)
    .map((chunk) => chunk.split('</item>')[0])
    .map((item) => {
      const filmTitle = extractTag(item, 'letterboxd:filmTitle');
      if (!filmTitle) return null;

      const description = extractTag(item, 'description') || '';
      const imgMatch = description.match(/src="([^"]+)"/);

      return {
        id: extractTag(item, 'guid'),
        title: filmTitle,
        year: extractTag(item, 'letterboxd:filmYear'),
        rating: extractTag(item, 'letterboxd:memberRating'),
        watchedDate: extractTag(item, 'letterboxd:watchedDate'),
        link: extractTag(item, 'link'),
        poster: imgMatch ? imgMatch[1] : null,
        tmdbId: extractTag(item, 'tmdb:movieId'),
      };
    })
    .filter(Boolean);
}

export function registerMovieRoutes(router) {
  // Literal routes must be registered before the generic "/:id" catch-all.
  router.get('/api/movie/search', async (request, env) => {
    const query = new URL(request.url).searchParams.get('query');
    if (!query) return errorResponse('Query is required', 400);

    const params = new URLSearchParams({ api_key: env.TMDB_API_KEY, query, language: 'es-ES', page: '1' });
    const res = await fetch(`https://api.themoviedb.org/3/search/movie?${params}`);
    if (!res.ok) return errorResponse('Movie search failed', 500);

    const data = await res.json();
    const movies = data.results.map((movie) => ({
      id: movie.id,
      title: movie.title,
      year: movie.release_date?.split('-')[0] || 'N/A',
      poster: movie.poster_path ? `https://image.tmdb.org/t/p/w500${movie.poster_path}` : null,
      overview: movie.overview,
    }));

    return json(movies);
  });

  router.get('/api/movie/search-people', async (request, env) => {
    const query = new URL(request.url).searchParams.get('query');
    if (!query) return errorResponse('Query is required', 400);

    const params = new URLSearchParams({ api_key: env.TMDB_API_KEY, query, language: 'es-ES', page: '1' });
    const res = await fetch(`https://api.themoviedb.org/3/search/person?${params}`);
    if (!res.ok) return errorResponse('Person search failed', 500);

    const data = await res.json();
    const people = data.results.map((person) => ({
      id: person.id,
      name: person.name,
      role: person.known_for_department,
      image: person.profile_path ? `https://image.tmdb.org/t/p/w185${person.profile_path}` : null,
      known_for: person.known_for?.map((m) => m.title || m.name).join(', '),
    }));

    return json(people);
  });

  router.get('/api/movie/letterboxd/:username', async (request) => {
    try {
      const res = await fetch(`https://letterboxd.com/${request.params.username}/rss`, {
        headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ScenesBeatsBot/1.0)' },
      });

      if (res.status === 404) return errorResponse('Letterboxd user not found', 404);
      if (!res.ok) return errorResponse('Failed to fetch Letterboxd data', 500);

      return json(parseLetterboxdRss(await res.text()));
    } catch (err) {
      console.error('Error fetching Letterboxd RSS:', err.message);
      return errorResponse('Failed to fetch Letterboxd data', 500);
    }
  });

  router.get('/api/movie/:id', async (request, env) => {
    const params = new URLSearchParams({ api_key: env.TMDB_API_KEY, language: 'es-ES' });
    const res = await fetch(`https://api.themoviedb.org/3/movie/${request.params.id}?${params}`);
    if (!res.ok) return errorResponse('Failed to fetch movie details', 500);

    const movie = await res.json();
    return json({
      id: movie.id,
      title: movie.title,
      year: movie.release_date?.split('-')[0] || 'N/A',
      poster: movie.poster_path ? `https://image.tmdb.org/t/p/w500${movie.poster_path}` : null,
      overview: movie.overview,
      genres: movie.genres?.map((g) => g.name),
      runtime: movie.runtime,
      tagline: movie.tagline,
    });
  });
}
