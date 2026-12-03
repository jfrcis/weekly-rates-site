const fs = require('fs');
const path = require('path');

const OUTPUT_PATH = path.join(__dirname, '..', 'rates.json');

async function updateDailySolana() {
  console.log('Starting daily Solana market & chart sync...');

  const [marketRes, histRes] = await Promise.all([
    fetch('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=solana&sparkline=false&price_change_percentage=24h,7d'),
    fetch('https://api.coingecko.com/api/v3/coins/solana/market_chart?vs_currency=usd&days=90&interval=daily')
  ]);

  if (!marketRes.ok || !histRes.ok) {
    throw new Error(`CoinGecko API failed: markets=${marketRes.status}, chart=${histRes.status}`);
  }

  const marketRaw = await marketRes.json();
  const histRaw = await histRes.json();

  const sol = marketRaw[0];
  if (!sol) {
    throw new Error('Solana market data missing from response.');
  }

  const deduped = new Map();
  (histRaw.prices || []).forEach(([ts, price]) => {
    const day = new Date(ts).toISOString().split('T')[0];
    deduped.set(day, Number(price.toFixed(4)));
  });
  const history = Array.from(deduped, ([time, value]) => ({ time, value }));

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
    history
  };

  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(snapshot, null, 2));
  console.log(`Successfully wrote daily Solana snapshot (${history.length} chart days) to ${OUTPUT_PATH}`);
}

updateDailySolana().catch(err => {
  console.error(err);
  process.exit(1);
});
