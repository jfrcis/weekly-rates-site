const fs = require('fs');
const path = require('path');

const OUTPUT_PATH = path.join(__dirname, '..', 'rates.json');

async function updateWeeklyRates() {
  console.log('Starting weekly market & chart history sync...');

  let previousData = null;
  if (fs.existsSync(OUTPUT_PATH)) {
    try {
      previousData = JSON.parse(fs.readFileSync(OUTPUT_PATH, 'utf8'));
    } catch (e) {
      console.warn('Could not parse existing rates.json, starting fresh.');
    }
  }

  const forexTargets = ['PHP', 'EUR', 'JPY', 'GBP', 'SGD'];
  const cryptoIds = [
    { id: 'bitcoin', symbol: 'BTC', name: 'Bitcoin' },
    { id: 'ethereum', symbol: 'ETH', name: 'Ethereum' },
    { id: 'solana', symbol: 'SOL', name: 'Solana' },
    { id: 'ripple', symbol: 'XRP', name: 'XRP' }
  ];

  // Calculate 90-day start date for Frankfurter historical time-series
  const endDate = new Date();
  const startDate = new Date(endDate.getTime() - 90 * 24 * 60 * 60 * 1000);
  const startStr = startDate.toISOString().split('T')[0];

  // 1. Fetch current markets + 90-day Forex time-series
  const [cryptoRes, forexRes, forexHistRes] = await Promise.all([
    fetch('https://api.coingecko.com/api/v3/coins/markets?vs_currency=usd&ids=bitcoin,ethereum,solana,ripple&order=market_cap_desc&per_page=4&page=1&sparkline=false&price_change_percentage=7d'),
    fetch(`https://api.frankfurter.app/latest?from=USD&to=${forexTargets.join(',')}`),
    fetch(`https://api.frankfurter.app/${startStr}..?from=USD&to=${forexTargets.join(',')}`)
  ]);

  if (!cryptoRes.ok || !forexRes.ok || !forexHistRes.ok) {
    throw new Error(`API fetch failed: CoinGecko=${cryptoRes.status}, Forex=${forexRes.status}, ForexHist=${forexHistRes.status}`);
  }

  const cryptoRaw = await cryptoRes.json();
  const forexRaw = await forexRes.json();
  const forexHistRaw = await forexHistRes.json();

  // 2. Fetch 90-day daily price history for each cryptocurrency
  const history = {};
  for (const coin of cryptoIds) {
    const histRes = await fetch(`https://api.coingecko.com/api/v3/coins/${coin.id}/market_chart?vs_currency=usd&days=90&interval=daily`);
    if (histRes.ok) {
      const histData = await histRes.json();
      const deduped = new Map();
      (histData.prices || []).forEach(([ts, price]) => {
        const day = new Date(ts).toISOString().split('T')[0];
        deduped.set(day, Number(price.toFixed(4)));
      });
      history[coin.symbol] = Array.from(deduped, ([time, value]) => ({ time, value }));
    }
    // Brief pause to respect CoinGecko free rate limits
    await new Promise(r => setTimeout(r, 1200));
  }

  // 3. Build Forex 90-day chart series from Frankfurter time-series
  forexTargets.forEach(curr => {
    history[curr] = Object.entries(forexHistRaw.rates || {})
      .filter(([, rates]) => typeof rates[curr] === 'number')
      .map(([date, rates]) => ({ time: date, value: rates[curr] }))
      .sort((a, b) => a.time.localeCompare(b.time));
  });

  // 4. Format Crypto summary cards
  const prevCryptoMap = {};
  if (previousData?.crypto) {
    previousData.crypto.forEach(item => { prevCryptoMap[item.symbol] = item.priceUsd; });
  }

  const crypto = cryptoRaw.map(item => {
    const symbol = item.symbol.toUpperCase();
    const priceUsd = Number(item.current_price);
    const prevPrice = prevCryptoMap[symbol];
    const weeklyChangePct = typeof item.price_change_percentage_7d_in_currency === 'number'
      ? item.price_change_percentage_7d_in_currency
      : (prevPrice ? (((priceUsd - prevPrice) / prevPrice) * 100) : 0);

    return {
      symbol,
      name: item.name,
      priceUsd,
      weeklyChangePct: Number(weeklyChangePct.toFixed(2)),
      volume24hUsd: Math.round(Number(item.total_volume || 0))
    };
  });

  // 5. Format Forex summary cards
  const prevForexMap = {};
  if (previousData?.forex) {
    previousData.forex.forEach(item => { prevForexMap[item.currency] = item.ratePerUsd; });
  }

  const forexNames = {
    PHP: 'Philippine Peso',
    EUR: 'Euro',
    JPY: 'Japanese Yen',
    GBP: 'British Pound',
    SGD: 'Singapore Dollar'
  };

  const forex = Object.entries(forexRaw.rates).map(([currency, ratePerUsd]) => {
    const prevRate = prevForexMap[currency];
    const weeklyChangePct = prevRate ? (((ratePerUsd - prevRate) / prevRate) * 100) : 0;

    return {
      currency,
      name: forexNames[currency] || currency,
      ratePerUsd,
      weeklyChangePct: Number(weeklyChangePct.toFixed(2))
    };
  });

  const now = new Date();
  const nextWeek = new Date(now.getTime() + 7 * 24 * 60 * 60 * 1000);

  const snapshot = {
    updatedAt: now.toISOString(),
    nextUpdateAt: nextWeek.toISOString(),
    baseCurrency: 'USD',
    forexDate: forexRaw.date,
    crypto,
    forex,
    history
  };

  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(snapshot, null, 2));
  console.log(`Successfully wrote weekly snapshot & 90-day chart history to ${OUTPUT_PATH}`);
}

updateWeeklyRates().catch(err => {
  console.error(err);
  process.exit(1);
});
