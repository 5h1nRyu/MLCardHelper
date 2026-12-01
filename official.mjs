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
  return typeof value === "string" ? value.normalize("NFKC").replace(/\s/gu, "").replace(/髙/gu, "高") : "";
}

function isCurrent(snapshot) {
  return snapshot?.mode === "api" && snapshot.stale === false &&
    typeof snapshot.season?.id === "string" && Boolean(snapshot.season.phase);
}

function ranksOf(rows, keyOf = row => row.id) {
  const ranks = new Map();
  for (const row of Array.isArray(rows) ? rows : []) {
    if (!Number.isInteger(row?.rank) || row.rank < 1) continue;
    const key = keyOf(row);
    if (!key) continue;
    ranks.set(key, ranks.has(key) ? null : row.rank);
  }
  return ranks;
}

function makeMatchData(games, standings, date) {
  const validGames = isCurrent(games) && Array.isArray(games.games);
  const ranking = validGames && isCurrent(standings) &&
    standings.season.id === games.season.id && standings.season.phase === games.season.phase
    ? standings.ranking : null;
  const groups = Array.isArray(ranking?.groups) ? ranking.groups : [];
  const playerRows = groups.find(group => group?.name === "個人スコア")?.rows;
  const playerRanks = ranksOf(playerRows);
  // Before play, the official lineup can use a profile slug in place of the ranking ID.
  const playerRanksByName = ranksOf(playerRows, row => normalizeName(row.name));
  const teamRanks = ranksOf(ranking?.teams);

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
      team: player.team ?? "",
      playerRank: playerRanks.has(player.playerId) ? playerRanks.get(player.playerId) :
        playerRanksByName.get(normalizeName(player.name)) ?? null,
      teamRank: teamRanks.get(player.teamId) ?? null
    })) : [];
    return { desk, lineup };
  });
  return { date, tables };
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
    readOfficial(endpoint + "?kind=ranking")
  ])
    .then(([games, standings]) => makeMatchData(games.value, standings.value, date))
    .finally(() => { pending = undefined; });
  return pending;
}

export { getMatchData, makeMatchData, matchDate, normalizeName };
