// Optional BYOK OpenAI-compatible LLM adapter (Google AI Studio, OpenRouter, OpenAI, local Ollama).
// Always enforces JSON output + timeout so malformed model replies trigger schema recovery cleanly.

export const LLM_PRESETS = {
  google: {
    label: "Google AI Studio (Gemini Flash)",
    baseUrl: "https://generativelanguage.googleapis.com/v1beta/openai",
    model: "models/gemini-flash-lite-latest",
  },
  openrouter: {
    label: "OpenRouter",
    baseUrl: "https://openrouter.ai/api/v1",
    model: "google/gemma-4-26b-a4b-it:free",
  },
  openai: {
    label: "OpenAI",
    baseUrl: "https://api.openai.com/v1",
    model: "gpt-4.1-mini",
  },
  ollama: {
    label: "Local Ollama",
    baseUrl: "http://127.0.0.1:11434/v1",
    model: "qwen2.5:7b",
  },
};

export async function callLlmJson({ baseUrl, apiKey, model, systemPrompt, userPrompt, timeoutMs = 25000 }) {
  const url = `${String(baseUrl || "").replace(/\/$/, "")}/chat/completions`;
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(url, {
      method: "POST",
      signal: controller.signal,
      headers: {
        "Content-Type": "application/json",
        ...(apiKey ? { Authorization: `Bearer ${apiKey.trim()}` } : {}),
      },
      body: JSON.stringify({
        model,
        temperature: 0.1,
        messages: [
          { role: "system", content: `${systemPrompt}\nRespond ONLY with valid compact JSON matching the requested schema. No markdown fences.` },
          { role: "user", content: userPrompt },
        ],
      }),
    });
    if (!resp.ok) {
      const txt = await resp.text().catch(() => "");
      throw new Error(`LLM HTTP ${resp.status}: ${txt.slice(0, 160)}`);
    }
    const json = await resp.json();
    const raw = json.choices?.[0]?.message?.content || "";
    const cleaned = raw.replace(/^```json\s*/i, "").replace(/^```\s*/i, "").replace(/\s*```$/i, "").trim();
    const parsed = JSON.parse(cleaned);
    return { ok: true, data: parsed, model: json.model || model, usage: json.usage || null };
  } finally {
    clearTimeout(timer);
  }
}
