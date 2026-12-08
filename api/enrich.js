function cleanGameTitle(raw) {
  return raw
    .replace(/[™®©]/g, '')
    .replace(/\s*[-–:]\s*(Game of the Year|GOTY|Definitive|Enhanced|Remastered|Complete|Director's Cut|Special|Standard|Deluxe|Gold|Ultimate|Anniversary)\s*(Edition)?/gi, '')
    .replace(/\s*\((19|20)\d{2}\)\s*$/g, '')
    .trim();
}

function normalize(str) {
  return str.toLowerCase().replace(/[^a-z0-9]/g, '');
}

async function fetchRawgData(cleanedTitle, apiKey) {
  if (!apiKey) return null;
  try {
    const url = `https://api.rawg.io/api/games?key=${apiKey}&search=${encodeURIComponent(cleanedTitle)}&page_size=5`;
    const res = await fetch(url);
    if (!res.ok) return null;
    const data = await res.json();
    const results = data?.results || [];
    if (results.length === 0) return null;

    const target = normalize(cleanedTitle);
    const exact = results.find((r) => normalize(r.name) === target);
    const best = exact || results[0];

    return {
      metacritic: typeof best.metacritic === 'number' ? best.metacritic : null,
      rawgUser: typeof best.rating === 'number' && best.rating > 0 ? Math.round(best.rating * 20) : null,
      coverUrl: best.background_image || null,
      genres: Array.isArray(best.genres) ? best.genres.map((g) => g.name).slice(0, 3) : []
    };
  } catch {
    return null;
  }
}

async function fetchHltbData(cleanedTitle) {
  const headers = {
    'Content-Type': 'application/json',
    'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36',
    'Origin': 'https://howlongtobeat.com',
    'Referer': 'https://howlongtobeat.com/'
  };

  const payload = {
    searchType: 'games',
    searchTerms: cleanedTitle.split(/\s+/).filter(Boolean),
    searchPage: 1,
    size: 5,
    searchOptions: {
      games: {
        userId: 0,
        platform: '',
        sortCategory: 'popular',
        rangeCategory: 'main',
        rangeTime: { min: null, max: null },
        gameplay: { perspective: '', flow: '', genre: '', difficulty: '' },
        rangeYear: { min: '', max: '' },
        modifier: ''
      },
      users: { sortCategory: 'postcount' },
      lists: { sortCategory: 'follows' },
      filter: '',
      sort: 0,
      randomizer: 0
    },
    useCache: true
  };

  try {
    const res = await fetch('https://howlongtobeat.com/api/search', {
      method: 'POST',
      headers,
      body: JSON.stringify(payload)
    });

    if (!res.ok) return null;
    const json = await res.json();
    const list = json?.data || [];
    if (list.length === 0) return null;

    const target = normalize(cleanedTitle);
    const exact = list.find((item) => normalize(item.game_name || '') === target);
    const best = exact || list[0];

    const mainHours = best.comp_main > 0 ? Math.round((best.comp_main / 3600) * 10) / 10 : null;
    const extraHours = best.comp_plus > 0 ? Math.round((best.comp_plus / 3600) * 10) / 10 : null;

    return { hltbMain: mainHours, hltbExtra: extraHours };
  } catch {
    return null;
  }
}

module.exports = async function handler(req, res) {
  if (req.method !== 'POST' && req.method !== 'GET') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  const body = req.method === 'POST' ? req.body || {} : req.query || {};
  const title = (body.title || '').trim();
  const steamAppId = body.steamAppId ? Number(body.steamAppId) : null;

  if (!title) {
    return res.status(400).json({ error: 'Falta el título del juego.' });
  }

  const cleanedTitle = cleanGameTitle(title);
  const rawgKey = process.env.RAWG_API_KEY || '';

  const [rawg, hltb] = await Promise.all([
    fetchRawgData(cleanedTitle, rawgKey),
    fetchHltbData(cleanedTitle)
  ]);

  const steamCover = steamAppId
    ? `https://cdn.cloudflare.steamstatic.com/steam/apps/${steamAppId}/header.jpg`
    : null;

  return res.status(200).json({
    title,
    coverUrl: rawg?.coverUrl || steamCover || null,
    metacritic: rawg?.metacritic ?? null,
    rawgUser: rawg?.rawgUser ?? null,
    genres: rawg?.genres || [],
    hltbMain: hltb?.hltbMain ?? null,
    hltbExtra: hltb?.hltbExtra ?? null,
    hltbSearchUrl: `https://howlongtobeat.com/?q=${encodeURIComponent(cleanedTitle)}`
  });
};