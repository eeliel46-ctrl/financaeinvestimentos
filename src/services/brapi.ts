export interface StockData {
    symbol: string;
    longName: string;
    regularMarketPrice: number;
    logourl?: string;
    regularMarketChangePercent?: number;
    regularMarketPreviousClose?: number;
}

export interface HistoricalPrice {
    date: string;
    open: number;
    high: number;
    low: number;
    close: number;
    volume: number;
}

export interface StockListItem {
    stock: string;
    name: string;
    close: number;
    change: number;
    volume: number;
    market_cap: number | null;
    logo: string;
    sector: string | null;
}

const BRAPI_BASE_URL = (import.meta.env.VITE_BRAPI_BASE_URL as string) || "https://brapi.dev/api";

const getToken = (): string => {
    return import.meta.env.VITE_BRAPI_API_TOKEN || "";
};

// ✅ SECURITY FIX: Send API token in Authorization header instead of URL query string.
// Tokens in URLs appear in server logs, browser history and referrer headers.
const buildAuthHeaders = (): HeadersInit => {
    const token = getToken();
    return token ? { 'Authorization': `Bearer ${token}` } : {};
};

const fetchWithRetry = async (
    url: string,
    init?: RequestInit,
    retries = 3,
    delayMs = 500
): Promise<Response> => {
    let attempt = 0;
    while (true) {
        try {
            const res = await fetch(url, init);
            if (!res.ok && (res.status >= 500 || res.status === 429)) {
                if (attempt < retries) {
                    await new Promise(r => setTimeout(r, delayMs * (attempt + 1)));
                    attempt++;
                    continue;
                }
            }
            return res;
        } catch (e) {
            if (attempt < retries) {
                await new Promise(r => setTimeout(r, delayMs * (attempt + 1)));
                attempt++;
                continue;
            }
            throw e;
        }
    }
};

// Cache for the stock list
let stockListCache: StockListItem[] | null = null;
let cacheTimestamp = 0;
const CACHE_DURATION = 5 * 60 * 1000; // 5 minutes

export const getAllStocks = async (): Promise<StockListItem[]> => {
    // Return cached data if still valid
    if (stockListCache && (Date.now() - cacheTimestamp) < CACHE_DURATION) {
        return stockListCache;
    }

    try {
        const response = await fetchWithRetry(
            `${BRAPI_BASE_URL}/quote/list`,
            { headers: buildAuthHeaders() }
        );

        if (!response.ok) {
            throw new Error(`Failed to fetch stock list: ${response.status}`);
        }

        const data = await response.json();

        if (data.stocks) {
            stockListCache = data.stocks as StockListItem[];
            cacheTimestamp = Date.now();
            return stockListCache;
        }

        return [];
    } catch (error) {
        console.error("Error fetching stock list:", error);
        return [];
    }
};

export const searchStockFromList = async (query: string): Promise<StockListItem[]> => {
    const stocks = await getAllStocks();
    const upperQuery = query.toUpperCase();

    return stocks.filter(stock =>
        stock.stock.toUpperCase().includes(upperQuery) ||
        (stock.name && stock.name.toUpperCase().includes(upperQuery))
    ).slice(0, 50);
};

export const searchStock = async (ticker: string): Promise<StockData | null> => {
    const upperTicker = ticker.toUpperCase();

    const mapListItemToStock = (item: StockListItem): StockData => ({
        symbol: item.stock,
        longName: item.name,
        regularMarketPrice: item.close,
        logourl: item.logo,
        regularMarketChangePercent: item.change,
    });

    try {
        const response = await fetchWithRetry(
            `${BRAPI_BASE_URL}/quote/${upperTicker}`,
            { headers: buildAuthHeaders() }
        );

        if (!response.ok) {
            const stocks = await getAllStocks();
            const found = stocks.find(s => s.stock.toUpperCase() === upperTicker);
            return found ? mapListItemToStock(found) : null;
        }

        const data = await response.json();

        if (data.results && data.results.length > 0) {
            const result = data.results[0];
            return {
                symbol: result.symbol,
                longName: result.longName || result.shortName || ticker,
                regularMarketPrice: result.regularMarketPrice,
                logourl: result.logourl,
                regularMarketChangePercent: result.regularMarketChangePercent,
                regularMarketPreviousClose: result.regularMarketPreviousClose,
            };
        }

        const stocks = await getAllStocks();
        const found = stocks.find(s => s.stock.toUpperCase() === upperTicker);
        return found ? mapListItemToStock(found) : null;
    } catch (error) {
        console.error("Error fetching stock data:", error);
        try {
            const stocks = await getAllStocks();
            const found = stocks.find(s => s.stock.toUpperCase() === upperTicker);
            return found ? mapListItemToStock(found) : null;
        } catch {
            return null;
        }
    }
};

export const getStocksBatch = async (tickers: string[]): Promise<StockData[]> => {
    if (tickers.length === 0) return [];

    const upperTickers = tickers.map(t => t.toUpperCase());
    const tickerString = upperTickers.join(',');

    const mapListItemToStock = (item: StockListItem): StockData => ({
        symbol: item.stock,
        longName: item.name,
        regularMarketPrice: item.close,
        logourl: item.logo,
        regularMarketChangePercent: item.change,
    });

    try {
        const response = await fetchWithRetry(
            `${BRAPI_BASE_URL}/quote/${tickerString}`,
            { headers: buildAuthHeaders() }
        );

        if (!response.ok) {
            const stocks = await getAllStocks();
            return upperTickers
                .map(ticker => stocks.find(s => s.stock.toUpperCase() === ticker))
                .filter((s): s is StockListItem => s !== undefined)
                .map(mapListItemToStock);
        }

        const data = await response.json();

        if (data.results) {
            return (data.results as Array<Record<string, unknown>>).map(result => ({
                symbol: result.symbol as string,
                longName: (result.longName || result.shortName || result.symbol) as string,
                regularMarketPrice: result.regularMarketPrice as number,
                logourl: result.logourl as string | undefined,
                regularMarketChangePercent: result.regularMarketChangePercent as number | undefined,
            }));
        }

        return [];
    } catch (error) {
        console.error("Error fetching batch stock data:", error);
        try {
            const stocks = await getAllStocks();
            return upperTickers
                .map(ticker => stocks.find(s => s.stock.toUpperCase() === ticker))
                .filter((s): s is StockListItem => s !== undefined)
                .map(mapListItemToStock);
        } catch {
            return [];
        }
    }
};

type HistoryRange =
    | '1d' | '2d' | '5d' | '7d'
    | '1mo' | '3mo' | '6mo'
    | '1y' | '2y' | '5y' | '10y'
    | 'ytd' | 'max'
    | '30d' | '60d'
    | number;

export const getStockHistory = async (
    ticker: string,
    range: HistoryRange = 30,
    interval?: '5m' | '15m' | '30m' | '1d'
): Promise<HistoricalPrice[]> => {
    try {
        const toBrapiRange = (r: HistoryRange): string => {
            if (typeof r === 'number') {
                if (r <= 1) return '1d';
                if (r <= 2) return '2d';
                if (r <= 5) return '5d';
                if (r <= 7) return '7d';
                if (r <= 30) return '1mo';
                if (r <= 90) return '3mo';
                if (r <= 180) return '6mo';
                if (r <= 365) return '1y';
                if (r <= 730) return '2y';
                if (r <= 1825) return '5y';
                if (r <= 3650) return '10y';
                return 'max';
            }
            if (r === '30d') return '1mo';
            if (r === '60d') return '3mo';
            return r;
        };

        const rangeParam = toBrapiRange(range);
        const resolvedInterval = interval ?? (range === '1d' ? '15m' : '1d');

        const response = await fetchWithRetry(
            `${BRAPI_BASE_URL}/quote/${ticker}?range=${rangeParam}&interval=${resolvedInterval}`,
            { headers: buildAuthHeaders() }
        );

        if (!response.ok) {
            console.error("Failed to fetch stock history:", response.status, response.statusText);
            return [];
        }

        const data = await response.json();

        if (data.results && data.results.length > 0) {
            const result = data.results[0];
            if (result.historicalDataPrice) {
                return (result.historicalDataPrice as Array<Record<string, number>>).map(item => ({
                    date: new Date(item.date * 1000).toISOString(),
                    open: item.open,
                    high: item.high,
                    low: item.low,
                    close: item.close,
                    volume: item.volume,
                }));
            }
        }

        return [];
    } catch (error) {
        console.error("Error fetching stock history:", error);
        return [];
    }
};

export interface MarketMovers {
    gainers: StockListItem[];
    losers: StockListItem[];
}

export const getTopMovers = async (): Promise<MarketMovers> => {
    try {
        const stocks = await getAllStocks();
        if (stocks.length === 0) return { gainers: [], losers: [] };

        const tickerRegex = /^[A-Z]{4}(3|4|5|6|11)$/;

        const validStocks = stocks.filter(s => {
            const symbol = s.stock.toUpperCase();
            const name = (s.name || "").toUpperCase();

            if (!tickerRegex.test(symbol)) return false;
            if (name.includes("FII ") || name.includes("FUNDO ") || name.includes("ETF ") || name.includes("BDR")) return false;
            // ✅ EDGE CASE FIX: Guard against null/undefined volume and close
            if ((s.volume ?? 0) === 0 || (s.close ?? 0) <= 0) return false;

            return true;
        });

        // ✅ EDGE CASE FIX: Guard against undefined change when sorting
        const sorted = [...validStocks].sort((a, b) => (b.change ?? 0) - (a.change ?? 0));

        const gainers = sorted.slice(0, 15);
        const losers = sorted.slice(-15).reverse();

        return { gainers, losers };
    } catch (error) {
        console.error("Error getting top movers:", error);
        return { gainers: [], losers: [] };
    }
};
