import { serve } from "https://deno.land/std@0.168.0/http/server.ts"

// ✅ SECURITY FIX: Restrict CORS to known origins instead of wildcard '*'
const ALLOWED_ORIGINS = [
  "https://financaeinvestimentos.vercel.app",
  "http://localhost:5173",
  "http://localhost:3000",
];

const getCorsHeaders = (origin: string | null) => {
  const allowedOrigin = origin && ALLOWED_ORIGINS.includes(origin)
    ? origin
    : ALLOWED_ORIGINS[0];
  return {
    'Access-Control-Allow-Origin': allowedOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Vary': 'Origin',
  };
};

serve(async (req) => {
  const origin = req.headers.get("origin");
  const corsHeaders = getCorsHeaders(origin);

  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    const body = await req.json() as {
      message: string;
      model?: string;
      systemPrompt?: string;
      temperature?: number;
      max_tokens?: number;
      jsonMode?: boolean;
    };

    const { message, model, systemPrompt, temperature, max_tokens, jsonMode } = body;

    // Get API key from secrets
    const apiKey = Deno.env.get('GROQ_API_KEY')
    if (!apiKey) {
      return new Response(
        JSON.stringify({ error: 'GROQ_API_KEY not configured on server.' }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const messages = [
      { role: 'system', content: systemPrompt || 'You are a helpful assistant.' },
      { role: 'user', content: message }
    ]

    const requestBody: Record<string, unknown> = {
      model: model || 'llama-3.3-70b-versatile',
      messages,
      temperature: temperature ?? 0.7,
    }

    if (max_tokens) requestBody.max_tokens = max_tokens
    if (jsonMode) requestBody.response_format = { type: "json_object" }

    console.log("Calling Groq API...")
    const response = await fetch('https://api.groq.com/openai/v1/chat/completions', {
      method: 'POST',
      headers: {
        // ✅ SECURITY FIX: API key sent in Authorization header, not in URL
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(requestBody),
    })

    const data = await response.json()

    if (!response.ok) {
      console.error("Groq API Error:", data)
      // ✅ BUG FIX: Propagate proper status code from upstream (502 gateway error)
      return new Response(
        JSON.stringify({ error: data?.error?.message || 'Failed to fetch from Groq' }),
        { status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    return new Response(JSON.stringify(data), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Internal server error';
    console.error("Edge Function Error:", error)
    return new Response(JSON.stringify({ error: message }), {
      headers: { ...getCorsHeaders(req.headers.get("origin")), 'Content-Type': 'application/json' },
      status: 500,
    })
  }
})
