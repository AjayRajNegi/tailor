# T0b.2 [SPIKE] opencode SDK

- **Date:** 2026-12-03
- **opencode CLI:** 2.4.4
- **SDK:** `@opencode-ai/sdk@1.19.6`
- **Server:** existing opencode background service, `http://127.0.0.1:49374`
- **SDK install:** temporary npm directory, not added to the project

## Server and authentication

The existing background service was already running:

```bash
opencode service status
# http://127.0.0.1:49374
```

The v2 server requires HTTP Basic authentication:

- username: `opencode`
- password: read at runtime from `/Users/ajayraj/.config/opencode/service.json`
  (not printed or committed)

A fresh `opencode serve` process was also tested. It prints:

```text
server listening on http://127.0.0.1:<port>
server password <generated-password>
```

## Available model ids

`opencode models` returned:

```text
opencode/big-pickle
opencode/deepseek-v4.1-flash-free
opencode/flint-40b-free
opencode/hy4-flash-free
opencode/iceman-free
opencode/mimo-v2.6-flash-free
opencode/nemotron-3.5-lightning-free
opencode/nemotron-3.5-super-vl-free
opencode/seaglass-alpha-free
opencode/tidepool-alpha-free
```

The same ids are available through the v2 API with
`client.v2.model.list({ location: { directory } })`.

For the spike, `opencode/deepseek-v4.1-flash-free` was used.

## Working SDK call shape

```ts
import fs from "node:fs";
import { createOpencodeClient } from "@opencode-ai/sdk/v2";

const service = JSON.parse(
  fs.readFileSync("/Users/ajayraj/.config/opencode/service.json", "utf8"),
);
const auth = "Basic " + Buffer.from(`opencode:${service.password}`).toString("base64");

const client = createOpencodeClient({
  baseUrl: "http://127.0.0.1:49374",
  fetch: (request) => {
    const next = new Request(request, {
      headers: new Headers({
        ...Object.fromEntries(request.headers),
        authorization: auth,
      }),
    });
    return fetch(next);
  },
});

const directory = "/Users/ajayraj/Desktop/Code/tailor";

const create = await client.v2.session.create({
  location: { directory },
  title: "T0b.2 opencode SDK spike",
  model: { id: "deepseek-v4.1-flash-free", providerID: "opencode" },
});
const sessionID = create.data?.data?.id;

const admitted = await client.v2.session.prompt(
  { sessionID },
  {
    body: {
      text: "What is 6 times 7? Answer in whatever form feels natural.",
      format: {
        type: "json_schema",
        schema: {
          type: "object",
          additionalProperties: false,
          required: ["result"],
          properties: { result: { type: "integer" } },
        },
        retryCount: 0,
      },
    },
  },
);

const messages = await client.v2.session.messages({
  sessionID,
  order: "desc",
  limit: 5,
});
```

Observed status codes:

```text
session.create 200
session.prompt 200
session.messages 200
```

The prompt completed in about one second and the assistant message was:

```json
{
  "type": "assistant",
  "agent": "build",
  "model": { "id": "deepseek-v4.1-flash-free", "providerID": "opencode" },
  "content": [{ "type": "text", "text": "42" }],
  "finish": "stop"
}
```

## Findings and mismatches

### 1. The SDK server helper does not work with opencode 2.4.4

`createOpencode()` / `createOpencodeServer()` waits for a line beginning with:

```text
opencode server listening
```

opencode 2.4.4 prints:

```text
server listening on ...
```

so the helper times out. It also launches `opencode serve` without `--service`,
and that process returned no models/providers. Use the existing background
service instead.

### 2. Use the v2 client methods, not the default v1 methods

The default `client.session.*` and `client.provider.*` methods use v1 paths such
as `/session` and `/provider`. opencode 2.4.4 serves those as the web app HTML,
not JSON. The v2 methods under `client.v2.*` use `/api/...` and work:

```text
client.v2.model.list       -> GET  /api/model
client.v2.session.create   -> POST /api/session
client.v2.session.prompt   -> POST /api/session/{id}/prompt
client.v2.session.messages -> GET  /api/session/{id}/message
```

### 3. The generated v2 prompt body does not match the server

The SDK type sends:

```json
{ "prompt": { "text": "..." } }
```

The server rejects that with:

```json
{ "message": "Missing key\n  at [\"text\"]", "kind": "Payload" }
```

The server expects the text at the root:

```json
{ "text": "..." }
```

The working workaround is to pass the raw body through the SDK request options:

```ts
client.v2.session.prompt({ sessionID }, { body: { text } });
```

This is a runtime workaround; the published type signature does not allow
`body` in that options position.

### 4. `session.wait` is not available on this server

`client.v2.session.wait(...)` sends `POST /api/session/{id}/wait`, which returns
HTTP 404 against opencode 2.4.4. Poll `client.v2.session.messages(...)` until an
assistant message appears.

### 5. The `json_schema` format is accepted but not enforced

The server accepted a request body containing `format` without a validation
error, but it did not produce structured output. Test:

- schema: `{ "result": integer }`
- prompt: `What is 6 times 7? Answer in whatever form feels natural.`
- observed text: `42`
- expected if native structured output were active:
  `{"result":42}`

The assistant message has no `structured` field; only text content is returned.
This contradicts `architecture.md` §7.2, which says the opencode provider should
request its `json_schema` output format. The fallback provider must either:

- prompt for JSON and validate/parse it in code, or
- use a different server/SDK surface that actually supports structured output.

### 6. Tools were not disabled in this call shape

The v2 prompt body has no `tools` field, and the session used the normal `build`
agent. `architecture.md` §7.2 says the opencode session should have tools
disabled. Doing that with opencode 2.4.4 appears to require a dedicated agent or
server configuration, which this spike did not establish.

## Cleanup

The temporary sessions created during the spike were deleted with:

```bash
opencode api DELETE /api/session/<session-id>
```
