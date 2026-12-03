const fs = require('fs');
const path = require('path');

const OUTPUT_PATH = path.join(__dirname, '..', 'rates.json');

async function updateDailySolana() {
  console.log('Starting daily Solana market & chart sync...');

  const [marketRes, hist90dRes, hist1dRes] = await Promise.all([
    fetch('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=solana&sparkline=false&price_change_percentage=24h,7d'),
    fetch('https://api.coingecko.com/api/v3/coins/solana/market_chart?vs_currency=usd&days=90&interval=daily'),
    fetch('https://api.coingecko.com/api/v3/coins/solana/market_chart?vs_currency=usd&days=1')
  ]);

  if (!marketRes.ok || !hist90dRes.ok || !hist1dRes.ok) {
    throw new Error(`CoinGecko API failed: markets=${marketRes.status}, 90d=${hist90dRes.status}, 1d=${hist1dRes.status}`);
  }

  const marketRaw = await marketRes.json();
  const hist90dRaw = await hist90dRes.json();
  const hist1dRaw = await hist1dRes.json();

  const sol = marketRaw[0];
  if (!sol) {
    throw new Error('Solana market data missing from response.');
  }

  // 90-day daily closing prices (YYYY-MM-DD)
  const dedupedDaily = new Map();
  (hist90dRaw.prices || []).forEach(([ts, price]) => {
    const day = new Date(ts).toISOString().split('T')[0];
    dedupedDaily.set(day, Number(price.toFixed(4)));
  });
  const history = Array.from(dedupedDaily, ([time, value]) => ({ time, value }));

  // 24-hour intraday prices (UNIX timestamps in seconds for Lightweight Charts)
  const dedupedIntraday = new Map();
  (hist1dRaw.prices || []).forEach(([ts, price]) => {
    const unixSec = Math.floor(ts / 1000);
    dedupedIntraday.set(unixSec, Number(price.toFixed(4)));
  });
  const history1d = Array.from(dedupedIntraday, ([time, value]) => ({ time, value }));

  const now = new Date();
  const nextDay = new Date(now.getTime() + 24 * 60 * 60 * 1000);

  const snapshot = {
    updatedAt: now.toISOString(),
    nextUpdateAt: nextDay.toISOString(),
    asset: {
      symbol: 'SOL',
      name: 'Solana',
      priceUsd: Number(sol.current_price),
      change24hPct: Number((sol.price_change_percentage_24h || 0).toFixed(2)),
      change7dPct: Number((sol.price_change_percentage_7d_in_currency || 0).toFixed(2)),
      high24hUsd: Number(sol.high_24h || 0),
      low24hUsd: Number(sol.low_24h || 0),
      volume24hUsd: Math.round(Number(sol.total_volume || 0)),
      marketCapUsd: Math.round(Number(sol.market_cap || 0)),
      rank: sol.market_cap_rank || null
    },
    history,
    history1d
  };

  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(snapshot, null, 2));
  console.log(`Saved ${history.length} daily points & ${history1d.length} intraday points to ${OUTPUT_PATH}`);
}

updateDailySolana().catch(err => {
  console.error(err);
  process.exit(1);
});
