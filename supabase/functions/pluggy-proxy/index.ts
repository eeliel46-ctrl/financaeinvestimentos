
import { serve } from "https://deno.land/std@0.168.0/http/server.ts";

// ✅ SECURITY FIX: Restrict CORS to known origins instead of wildcard '*'
// Wildcard CORS on a financial proxy exposes sensitive data to any origin.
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

const PLUGGY_API_URL = "https://api.pluggy.ai";

serve(async (req) => {
  const origin = req.headers.get("origin");
  const corsHeaders = getCorsHeaders(origin);

  // Handle CORS preflight requests
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders });
  }

  try {
    const PLUGGY_CLIENT_ID = Deno.env.get('PLUGGY_CLIENT_ID');
    const PLUGGY_CLIENT_SECRET = Deno.env.get('PLUGGY_CLIENT_SECRET');

    if (!PLUGGY_CLIENT_ID || !PLUGGY_CLIENT_SECRET) {
      console.error("Missing Pluggy credentials");
      // ✅ SECURITY FIX: Return 500 for server config errors, not 200
      return new Response(
        JSON.stringify({ error: "Server configuration error. Missing Pluggy credentials." }),
        { status: 500, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    // 1. Authenticate to get API Key
    console.log("Authenticating with Pluggy...");
    const authResponse = await fetch(`${PLUGGY_API_URL}/auth`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        clientId: PLUGGY_CLIENT_ID,
        clientSecret: PLUGGY_CLIENT_SECRET,
      }),
    });

    if (!authResponse.ok) {
      const errorText = await authResponse.text();
      console.error("Pluggy Auth Error:", errorText);
      // ✅ BUG FIX: Return proper 502 Bad Gateway for upstream auth failure
      return new Response(
        JSON.stringify({ error: `Authentication with upstream service failed.` }),
        { status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const { apiKey } = await authResponse.json();

    // 2. Process Request
    const body = await req.json();
    const { action, ...params } = body as { action: string; [key: string]: unknown };
    console.log(`Processing action: ${action}`);

    let endpoint = "";
    let method = "GET";

    switch (action) {
      case 'createConnectToken':
        endpoint = "/connect_token";
        method = "POST";
        break;
      case 'fetchAccounts':
        if (!params.itemId) {
          return new Response(
            JSON.stringify({ error: "itemId is required for fetchAccounts" }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }
        endpoint = `/accounts?itemId=${params.itemId}`;
        break;
      case 'fetchTransactions':
        if (!params.accountId) {
          return new Response(
            JSON.stringify({ error: "accountId is required for fetchTransactions" }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }
        endpoint = `/transactions?accountId=${params.accountId}`;
        break;
      case 'fetchItem':
        if (!params.itemId) {
          return new Response(
            JSON.stringify({ error: "itemId is required for fetchItem" }),
            { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
          );
        }
        endpoint = `/items/${params.itemId}`;
        break;
      default:
        return new Response(
          JSON.stringify({ error: `Unknown action: ${action}` }),
          { status: 400, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
        );
    }

    const requestOptions: RequestInit = {
      method,
      headers: {
        'X-API-KEY': apiKey,
        'Content-Type': 'application/json',
      },
    };

    console.log(`Calling Pluggy API: ${method} ${endpoint}`);
    const apiResponse = await fetch(`${PLUGGY_API_URL}${endpoint}`, requestOptions);

    if (!apiResponse.ok) {
      const errorText = await apiResponse.text();
      console.error(`Pluggy API Error (${endpoint}):`, errorText);
      // ✅ BUG FIX: Return proper 502 for upstream API errors
      return new Response(
        JSON.stringify({ error: `Upstream API error: ${apiResponse.status}` }),
        { status: 502, headers: { ...corsHeaders, 'Content-Type': 'application/json' } }
      );
    }

    const result = await apiResponse.json();

    return new Response(JSON.stringify(result), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    });

  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Internal server error';
    console.error("Edge Function Error:", error);
    // ✅ BUG FIX: Return 500 instead of 200 for unhandled errors
    return new Response(JSON.stringify({ error: message }), {
      status: 500,
      headers: { ...getCorsHeaders(req.headers.get("origin")), 'Content-Type': 'application/json' },
    });
  }
});
