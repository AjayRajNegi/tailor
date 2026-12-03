# T0b.1 [SPIKE] NVIDIA call

- **Date:** 2026-12-03
- **Model:** `nvidia/nemotron-3-ultra-550b-a55b`
- **Endpoint tested:** `https://integrate.api.nvidia.com/v1/chat/completions`
- **Authentication:** `nvapi-...` personal access token (length 72, no dots)
- **Tooling:** `fetch` via Node.js

> **Correction:** The initial test used a stale key from `.env`. The user-supplied key works correctly. Findings below reflect the working key.

## Request attempted

```json
POST https://integrate.api.nvidia.com/v1/chat/completions
Authorization: Bearer <nvapi-key>
Content-Type: application/json

{
  "model": "nvidia/nemotron-3-ultra-550b-a55b",
  "messages": [
    { "role": "system", "content": "Return only a JSON object that matches the supplied schema." },
    { "role": "user", "content": "Fictional person Ada Lovelace; skills TypeScript and Typst. Fill the schema." }
  ],
  "response_format": {
    "type": "json_schema",
    "json_schema": {
      "name": "test",
      "schema": {
        "type": "object",
        "additionalProperties": false,
        "required": ["name", "skills"],
        "properties": {
          "name": { "type": "string" },
          "skills": { "type": "array", "items": { "type": "string" } }
        }
      },
      "strict": true
    }
  },
  "temperature": 0,
  "max_tokens": 512
}
```

## Observed results

| Test | HTTP status | Latency | Notes |
|------|-------------|---------|-------|
| Structured output (name + skills) | **200 OK** | ~3.3 s | Valid JSON returned: `{"name":"Ada Lovelace","skills":["TypeScript","Typst"]}` |
| Structured output (integer result) | **200 OK** | ~7.7 s | Valid JSON: `{"result":42}`; 360 reasoning tokens |
| Simple chat (no format) | **200 OK** | ~1.2 s | Text response |
| 3 rapid sequential requests | **200 OK** | 1.2–3.3 s | No rate limiting observed |
| `/models` (GET) | **200 OK** | — | Model list including nemotron-3-ultra |
| `/models/{id}` (GET) | **200 OK** | — | Model metadata |

## Findings

1. **The `nvapi-` key works for inference** with `Authorization: Bearer`. The earlier 401 was due to a different (stale) key in `.env`.

2. **Native `json_schema` structured output works.** The model returns valid JSON that matches the supplied schema. The `strict: true` option is respected.

3. **Latency:** 1–8 seconds depending on complexity. Structured output with reasoning takes longer (~7–8 s). The `reasoning_content` field is present and contains the model's internal reasoning.

4. **No rate limiting** observed in 3 sequential requests. The free tier allows at least this throughput.

5. **Response format:** The response follows OpenAI chat completions format. The JSON content is in `choices[0].message.content` as a string; it must be parsed by the client.

6. **Reasoning tokens:** The model emits `reasoning_content` (visible in the response) and `usage.completion_tokens_details.reasoning_tokens`. For the structured-output math test: 360 reasoning tokens out of 369 completion tokens.

## Architecture impact

`architecture.md` §7.2 specifies the primary provider as:

```yaml
provider: openaiCompat
id: "nvidia/nemotron-3-ultra-550b-a55b"
baseUrl: "https://integrate.api.nvidia.com/v1"
keyEnv: NVIDIA_API_KEY
```

With a valid `nvapi-` key, **this configuration works** for chat completions with native structured output.

## Recommended next step

Ensure the user's `.env` contains the working key. The `openaiCompat` provider factory can use the native `response_format: { type: "json_schema", ... }` option for structured output.
