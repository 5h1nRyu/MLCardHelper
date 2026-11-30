const endpoint = "https://m-league.jp/api/mleague/data";
const japanDate = new Intl.DateTimeFormat("en-CA", {
  timeZone: "Asia/Tokyo",
  year: "numeric",
  month: "2-digit",
  day: "2-digit"
});

function matchDate(value) {
  const time = new Date(value);
  return Number.isFinite(time.getTime()) ? japanDate.format(time) : "";
}

function normalizeName(value) {
  return typeof value === "string" ? value.normalize("NFKC").replace(/\s/gu, "") : "";
}

function isCurrent(snapshot) {
  return snapshot?.mode === "api" && snapshot.stale === false &&
    typeof snapshot.season?.id === "string" && Boolean(snapshot.season.phase);
}

function makeMatchData(games, stats, date) {
  const validGames = isCurrent(games) && Array.isArray(games.games);
  const validStats = isCurrent(stats) && Array.isArray(stats.stats?.teams) &&
    (!validGames || stats.season.id === games.season.id && stats.season.phase === games.season.phase);
  const scores = new Map();

  if (validStats) {
    for (const team of stats.stats.teams) {
      const points = team.metrics?.find(metric => metric.name === "ポイント")?.values;
      if (!team.id || !Array.isArray(points) || team.players?.length !== points.length) continue;
      team.players.forEach((name, index) => {
        const key = team.id + "/" + normalizeName(name);
        if (!Number.isFinite(points[index])) return;
        scores.set(key, scores.has(key) ? null : points[index]);
      });
    }
  }

  const tables = [0, 1].map(desk => {
    const first = validGames
      ? games.games.filter(game => game.no === 1 && game.desk === desk && matchDate(game.date) === date)
      : [];
    const players = first.length === 1 && Array.isArray(first[0].players) ? first[0].players : [];
    const lineupReady = players.length === 4 &&
      players.every(player => typeof player.playerId === "string" && player.playerId &&
        typeof player.teamId === "string" && player.teamId && normalizeName(player.name)) &&
      new Set(players.map(player => player.playerId)).size === 4 &&
      new Set(players.map(player => player.teamId)).size === 4 &&
      new Set(players.map(player => normalizeName(player.name))).size === 4;
    const lineup = lineupReady ? players.map(player => ({
      id: player.playerId,
      name: player.name,
      pt: scores.get(player.teamId + "/" + normalizeName(player.name)) ?? null
    })) : [];
    return { desk, lineup, rankingReady: lineupReady && lineup.every(player => player.pt !== null) };
  });
  return { date, tables, statsReady: scores.size > 0 };
}

async function fetchOfficial(url) {
  const response = await fetch(url, {
    cache: "no-store",
    credentials: "omit",
    redirect: "error",
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) throw new Error("官网 HTTP " + response.status);
  return await response.json();
}

let pending;

function getMatchData(readOfficial = fetchOfficial) {
  if (pending) return pending;
  const date = matchDate(Date.now());
  pending = Promise.allSettled([
    readOfficial(endpoint + "?kind=games"),
    readOfficial(endpoint + "?kind=stats")
  ])
    .then(([games, stats]) => makeMatchData(games.value, stats.value, date))
    .finally(() => { pending = undefined; });
  return pending;
}

export { getMatchData, makeMatchData, matchDate, normalizeName };
