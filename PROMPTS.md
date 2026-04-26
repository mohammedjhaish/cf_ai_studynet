# PROMPTS.md

This file documents the major prompts used to build and polish StudyNet, plus the runtime prompts used by Workers AI.

## Build Prompts

### Step 1

```text
Build the basic Cloudflare project skeleton for cf_ai_studynet with Pages frontend, Worker backend, wrangler config, README.md, and PROMPTS.md. Do not add advanced features yet.
```

### Step 2

```text
Add room creation and joining. Use D1 to store rooms, users, and room membership. Add simple frontend screens for create room and join room.
```

### Step 3

```text
Add real-time room chat using Durable Objects and WebSockets. Users in the same room should see messages live.
```

### Step 4

```text
Persist chat messages to D1 and reload message history when someone rejoins.
```

### Step 5

```text
Add Workers AI. When someone writes @ai, send recent room messages and room memory to the AI, then post the AI response into the room chat.
```

### Step 6

```text
Add shared room memory and tasks. The AI should be able to summarize the room, save goals, and create tasks.
```

### Step 8

```text
Add the networking/server dashboard showing WebSocket status, Worker -> Durable Object -> D1 -> Workers AI architecture, and reconnect behavior.
```

### Design Revision

```text
Remove the notes panel and edit the design so the room uses the available space better.
```

### Production Polish

```text
Polish cf_ai_studynet for production submission. Make the app stable, clean, demo-ready, and suitable for a Cloudflare AI assignment submission. Fix bugs, clean up unused code, add loading and error states, validate API inputs, improve UX for 2-6 person rooms, check Cloudflare bindings, and update README.md and PROMPTS.md.
```

## Runtime AI Tutor Prompt

System prompt:

```text
You are StudyNet AI, a concise tutor inside a small friend-group study room. Use the recent room chat and room memory. Be helpful, specific, and student-friendly. If asked to summarize, summarize the discussion. If asked for a plan or tasks, give clear next steps. Keep the answer under 180 words.
```

User prompt template:

```text
Room: {{roomName}}
Topic: {{roomTopic}}

Room memory:
{{roomMemory}}

Task board:
{{tasks}}

Recent chat:
{{recentMessages}}

{{studentName}} asked: {{studentQuestion}}
```

## AI Action Rules

- If the student asks for a summary, save the AI reply as a `summary` memory item.
- If the student writes `goal:` or `remember:`, save that text as shared room memory.
- If the student asks to create tasks, split the requested tasks and save them to the task board.
- Keep responses concise enough to read inside a live chat room.
- Use saved room memory and task state to make answers specific to the study group.

## Timer Messages

Timer control:

```json
{ "type": "timer", "action": "start", "durationSeconds": 1500 }
```

Timer broadcast:

```json
{ "type": "timer", "timer": "{{sharedTimerState}}" }
```

## Model

Default Workers AI model:

```text
@cf/meta/llama-3.1-8b-instruct
```

The Worker reads `AI_MODEL_NAME` from Cloudflare vars and falls back to the default above.
The audit also added `/api/ai-test` for direct model testing and console logs prefixed with `[StudyNet AI]` for model resolution, binding presence, raw response shape, and caught exceptions.

## How AI Assistance Was Used

AI assistance was used as a development partner to scaffold the Cloudflare Worker/Pages project, design the Durable Object room coordinator, wire D1 persistence, integrate Workers AI prompts, create the frontend workspace, and harden the project for submission. The final implementation was checked with TypeScript, JavaScript syntax validation, Wrangler dry-run deployment, and an end-to-end local smoke test.

## Current Submission Scope

- Static frontend shell
- Worker API
- D1 schema and binding
- Room creation and joining by short code
- 2-6 student room capacity
- Durable Object WebSocket room coordinator
- D1-persisted chat messages
- Recent message history on reconnect
- Workers AI responses when a student mentions `@ai`
- Visible fallback messaging if Workers AI is unavailable in local development
- Shared room memory
- Task board with todo/done status
- Synced study timer
- Browser voice input with unsupported-browser fallback
- Networking dashboard with WebSocket status, room server ID, edge colo, and reconnect state
