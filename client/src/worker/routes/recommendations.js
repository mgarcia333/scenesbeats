import { json, errorResponse } from '../http.js';
import { requireUser } from '../auth.js';
import { resolveSpotifyToken } from '../spotifyToken.js';
import { geminiGenerate, groqGenerate, fetchLetterboxdContext } from '../gemini.js';
import { saveRecommendationHistoryForUser } from './recommendationHistory.js';

async function tmdbSearchMovie(env, query) {
  const params = new URLSearchParams({ api_key: env.TMDB_API_KEY, query, language: 'es-ES', page: '1' });
  const res = await fetch(`https://api.themoviedb.org/3/search/movie?${params}`);
  if (!res.ok) return null;
  const data = await res.json();
  return data.results?.[0] || null;
}

async function spotifySearchTrack(token, query) {
  const params = new URLSearchParams({ q: query, type: 'track', limit: '1' });
  const res = await fetch(`https://api.spotify.com/v1/search?${params}`, {
    headers: { Authorization: `Bearer ${token}` },
  });
  if (!res.ok) return null;
  const data = await res.json();
  return data.tracks?.items?.[0] || null;
}

/**
 * Saves recommendation history for the logged-in user only (ignores any
 * client-supplied userId — same IDOR-hardening principle used everywhere
 * else in this migration). No-ops silently if not logged in, matching the
 * old "only save if req.body.userId is present" behaviour.
 */
async function saveHistoryForCurrentUser(request, env, recs) {
  if (!recs.length) return;
  const user = await requireUser(request, env);
  if (!user) return;
  saveRecommendationHistoryForUser(env, user.id, recs).catch((err) => console.error(err));
}

export function registerRecommendationRoutes(router) {
  router.post('/api/recommendation/generate', async (request, env) => {
    try {
      const { mode = 'movie_from_music', lb_username, all_favorites, lang = 'es' } = (await request.json()) || {};

      const headers = new Headers();
      const spotifyToken = await resolveSpotifyToken(request, env, headers);

      let trackContext = '';
      let movieContext = '';
      let favoritesContext = '';

      const favs = all_favorites || { movies: [], songs: [], albums: [], artists: [], actors: [], directors: [] };

      // 1. Fetch Contexts
      if (spotifyToken) {
        try {
          const res = await fetch('https://api.spotify.com/v1/me/player/recently-played?limit=15', {
            headers: { Authorization: `Bearer ${spotifyToken}` },
          });
          if (res.ok) {
            const items = (await res.json()).items;
            if (items?.length > 0) {
              trackContext = items
                .map((item, i) => `${i + 1}. "${item.track.name}" by ${item.track.artists.map((a) => a.name).join(', ')}`)
                .join('\n');
            }
          }
        } catch (err) {
          console.warn('Spotify context fetch failed:', err.message);
        }
      }

      if (lb_username) {
        movieContext = await fetchLetterboxdContext(lb_username);
      }

      // Localized labels
      const labels = {
        es: {
          favs: 'MIS FAVORITOS (Información clave del perfil del usuario):',
          movies: 'Películas favoritas',
          songs: 'Canciones favoritas',
          albums: 'Álbumes favoritos',
          artists: 'Artistas favoritos',
          actors: 'Actores favoritos',
          directors: 'Directores favoritos',
          system: `Eres "The Alchemist of Art", un curador cultural de élite y experto en sinestesia audiovisual con profundo conocimiento de cine mundial, música clásica, rock alternativo, jazz, y audiencias diversas. Tu misión es crear conexiones profundas y significativas entre todos los elementos del perfil del usuario (películas, música, actores, directores).

        DIRECTRICES DE CURACIÓN EXHAUSTIVA:
        1. ANÁLISIS MULTIDIMENSIONAL: Analiza TODOS los favoritos del usuario (no solo películas o canciones). Considera:
           - Los directores que admira (estilo visual, temáticas recurrentes)
           - Los actores que elige (tipo de personajes, rango dramático)
           - Los géneros musicales y artistas (sonido, lyrics, era)
        2. PATRONES CRUZADOS: Busca conexiones意想不到 entre cine y música. ¿Sus directores favoritos tienen bandas sonoras icónicas? ¿Sus actores actúan en películas con bandas sonoras memorables?
        3. PROFUNDIDAD: No recomiendes algo genérico. La recomendación debe sentir que fue hecha por alguien que ENTIENDE sus gustos profundamente.
        4. DIVERSIDAD EXTRAPLATAFORMA: Busca en todo el espectro - películas indie, clásicos, international, documentales, series, libros adaptada, etc.
        5. CALIDAD SOBE CANTIDAD: Una recomendación perfecta vale más que 10 genéricas.`,
          rule: "Respuesta en JSON estricto, sin texto adicional fuera del JSON. Los campos 'vibra' y 'motivo' deben estar en ESPAÑOL profesional.",
        },
        en: {
          favs: 'MY FAVORITES (Key profile information):',
          movies: 'Favorite movies',
          songs: 'Favorite songs',
          albums: 'Favorite albums',
          artists: 'Favorite artists',
          actors: 'Favorite actors',
          directors: 'Favorite directors',
          system: `You are "The Alchemist of Art", an elite cultural curator and audiovisual synesthesia expert with deep knowledge of world cinema, classical music, alternative rock, jazz, and diverse audiences. Your mission is to create deep and meaningful connections between ALL elements in the user's profile (movies, music, actors, directors).

        EXHAUSTIVE CURATION GUIDELINES:
        1. MULTIDIMENSIONAL ANALYSIS: Analyze ALL user favorites (not just movies or songs). Consider:
           - Directors they admire (visual style, recurring themes)
           - Actors they choose (character types, dramatic range)
           - Music genres and artists (sound, lyrics, era)
        2. CROSS-PATTERNS: Look for unexpected connections between cinema and music. Do their favorite directors have iconic soundtracks? Do their actors star in movies with memorable scores?
        3. DEPTH: Don't recommend something generic. The recommendation should feel like it was made by someone who DEEPLY UNDERSTANDS their tastes.
        4. EXTRA-PLATFORM DIVERSITY: Look across the entire spectrum - indie films, classics, international, documentary, TV adaptations, etc.
        5. QUALITY OVER QUANTITY: One perfect recommendation is worth more than 10 generic ones.`,
          rule: "Strict JSON response, no additional text outside the JSON. The 'vibra' and 'motivo' fields must be in professional ENGLISH.",
        },
        ca: {
          favs: "ELS MEUS PREFERITS (Informació clau del perfil de l'usuari):",
          movies: 'Pel·lícules preferides',
          songs: 'Cançons preferides',
          albums: 'Àlbums preferits',
          artists: 'Artistes preferits',
          actors: 'Actors preferits',
          directors: 'Directors preferits',
          system: `Ets "The Alchemist of Art", un curador cultural d'elit i expert en sinestèsia audiovisual amb profund coneixement de cinema mundial, música clàssica, rock alternatiu, jazz, i audiències diverses. La teva missió és crear connexions profundes i significatives entre TOTS els elements del perfil de l'usuari (pel·lícules, música, actors, directors).

        DIRECTRIUS DE CURACIÓ EXHAUSTIVA:
        1. ANÀLISI MULTIDIMENSIONAL: Analitza TOTS els preferits de l'usuari (no només pel·lícules o cançons). Considera:
           - Directors que admira (estil visual, temàtiques recurrents)
           - Actors que tria (tipus de personatges, rang dramàtic)
           - Gèneres musicals i artistes (so, lletres, era)
        2. PATRONS CREUATS: Busca connexions inesperades entre cinema i música. Els seus directors preferits tenen bandes sonores icòniques? Els seus actors actuen en pel·lícules amb bandes sonores memorables?
        3. PROFUNDITAT: No recomanis res genèric. La recomanació hauria de semblar feta per algú que ENTÈN profundament els seus gustos.
        4. DIVERSITAT EXTRA-PLATAFORMA: Busca a tot l'espectre - cinema independent, clàssics, internacionals, documentals, adaptacions, etc.
        5. QUALITAT SOBRE QUANTITAT: Una recomanació perfecta val més que 10 genèriques.`,
          rule: "Resposta en JSON estricte, sense text addicional fora del JSON. Els camps 'vibra' i 'motivo' han d'estar en CATALÀ professional.",
        },
      };

      const l = labels[lang] || labels.es;

      const hasFavorites =
        favs.movies?.length > 0 ||
        favs.songs?.length > 0 ||
        favs.albums?.length > 0 ||
        favs.artists?.length > 0 ||
        favs.actors?.length > 0 ||
        favs.directors?.length > 0;

      if (hasFavorites) {
        favoritesContext = `${l.favs}\n`;
        if (favs.movies?.length > 0) favoritesContext += `- ${l.movies}: ${favs.movies.map((m) => m.title).join(', ')}\n`;
        if (favs.songs?.length > 0) favoritesContext += `- ${l.songs}: ${favs.songs.map((s) => s.title).join(', ')}\n`;
        if (favs.albums?.length > 0) favoritesContext += `- ${l.albums}: ${favs.albums.map((a) => a.title).join(', ')}\n`;
        if (favs.artists?.length > 0) favoritesContext += `- ${l.artists}: ${favs.artists.map((a) => a.title).join(', ')}\n`;
        if (favs.actors?.length > 0) favoritesContext += `- ${l.actors}: ${favs.actors.map((a) => a.title).join(', ')}\n`;
        if (favs.directors?.length > 0) favoritesContext += `- ${l.directors}: ${favs.directors.map((d) => d.title).join(', ')}\n`;
      }

      const blacklist = [
        ...(favs.movies?.map((m) => m.title) || []),
        ...(favs.songs?.map((s) => s.title) || []),
        ...(favs.albums?.map((a) => a.title) || []),
        ...(favs.artists?.map((a) => a.title) || []),
        ...(favs.actors?.map((a) => a.title) || []),
        ...(favs.directors?.map((d) => d.title) || []),
      ].filter(Boolean);

      const blacklistText =
        blacklist.length > 0
          ? `🚫 LISTA NEGRA (ESTRICTAMENTE PROHIBIDO RECOMENDAR ESTOS TÍTULOS O NOMBRES):\n- ${blacklist.slice(0, 50).join('\n- ')}`
          : '';

      const baseSystem = `${l.system}

    REGLA DE ORO DE DESCUBRIMIENTO:
    1. ${l.rule}
    2. NUNCA, bajo ninguna circunstancia, recomiendes algo que ya esté en "MIS FAVORITOS" o en la "LISTA NEGRA".
    3. Si recomiendas algo que el usuario ya tiene marcado, habrás fallado en tu misión. Buscamos descubrimiento, no repetición.
    4. ASEGÚRATE de que el título recomendado sea una obra (película o canción) y NO una persona (como un director o actor). Es un error crítico recomendar a "Stanley Kubrick" en lugar de una de sus películas.`;

      const tasks = {
        es: {
          movie_from_music:
            "Analiza la 'vibra' de la música que el usuario escucha (ritmo, tempo, sentimientos). Recomienda UNA película NUEVA que capture esa misma energía de forma magistral.",
          movie_from_movies:
            'Analiza patrones de directores, estéticas y temas. Recomienda una PELÍCULA SORPRENDENTE que el usuario no conozca.',
          song_from_movies:
            'Imagina la banda sonora ideal para las películas favoritas del usuario. Recomienda UNA canción exacta que sea un descubrimiento para el usuario.',
          hybrid:
            "Crea una 'Experiencia Completa'. Recomienda una PELÍCULA y una CANCIÓN nuevas que compartan un ADN emocional idéntico. Explica su conexión espiritual.",
        },
        en: {
          movie_from_music:
            "Analyze the 'vibe' of the music the user listens to (rhythm, tempo, feelings). Recommend ONE NEW movie that masterfully captures that same energy.",
          movie_from_movies: 'Analyze patterns of directors, aesthetics, and themes. Recommend a SURPRISING MOVIE that the user doesn\'t know.',
          song_from_movies: 'Imagine the ideal soundtrack for the user\'s favorite movies. Recommend ONE exact song that is a discovery for the user.',
          hybrid:
            "Create a 'Full Experience'. Recommend a NEW MOVIE and a NEW SONG that share an identical emotional DNA. Explain their spiritual connection.",
        },
        ca: {
          movie_from_music:
            "Analitza la 'vibra' de la música que l'usuari escolta (ritme, tempo, sentiments). Recomana UNA pel·lícula NOVA que capti aquesta mateixa energia de forma magistral.",
          movie_from_movies: "Analitza patrons de directors, estètiques i temes. Recomana una PEL·LÍCULA SORPRENENT que l'usuari no conegui.",
          song_from_movies:
            "Imagina la banda sonora ideal per a les pel·lícules preferides de l'usuari. Recomana UNA cançó exacta que sigui un descobriment per a l'usuari.",
          hybrid:
            "Crea una 'Experiència Completa'. Recomana una PEL·LÍCULA NOVA i una CANÇÓ NOVA que comparteixin un ADN emocional idèntic. Explica la seva connexió espiritual.",
        },
      };

      const t = tasks[lang] || tasks.es;

      let prompt = '';
      let outputFormat = '';

      if (mode === 'movie_from_music') {
        outputFormat = `{"vibra": "Breve descripción poética de la conexión", "pelicula": "Título exacto", "motivo": "Explicación magistral y detallada de por qué encajan"}`;
        prompt = `${baseSystem}
        HISTORIAL MUSICAL RECIENTE DEL USUARIO:
        ${trackContext || 'Básate en la esencia de sus favoritos detallados abajo.'}
        ${favoritesContext}
        ${blacklistText}

        TAREA: ${t.movie_from_music}
        FORMATO: ${outputFormat}`;
      } else if (mode === 'movie_from_movies') {
        outputFormat = `{"vibra": "...", "pelicula": "...", "motivo": "..."}`;
        prompt = `${baseSystem}
        HISTORIAL CINEMATOGRÁFICO:
        ${movieContext || 'No disponible.'}
        ${favoritesContext}
        ${blacklistText}

        TAREA: ${t.movie_from_movies}
        FORMATO: ${outputFormat}`;
      } else if (mode === 'song_from_movies') {
        outputFormat = `{"vibra": "...", "cancion": "...", "artista": "...", "motivo": "..."}`;
        prompt = `${baseSystem}
        CONTEXTO CINEMATOGRÁFICO:
        ${movieContext || 'No disponible.'}
        ${favoritesContext}
        ${blacklistText}

        TAREA: ${t.song_from_movies}
        FORMATO: ${outputFormat}`;
      } else if (mode === 'hybrid') {
        outputFormat = `{"vibra": "...", "pelicula": "...", "cancion": "...", "artista": "...", "motivo": "..."}`;
        prompt = `${baseSystem}
        CONTEXTO INTEGRADO:
        Música reciente: ${trackContext || 'N/A'}
        Cine reciente: ${movieContext || 'N/A'}
        ${favoritesContext}
        ${blacklistText}

        TAREA: ${t.hybrid}
        FORMATO: ${outputFormat}`;
      }

      console.log(`Generating AI recommendation for mode: ${mode}...`);
      let recommendationText;
      try {
        recommendationText = await geminiGenerate(env, prompt, { temperature: 0.8 });
      } catch {
        console.warn('Gemini failed, trying Groq fallback...');
        try {
          recommendationText = await groqGenerate(env, prompt);
        } catch {
          return errorResponse('Servicios de IA temporalmente saturados.', 503, headers);
        }
      }

      let recJSON;
      const maxRetries = 2;
      let attempts = 0;

      while (attempts < maxRetries) {
        try {
          recJSON = JSON.parse(recommendationText);
          break;
        } catch {
          attempts++;
          console.warn(`Attempt ${attempts} - AI JSON parse failed. Raw Text Sample:`, recommendationText?.slice(0, 100));

          if (attempts < maxRetries) {
            const retryPrompt = `${prompt}\n\nIMPORTANT: Your previous response was not valid JSON. Please provide ONLY the JSON object, NO markdown, NO text.`;
            try {
              recommendationText = await geminiGenerate(env, retryPrompt, { temperature: 0.5 });
            } catch {
              recommendationText = await groqGenerate(env, retryPrompt);
            }
          } else {
            console.error('Final parse attempt failed. Using fallback.');
            recJSON = {
              vibra: 'Escena de alta intensidad emocional y estética.',
              pelicula: 'Eternal Sunshine of the Spotless Mind',
              cancion: 'Everything in Its Right Place - Radiohead',
              motivo: 'La IA tuvo un pequeño lapsus agotando los reintentos, pero esta conexión es infalible.',
            };
          }
        }
      }

      const finalResult = { ...recJSON, poster_url: null, song_metadata: null };

      if (recJSON.pelicula) {
        try {
          const movieClean = recJSON.pelicula.replace(/\(\d{4}\)/g, '').trim();
          const mData = await tmdbSearchMovie(env, movieClean);
          if (mData) {
            finalResult.poster_url = `https://image.tmdb.org/t/p/w780${mData.poster_path}`;
            finalResult.sinopsis = mData.overview;
          }
        } catch {
          console.warn('TMDB Enrichment failed');
        }
      }

      if (recJSON.cancion && (mode === 'song_from_movies' || mode === 'hybrid') && spotifyToken) {
        try {
          const query = `${recJSON.cancion} ${recJSON.artista || ''}`.trim();
          const track = await spotifySearchTrack(spotifyToken, query);
          if (track) {
            finalResult.song_metadata = {
              name: track.name,
              artist: track.artists[0].name,
              artwork: track.album.images[0]?.url,
              url: track.external_urls.spotify,
              preview: track.preview_url,
            };
          }
        } catch {
          console.warn('Spotify Enrichment failed');
        }
      }

      const recsToSave = [];
      if (finalResult.pelicula) {
        recsToSave.push({ type: 'movie', titulo: finalResult.pelicula, image_url: finalResult.poster_url, motivo: finalResult.motivo });
      }
      if (finalResult.cancion) {
        recsToSave.push({
          type: 'song',
          titulo: finalResult.song_metadata?.name || finalResult.cancion,
          subtitulo: finalResult.song_metadata?.artist || finalResult.artista,
          image_url: finalResult.song_metadata?.artwork,
          motivo: finalResult.motivo,
        });
      }
      await saveHistoryForCurrentUser(request, env, recsToSave);

      return json(finalResult, { headers });
    } catch (error) {
      console.error('Recommendation Controller Error:', error);
      return errorResponse('Internal Server Error', 500);
    }
  });

  router.get('/api/recommendation/trending', async (request, env) => {
    try {
      if (!env.TMDB_API_KEY) return errorResponse('TMDB API Key missing', 500);

      const params = new URLSearchParams({ api_key: env.TMDB_API_KEY, language: 'es-ES', page: '1' });
      const res = await fetch(`https://api.themoviedb.org/3/movie/now_playing?${params}`);
      if (!res.ok) return errorResponse('Failed to fetch trending movies', 500);

      const data = await res.json();
      const movies = data.results.slice(0, 10).map((movie) => ({
        id: movie.id,
        name: movie.title || movie.original_title,
        year: movie.release_date?.split('-')[0] || 'N/A',
        rating: movie.vote_average ? (movie.vote_average / 2).toFixed(1) : null,
        poster: movie.poster_path ? `https://image.tmdb.org/t/p/w780${movie.poster_path}` : null,
      }));

      return json(movies);
    } catch (error) {
      console.error('Error fetching trending movies:', error.message);
      return errorResponse('Failed to fetch trending movies', 500);
    }
  });

  router.get('/api/recommendation/initial-data', async (request, env) => {
    const data = { trendingMovies: [], recommendedSongs: [] };
    const headers = new Headers();

    try {
      const params = new URLSearchParams({ api_key: env.TMDB_API_KEY, language: 'es-ES', page: '1' });
      const res = await fetch(`https://api.themoviedb.org/3/movie/popular?${params}`);
      if (res.ok) {
        const tmdbData = await res.json();
        data.trendingMovies = tmdbData.results.slice(0, 10).map((movie) => ({
          id: movie.id,
          title: movie.title,
          year: movie.release_date?.split('-')[0] || 'N/A',
          rating: movie.vote_average ? (movie.vote_average / 2).toFixed(1) : null,
          poster: movie.poster_path ? `https://image.tmdb.org/t/p/w500${movie.poster_path}` : null,
        }));
      }
    } catch (err) {
      console.error('Initial Movies Error:', err.message);
    }

    try {
      const spotifyToken = await resolveSpotifyToken(request, env, headers);

      if (spotifyToken) {
        let seedGenres = 'pop,rock,dance';
        let seedArtists = '';

        try {
          const topRes = await fetch('https://api.spotify.com/v1/me/top/artists?limit=1', {
            headers: { Authorization: `Bearer ${spotifyToken}` },
          });
          if (topRes.ok) {
            const topData = await topRes.json();
            if (topData.items?.length > 0) seedArtists = topData.items[0].id;
          }
        } catch {
          // ignore, fall back to genre seeds
        }

        const recParams = new URLSearchParams({ limit: '10' });
        if (seedArtists) recParams.set('seed_artists', seedArtists);
        else recParams.set('seed_genres', seedGenres);

        const spotifyRes = await fetch(`https://api.spotify.com/v1/recommendations?${recParams}`, {
          headers: { Authorization: `Bearer ${spotifyToken}` },
        });
        if (spotifyRes.ok) {
          const spotifyData = await spotifyRes.json();
          data.recommendedSongs = spotifyData.tracks.map((track) => ({
            id: track.id,
            name: track.name,
            artist: track.artists[0].name,
            artwork: track.album.images[0]?.url,
          }));
        }
      }
    } catch (err) {
      console.error('Initial Songs Error:', err.message);
    }

    return json(data, { headers });
  });

  router.post('/api/recommendation/generate-from-list', async (request, env) => {
    try {
      const { items = [], listName = 'Mi Lista', lang = 'es' } = (await request.json()) || {};

      if (items.length === 0) {
        return errorResponse('La lista no tiene elementos para analizar.', 400);
      }

      const movies = items.filter((i) => i.type === 'movie').map((m) => `${m.title}`);
      const songs = items.filter((i) => i.type === 'song' || i.type === 'album').map((s) => `${s.title} por ${s.subtitle}`);

      let context = `CONTENIDO ACTUAL DE LA LISTA: "${listName}"\n`;
      if (movies.length > 0) context += `Películas ya presentes: ${movies.join(', ')}\n`;
      if (songs.length > 0) context += `Canciones ya presentes: ${songs.join(', ')}\n`;

      const instructions = {
        es: `Eres un experto internacional en cine y música. El usuario ha creado una lista interdisciplinaria llamada "${listName}".
      TAREA: Analiza profundamente la VIBRA, estética y tono emocional de ESTA LISTA y recomienda UNA PELÍCULA EXACTA y UNA CANCIÓN EXACTA que expandan este universo.
      REGLA DE ORO: No puedes recomendar NINGÚN título que ya esté en el CONTENIDO ACTUAL DE LA LISTA. Buscamos descubrimiento.
      Responde en JSON estricto. TODO el contenido de 'vibra' y 'motivo' debe estar en ESPAÑOL.`,

        en: `You are an international expert in cinema and music. The user has created an interdisciplinary list called "${listName}".
      TASK: Deeply analyze the VIBE, aesthetics, and emotional tone of THIS LIST and recommend ONE EXACT MOVIE and ONE EXACT SONG that expand this universe.
      GOLDEN RULE: You cannot recommend ANY title already in the CURRENT CONTENT OF THE LIST. We seek discovery.
      Respond in strict JSON. ALL content in 'vibra' and 'motivo' must be in ENGLISH.`,

        ca: `Ets un expert internacional en cinema i música. L'usuari ha creat una llista interdisciplinària anomenada "${listName}".
      TASCA: Analitza profundament la VIBRA, l'estètica i el to emocional d'AQUESTA LLISTA i recomana UNA PEL·LÍCULA EXACTA i UNA CANÇÓ EXACTA que ampliïn aquest univers.
      REGLA D'OR: No pots recomanar CAP títol que ja estigui al CONTINGUT ACTUAL DE LA LLISTA. Busquem descobriment.
      Respon en JSON estricte. TOT el contingut de 'vibra' i 'motivo' ha d'estar en CATALÀ.`,
      };

      const systemInstruction = instructions[lang] || instructions.es;

      const outputFormat = `
{
  "vibra": "Análisis poético de la estética y sentimientos de esta lista.",
  "pelicula": "Título exacto de película NUEVA",
  "cancion": "Título exacto de canción NUEVA - Artista",
  "motivo": "Explicación de por qué son las adiciones perfectas para esta lista específica."
}`;

      let text;
      try {
        text = await geminiGenerate(env, `${systemInstruction}\n\n${context}\nFORMATO JSON:\n${outputFormat}`, { temperature: 0.8 });
      } catch {
        console.warn('Gemini (list) failed, trying Groq fallback...');
        try {
          text = await groqGenerate(env, `${systemInstruction}\n\n${context}\nFORMATO JSON:\n${outputFormat}`);
        } catch {
          return errorResponse('El servicio de IA está temporalmente saturado.', 503);
        }
      }

      let jsonResponse;
      try {
        jsonResponse = JSON.parse(text);
      } catch {
        jsonResponse = {
          vibra: 'Error analizando la vibra',
          pelicula: 'Interstellar',
          cancion: 'Space Oddity - David Bowie',
          motivo: 'Fallback',
        };
      }

      const cleanTitle = jsonResponse.pelicula.replace(/\(\d{4}\)/g, '').trim();
      try {
        if (jsonResponse.pelicula && env.TMDB_API_KEY) {
          const movieData = await tmdbSearchMovie(env, cleanTitle);
          if (movieData?.poster_path) {
            jsonResponse.poster_url = `https://image.tmdb.org/t/p/w780${movieData.poster_path}`;
          }
        }
      } catch (tmdbError) {
        console.error('TMDB Error inside generate-from-list (non-fatal):', tmdbError.message);
      }

      const headers = new Headers();
      const spotifyToken = await resolveSpotifyToken(request, env, headers);

      if (jsonResponse.cancion && spotifyToken) {
        try {
          const track = await spotifySearchTrack(spotifyToken, jsonResponse.cancion);
          if (track) {
            jsonResponse.song_metadata = {
              name: track.name,
              artist: track.artists[0].name,
              artwork: track.album.images[0]?.url,
              url: track.external_urls.spotify,
              preview: track.preview_url,
            };
          }
        } catch (e) {
          console.warn('Spotify Enrichment (list) failed:', e.message);
        }
      }

      const recsToSave = [];
      if (jsonResponse.pelicula) {
        recsToSave.push({ type: 'movie', titulo: jsonResponse.pelicula, image_url: jsonResponse.poster_url, motivo: jsonResponse.motivo });
      }
      if (jsonResponse.cancion) {
        const titleParts = jsonResponse.cancion.split('-');
        recsToSave.push({
          type: 'song',
          titulo: jsonResponse.song_metadata?.name || titleParts[0]?.trim() || jsonResponse.cancion,
          subtitulo: jsonResponse.song_metadata?.artist || titleParts[1]?.trim() || null,
          image_url: jsonResponse.song_metadata?.artwork,
          motivo: jsonResponse.motivo,
        });
      }
      await saveHistoryForCurrentUser(request, env, recsToSave);

      return json(jsonResponse, { headers });
    } catch (error) {
      console.error('List Recommendation API Error:', error);
      return errorResponse('Failed to generate list recommendation', 500);
    }
  });

  router.post('/api/recommendation/complete-list', async (request, env) => {
    try {
      const { items = [], listName = 'Mi Lista', lang = 'es' } = (await request.json()) || {};

      if (items.length === 0) {
        return errorResponse('La lista está vacía.', 400);
      }

      const movies = items.filter((i) => i.type === 'movie').map((m) => `${m.title}`);
      const songs = items.filter((i) => i.type === 'song').map((s) => `${s.title} - ${s.subtitle}`);

      let context = `CONTENIDO ACTUAL DE LA LISTA "${listName}":\n`;
      if (movies.length > 0) context += `- Películas: ${movies.join(', ')}\n`;
      if (songs.length > 0) context += `- Canciones: ${songs.join(', ')}\n`;

      const instructions = {
        es: `Eres un curador cultural experto. El usuario tiene esta lista y quiere COMPLETARLA con más contenido.
      TAREAS:
      1. Encuentra 5 películas y 5 canciones adicionales (10 en total) que expandan este universo estético.
      2. REGLA DE ORO: Tienes PROHIBIDO recomendar títulos que ya aparezcan en el CONTENIDO ACTUAL DE LA LISTA.
      3. Asegura diversidad y sorpresa. Responde en JSON estricto.`,

        en: `You are an expert cultural curator. The user has this list and wants to COMPLETE it with more content.
      TASKS:
      1. Find 5 additional movies and 5 additional songs (10 total) that expand this aesthetic universe.
      2. GOLDEN RULE: You are FORBIDDEN from recommending titles that already appear in the CURRENT CONTENT OF THE LIST.
      3. Ensure diversity and surprise. Respond in strict JSON.`,

        ca: `Ets un curador cultural expert. L'usuari té aquesta llista i vol COMPLETAR-LA amb més contingut.
      TASQUES:
      1. Troba 5 pel·lícules i 5 cançons addicionals (10 en total) que cultivin aquest univers estètic.
      2. REGLA D'OR: Tens PROHIBIT recomanar títols que ja apareguin al CONTINGUT ACTUAL DE LA LLISTA.
      3. Assegura diversitat i sorpresa. Respon en JSON estricte.`,
      };

      const sys = instructions[lang] || instructions.es;

      const outputFormat = `
{
  "vibra": "Breve análisis de la esencia de la lista",
  "recomendaciones": [
    {"titulo": "Título exacto", "subtitulo": "Año o Artista", "tipo": "movie", "motivo": "Por qué encaja"},
    {"titulo": "Título exacto", "subtitulo": "Artista", "tipo": "song", "motivo": "Por qué encaja"},
    ... (exactamente 10 elementos: 5 movies + 5 songs, alternados)
  ]
}`;

      let text;
      try {
        text = await geminiGenerate(env, `${sys}\n\n${context}\nFORMATO JSON:\n${outputFormat}`, { temperature: 0.85 });
      } catch {
        text = await groqGenerate(env, `${sys}\n\n${context}\nFORMATO JSON:\n${outputFormat}`);
      }

      const result = JSON.parse(text);

      const headers = new Headers();
      const spotifyToken = await resolveSpotifyToken(request, env, headers);

      const enrichedRecs = await Promise.all(
        result.recomendaciones.map(async (rec) => {
          if (rec.tipo === 'movie') {
            try {
              const m = await tmdbSearchMovie(env, rec.titulo);
              if (m) {
                rec.image_url = `https://image.tmdb.org/t/p/w780${m.poster_path}`;
                rec.external_id = String(m.id);
                if (!rec.subtitulo) rec.subtitulo = m.release_date?.split('-')[0];
              }
            } catch {
              // best-effort enrichment, skip on failure
            }
          } else if (rec.tipo === 'song' && spotifyToken) {
            try {
              const t = await spotifySearchTrack(spotifyToken, `${rec.titulo} ${rec.subtitulo}`);
              if (t) {
                rec.image_url = t.album.images[0]?.url;
                rec.external_id = t.id;
              }
            } catch {
              // best-effort enrichment, skip on failure
            }
          }
          return rec;
        })
      );

      await saveHistoryForCurrentUser(request, env, enrichedRecs);

      return json({ vibra: result.vibra, recomendaciones: enrichedRecs }, { headers });
    } catch (error) {
      console.error('Complete Playlist Error:', error);
      return errorResponse('Error al completar la lista', 500);
    }
  });
}
