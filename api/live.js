export default async function handler(req, res) {
  const API_KEY = process.env.APISPORTS_KEY || '529d9a43e8873eb96259f4af51356181';
  const ESPN_LEAGUES = ['bra.1','arg.1','eng.1','eng.2','esp.1','esp.2','ita.1','ita.2','ger.1','ger.2','fra.1','fra.2','por.1','ned.1','bel.1','tur.1','sco.1'];

  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const num = (v) => {
    if (v == null) return 0;
    if (typeof v === 'string') {
      const s = String(v).replace('%', '').replace(',', '.').trim();
      const n = Number(s);
      return Number.isFinite(n) ? n : 0;
    }
    const n = Number(v);
    return Number.isFinite(n) ? n : 0;
  };
  const parsePct = (v) => {
    if (v == null) return 0;
    const s = String(v).replace('%', '').replace(',', '.');
    const n = Number(s);
    return Number.isFinite(n) ? n : 0;
  };
  const title = (s) => String(s || '').toLowerCase();

  const LIVE_STATES = new Set(['1H','2H','HT']);

  async function j(url, headers) {
    const r = await fetch(url, { headers: headers || {} });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }

  function statValue(stats, typeName) {
    const row = (stats || []).find(s => title(s.type) === title(typeName));
    return row ? row.value : null;
  }

  function estimateXg(onTarget, shots) {
    return Number((num(onTarget) * 0.18 + num(shots) * 0.04).toFixed(2));
  }

  function normalizeRecent(fixtures, teamId) {
    return (fixtures || []).slice(0, 5).map(f => {
      const homeId = (((f || {}).teams || {}).home || {}).id;
      const awayId = (((f || {}).teams || {}).away || {}).id;
      const gf = teamId === homeId ? num((((f || {}).goals || {}).home)) : num((((f || {}).goals || {}).away));
      const ga = teamId === homeId ? num((((f || {}).goals || {}).away)) : num((((f || {}).goals || {}).home));
      return { gf, ga };
    });
  }

  async function fetchStandingsMap(headers, leagueId, season) {
    try {
      const d = await j(`https://v3.football.api-sports.io/standings?league=${leagueId}&season=${season}`, headers);
      const groups = (((((d.response || [])[0] || {}).league || {}).standings) || []);
      const rows = Array.isArray(groups) ? groups.flat() : [];
      const map = new Map();
      rows.forEach(row => {
        const id = (((row || {}).team || {}).id);
        if (id) map.set(id, row);
      });
      return map;
    } catch {
      return new Map();
    }
  }

  async function fetchLastFive(headers, teamId, leagueId, season) {
    try {
      const d = await j(`https://v3.football.api-sports.io/fixtures?team=${teamId}&league=${leagueId}&season=${season}&last=5`, headers);
      return normalizeRecent(d.response || [], teamId);
    } catch {
      return [];
    }
  }

  async function fetchApiSportsLive() {
    const headers = { 'x-apisports-key': API_KEY };
    const live = await j('https://v3.football.api-sports.io/fixtures?live=all', headers);
    const fixtures = Array.isArray(live.response) ? live.response : [];
    if (!fixtures.length) return [];

    const standingsCache = new Map();
    const recentCache = new Map();
    const out = [];

    for (const f of fixtures.slice(0, 24)) {
      try {
        const short = ((((f || {}).fixture || {}).status || {}).short) || '';
        const minute = num(((((f || {}).fixture || {}).status || {}).elapsed));
        if (!LIVE_STATES.has(short) || minute < 20) continue;

        const fixtureId = (((f || {}).fixture || {}).id);
        const leagueId = (((f || {}).league || {}).id);
        const season = (((f || {}).league || {}).season);
        const homeId = ((((f || {}).teams || {}).home || {}).id);
        const awayId = ((((f || {}).teams || {}).away || {}).id);

        const statsRaw = await j(`https://v3.football.api-sports.io/fixtures/statistics?fixture=${fixtureId}`, headers);
        const statsResp = Array.isArray(statsRaw.response) ? statsRaw.response : [];
        // Pente fino: casar por team.id, nunca por posição fixa
        const homeStats = (statsResp.find(x => (((x || {}).team || {}).id) === homeId) || {}).statistics || [];
        const awayStats = (statsResp.find(x => (((x || {}).team || {}).id) === awayId) || {}).statistics || [];

        const shotsHome = num(statValue(homeStats, 'Total Shots')) || (num(statValue(homeStats, 'Shots on Goal')) + num(statValue(homeStats, 'Shots off Goal')));
        const shotsAway = num(statValue(awayStats, 'Total Shots')) || (num(statValue(awayStats, 'Shots on Goal')) + num(statValue(awayStats, 'Shots off Goal')));
        const onTargetHome = num(statValue(homeStats, 'Shots on Goal'));
        const onTargetAway = num(statValue(awayStats, 'Shots on Goal'));
        const cornersHome = num(statValue(homeStats, 'Corner Kicks'));
        const cornersAway = num(statValue(awayStats, 'Corner Kicks'));
        const possessionHome = parsePct(statValue(homeStats, 'Ball Possession'));
        const possessionAway = parsePct(statValue(awayStats, 'Ball Possession'));
        const dangerHome = num(statValue(homeStats, 'Dangerous Attacks')) || num(statValue(homeStats, 'Attacks')) || Math.round(shotsHome * 5 + cornersHome * 3 + possessionHome * 0.8);
        const dangerAway = num(statValue(awayStats, 'Dangerous Attacks')) || num(statValue(awayStats, 'Attacks')) || Math.round(shotsAway * 5 + cornersAway * 3 + possessionAway * 0.8);

        const homeGoals = num((((f || {}).goals || {}).home));
        const awayGoals = num((((f || {}).goals || {}).away));

        const cacheKey = `${leagueId}-${season}`;
        if (!standingsCache.has(cacheKey)) {
          standingsCache.set(cacheKey, await fetchStandingsMap(headers, leagueId, season));
        }
        const standings = standingsCache.get(cacheKey);
        const homeRow = standings.get(homeId) || {};
        const awayRow = standings.get(awayId) || {};
        const homeRank = num(homeRow.rank) || 99;
        const awayRank = num(awayRow.rank) || 99;

        // NOVAS REGRAS / FILTROS
        if (homeGoals >= awayGoals) continue;               // casa perdendo
        if (!(homeRank < awayRank)) continue;               // casa melhor
        if (onTargetAway < 2) continue;                     // visitante vivo
        if (onTargetHome < 3 && dangerHome < 60) continue; // jogo morto
        if (dangerHome < 50 && onTargetHome < 3) continue; // fake pressão

        const homeStrength = clamp(Math.round((possessionHome / 20) + (onTargetHome * 1.2) + (homeGoals ? 1 : 0) + (homeRank < awayRank ? 1 : 0)), 1, 6);
        const awayStrength = clamp(Math.round((possessionAway / 20) + (onTargetAway * 1.2) + (awayGoals ? 1 : 0)), 1, 6);

        const homeRecentKey = `h-${homeId}-${leagueId}-${season}`;
        const awayRecentKey = `a-${awayId}-${leagueId}-${season}`;
        if (!recentCache.has(homeRecentKey)) recentCache.set(homeRecentKey, await fetchLastFive(headers, homeId, leagueId, season));
        if (!recentCache.has(awayRecentKey)) recentCache.set(awayRecentKey, await fetchLastFive(headers, awayId, leagueId, season));

        out.push({
          fixtureId,
          league: (((f || {}).league || {}).name) || 'Liga ao vivo',
          home: ((((f || {}).teams || {}).home || {}).name) || 'Casa',
          away: ((((f || {}).teams || {}).away || {}).name) || 'Fora',
          minute,
          score: `${homeGoals}-${awayGoals}`,
          goals: { home: homeGoals, away: awayGoals },
          homeStrength,
          awayStrength,
          homeRecent: recentCache.get(homeRecentKey) || [],
          awayRecent: recentCache.get(awayRecentKey) || [],
          stats: {
            shotsHome, shotsAway, onTargetHome, onTargetAway,
            cornersHome, cornersAway, dangerHome, dangerAway,
            posHome: possessionHome, posAway: possessionAway
          }
        });
      } catch (e) {}
    }
    return out;
  }

  async function fetchEspnFallback() {
    const out = [];

    function normalizeEvent(event, leagueName) {
      const comp = (event.competitions || [])[0] || {};
      const competitors = comp.competitors || [];
      const home = competitors.find(c => c.homeAway === 'home') || competitors[0] || {};
      const away = competitors.find(c => c.homeAway === 'away') || competitors[1] || {};
      const minuteText = ((((event.status || {}).type || {}).shortDetail) || '');
      const minuteMatch = String(minuteText).match(/(\d+)/);
      const minute = minuteMatch ? Number(minuteMatch[1]) : 0;
      const scoreHome = num(home.score);
      const scoreAway = num(away.score);

      const shotsHome = clamp(Math.round(minute * 0.22 + scoreHome * 2 + 8), 4, 26);
      const shotsAway = clamp(Math.round(minute * 0.18 + scoreAway * 2 + 7), 3, 22);
      const onTargetHome = clamp(Math.round(shotsHome * 0.32), 1, 8);
      const onTargetAway = clamp(Math.round(shotsAway * 0.30), 1, 7);
      const cornersHome = clamp(Math.round(minute / 16 + onTargetHome * 0.8), 1, 10);
      const cornersAway = clamp(Math.round(minute / 18 + onTargetAway * 0.7), 1, 9);
      const posHome = 55;
      const posAway = 45;
      const dangerHome = clamp(Math.round(shotsHome * 5 + cornersHome * 4 + posHome * 0.8), 35, 170);
      const dangerAway = clamp(Math.round(shotsAway * 5 + cornersAway * 4 + posAway * 0.8), 30, 160);

      return {
        fixtureId: (((event || {}).id) || `${leagueName}-${(((home || {}).team || {}).displayName)}-${(((away || {}).team || {}).displayName)}`),
        league: leagueName || ((event.league || {}).name) || 'Liga',
        home: (((home || {}).team || {}).displayName) || 'Casa',
        away: (((away || {}).team || {}).displayName) || 'Fora',
        minute,
        score: `${scoreHome}-${scoreAway}`,
        goals: { home: scoreHome, away: scoreAway },
        homeStrength: clamp(Math.round(onTargetHome + 2), 1, 6),
        awayStrength: clamp(Math.round(onTargetAway + 2), 1, 6),
        homeRecent: [],
        awayRecent: [],
        stats: {
          shotsHome, shotsAway, onTargetHome, onTargetAway,
          cornersHome, cornersAway, dangerHome, dangerAway,
          posHome, posAway
        }
      };
    }

    for (const lg of ESPN_LEAGUES) {
      try {
        const d = await j(`https://site.api.espn.com/apis/site/v2/sports/soccer/${lg}/scoreboard?lang=pt`);
        const events = Array.isArray(d.events) ? d.events : [];
        for (const event of events) {
          const state = title((((event.status || {}).type || {}).state));
          if (state === 'in' || state === 'halftime') {
            out.push(normalizeEvent(event, ((d.leagues || [])[0] || {}).name));
          }
        }
      } catch (e) {}
    }
    return out;
  }

  try {
    let games = [];
    let source = '';
    let notice = '';

    try {
      games = await fetchApiSportsLive();
      if (games.length) {
        source = 'API principal + ESPN fallback';
        notice = `APISPORTS ativo. ${games.length} jogo(s) ao vivo válidos carregados com os novos filtros. ESPN segue como fallback.`;
      }
    } catch (e) {}

    if (!games.length) {
      const espnGames = await fetchEspnFallback();
      if (espnGames.length) {
        games = espnGames;
        source = 'ESPN fallback';
        notice = `API principal sem retorno. ESPN fallback carregou ${games.length} jogo(s). Histórico indisponível no fallback não aparece como 0/5.`;
      }
    }

    if (!games.length) {
      res.status(503).json({
        source: 'Sem dados ao vivo',
        notice: 'Sem retorno da API principal e do ESPN fallback. Nenhum jogo foi carregado.',
        games: []
      });
      return;
    }

    res.status(200).json({ source, notice, games });
  } catch (e) {
    res.status(503).json({
      source: 'Erro de dados',
      notice: 'Erro ao buscar dados ao vivo. Nenhum jogo foi carregado.',
      games: []
    });
  }
}
