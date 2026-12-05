import fs from 'node:fs/promises';
import path from 'node:path';

const OUT_FILE = path.resolve('rates.json');
const JAN_1_2026_SEC = Math.floor(new Date('2026-01-01T00:00:00Z').getTime() / 1000);

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function toUtcDateStr(ms) {
  return new Date(ms).toISOString().slice(0, 10);
}

function buildDailySeriesFromPrices(prices) {
  const byDay = new Map();
  for (const [tsMs, price] of prices || []) {
    if (typeof price !== 'number' || Number.isNaN(price)) continue;
    const dayStr = toUtcDateStr(tsMs);
    byDay.set(dayStr, Number(price.toFixed(6)));
  }
  return Array.from(byDay.entries())
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([time, value]) => ({ time, value }));
}

async function fetchJsonWithRetry(url, maxRetries = 4) {
  let attempt = 0;
  while (attempt <= maxRetries) {
    try {
      const res = await fetch(url, {
        headers: {
          Accept: 'application/json',
          'User-Agent': 'solana-daily-tracker/1.0'
        }
      });

      if (res.status === 429 || res.status >= 500) {
        if (attempt === maxRetries) {
          throw new Error(`Request failed (${res.status}) after ${maxRetries + 1} attempts for ${url}`);
        }
        const retryAfterHeader = res.headers.get('retry-after');
        const retryAfterSec = retryAfterHeader ? Number(retryAfterHeader) : NaN;
        const waitMs = !Number.isNaN(retryAfterSec) && retryAfterSec > 0
          ? Math.min(retryAfterSec * 1000, 30000)
          : Math.min(2000 * (2 ** attempt) + Math.floor(Math.random() * 500), 25000);

        console.warn(`Received ${res.status} for ${url}. Retrying in ${waitMs}ms (attempt ${attempt + 1}/${maxRetries})...`);
        await sleep(waitMs);
        attempt++;
        continue;
      }

      if (!res.ok) {
        throw new Error(`Request failed (${res.status}) for ${url}`);
      }

      return res.json();
    } catch (err) {
      if (attempt === maxRetries) {
        throw err;
      }
      const waitMs = Math.min(2000 * (2 ** attempt) + Math.floor(Math.random() * 500), 25000);
      console.warn(`Fetch error (${err.message}). Retrying in ${waitMs}ms...`);
      await sleep(waitMs);
      attempt++;
    }
  }
}

async function loadExistingSnapshot() {
  try {
    const raw = await fs.readFile(OUT_FILE, 'utf8');
    return JSON.parse(raw);
  } catch {
    return null;
  }
}

async function main() {
  const existing = await loadExistingSnapshot();
  const nowSec = Math.floor(Date.now() / 1000);

  const marketsData = await fetchJsonWithRetry(
    'https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=solana&price_change_percentage=24h,7d'
  );
  await sleep(1200);

  const ytdRangeData = await fetchJsonWithRetry(
    `https://api.coingecko.com/api/v3/coins/solana/market_chart/range?vs_currency=usd&from=${JAN_1_2026_SEC}&to=${nowSec}`
  );
  await sleep(1200);

  const oneDayData = await fetchJsonWithRetry(
    'https://api.coingecko.com/api/v3/coins/solana/market_chart?vs_currency=usd&days=1'
  );

  const coin = Array.isArray(marketsData) ? marketsData[0] : null;
  if (!coin) {
    throw new Error('No Solana market data returned');
  }

  const history = buildDailySeriesFromPrices(ytdRangeData.prices);
  const history1d = (oneDayData.prices || [])
    .filter(([tsMs, price]) => typeof tsMs === 'number' && typeof price === 'number')
    .map(([tsMs, price]) => ({
      time: Math.floor(tsMs / 1000),
      value: Number(price.toFixed(6))
    }));

  const nowDate = new Date();
  const nowIso = nowDate.toISOString();
  const nextDayUtc = new Date(Date.UTC(
    nowDate.getUTCFullYear(),
    nowDate.getUTCMonth(),
    nowDate.getUTCDate() + 1,
    0, 0, 0
  )).toISOString();

  const snapshot = {
    updatedAt: nowIso,
    nextUpdateAt: nextDayUtc,
    asset: {
      id: coin.id,
      symbol: coin.symbol?.toUpperCase() || 'SOL',
      name: coin.name || 'Solana',
      priceUsd: coin.current_price,
      change24hPct: coin.price_change_percentage_24h ?? 0,
      change7dPct: coin.price_change_percentage_7d_in_currency ?? 0,
      low24hUsd: coin.low_24h ?? coin.current_price,
      high24hUsd: coin.high_24h ?? coin.current_price,
      volume24hUsd: coin.total_volume ?? 0,
      marketCapUsd: coin.market_cap ?? 0,
      rank: coin.market_cap_rank ?? null
    },
    history: history.length ? history : (existing?.history || []),
    history1d: history1d.length ? history1d : (existing?.history1d || [])
  };

  await fs.writeFile(OUT_FILE, `${JSON.stringify(snapshot, null, 2)}\n`, 'utf8');
  console.log(`Saved ${snapshot.history.length} daily records (first: ${snapshot.history[0]?.time || 'N/A'}) and ${snapshot.history1d.length} 1D points.`);
}

main().catch((err) => {
  console.error('Failed to update rates.json:', err);
  process.exit(1);
});
