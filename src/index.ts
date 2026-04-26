import { DurableObject } from "cloudflare:workers";

export interface Env {
  ASSETS: Fetcher;
  AI: Ai;
  AI_MODEL_NAME?: string;
  DB: D1Database;
  STUDY_ROOMS: DurableObjectNamespace;
}

type RequestBody = Record<string, unknown>;
type ChatRole = "user" | "ai" | "system";
type AiMessage = { role: "system" | "user" | "assistant"; content: string };
type AiTextOutput = string | {
  response?: unknown;
  result?: unknown;
  text?: unknown;
  content?: unknown;
  choices?: Array<{ message?: { content?: unknown }; text?: unknown }>;
};
type AiTutorResult = { text: string; source: "workers-ai" | "workers-ai-empty" | "fallback" };
type AiAttachment = {
  name: string;
  mediaType: string;
  text: string;
  pageCount?: number;
  extractedPages?: number;
  warning?: string;
};

type UserRow = {
  id: string;
  display_name: string;
  created_at: string;
  updated_at: string;
};

type RoomRow = {
  id: string;
  code: string;
  name: string;
  topic: string | null;
  owner_id: string;
  created_at: string;
  updated_at: string;
};

type MemberRow = {
  room_id: string;
  user_id: string;
  display_name: string;
  role: "owner" | "member";
  joined_at: string;
};

type ChatMessage = {
  id: string;
  roomId: string;
  roomCode: string;
  userId: string;
  displayName: string;
  role: ChatRole;
  text: string;
  createdAt: string;
};

type MessageRow = {
  id: string;
  room_id: string;
  room_code: string;
  user_id: string;
  display_name: string;
  role: ChatRole;
  text: string;
  created_at: string;
};

type MemoryRow = {
  id: string;
  room_id: string;
  type: string;
  text: string;
  created_at: string;
};

type TaskRow = {
  id: string;
  room_id: string;
  title: string;
  status: "todo" | "done";
  assigned_to: string | null;
  created_at: string;
  updated_at: string;
};

type Participant = {
  userId: string;
  displayName: string;
  joinedAt: string;
};

type NetworkInfo = {
  serverId: string;
  edgeColo: string;
  durableObject: string;
  persistence: string;
  aiModel: string;
  connectedAt: string;
};

type TimerState = {
  durationSeconds: number;
  remainingSeconds: number;
  running: boolean;
  startedAt: string | null;
  updatedAt: string;
};

type SocketPayload =
  | { type: "hello"; roomCode: string; participants: Participant[]; messages: ChatMessage[]; network: NetworkInfo; timer: TimerState }
  | { type: "presence"; participants: Participant[] }
  | { type: "message"; message: ChatMessage }
  | { type: "timer"; timer: TimerState };

const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET, POST, PATCH, DELETE, OPTIONS",
  "access-control-allow-headers": "content-type"
};

const ROOM_CODE_ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
const DOCUMENTED_AI_MODEL = "@cf/meta/llama-3.3-70b-instruct-fp8-fast";
const DEFAULT_AI_MODEL = DOCUMENTED_AI_MODEL;
const MAX_LIVE_MESSAGES = 50;
const MAX_CHAT_TEXT_LENGTH = 1200;
const MAX_ATTACHMENT_TEXT_LENGTH = 60000;
const MAX_AI_TASKS_TO_SAVE = 12;
const MAX_ROOM_MEMBERS = 6;
const CHAT_RATE_LIMIT_COUNT = 20;
const CHAT_RATE_LIMIT_WINDOW_MS = 60_000;
const DEFAULT_TIMER_SECONDS = 25 * 60;
const SCHEMA_STATEMENTS = [
  "CREATE TABLE IF NOT EXISTS s2_users (id TEXT PRIMARY KEY, display_name TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS s2_rooms (id TEXT PRIMARY KEY, code TEXT NOT NULL UNIQUE, name TEXT NOT NULL, topic TEXT, owner_id TEXT NOT NULL, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS s2_room_members (room_id TEXT NOT NULL, user_id TEXT NOT NULL, display_name TEXT NOT NULL, role TEXT NOT NULL DEFAULT 'member', joined_at TEXT NOT NULL, PRIMARY KEY (room_id, user_id))",
  "CREATE TABLE IF NOT EXISTS s2_messages (id TEXT PRIMARY KEY, room_id TEXT NOT NULL, room_code TEXT NOT NULL, user_id TEXT NOT NULL, display_name TEXT NOT NULL, role TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS s2_room_memory (id TEXT PRIMARY KEY, room_id TEXT NOT NULL, type TEXT NOT NULL, text TEXT NOT NULL, created_at TEXT NOT NULL)",
  "CREATE TABLE IF NOT EXISTS s2_tasks (id TEXT PRIMARY KEY, room_id TEXT NOT NULL, title TEXT NOT NULL, status TEXT NOT NULL DEFAULT 'todo', assigned_to TEXT, created_at TEXT NOT NULL, updated_at TEXT NOT NULL)",
  "CREATE INDEX IF NOT EXISTS s2_idx_rooms_code ON s2_rooms(code)",
  "CREATE INDEX IF NOT EXISTS s2_idx_room_members_room ON s2_room_members(room_id)",
  "CREATE INDEX IF NOT EXISTS s2_idx_room_members_user ON s2_room_members(user_id)",
  "CREATE INDEX IF NOT EXISTS s2_idx_messages_room_created ON s2_messages(room_id, created_at)",
  "CREATE INDEX IF NOT EXISTS s2_idx_room_memory_room ON s2_room_memory(room_id, created_at)",
  "CREATE INDEX IF NOT EXISTS s2_idx_tasks_room_status ON s2_tasks(room_id, status)"
];

let schemaReady: Promise<void> | undefined;

class HttpError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    if (request.method === "OPTIONS") {
      return new Response(null, { headers: CORS_HEADERS });
    }

    const url = new URL(request.url);

    try {
      if (url.pathname.startsWith("/api/")) {
        await ensureSchema(env);
        return await handleApi(request, env, url);
      }

      return env.ASSETS.fetch(request);
    } catch (error) {
      const status = error instanceof HttpError ? error.status : 400;
      return json({ error: errorMessage(error, "Request failed.") }, { status });
    }
  }
};

async function handleApi(request: Request, env: Env, url: URL) {
  if (url.pathname === "/api/health") {
    return json({
      ok: true,
      app: "cf_ai_studynet",
      stage: "production-submission",
      time: new Date().toISOString()
    });
  }

  if (url.pathname === "/api/version") {
    return json({
      name: "cf_ai_studynet",
      version: "1.0.0",
      description: "StudyNet production submission with rooms, live chat, synced timer, voice input, D1 memory, Durable Objects, and Workers AI."
    });
  }

  if (request.method === "GET" && url.pathname === "/api/ai-test") {
    return aiTest(env, url);
  }

  if (request.method === "POST" && url.pathname === "/api/rooms") {
    return createRoom(request, env);
  }

  if (request.method === "POST" && url.pathname === "/api/rooms/join") {
    return joinRoom(request, env);
  }

  const roomSocketMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)\/ws$/);
  if (request.method === "GET" && roomSocketMatch) {
    return connectRoomSocket(request, env, roomSocketMatch[1], url);
  }

  const memoryMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)\/memory$/);
  if (request.method === "POST" && memoryMatch) {
    return createMemory(request, env, memoryMatch[1]);
  }

  const taskMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)\/tasks$/);
  if (request.method === "POST" && taskMatch) {
    return createTask(request, env, taskMatch[1]);
  }

  const taskUpdateMatch = url.pathname.match(/^\/api\/rooms\/([^/]+)\/tasks\/([^/]+)$/);
  if (request.method === "PATCH" && taskUpdateMatch) {
    return updateTask(request, env, taskUpdateMatch[1], taskUpdateMatch[2]);
  }

  const roomMatch = url.pathname.match(/^\/api\/rooms\/([A-Z0-9]+)$/);
  if (request.method === "GET" && roomMatch) {
    return getRoom(env, roomMatch[1]);
  }

  throw new HttpError(404, "API route not found.");
}

async function connectRoomSocket(request: Request, env: Env, roomCodeValue: string, url: URL) {
  if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
    throw new HttpError(426, "Expected a WebSocket upgrade request.");
  }

  const roomCode = normalizeRoomCode(roomCodeValue);
  const room = await findRoomByCode(env, roomCode);
  if (!room) {
    throw new HttpError(404, "Room not found.");
  }

  const userId = normalizeUserId(url.searchParams.get("userId"));
  const displayName = cleanText(url.searchParams.get("name") ?? "Student", "name", 60);

  await ensureRoomHasCapacity(env, room.id, userId);
  await ensureUser(env, userId, displayName);
  await addMember(env, room.id, userId, displayName, "member");

  const durableObjectId = env.STUDY_ROOMS.idFromName(room.code);
  const durableObject = env.STUDY_ROOMS.get(durableObjectId);
  const proxiedUrl = new URL(request.url);
  proxiedUrl.hostname = "studynet-room.local";
  proxiedUrl.searchParams.set("roomCode", room.code);
  proxiedUrl.searchParams.set("roomId", room.id);
  proxiedUrl.searchParams.set("userId", userId);
  proxiedUrl.searchParams.set("name", displayName);
  proxiedUrl.searchParams.set("edgeColo", getEdgeColo(request));

  return durableObject.fetch(new Request(proxiedUrl.toString(), request));
}

async function aiTest(env: Env, url: URL) {
  const model = DOCUMENTED_AI_MODEL;
  const messages: AiMessage[] = [
    { role: "system", content: "You are a helpful tutor." },
    { role: "user", content: "Say hello." }
  ];
  const stream = url.searchParams.get("stream") === "1";

  logAi("api-ai-test:start", {
    hasAiBinding: hasAiBinding(env),
    model,
    stream
  });

  if (!hasAiBinding(env)) {
    throw new HttpError(503, "Workers AI binding is not available on env.AI.");
  }

  try {
    if (stream) {
      const output = await env.AI.run(model, { messages, stream: true }) as unknown as ReadableStream;
      logAi("api-ai-test:stream-response", { model, outputType: describeValue(output) });
      return new Response(output, {
        headers: {
          ...CORS_HEADERS,
          "content-type": "text/event-stream; charset=utf-8"
        }
      });
    }

    const output = await env.AI.run(model, { messages }) as AiTextOutput;
    logAi("api-ai-test:response", {
      model,
      responseShape: summarizeAiOutput(output),
      responsePreview: toLogSnippet(output)
    });

    return json({
      ok: true,
      model,
      hasAiBinding: true,
      text: extractAiText(output),
      raw: output
    });
  } catch (error) {
    logAi("api-ai-test:error", {
      model,
      error: errorToLog(error)
    });
    throw new HttpError(502, `Workers AI test failed: ${errorMessage(error, "unknown error")}`);
  }
}

export class StudyRoomObject extends DurableObject<Env> {
  private sessions = new Map<WebSocket, Participant>();
  private messages: ChatMessage[] = [];
  private historyLoadedForRoomId = "";
  private chatBuckets = new Map<string, number[]>();
  private timer: TimerState = createDefaultTimer();
  private timerLoaded = false;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    await ensureSchema(this.env);
    const roomCode = normalizeRoomCode(url.searchParams.get("roomCode") ?? "");
    const roomId = url.searchParams.get("roomId") ?? "";
    const edgeColo = url.searchParams.get("edgeColo") || "local-dev";
    await this.ensureTimer();

    if (roomId) {
      await this.loadHistory(roomId);
    }

    if (request.headers.get("Upgrade")?.toLowerCase() !== "websocket") {
      return json({
        ok: true,
        roomCode,
        participants: this.getParticipants(),
        messages: this.messages,
        network: this.getNetworkInfo(roomCode, edgeColo),
        timer: this.getTimerState()
      });
    }

    const userId = normalizeUserId(url.searchParams.get("userId"));
    const displayName = cleanText(url.searchParams.get("name") ?? "Student", "name", 60);
    const pair = new WebSocketPair();
    const [client, server] = Object.values(pair) as [WebSocket, WebSocket];
    const participant: Participant = {
      userId,
      displayName,
      joinedAt: now()
    };

    server.accept();
    this.sessions.set(server, participant);
    sendSocket(server, {
      type: "hello",
      roomCode,
      participants: this.getParticipants(),
      messages: this.messages,
      network: this.getNetworkInfo(roomCode, edgeColo),
      timer: this.getTimerState()
    });
    this.broadcastPresence();

    server.addEventListener("message", (event: MessageEvent) => {
      void this.handleMessage(server, event.data, roomId, roomCode);
    });

    server.addEventListener("close", () => {
      this.closeSocket(server);
    });

    server.addEventListener("error", () => {
      this.closeSocket(server);
    });

    return new Response(null, { status: 101, webSocket: client });
  }

  private async loadHistory(roomId: string) {
    if (this.historyLoadedForRoomId === roomId) {
      return;
    }

    const rows = await dbAll<MessageRow>(
      this.env,
      "SELECT * FROM s2_messages WHERE room_id = ? ORDER BY created_at DESC LIMIT ?",
      roomId,
      MAX_LIVE_MESSAGES
    );

    this.messages = rows.reverse().map(rowToChatMessage);
    this.historyLoadedForRoomId = roomId;
  }

  private async handleMessage(socket: WebSocket, rawData: unknown, roomId: string, roomCode: string) {
    const participant = this.sessions.get(socket);
    if (!participant) {
      return;
    }

    const payload = parseSocketMessage(rawData);
    if (!payload) {
      return;
    }

    if (payload.type === "timer") {
      await this.handleTimerMessage(payload);
      return;
    }

    if (payload.type !== "chat") {
      return;
    }

    const text = typeof payload.text === "string" ? payload.text.trim().slice(0, MAX_CHAT_TEXT_LENGTH) : "";
    const attachment = parseAiAttachment(payload.attachment);
    const shouldAskAi = payload.askAi === true || mentionsAi(text) || Boolean(attachment);
    if (!text && !attachment) {
      return;
    }

    if (this.isRateLimited(participant.userId)) {
      sendSocket(socket, {
        type: "message",
        message: {
          id: createId("system_msg"),
          roomId,
          roomCode,
          userId: "system",
          displayName: "StudyNet",
          role: "system",
          text: "Slow down for a moment. You can send another message shortly.",
          createdAt: now()
        }
      });
      return;
    }

    const displayText = formatUserMessageForChat(text, shouldAskAi, attachment);
    const message: ChatMessage = {
      id: createId("msg"),
      roomId,
      roomCode,
      userId: participant.userId,
      displayName: participant.displayName,
      role: "user",
      text: displayText,
      createdAt: now()
    };

    try {
      await saveChatMessage(this.env, message);
    } catch {
      sendSocket(socket, {
        type: "message",
        message: {
          id: createId("system_msg"),
          roomId,
          roomCode,
          userId: "system",
          displayName: "StudyNet",
          role: "system",
          text: "Could not save that message. Please try again.",
          createdAt: now()
        }
      });
      return;
    }

    this.messages.push(message);
    this.messages = this.messages.slice(-MAX_LIVE_MESSAGES);
    this.broadcast({ type: "message", message });

    if (shouldAskAi) {
      const aiTriggerMessage: ChatMessage = {
        ...message,
        text: text || "Please summarize the current study source."
      };
      void this.respondWithAi(roomId, roomCode, aiTriggerMessage, attachment);
    }
  }

  private async respondWithAi(roomId: string, roomCode: string, triggerMessage: ChatMessage, attachment?: AiAttachment) {
    const aiResult = await buildAiTutorReply(this.env, roomId, triggerMessage, attachment);
    const actions = await applyAiRoomActions(this.env, roomId, triggerMessage, aiResult.text);
    const sourceNote = aiResult.source === "fallback"
      ? "AI fallback: Workers AI threw during this request. Check Worker logs and `/api/ai-test` for the exact error.\n\n"
      : aiResult.source === "workers-ai-empty"
        ? "AI diagnostic: Workers AI returned successfully, but the response text could not be extracted. Check Worker logs for the raw response shape.\n\n"
        : "";
    const finalText = actions.length > 0
      ? `${sourceNote}${aiResult.text}\n\nSaved: ${actions.join(", ")}.`
      : `${sourceNote}${aiResult.text}`;
    const aiMessage: ChatMessage = {
      id: createId("msg"),
      roomId,
      roomCode,
      userId: "ai-tutor",
      displayName: "StudyNet AI",
      role: "ai",
      text: finalText,
      createdAt: now()
    };

    try {
      await saveChatMessage(this.env, aiMessage);
    } catch {
      // If persistence fails after generation, still broadcast so the room gets help.
    }

    this.messages.push(aiMessage);
    this.messages = this.messages.slice(-MAX_LIVE_MESSAGES);
    this.broadcast({ type: "message", message: aiMessage });
  }

  private closeSocket(socket: WebSocket) {
    this.sessions.delete(socket);
    this.broadcastPresence();
  }

  private getParticipants() {
    return [...this.sessions.values()];
  }

  private getServerId(roomCode: string) {
    return `study-room-${roomCode.toLowerCase()}`;
  }

  private getNetworkInfo(roomCode: string, edgeColo: string): NetworkInfo {
    return {
      serverId: this.getServerId(roomCode),
      edgeColo,
      durableObject: "StudyRoomObject",
      persistence: "D1 message history and room state",
      aiModel: getAiModel(this.env),
      connectedAt: now()
    };
  }

  private async ensureTimer() {
    if (this.timerLoaded) {
      return;
    }

    const saved = await this.ctx.storage.get<TimerState>("timer");
    if (isTimerState(saved)) {
      this.timer = saved;
    }
    this.timerLoaded = true;
  }

  private getTimerState() {
    this.syncTimer();
    return { ...this.timer };
  }

  private syncTimer() {
    if (!this.timer.running || !this.timer.startedAt) {
      return;
    }

    const started = Date.parse(this.timer.startedAt);
    if (!Number.isFinite(started)) {
      this.timer.running = false;
      this.timer.startedAt = null;
      this.timer.updatedAt = now();
      return;
    }

    const elapsedSeconds = Math.max(0, Math.floor((Date.now() - started) / 1000));
    if (elapsedSeconds === 0) {
      return;
    }

    this.timer.remainingSeconds = Math.max(0, this.timer.remainingSeconds - elapsedSeconds);
    this.timer.startedAt = this.timer.remainingSeconds > 0 ? now() : null;
    this.timer.running = this.timer.remainingSeconds > 0;
    this.timer.updatedAt = now();
  }

  private async handleTimerMessage(payload: RequestBody) {
    const action = typeof payload.action === "string" ? payload.action : "";
    const requestedDuration = normalizeTimerDuration(payload.durationSeconds);

    this.syncTimer();
    if (action === "start") {
      if (requestedDuration && !this.timer.running && this.timer.remainingSeconds === this.timer.durationSeconds) {
        this.timer.durationSeconds = requestedDuration;
        this.timer.remainingSeconds = requestedDuration;
      }
      this.timer.running = true;
      this.timer.startedAt = now();
      this.timer.updatedAt = now();
      if (this.timer.remainingSeconds <= 0) {
        this.timer.remainingSeconds = this.timer.durationSeconds;
      }
    } else if (action === "pause") {
      this.timer.running = false;
      this.timer.startedAt = null;
      this.timer.updatedAt = now();
    } else if (action === "reset") {
      this.timer.durationSeconds = requestedDuration || this.timer.durationSeconds;
      this.timer.remainingSeconds = this.timer.durationSeconds;
      this.timer.running = false;
      this.timer.startedAt = null;
      this.timer.updatedAt = now();
    } else {
      return;
    }

    await this.ctx.storage.put("timer", this.timer);
    this.broadcast({ type: "timer", timer: this.getTimerState() });
  }

  private isRateLimited(userId: string) {
    const cutoff = Date.now() - CHAT_RATE_LIMIT_WINDOW_MS;
    const bucket = (this.chatBuckets.get(userId) ?? []).filter((timestamp) => timestamp > cutoff);
    if (bucket.length >= CHAT_RATE_LIMIT_COUNT) {
      this.chatBuckets.set(userId, bucket);
      return true;
    }

    bucket.push(Date.now());
    this.chatBuckets.set(userId, bucket);
    return false;
  }

  private broadcastPresence() {
    this.broadcast({ type: "presence", participants: this.getParticipants() });
  }

  private broadcast(payload: SocketPayload) {
    const encoded = JSON.stringify(payload);
    for (const socket of this.sessions.keys()) {
      try {
        socket.send(encoded);
      } catch {
        this.sessions.delete(socket);
      }
    }
  }
}

async function createRoom(request: Request, env: Env) {
  const body = await readJsonObject(request);
  const displayName = cleanText(body.displayName ?? "Student", "displayName", 60);
  const userId = normalizeUserId(body.userId);
  const name = cleanText(body.name ?? "Study room", "name", 80);
  const topic = typeof body.topic === "string" ? body.topic.trim().slice(0, 160) : "";
  const user = await ensureUser(env, userId, displayName);
  const room = await insertUniqueRoom(env, name, topic || null, user.id);

  await addMember(env, room.id, user.id, user.display_name, "owner");
  if (topic) {
    await saveRoomMemory(env, room.id, "topic", `Room topic: ${topic}`);
  }

  return json(
    {
      user,
      ...(await getRoomState(env, room))
    },
    { status: 201 }
  );
}

async function joinRoom(request: Request, env: Env) {
  const body = await readJsonObject(request);
  const displayName = cleanText(body.displayName ?? "Student", "displayName", 60);
  const userId = normalizeUserId(body.userId);
  const roomCode = normalizeRoomCode(cleanText(body.roomCode, "roomCode", 20));
  const room = await findRoomByCode(env, roomCode);

  if (!room) {
    throw new HttpError(404, "Room not found. Check the code and try again.");
  }

  await ensureRoomHasCapacity(env, room.id, userId);
  const user = await ensureUser(env, userId, displayName);
  await addMember(env, room.id, user.id, user.display_name, "member");

  return json({
    user,
    ...(await getRoomState(env, room))
  });
}

async function getRoom(env: Env, code: string) {
  const room = await findRoomByCode(env, normalizeRoomCode(code));

  if (!room) {
    throw new HttpError(404, "Room not found.");
  }

  return json(await getRoomState(env, room));
}

async function createMemory(request: Request, env: Env, code: string) {
  const room = await requireRoomByCode(env, code);
  const body = await readJsonObject(request);
  const type = typeof body.type === "string" ? body.type.trim().slice(0, 40) || "note" : "note";
  const text = cleanText(body.text, "text", 1000);
  const memory = await saveRoomMemory(env, room.id, type, text);

  return json({ createdMemory: memory, ...(await getRoomState(env, room)) }, { status: 201 });
}

async function createTask(request: Request, env: Env, code: string) {
  const room = await requireRoomByCode(env, code);
  const body = await readJsonObject(request);
  const title = cleanText(body.title, "title", 220);
  const assignedTo = typeof body.assignedTo === "string" ? body.assignedTo.trim().slice(0, 80) || null : null;
  const task = await saveTask(env, room.id, title, assignedTo);

  return json({ task, ...(await getRoomState(env, room)) }, { status: 201 });
}

async function updateTask(request: Request, env: Env, code: string, taskId: string) {
  const room = await requireRoomByCode(env, code);
  const body = await readJsonObject(request);
  const status = body.status === "done" ? "done" : "todo";
  const updatedAt = now();

  await dbRun(
    env,
    "UPDATE s2_tasks SET status = ?, updated_at = ? WHERE id = ? AND room_id = ?",
    status,
    updatedAt,
    taskId,
    room.id
  );

  const task = await dbFirst<TaskRow>(env, "SELECT * FROM s2_tasks WHERE id = ? AND room_id = ?", taskId, room.id);
  if (!task) {
    throw new HttpError(404, "Task not found.");
  }

  return json({ task, ...(await getRoomState(env, room)) });
}

async function requireRoomByCode(env: Env, code: string) {
  const room = await findRoomByCode(env, normalizeRoomCode(code));

  if (!room) {
    throw new HttpError(404, "Room not found.");
  }

  return room;
}

async function getRoomState(env: Env, room: RoomRow) {
  const [members, memory, tasks] = await Promise.all([
    listMembers(env, room.id),
    listRoomMemory(env, room.id),
    listRoomTasks(env, room.id)
  ]);

  return {
    room,
    members,
    memory,
    tasks,
    capacity: {
      current: members.length,
      max: MAX_ROOM_MEMBERS
    }
  };
}

async function insertUniqueRoom(env: Env, name: string, topic: string | null, ownerId: string) {
  for (let attempt = 0; attempt < 8; attempt += 1) {
    const timestamp = now();
    const room: RoomRow = {
      id: createId("room"),
      code: createRoomCode(),
      name,
      topic,
      owner_id: ownerId,
      created_at: timestamp,
      updated_at: timestamp
    };

    try {
      await dbRun(
        env,
        "INSERT INTO s2_rooms (id, code, name, topic, owner_id, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        room.id,
        room.code,
        room.name,
        room.topic,
        room.owner_id,
        room.created_at,
        room.updated_at
      );

      return room;
    } catch {
      // Try another short code if there is an unlikely collision.
    }
  }

  throw new Error("Could not create a unique room code.");
}

async function ensureUser(env: Env, userId: string, displayName: string) {
  const timestamp = now();
  const cleanName = displayName.trim().slice(0, 60) || "Student";

  await dbRun(
    env,
    "INSERT INTO s2_users (id, display_name, created_at, updated_at) VALUES (?, ?, ?, ?) ON CONFLICT(id) DO UPDATE SET display_name = excluded.display_name, updated_at = excluded.updated_at",
    userId,
    cleanName,
    timestamp,
    timestamp
  );

  const user = await dbFirst<UserRow>(env, "SELECT * FROM s2_users WHERE id = ?", userId);
  if (!user) {
    throw new Error("Could not save user.");
  }

  return user;
}

async function addMember(env: Env, roomId: string, userId: string, displayName: string, role: "owner" | "member") {
  await dbRun(
    env,
    "INSERT INTO s2_room_members (room_id, user_id, display_name, role, joined_at) VALUES (?, ?, ?, ?, ?) ON CONFLICT(room_id, user_id) DO UPDATE SET display_name = excluded.display_name",
    roomId,
    userId,
    displayName,
    role,
    now()
  );
}

async function ensureRoomHasCapacity(env: Env, roomId: string, userId: string) {
  const member = await dbFirst<MemberRow>(
    env,
    "SELECT * FROM s2_room_members WHERE room_id = ? AND user_id = ?",
    roomId,
    userId
  );
  if (member) {
    return;
  }

  const row = await dbFirst<{ count: number }>(
    env,
    "SELECT COUNT(*) AS count FROM s2_room_members WHERE room_id = ?",
    roomId
  );
  const count = Number(row?.count ?? 0);
  if (count >= MAX_ROOM_MEMBERS) {
    throw new HttpError(409, `This room is full (${MAX_ROOM_MEMBERS}/${MAX_ROOM_MEMBERS} students).`);
  }
}

async function findRoomByCode(env: Env, code: string) {
  return dbFirst<RoomRow>(env, "SELECT * FROM s2_rooms WHERE code = ?", code);
}

async function listMembers(env: Env, roomId: string) {
  return dbAll<MemberRow>(
    env,
    "SELECT * FROM s2_room_members WHERE room_id = ? ORDER BY joined_at ASC",
    roomId
  );
}

async function saveChatMessage(env: Env, message: ChatMessage) {
  await dbRun(
    env,
    "INSERT INTO s2_messages (id, room_id, room_code, user_id, display_name, role, text, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
    message.id,
    message.roomId,
    message.roomCode,
    message.userId,
    message.displayName,
    message.role,
    message.text,
    message.createdAt
  );
}

async function saveRoomMemory(env: Env, roomId: string, type: string, text: string) {
  const memory: MemoryRow = {
    id: createId("memory"),
    room_id: roomId,
    type,
    text,
    created_at: now()
  };

  await dbRun(
    env,
    "INSERT INTO s2_room_memory (id, room_id, type, text, created_at) VALUES (?, ?, ?, ?, ?)",
    memory.id,
    memory.room_id,
    memory.type,
    memory.text,
    memory.created_at
  );

  return memory;
}

async function listRoomMemory(env: Env, roomId: string) {
  return dbAll<MemoryRow>(
    env,
    "SELECT * FROM s2_room_memory WHERE room_id = ? ORDER BY created_at DESC LIMIT 20",
    roomId
  );
}

async function saveTask(env: Env, roomId: string, title: string, assignedTo: string | null = null) {
  const timestamp = now();
  const task: TaskRow = {
    id: createId("task"),
    room_id: roomId,
    title,
    status: "todo",
    assigned_to: assignedTo,
    created_at: timestamp,
    updated_at: timestamp
  };

  await dbRun(
    env,
    "INSERT INTO s2_tasks (id, room_id, title, status, assigned_to, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
    task.id,
    task.room_id,
    task.title,
    task.status,
    task.assigned_to,
    task.created_at,
    task.updated_at
  );

  return task;
}

async function listRoomTasks(env: Env, roomId: string) {
  const tasks = await dbAll<TaskRow>(
    env,
    "SELECT * FROM s2_tasks WHERE room_id = ? ORDER BY status ASC, created_at DESC LIMIT 50",
    roomId
  );

  return tasks.filter((task) => !isVagueTaskTitle(task.title));
}

async function buildAiTutorReply(env: Env, roomId: string, triggerMessage: ChatMessage, attachment?: AiAttachment) {
  const [room, recentMessages, memory, tasks] = await Promise.all([
    dbFirst<RoomRow>(env, "SELECT * FROM s2_rooms WHERE id = ?", roomId),
    getRecentMessages(env, roomId, 16),
    listRoomMemory(env, roomId),
    listRoomTasks(env, roomId)
  ]);
  const question = stripAiMention(triggerMessage.text);
  const fallback = fallbackAiReply(question, recentMessages, memory, tasks);
  const messages: AiMessage[] = [
    {
      role: "system",
      content: [
        "You are StudyNet AI, a concise tutor inside a small friend-group study room.",
        "Use the recent room chat and room memory. Be helpful, specific, and student-friendly.",
        "When study source context is provided, answer from that source first and cite page labels when possible. If the source does not contain the answer, say you cannot find it in the provided study source.",
        "When asked to create, save, or add tasks, put each task on its own line starting with TASK: and do not claim the tasks are saved before the app saves them.",
        "If asked to summarize, summarize the discussion. If asked for a plan or tasks, give clear next steps.",
        "Keep the answer under 180 words."
      ].join(" ")
    },
    {
      role: "user",
      content: [
        `Room: ${room?.name ?? "Study room"}`,
        `Topic: ${room?.topic ?? "Not specified"}`,
        "",
        "Room memory:",
        formatMemory(memory),
        "",
        "Task board:",
        formatTasks(tasks),
        "",
        "Recent chat:",
        formatRecentMessages(recentMessages),
        "",
        "Study source context:",
        formatAttachment(attachment),
        "",
        `${triggerMessage.displayName} asked: ${question || triggerMessage.text}`
      ].join("\n")
    }
  ];

  return runAiText(env, messages, fallback);
}

async function applyAiRoomActions(env: Env, roomId: string, triggerMessage: ChatMessage, aiText: string) {
  const question = stripAiMention(triggerMessage.text);
  const actions: string[] = [];

  if (/summar/i.test(question)) {
    await saveRoomMemory(env, roomId, "summary", aiText.slice(0, 1000));
    actions.push("summary to room memory");
  }

  const goalText = extractGoalText(question);
  if (goalText) {
    await saveRoomMemory(env, roomId, "goal", goalText);
    actions.push("goal to room memory");
  }

  if (isTaskActionRequest(question)) {
    const aiTitles = extractTaskTitles(aiText);
    const fallbackTitles = extractTaskTitles(question);
    const titles = await filterNewTaskTitles(env, roomId, aiTitles.length > 0 ? aiTitles : fallbackTitles);

    for (const title of titles) {
      await saveTask(env, roomId, title);
    }

    if (titles.length > 0) {
      actions.push(`${titles.length} task${titles.length === 1 ? "" : "s"}`);
    }
  }

  return actions;
}

async function getRecentMessages(env: Env, roomId: string, limit: number) {
  const rows = await dbAll<MessageRow>(
    env,
    "SELECT * FROM s2_messages WHERE room_id = ? ORDER BY created_at DESC LIMIT ?",
    roomId,
    limit
  );

  return rows.reverse().map(rowToChatMessage);
}

async function runAiText(env: Env, messages: AiMessage[], fallback: string): Promise<AiTutorResult> {
  const model = getAiModel(env);
  logAi("chat-ai:start", {
    hasAiBinding: hasAiBinding(env),
    model,
    messageCount: messages.length
  });

  if (!hasAiBinding(env)) {
    logAi("chat-ai:no-binding", { model });
    return { text: fallback, source: "fallback" };
  }

  try {
    const output = await env.AI.run(model, {
      messages,
      max_tokens: 512,
      temperature: 0.4
    }) as AiTextOutput;
    const text = extractAiText(output);

    logAi("chat-ai:response", {
      model,
      responseShape: summarizeAiOutput(output),
      responsePreview: toLogSnippet(output)
    });

    if (!text.trim()) {
      return {
        text: "Workers AI returned a response, but StudyNet could not find generated text in it. Check Worker logs for `chat-ai:response`.",
        source: "workers-ai-empty"
      };
    }

    return { text: text.trim(), source: "workers-ai" };
  } catch (error) {
    logAi("chat-ai:error", {
      model,
      error: errorToLog(error)
    });
    return { text: fallback, source: "fallback" };
  }
}

function rowToChatMessage(row: MessageRow): ChatMessage {
  return {
    id: row.id,
    roomId: row.room_id,
    roomCode: row.room_code,
    userId: row.user_id,
    displayName: row.display_name,
    role: row.role,
    text: row.text,
    createdAt: row.created_at
  };
}

function extractAiText(output: AiTextOutput) {
  if (typeof output === "string") {
    return output;
  }

  const choicesText = output.choices?.[0]?.message?.content ?? output.choices?.[0]?.text;
  const candidate = output.response ?? output.result ?? output.text ?? output.content ?? choicesText;
  return typeof candidate === "string" ? candidate : "";
}

function mentionsAi(text: string) {
  return /(^|\s)@ai\b/i.test(text);
}

function stripAiMention(text: string) {
  return text.replace(/(^|\s)@ai\b/gi, " ").trim();
}

function formatMemory(memory: MemoryRow[]) {
  if (memory.length === 0) {
    return "No room memory saved yet.";
  }

  return memory.map((item) => `- [${item.type}] ${item.text}`).join("\n");
}

function formatTasks(tasks: TaskRow[]) {
  if (tasks.length === 0) {
    return "No tasks yet.";
  }

  return tasks
    .slice(0, 20)
    .map((task) => `- [${task.status}] ${task.title}${task.assigned_to ? ` (${task.assigned_to})` : ""}`)
    .join("\n");
}

function formatRecentMessages(messages: ChatMessage[]) {
  if (messages.length === 0) {
    return "No messages yet.";
  }

  return messages
    .map((message) => `${message.displayName}: ${message.text}`)
    .join("\n");
}

function formatAttachment(attachment?: AiAttachment) {
  if (!attachment) {
    return "No study source context.";
  }

  return [
    `Type: ${attachment.mediaType || "unknown"}`,
    attachment.pageCount ? `PDF pages: ${attachment.pageCount}` : "",
    attachment.extractedPages ? `Extracted pages: ${attachment.extractedPages}` : "",
    attachment.warning ? `Extraction warning: ${attachment.warning}` : "",
    "Instruction: use this study source text as the primary source for the answer and cite [Page N] labels when possible.",
    "Extracted text:",
    attachment.text
  ].filter(Boolean).join("\n");
}

function fallbackAiReply(question: string, messages: ChatMessage[], memory: MemoryRow[], tasks: TaskRow[]) {
  const memoryLine = memory[0]?.text ?? "No saved room memory yet.";
  const recentLine = messages.at(-1)?.text ?? "No recent chat yet.";
  const taskLine = tasks.filter((task) => task.status !== "done").map((task) => task.title).slice(0, 3).join(", ") || "No open tasks yet.";
  const cleanQuestion = question.trim();

  if (/summar/i.test(question)) {
    return `Room summary: ${recentLine} Memory to keep in mind: ${memoryLine} Open tasks: ${taskLine}`;
  }

  if (/plan|next|study/i.test(question)) {
    return [
      "Suggested study plan:",
      "1. Agree on the main topic for the next 10 minutes.",
      "2. Each person explains one idea out loud.",
      "3. Write down one confusing point to revisit.",
      `4. Work through these open tasks: ${taskLine}.`
    ].join("\n");
  }

  if (/task|todo/i.test(question)) {
    return [
      "I created a simple task list from the room request.",
      "Use the task board to mark items done as the group finishes them."
    ].join("\n");
  }

  if (cleanQuestion.endsWith("?") || cleanQuestion.length > 0) {
    return [
      `Limited local answer for: "${cleanQuestion.slice(0, 160)}"`,
      `Use the room context while you retry: ${memoryLine}`,
      `Open tasks: ${taskLine}.`
    ].join("\n\n");
  }

  return [
    "Limited local answer: name the concept you want to study, then ask the group to add one memory item and one task.",
    `Current room memory: ${memoryLine}`
  ].join("\n\n");
}

function extractGoalText(text: string) {
  const match = text.match(/(?:save\s+)?goal\s*:?\s*(.+)$/i) ?? text.match(/remember\s*:?\s*(.+)$/i);
  const goal = match?.[1]?.trim();
  return goal ? goal.slice(0, 1000) : "";
}

function extractTaskTitles(text: string) {
  const taskItems = extractTaskItemsFromMarkers(text);
  const candidates = taskItems.length > 0
    ? taskItems
    : [
        ...extractTaskItemsByHeading(text),
        ...extractTaskItemsFromTaskCommand(text)
      ];

  return uniqueTaskTitles(candidates).slice(0, MAX_AI_TASKS_TO_SAVE);
}

function extractTaskItemsFromMarkers(text: string) {
  return Array.from(
    text.matchAll(/\bTASK\s*:\s*([\s\S]*?)(?=\s+\bTASK\s*:|$)/gi),
    (match) => match[1]
  );
}

function extractTaskItemsByHeading(text: string) {
  const items: string[] = [];
  const headingPattern = /\*\*([^*]+)\*\*/g;
  let heading = "";
  let cursor = 0;

  for (const match of text.matchAll(headingPattern)) {
    items.push(...extractNumberedTaskItems(text.slice(cursor, match.index), heading));
    heading = cleanTaskTitle(match[1]);
    cursor = (match.index ?? 0) + match[0].length;
  }

  items.push(...extractNumberedTaskItems(text.slice(cursor), heading));
  if (items.length > 0) {
    return items;
  }

  return extractNumberedTaskItems(text, "");
}

function extractNumberedTaskItems(text: string, heading: string) {
  const items: string[] = [];
  const pattern = /(?:^|[\n\s])(?:\d+[\.)]|[-*])\s+(.+?)(?=(?:[\n\s](?:\d+[\.)]|[-*])\s+)|$)/gs;

  for (const match of text.matchAll(pattern)) {
    const title = cleanTaskTitle(match[1]);
    if (!title) {
      continue;
    }

    items.push(heading && !title.toLowerCase().includes(heading.toLowerCase())
      ? `${heading}: ${title}`
      : title);
  }

  return items;
}

function extractTaskItemsFromTaskCommand(text: string) {
  const match = text.match(/(?:create|add|make|save)?\s*(?:tasks?|todos?|next steps?)\s*:?\s*(.+)$/i);
  const source = match?.[1]?.trim();
  if (!source) {
    return [];
  }

  return source.split(/\n|;|,(?=\s*(?:and\s+)?[a-z0-9])/i);
}

function uniqueTaskTitles(candidates: string[]) {
  const seen = new Set<string>();
  const titles: string[] = [];

  for (const candidate of candidates) {
    const title = cleanTaskTitle(candidate);
    const key = normalizeTaskTitle(title);
    if (!title || title.length <= 4 || mentionsAi(title) || isVagueTaskTitle(title) || seen.has(key)) {
      continue;
    }

    seen.add(key);
    titles.push(title.slice(0, 220));
  }

  return titles;
}

function cleanTaskTitle(text: string) {
  return text
    .replace(/\*\*/g, "")
    .replace(/`/g, "")
    .replace(/\s*Saved:\s*\d+\s+tasks?\.?$/i, "")
    .replace(/^[-*]\s*/, "")
    .replace(/^and\s+/i, "")
    .replace(/^the tasks have been added to (?:the )?task (?:bar|board|list):?\s*/i, "")
    .replace(/^these tasks will be added to (?:the )?task (?:bar|board|list):?\s*/i, "")
    .replace(/\s+/g, " ")
    .trim()
    .replace(/[.:;,\s]+$/g, "");
}

function isTaskActionRequest(text: string) {
  return /\b(?:add|create|make|save|put|turn|convert)\b[\s\S]*\b(?:tasks?|todos?|to-dos?|next steps?|task\s+(?:board|bar|list))\b/i.test(text)
    || /\b(?:add|save|put)\s+(?:these|them|those|that|it)\s+(?:to|into|on)\s+(?:the\s+)?task\s+(?:board|bar|list)\b/i.test(text)
    || /\b(?:add|save|put)\s+(?:these|them|those|that|it)\b/i.test(text);
}

function isVagueTaskTitle(title: string) {
  const normalized = normalizeTaskTitle(title);
  return /^(?:follow up on )?(?:add|save|put )?(?:these|them|that|it)? ?(?:to |into |on )?(?:the )?task (?:bar|board|list)$/.test(normalized)
    || /^(?:follow up on )?(?:add|save|put) (?:these|them|that|it) (?:to|into|on) (?:the )?task (?:bar|board|list)$/.test(normalized)
    || /^(?:add|create|make|save) (?:tasks?|todos?|to dos?)$/.test(normalized);
}

async function filterNewTaskTitles(env: Env, roomId: string, titles: string[]) {
  const existingTasks = await listRoomTasks(env, roomId);
  const existing = new Set(existingTasks.map((task) => normalizeTaskTitle(task.title)));

  return titles.filter((title) => {
    const key = normalizeTaskTitle(title);
    if (existing.has(key)) {
      return false;
    }

    existing.add(key);
    return true;
  });
}

function normalizeTaskTitle(title: string) {
  return title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, " ")
    .trim();
}

function parseAiAttachment(value: unknown): AiAttachment | undefined {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return undefined;
  }

  const record = value as Record<string, unknown>;
  const text = typeof record.text === "string" ? record.text.trim().slice(0, MAX_ATTACHMENT_TEXT_LENGTH) : "";
  if (!text) {
    return undefined;
  }

  return {
    name: typeof record.name === "string" ? record.name.trim().slice(0, 180) || "study-notes" : "study-notes",
    mediaType: typeof record.mediaType === "string" ? record.mediaType.trim().slice(0, 120) : "text/plain",
    text,
    pageCount: readPositiveInteger(record.pageCount),
    extractedPages: readPositiveInteger(record.extractedPages),
    warning: typeof record.warning === "string" ? record.warning.trim().slice(0, 240) || undefined : undefined
  };
}

function readPositiveInteger(value: unknown) {
  return typeof value === "number" && Number.isInteger(value) && value > 0 ? value : undefined;
}

function formatUserMessageForChat(text: string, askAi: boolean, attachment?: AiAttachment) {
  const lines: string[] = [];
  if (text) {
    lines.push(stripAiMention(text) || text);
  } else if (askAi) {
    lines.push("Asked StudyNet AI to review the current study source.");
  }

  return lines.join("\n");
}

async function ensureSchema(env: Env) {
  if (!schemaReady) {
    schemaReady = env.DB.batch(SCHEMA_STATEMENTS.map((statement) => env.DB.prepare(statement))).then(() => undefined);
  }

  await schemaReady;
}

async function dbAll<T>(env: Env, sql: string, ...params: unknown[]) {
  const result = await env.DB.prepare(sql).bind(...params.map(asD1Value)).all<T>();
  return result.results ?? [];
}

async function dbFirst<T>(env: Env, sql: string, ...params: unknown[]) {
  return env.DB.prepare(sql).bind(...params.map(asD1Value)).first<T>();
}

async function dbRun(env: Env, sql: string, ...params: unknown[]) {
  await env.DB.prepare(sql).bind(...params.map(asD1Value)).run();
}

async function readJsonObject(request: Request): Promise<RequestBody> {
  if (!request.body) {
    return {};
  }

  try {
    const data = await request.json();
    if (data && typeof data === "object" && !Array.isArray(data)) {
      return data as RequestBody;
    }
  } catch {
    // Return a friendly error below.
  }

  throw new HttpError(400, "Request body must be a JSON object.");
}

function json(data: unknown, init: ResponseInit = {}) {
  const headers = new Headers(init.headers);
  headers.set("content-type", "application/json; charset=utf-8");

  for (const [key, value] of Object.entries(CORS_HEADERS)) {
    headers.set(key, value);
  }

  return Response.json(data, { ...init, headers });
}

function sendSocket(socket: WebSocket, payload: SocketPayload) {
  try {
    socket.send(JSON.stringify(payload));
  } catch {
    // Closed sockets are cleaned up by close/error handlers or the next broadcast.
  }
}

function parseSocketMessage(rawData: unknown): RequestBody | null {
  try {
    const data = JSON.parse(String(rawData));
    return data && typeof data === "object" && !Array.isArray(data) ? data as RequestBody : null;
  } catch {
    return null;
  }
}

function cleanText(value: unknown, fieldName: string, maxLength: number) {
  if (typeof value !== "string") {
    throw new HttpError(400, `${fieldName} must be a string.`);
  }

  const text = value.trim();
  if (!text) {
    throw new HttpError(400, `${fieldName} cannot be empty.`);
  }

  if (text.length > maxLength) {
    throw new HttpError(400, `${fieldName} must be ${maxLength} characters or fewer.`);
  }

  return text;
}

function normalizeUserId(value: unknown) {
  const text = typeof value === "string" ? value.trim() : "";
  return text ? text.slice(0, 100) : `user_${crypto.randomUUID()}`;
}

function getEdgeColo(request: Request) {
  const colo = request.cf?.colo;
  return typeof colo === "string" && colo ? colo : "local-dev";
}

function normalizeRoomCode(value: string) {
  return value.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 12);
}

function createDefaultTimer(): TimerState {
  return {
    durationSeconds: DEFAULT_TIMER_SECONDS,
    remainingSeconds: DEFAULT_TIMER_SECONDS,
    running: false,
    startedAt: null,
    updatedAt: now()
  };
}

function isTimerState(value: unknown): value is TimerState {
  if (!value || typeof value !== "object") {
    return false;
  }

  const timer = value as TimerState;
  return Number.isFinite(timer.durationSeconds)
    && Number.isFinite(timer.remainingSeconds)
    && typeof timer.running === "boolean"
    && (timer.startedAt === null || typeof timer.startedAt === "string")
    && typeof timer.updatedAt === "string";
}

function normalizeTimerDuration(value: unknown) {
  if (typeof value !== "number" || !Number.isFinite(value)) {
    return 0;
  }

  return Math.min(90 * 60, Math.max(5 * 60, Math.round(value)));
}

function getAiModel(env: Env) {
  const configured = env.AI_MODEL_NAME?.trim();
  const model = configured || DEFAULT_AI_MODEL;
  logAi("ai-model:resolved", {
    configured: configured || null,
    defaultModel: DEFAULT_AI_MODEL,
    resolved: model
  });
  return model;
}

function createRoomCode() {
  const bytes = new Uint8Array(6);
  crypto.getRandomValues(bytes);
  return [...bytes].map((byte) => ROOM_CODE_ALPHABET[byte % ROOM_CODE_ALPHABET.length]).join("");
}

function createId(prefix: string) {
  return `${prefix}_${crypto.randomUUID()}`;
}

function now() {
  return new Date().toISOString();
}

function asD1Value(value: unknown) {
  if (value === undefined) {
    return null;
  }

  if (value === null || typeof value === "string" || typeof value === "number" || typeof value === "boolean") {
    return value;
  }

  return String(value);
}

function errorMessage(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

function hasAiBinding(env: Env) {
  return Boolean(env.AI && typeof env.AI.run === "function");
}

function logAi(event: string, details: Record<string, unknown>) {
  console.log(`[StudyNet AI] ${event}`, details);
}

function summarizeAiOutput(output: unknown) {
  if (typeof output === "string") {
    return { type: "string", length: output.length };
  }

  if (!output || typeof output !== "object") {
    return { type: typeof output };
  }

  const record = output as Record<string, unknown>;
  return {
    type: "object",
    keys: Object.keys(record),
    responseType: typeof record.response,
    resultType: typeof record.result,
    textType: typeof record.text,
    contentType: typeof record.content,
    choicesType: Array.isArray(record.choices) ? "array" : typeof record.choices
  };
}

function describeValue(value: unknown) {
  if (!value) {
    return String(value);
  }

  if (typeof value === "object") {
    return value.constructor?.name || "object";
  }

  return typeof value;
}

function toLogSnippet(value: unknown) {
  try {
    return JSON.stringify(value).slice(0, 1200);
  } catch {
    return String(value).slice(0, 1200);
  }
}

function errorToLog(error: unknown) {
  if (error instanceof Error) {
    return {
      name: error.name,
      message: error.message,
      stack: error.stack?.split("\n").slice(0, 4).join("\n")
    };
  }

  return {
    name: typeof error,
    message: String(error)
  };
}
