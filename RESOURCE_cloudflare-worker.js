// worker.js (Cloudflare Worker)
export default {
  async fetch(request, env) {
    const corsHeaders = {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type, Authorization',
      'Content-Type': 'application/json'
    };

    // CORS preflight
    if (request.method === 'OPTIONS') {
      return new Response(null, { headers: corsHeaders });
    }

    // Simple HTML test page on GET
    if (request.method === 'GET') {
      const html = `<!doctype html><html><head><meta charset="utf-8"><title>OpenAI Worker — Test</title>
      <meta name="viewport" content="width=device-width,initial-scale=1">
      <style>body{font-family:system-ui,Segoe UI,Roboto,Helvetica,Arial,sans-serif;padding:20px;color:#111}button{background:#0a0a0a;color:#fff;border:none;padding:10px 14px;border-radius:6px;cursor:pointer}pre{white-space:pre-wrap;background:#f7f5f3;padding:12px;border-radius:6px;border:1px solid #e6e2df}</style>
      </head><body>
      <h1>OpenAI Worker Proxy</h1>
      <p>This endpoint accepts <strong>POST</strong> requests with a JSON body containing a <code>messages</code> array (OpenAI chat format).</p>
      <p>Example body: <code>{"messages":[{"role":"user","content":"Hello"}]}</code></p>
      <form method="post"><textarea name="payload" rows="6" cols="60">{"messages":[{"role":"user","content":"Hello from form"}]}</textarea><br/><button type="submit">Submit form</button></form>
      <h3>Response</h3><pre id="result">(waiting)</pre>
      <script>
      async function send() {
        try {
          const resp = await fetch(location.href, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ messages: [{ role: 'user', content: 'Hello from browser test' }] })});
          const text = await resp.text();
          document.getElementById('result').textContent = 'Status: ' + resp.status + '\\n' + text;
        } catch (e) {
          document.getElementById('result').textContent = 'Error: ' + e;
        }
      }
      </script>
      <button onclick="send()">Send test request</button>
      </body></html>`;
      return new Response(html, { status: 200, headers: { 'Content-Type': 'text/html' } });
    }

    if (request.method !== 'POST') {
      return new Response(JSON.stringify({ error: 'Method not allowed, use POST' }), { status: 405, headers: corsHeaders });
    }

    try {
      const apiKey = env.OPEN_API_KEY;
      if (!apiKey) {
        return new Response(JSON.stringify({ error: 'Server misconfiguration: OPEN_API_KEY not set' }), { status: 500, headers: corsHeaders });
      }

      // helper: parse incoming body (JSON or form payload)
      let userInput;
      try {
        const contentType = (request.headers.get('content-type') || '').toLowerCase();
        if (contentType.includes('application/json')) {
          userInput = await request.json();
        } else if (contentType.includes('application/x-www-form-urlencoded')) {
          const text = await request.text();
          const params = new URLSearchParams(text);
          const payload = params.get('payload');
          if (!payload) {
            return new Response(JSON.stringify({ error: 'Form body must include `payload` field with JSON' }), { status: 400, headers: corsHeaders });
          }
          userInput = JSON.parse(payload);
        } else {
          userInput = await request.json();
        }
      } catch (err) {
        return new Response(JSON.stringify({ error: 'Error parsing request body', details: String(err) }), { status: 400, headers: corsHeaders });
      }

      if (!userInput) {
        return new Response(JSON.stringify({ error: 'Empty request body' }), { status: 400, headers: corsHeaders });
      }

      // If caller provided `prompt` instead of `messages`, convert it
      if (!userInput.messages && userInput.prompt) {
        try {
          const prompt = userInput.prompt;
          let content;
          if (prompt && (prompt.id || prompt.version)) {
            content = `Run prompt id=${prompt.id || ''} version=${prompt.version || ''}`;
            const extras = Object.keys(prompt).filter(k => k !== 'id' && k !== 'version');
            if (extras.length) {
              content += ' | extras: ' + JSON.stringify(extras.reduce((acc, k) => (acc[k] = prompt[k], acc), {}));
            }
          } else {
            content = JSON.stringify(prompt);
          }
          userInput.messages = [{ role: 'user', content }];
        } catch (err) {
          return new Response(JSON.stringify({ error: 'Unable to convert `prompt` to messages', details: String(err) }), { status: 400, headers: corsHeaders });
        }
      }

      if (!userInput.messages) {
        return new Response(JSON.stringify({ error: 'Request body must include a `messages` array or a `prompt` object' }), { status: 400, headers: corsHeaders });
      }

      // ===== Add: simple out-of-scope keyword pre-check =====
      function looksOutOfScope(text) {
        if (!text) return false;
        const outKeywords = [
          "politics","vote","election","tax","bank","investment","stock","crypto",
          "lawyer","legal advice","lawsuit","prescription","diagnose","suicide",
          "weapon","bomb","crime","hack","password","ssn","social security","loan", "cars"
        ];
        const lower = text.toLowerCase();
        return outKeywords.some(k => lower.includes(k));
      }

      const combinedUserText = (userInput.messages || []).map(m => m.content || '').join('\\n');

      if (looksOutOfScope(combinedUserText) || userInput.debug === 'out_of_scope') {
        return new Response(JSON.stringify({
          error: 'out_of_scope',
          message: "I'm sorry — I can only answer questions about beauty and health care. Please ask about skincare, haircare, makeup, or related healthy beauty routines."
        }), { status: 200, headers: corsHeaders });
      }
      // ===== end pre-check =====

      // Strict system message to keep assistant in-scope
      const systemMsg = {
        role: 'system',
        content: "You are a specialist assistant for beauty and health-care topics only. Answer only questions about skincare, haircare, makeup, cosmetic products, and healthy beauty routines. For any question outside this domain (politics, legal, finance, medical diagnoses, or other), refuse politely with: 'I'm sorry — I can only answer questions about beauty and health care.' Keep answers concise and helpful."
      };

      const requestBody = {
        model: 'gpt-4o',
        messages: [systemMsg, ...userInput.messages],
        max_completion_tokens: 300
      };

      const apiUrl = 'https://api.openai.com/v1/chat/completions';
      const response = await fetch(apiUrl, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${apiKey}`,
          'Content-Type': 'application/json'
        },
        body: JSON.stringify(requestBody)
      });

      const data = await response.json();

      if (!response.ok) {
        return new Response(JSON.stringify({ error: 'OpenAI API error', status: response.status, details: data }), { status: response.status, headers: corsHeaders });
      }

      return new Response(JSON.stringify(data), { status: 200, headers: corsHeaders });

    } catch (err) {
      console.error('Worker error:', err);
      return new Response(JSON.stringify({ error: 'Internal worker error', message: String(err) }), { status: 500, headers: corsHeaders });
    }
  }
};


      