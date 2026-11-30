const fs = require('fs');
const path = require('path');

const OUTPUT_PATH = path.join(__dirname, '..', 'rates.json');

async function updateWeeklyRates() {
  console.log('Starting weekly market data sync...');

  let previousData = null;
  if (fs.existsSync(OUTPUT_PATH)) {
    try {
      previousData = JSON.parse(fs.readFileSync(OUTPUT_PATH, 'utf8'));
    } catch (e) {
      console.warn('Could not parse existing rates.json, starting fresh.');
    }
  }

  const cryptoSymbols = ['BTCUSDT', 'ETHUSDT', 'SOLUSDT', 'XRPUSDT'];
  const forexTargets = ['PHP', 'EUR', 'JPY', 'GBP', 'SGD'];

  const [cryptoRes, forexRes] = await Promise.all([
    fetch(`https://api.binance.com/api/v3/ticker/24hr?symbols=${JSON.stringify(cryptoSymbols)}`),
    fetch(`https://api.frankfurter.app/latest?from=USD&to=${forexTargets.join(',')}`)
  ]);

  if (!cryptoRes.ok || !forexRes.ok) {
    throw new Error(`API fetch failed: Binance=${cryptoRes.status}, Frankfurter=${forexRes.status}`);
  }

  const cryptoRaw = await cryptoRes.json();
  const forexRaw = await forexRes.json();

  const prevCryptoMap = {};
  if (previousData?.crypto) {
    previousData.crypto.forEach(item => {
      prevCryptoMap[item.symbol] = item.priceUsd;
    });
  }

  const cryptoNames = {
    BTCUSDT: { code: 'BTC', name: 'Bitcoin' },
    ETHUSDT: { code: 'ETH', name: 'Ethereum' },
    SOLUSDT: { code: 'SOL', name: 'Solana' },
    XRPUSDT: { code: 'XRP', name: 'XRP' }
  };

  const crypto = cryptoRaw.map(item => {
    const info = cryptoNames[item.symbol] || { code: item.symbol, name: item.symbol };
    const priceUsd = parseFloat(item.lastPrice);
    const prevPrice = prevCryptoMap[info.code];
    const weeklyChangePct = prevPrice
      ? (((priceUsd - prevPrice) / prevPrice) * 100)
      : parseFloat(item.priceChangePercent);

    return {
      symbol: info.code,
      name: info.name,
      priceUsd,
      weeklyChangePct: Number(weeklyChangePct.toFixed(2)),
      volume24hUsd: Math.round(parseFloat(item.quoteVolume))
    };
  });

  const prevForexMap = {};
  if (previousData?.forex) {
    previousData.forex.forEach(item => {
      prevForexMap[item.currency] = item.ratePerUsd;
    });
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
    const weeklyChangePct = prevRate
      ? (((ratePerUsd - prevRate) / prevRate) * 100)
      : 0;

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
    forex
  };

  fs.writeFileSync(OUTPUT_PATH, JSON.stringify(snapshot, null, 2));
  console.log(`Successfully wrote weekly snapshot to ${OUTPUT_PATH}`);
}

updateWeeklyRates().catch(err => {
  console.error(err);
  process.exit(1);
});
