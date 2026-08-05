import { supabase } from "@/integrations/supabase/client";
import type { HistoricalPrice } from "./brapi";

export interface AIAnalysisResult {
    recommendation: 'buy' | 'sell' | 'hold' | 'neutral';
    confidence: number;
    summary: string;
    keyPoints: string[];
}

// ✅ TYPE-SAFETY: typed interfaces for Groq API shapes replace bare `any`
interface GroqMessage {
    role: 'system' | 'user' | 'assistant';
    content: string;
}

interface GroqChoice {
    message: GroqMessage;
}

interface GroqResponse {
    choices: GroqChoice[];
}

interface StockContext {
    price: number;
    change: number;
}

interface InvokeResult {
    data: GroqResponse | null;
    error: Error | null;
}

/** Safely invokes the analyze-stock edge function and returns typed data. */
const invokeAnalyzeStock = async (body: Record<string, unknown>): Promise<GroqResponse> => {
    const { data, error } = await supabase.functions.invoke('analyze-stock', { body }) as InvokeResult;
    if (error) throw error;
    if (!data) throw new Error('Empty response from analyze-stock function');
    return data;
};

export const getMarketAnalysis = async (
    ticker: string,
    price: number,
    history: HistoricalPrice[],
    period = '30d'
): Promise<AIAnalysisResult> => {
    // ✅ EDGE CASE FIX: guard against empty history to avoid NaN calculations
    if (history.length === 0) {
        return { recommendation: 'neutral', confidence: 0, summary: 'Dados insuficientes para análise.', keyPoints: [] };
    }

    const prices = history.map(h => h.close);
    const startPrice = prices[0];
    const endPrice = prices[prices.length - 1];
    const change = ((endPrice - startPrice) / startPrice) * 100;
    const high = Math.max(...prices);
    const low = Math.min(...prices);

    // Moving averages — guard against fewer data points than window
    const sma5Window = Math.min(5, prices.length);
    const sma20Window = Math.min(20, prices.length);
    const sma5 = prices.slice(-sma5Window).reduce((a, b) => a + b, 0) / sma5Window;
    const sma20 = prices.slice(-sma20Window).reduce((a, b) => a + b, 0) / sma20Window;

    const returns = prices.slice(1).map((p, i) => (p - prices[i]) / prices[i]);
    // ✅ EDGE CASE FIX: guard against zero returns (flat price series)
    const volatility = returns.length > 0
        ? Math.sqrt(returns.reduce((sum, r) => sum + r * r, 0) / returns.length) * 100
        : 0;

    const recentPrices = prices.slice(-10);
    const trend =
        recentPrices[recentPrices.length - 1] > recentPrices[0] ? 'alta' :
        recentPrices[recentPrices.length - 1] < recentPrices[0] ? 'baixa' : 'lateral';

    const gains = returns.filter(r => r > 0);
    const losses = returns.filter(r => r < 0).map(r => Math.abs(r));
    const avgGain = gains.length > 0 ? gains.reduce((a, b) => a + b, 0) / gains.length : 0;
    // ✅ BUG FIX: avoid division by zero in RSI when there are no losses
    const avgLoss = losses.length > 0 ? losses.reduce((a, b) => a + b, 0) / losses.length : 0;
    const rsi = avgLoss === 0 ? 100 : 100 - (100 / (1 + avgGain / avgLoss));

    const positionInRange = high !== low ? ((price - low) / (high - low)) * 100 : 50;

    const prompt = `
    Você é um analista financeiro especializado no mercado brasileiro. Analise a ação ${ticker} com base nos dados técnicos abaixo:
    
    DADOS FUNDAMENTAIS:
    - Preço Atual: R$ ${price.toFixed(2)}
    - Período Analisado: ${period}
    - Variação no Período: ${change.toFixed(2)}%
    - Máxima: R$ ${high.toFixed(2)}
    - Mínima: R$ ${low.toFixed(2)}
    
    INDICADORES TÉCNICOS:
    - Média Móvel 5 dias (SMA5): R$ ${sma5.toFixed(2)}
    - Média Móvel 20 dias (SMA20): R$ ${sma20.toFixed(2)}
    - Tendência: ${trend}
    - Volatilidade: ${volatility.toFixed(2)}%
    - RSI (Índice de Força Relativa): ${rsi.toFixed(0)}
    - Posição no Range: ${positionInRange.toFixed(0)}% (0% = mínima, 100% = máxima)
    
    Retorne JSON: { recommendation, confidence, summary, keyPoints }`;

    const isDemoMode = !!localStorage.getItem("demo_session");
    if (isDemoMode) {
        await new Promise(resolve => setTimeout(resolve, 1500));
        return {
            recommendation: change > 0 ? 'buy' : 'hold',
            confidence: 85,
            summary: `[MODO DEMO] Análise simulada para ${ticker}. Comportamento ${change > 0 ? 'positivo' : 'estável'}.`,
            keyPoints: [
                `Tendência de ${change > 0 ? 'alta' : 'lateralização'} observada nos últimos dias`,
                "Volume de negociação dentro da média histórica",
                "Indicadores técnicos apontam para manutenção da posição",
            ],
        };
    }

    try {
        const data = await invokeAnalyzeStock({
            message: prompt,
            systemPrompt: "You are a professional financial analyst. Output valid JSON only.",
            jsonMode: true,
            temperature: 0.3,
        });
        return JSON.parse(data.choices[0].message.content) as AIAnalysisResult;
    } catch (error: unknown) {
        const message = error instanceof Error ? error.message : 'Erro desconhecido';
        console.error("AI Analysis Error:", error);
        return { recommendation: 'neutral', confidence: 0, summary: `Erro ao gerar análise: ${message}`, keyPoints: [] };
    }
};

export const getStockChatResponse = async (
    ticker: string,
    message: string,
    context: StockContext
): Promise<string> => {
    const isDemoMode = !!localStorage.getItem("demo_session");
    if (isDemoMode) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        return `[MODO DEMO] Não posso acessar dados em tempo real de ${ticker} no modo demonstração.`;
    }

    const systemPrompt = `
    You are a helpful financial assistant specializing in the Brazilian stock market.
    Discussing: ${ticker}. Price R$ ${context.price}, Change ${context.change}%.
    Answer concisely. Include a disclaimer for advice. Language: Portuguese (Brazil).`;

    try {
        const data = await invokeAnalyzeStock({ message, systemPrompt, temperature: 0.7, max_tokens: 500 });
        return data.choices[0].message.content;
    } catch (error: unknown) {
        const msg = error instanceof Error ? error.message : 'Erro desconhecido';
        console.error("AI Chat Error:", error);
        return `Erro: ${msg}`;
    }
};

export const getMarketNewsAI = async (
    gainers: Array<{ stock: string; change: number }>,
    losers: Array<{ stock: string; change: number }>
): Promise<string[]> => {
    const isDemoMode = !!localStorage.getItem("demo_session");
    if (isDemoMode) {
        return [
            "Setor de Varejo impulsiona altas com otimismo sobre vendas trimestrais.",
            "Commodities recuam devido à desaceleração da demanda chinesa, afetando mineradoras.",
        ];
    }

    const prompt = `
    Com base nas maiores altas e baixas da bolsa brasileira hoje:
    ALTAS: ${gainers.map(s => `${s.stock} (${s.change}%)`).join(', ')}
    BAIXAS: ${losers.map(s => `${s.stock} (${s.change}%)`).join(', ')}
    Gere 2 manchetes curtas de notícias fictícias. Retorne APENAS um JSON array de strings.`;

    try {
        const data = await invokeAnalyzeStock({
            message: prompt,
            systemPrompt: "Output ONLY a raw JSON array of 2 headline strings.",
            jsonMode: true,
            temperature: 0.7,
        });
        const content = JSON.parse(data.choices[0].message.content) as unknown;
        return Array.isArray(content)
            ? (content as string[])
            : ((content as Record<string, unknown>).headlines as string[] || []);
    } catch (error: unknown) {
        console.error("AI News Error:", error);
        return [
            "Mercado reage a indicadores econômicos globais com volatilidade nos principais papéis.",
            "Investidores ajustam posições aguardando novas definições fiscais.",
        ];
    }
};

export interface AIExpenseResult {
    amount: number;
    description: string;
    category: string;
    type: 'receita' | 'despesa' | 'investimento';
    location?: string;
    confidence: number;
    investmentData?: {
        ticker: string;
        quantity: number;
        price: number;
    };
}

export const parseExpenseWithAI = async (text: string): Promise<AIExpenseResult | null> => {
    const isDemoMode = !!localStorage.getItem("demo_session");
    if (isDemoMode) {
        await new Promise(resolve => setTimeout(resolve, 1000));
        const amountMatch = text.match(/[\d.,]+/);
        const amount = amountMatch ? parseFloat(amountMatch[0].replace(/\./g, '').replace(',', '.')) : 0;
        if (text.toLowerCase().includes('compra') || text.toLowerCase().includes('comprei') || text.toLowerCase().includes('ação')) {
            return { amount: amount || 100, description: text, category: "Investimentos", type: 'investimento', confidence: 0.9, investmentData: { ticker: "PETR4", quantity: 10, price: 30.50 } };
        }
        return { amount: amount || 0, description: text, category: "Outros", type: text.toLowerCase().includes('recebi') ? 'receita' : 'despesa', confidence: 0.8 };
    }

    const prompt = `
    Analise: "${text}". Identifique se é DESPESA, RECEITA ou INVESTIMENTO.
    REGRAS: formato BR (1.000 = mil, 1,000 = um). Retorne JSON ou null.
    Campos: amount, description, category, type, location, confidence, investmentData?.`;

    try {
        const data = await invokeAnalyzeStock({
            message: prompt,
            systemPrompt: "You are a financial parsing expert. Output ONLY valid JSON or the string null.",
            jsonMode: true,
            temperature: 0.1,
        });
        const raw = data.choices[0].message.content;
        if (raw.trim() === 'null') return null;
        return JSON.parse(raw) as AIExpenseResult;
    } catch (error) {
        console.error("AI Expense Parsing Error:", error);
        return null;
    }
};
