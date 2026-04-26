# cf_ai_studynet

StudyNet is a Cloudflare-native collaborative study room for small friend groups of 2-6 students. Students create or join an invite-code room, chat in real time, ask an AI tutor for help, save shared study memory, manage tasks, run a synced study timer, and inspect the Cloudflare networking path behind the room.

## Why This Fits The Assignment

- **Repository name:** `cf_ai_studynet` starts with `cf_ai_`.
- **LLM layer:** Workers AI powers the in-room tutor.
- **Coordination/state:** Durable Objects coordinate each live room, WebSocket fanout, participants, timer state, and reconnect flow.
- **Persistent memory/state:** D1 stores users, rooms, memberships, chat messages, shared memory, and tasks.
- **Frontend user input:** the Pages-style frontend provides chat, voice input when supported by the browser, task forms, memory forms, and timer controls.
- **Cloudflare readiness:** `wrangler.toml` includes Workers AI, Durable Object, D1, and static asset bindings.

## Features

- Create a study room with a short invite code.
- Join a room by code, capped at 6 students.
- Real-time group chat over WebSockets.
- Recent chat history reloads from D1 after reconnect.
- Mention `@ai` to ask the Workers AI tutor for explanations, summaries, plans, quizzes, and task ideas.
- Shared room memory for goals, topics, and summaries.
- Shared task board with todo/done state.
- Synced study timer coordinated by the Durable Object.
- Browser voice input using the Web Speech API, with a graceful fallback when unsupported.
- Participant list with online/away status.
- Networking dashboard showing WebSocket status, room server ID, edge colo, reconnect state, and architecture path.
- Safe text rendering with `textContent`; user content is not injected as HTML.
- Lightweight WebSocket chat rate limiting.

## Tech Stack

- **Frontend:** static HTML, CSS, and browser JavaScript in `public/`
- **Backend:** Cloudflare Worker in `src/index.ts`
- **Realtime coordination:** Cloudflare Durable Objects and WebSockets
- **Database:** Cloudflare D1
- **AI:** Cloudflare Workers AI
- **Deployment:** Wrangler with static assets

## Architecture

```text
Browser client
  -> Cloudflare Edge Worker
  -> Durable Object room coordinator
  -> D1 durable backup
  -> Workers AI tutor
```

The Worker handles HTTP API routes, WebSocket upgrades, and D1 operations. The Durable Object owns the live room: connected sockets, participant presence, room timer state, chat broadcast, and AI response broadcast. D1 persists durable records so a student can reconnect and reload room history. Workers AI receives recent chat, room memory, and tasks when a student mentions `@ai`.

## Project Structure

```text
cf_ai_studynet/
  migrations/
    0001_initial.sql
    0002_messages.sql
    0003_room_memory.sql
    0004_tasks.sql
  public/
    index.html
    styles.css
    app.js
  src/
    index.ts
  package.json
  package-lock.json
  tsconfig.json
  wrangler.toml
  README.md
  PROMPTS.md
```

## D1 Schema

- `s2_users`
- `s2_rooms`
- `s2_room_members`
- `s2_messages`
- `s2_room_memory`
- `s2_tasks`

The Worker also runs `CREATE TABLE IF NOT EXISTS` statements at startup so local development works before manual migrations are applied.

## Worker Routes

- `GET /api/health`
- `GET /api/version`
- `POST /api/rooms`
- `POST /api/rooms/join`
- `GET /api/rooms/:code`
- `GET /api/rooms/:code/ws`
- `POST /api/rooms/:code/memory`
- `POST /api/rooms/:code/tasks`
- `PATCH /api/rooms/:code/tasks/:taskId`

## WebSocket Messages

Client examples:

```json
{ "type": "chat", "text": "@ai make a study plan" }
```

```json
{ "type": "timer", "action": "start", "durationSeconds": 1500 }
```

Server examples:

```json
{ "type": "hello", "participants": [], "messages": [], "network": {}, "timer": {} }
```

```json
{ "type": "timer", "timer": { "durationSeconds": 1500, "remainingSeconds": 1490, "running": true } }
```

## AI Behavior

When a student mentions `@ai`, the Durable Object sends Workers AI:

- room name and topic
- recent room chat
- shared room memory
- task board state
- the student question

Simple action triggers:

- `@ai summarize the room` saves the AI summary to shared memory.
- `@ai goal: finish chapter 5` saves a goal to shared memory.
- `@ai create tasks: read notes; make flashcards` creates task board items.

Local development uses a deterministic fallback answer if Workers AI is unavailable.

## Local Setup

```bash
npm install
npm run dev -- --ip 127.0.0.1 --port 8787
```

Open:

```text
http://127.0.0.1:8787
```

Run checks:

```bash
npm run check
```

Workers AI runs remotely, even during local development, so use `npm run dev` and make sure Wrangler is logged in to your Cloudflare account. `npm run dev:local` is useful for offline UI/API testing, but it can force the tutor into fallback mode instead of using the live model.

## Cloudflare Setup

Create the D1 database:

```bash
npx wrangler d1 create cf-ai-studynet-db
```

Copy the returned database ID into `wrangler.toml`:

```toml
database_id = "your-d1-database-id"
```

Apply migrations:

```bash
npx wrangler d1 migrations apply cf-ai-studynet-db --local
npx wrangler d1 migrations apply cf-ai-studynet-db --remote
```

`wrangler.toml` already defines:

- `AI` Workers AI binding
- `DB` D1 binding
- `STUDY_ROOMS` Durable Object binding
- `ASSETS` static asset binding
- `AI_MODEL_NAME` variable for the Workers AI model

The AI binding is marked `remote = true` so local development can call the real Workers AI model when you run `wrangler dev`. The default model is `@cf/meta/llama-3.1-8b-instruct`.

## AI Debug Endpoint

Use this endpoint to test Workers AI without going through the Durable Object chat path:

```bash
curl http://127.0.0.1:8787/api/ai-test
```

For an SSE streaming smoke test:

```bash
curl http://127.0.0.1:8787/api/ai-test?stream=1
```

If this endpoint fails, check the Wrangler terminal logs for `[StudyNet AI] api-ai-test:error`. If this endpoint works but chat falls back, check `[StudyNet AI] chat-ai:error` and `[StudyNet AI] chat-ai:response`.

## Deployment

```bash
npm run deploy
```

Wrangler deploys the Worker, static assets, Durable Object class, D1 binding, and Workers AI binding.

## Demo Script

1. Open the app and create a room named `Bio Study Sprint`.
2. Copy the invite code.
3. Open another browser window or profile and join with the same code as a second student.
4. Point out the capacity label, such as `2/6`.
5. Send a live chat message from each student.
6. Start the shared timer and show that both windows update.
7. Click `Voice`; if supported, dictate a short message and send it. If unsupported, show the fallback message.
8. Add shared memory: `Goal: master photosynthesis`.
9. Add a task: `Review chloroplast diagram`, then mark it done.
10. Send `@ai make a two step study plan from our memory and tasks`.
11. Use the AI tool buttons to insert a summary or quiz prompt.
12. Show the Network panel: WebSocket status, room server ID, edge colo, reconnect state, and architecture path.
13. Refresh one window and show recent messages reload from D1.

## Security Notes

- API inputs are validated for required strings and length limits.
- Chat text is capped and lightly rate-limited per connected user.
- User-generated text is rendered with `textContent`, not `innerHTML`.
- The frontend does not contain secrets.
- Workers AI configuration is read from Cloudflare bindings/vars.
- The app uses browser-local demo user IDs, not production authentication.
- Private notes are intentionally not included in this MVP. If they are reintroduced, they should be encrypted in the browser before reaching the Worker or D1.

## Known Limitations

- No production authentication or identity provider.
- Room owner/moderator roles are stored, but timer and task actions are currently available to all room members.
- Durable Object timer state is stored in Durable Object storage, but chat history remains the main durable recovery path.
- Browser voice input depends on Web Speech API support and user microphone permission.
- Vectorize and Workflows are not used in this polished MVP to keep the submission stable and focused.

## Future Improvements

- Add real authentication with Cloudflare Access or another identity provider.
- Add owner-only room locking and moderation controls.
- Add task assignment and richer task columns.
- Add Vectorize note upload/RAG.
- Add Workflows for multi-step study-plan generation.
- Add optional client-side encrypted personal notes as a separate feature.
