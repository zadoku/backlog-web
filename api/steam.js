module.exports = async function handler(req, res) {
  if (req.method !== 'GET') {
    return res.status(405).json({ error: 'Método no permitido' });
  }

  const apiKey = process.env.STEAM_API_KEY;
  if (!apiKey) {
    return res.status(500).json({ error: 'Falta STEAM_API_KEY en las variables de entorno de Vercel.' });
  }

  const rawInput = (req.query.steamId || '').trim().replace(/\/+$/, '');
  if (!rawInput) {
    return res.status(400).json({ error: 'Introduce tu SteamID o URL de perfil.' });
  }

  try {
    let steamId64 = null;

    // 1. Detectar si ya es un SteamID64 (17 dígitos) o URL /profiles/ID
    const profileMatch = rawInput.match(/(?:steamcommunity\.com\/profiles\/|^)(\d{17})$/i);
    if (profileMatch) {
      steamId64 = profileMatch[1];
    } else {
      // 2. Resolver vanity URL (/id/usuario o usuario directo)
      const vanityMatch = rawInput.match(/(?:steamcommunity\.com\/id\/)?([^/]+)$/i);
      const vanityName = vanityMatch ? vanityMatch[1] : rawInput;

      const resolveUrl = `https://api.steampowered.com/ISteamUser/ResolveVanityURL/v0001/?key=${apiKey}&vanityurl=${encodeURIComponent(vanityName)}`;
      const resolveRes = await fetch(resolveUrl);
      const resolveData = await resolveRes.json();

      if (resolveData?.response?.success === 1) {
        steamId64 = resolveData.response.steamid;
      } else {
        return res.status(404).json({
          error: 'No se encontró ese usuario de Steam. Prueba pegando la URL completa de tu perfil.'
        });
      }
    }

    // 3. Obtener biblioteca de juegos
    const gamesUrl = `https://api.steampowered.com/IPlayerService/GetOwnedGames/v0001/?key=${apiKey}&steamid=${steamId64}&include_appinfo=1&include_played_free_games=1&format=json`;
    const gamesRes = await fetch(gamesUrl);
    const gamesData = await gamesRes.json();

    const games = gamesData?.response?.games;
    if (!games || !Array.isArray(games)) {
      return res.status(403).json({
        error: 'No se pudieron leer tus juegos. Asegúrate de tener "Detalles de los juegos" en Público en la privacidad de tu perfil de Steam.'
      });
    }

    const formatted = games
      .map((g) => ({
        appId: g.appid,
        title: g.name,
        hoursPlayed: Math.round(((g.playtime_forever || 0) / 60) * 10) / 10,
        coverUrl: `https://cdn.cloudflare.steamstatic.com/steam/apps/${g.appid}/header.jpg`
      }))
      .sort((a, b) => a.title.localeCompare(b.title, 'es'));

    return res.status(200).json({ steamId64, games: formatted });
  } catch (err) {
    return res.status(500).json({ error: 'Error conectando con Steam: ' + err.message });
  }
};