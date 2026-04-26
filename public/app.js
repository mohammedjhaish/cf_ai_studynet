const MAX_ATTACHMENT_CHARACTERS = 60000;
const MAX_PDF_PAGES = 40;
const MIN_EXTRACTED_PDF_CHARACTERS = 160;

const state = {
  userId: localStorage.getItem("studynet:userId") || `user_${crypto.randomUUID()}`,
  displayName: localStorage.getItem("studynet:displayName") || "Student",
  room: null,
  capacity: { current: 0, max: 6 },
  members: [],
  memory: [],
  tasks: [],
  participants: [],
  messages: [],
  socket: null,
  timer: {
    durationSeconds: 1500,
    remainingSeconds: 1500,
    running: false,
    startedAt: null,
    updatedAt: new Date().toISOString()
  },
  timerTick: null,
  recognition: null,
  listening: false,
  voiceSupported: false,
  pendingAttachment: null,
  network: {
    status: "offline",
    reconnectAttempts: 0,
    reconnectTimer: null,
    serverId: "pending",
    edgeColo: "local",
    reconnectNote: "standing by"
  }
};

localStorage.setItem("studynet:userId", state.userId);

const refs = {
  apiBadge: document.getElementById("apiBadge"),
  hero: document.getElementById("hero"),
  entryPanel: document.getElementById("entryPanel"),
  roomPanel: document.getElementById("roomPanel"),
  createTab: document.getElementById("createTab"),
  joinTab: document.getElementById("joinTab"),
  createForm: document.getElementById("createForm"),
  joinForm: document.getElementById("joinForm"),
  createName: document.getElementById("createName"),
  joinName: document.getElementById("joinName"),
  roomName: document.getElementById("roomName"),
  roomTopic: document.getElementById("roomTopic"),
  joinCode: document.getElementById("joinCode"),
  formMessage: document.getElementById("formMessage"),
  roomNotice: document.getElementById("roomNotice"),
  roomTitle: document.getElementById("roomTitle"),
  roomCode: document.getElementById("roomCode"),
  roomTopicValue: document.getElementById("roomTopicValue"),
  roomOwnerValue: document.getElementById("roomOwnerValue"),
  roomMemberCount: document.getElementById("roomMemberCount"),
  membersList: document.getElementById("membersList"),
  memoryForm: document.getElementById("memoryForm"),
  memoryInput: document.getElementById("memoryInput"),
  memoryList: document.getElementById("memoryList"),
  taskForm: document.getElementById("taskForm"),
  taskInput: document.getElementById("taskInput"),
  tasksList: document.getElementById("tasksList"),
  timerTime: document.getElementById("timerTime"),
  timerStatus: document.getElementById("timerStatus"),
  timerMinutes: document.getElementById("timerMinutes"),
  timerStart: document.getElementById("timerStart"),
  timerPause: document.getElementById("timerPause"),
  timerReset: document.getElementById("timerReset"),
  socketBadge: document.getElementById("socketBadge"),
  participantCount: document.getElementById("participantCount"),
  aiStatus: document.getElementById("aiStatus"),
  messagesList: document.getElementById("messagesList"),
  chatForm: document.getElementById("chatForm"),
  chatInput: document.getElementById("chatInput"),
  voiceButton: document.getElementById("voiceButton"),
  askAiButton: document.getElementById("askAiButton"),
  attachmentChip: document.getElementById("attachmentChip"),
  chatStatus: document.getElementById("chatStatus"),
  studyFileInput: document.getElementById("studyFileInput"),
  fileStatus: document.getElementById("fileStatus"),
  clearFileButton: document.getElementById("clearFileButton"),
  copyCodeButton: document.getElementById("copyCodeButton"),
  settingsButton: document.getElementById("settingsButton"),
  settingsPanel: document.getElementById("settingsPanel"),
  settingsCloseButton: document.getElementById("settingsCloseButton"),
  leaveButton: document.getElementById("leaveButton"),
  networkStatus: document.getElementById("networkStatus"),
  serverIdValue: document.getElementById("serverIdValue"),
  edgeColoValue: document.getElementById("edgeColoValue"),
  reconnectValue: document.getElementById("reconnectValue")
};

refs.createName.value = state.displayName;
refs.joinName.value = state.displayName;
refs.joinCode.value = localStorage.getItem("studynet:lastRoomCode") || "";

refs.createTab.addEventListener("click", () => switchMode("create"));
refs.joinTab.addEventListener("click", () => switchMode("join"));
refs.createForm.addEventListener("submit", handleCreateRoom);
refs.joinForm.addEventListener("submit", handleJoinRoom);
refs.chatForm.addEventListener("submit", handleChatSubmit);
refs.memoryForm.addEventListener("submit", handleMemorySubmit);
refs.taskForm.addEventListener("submit", handleTaskSubmit);
refs.copyCodeButton.addEventListener("click", copyRoomCode);
refs.settingsButton.addEventListener("click", openSettings);
refs.settingsCloseButton.addEventListener("click", closeSettings);
refs.settingsPanel.addEventListener("click", (event) => {
  if (event.target === refs.settingsPanel) {
    closeSettings();
  }
});
refs.leaveButton.addEventListener("click", leaveRoom);
refs.timerStart.addEventListener("click", () => sendTimerAction("start"));
refs.timerPause.addEventListener("click", () => sendTimerAction("pause"));
refs.timerReset.addEventListener("click", () => sendTimerAction("reset"));
refs.voiceButton.addEventListener("click", toggleVoiceInput);
refs.studyFileInput.addEventListener("change", handleStudyFileSelect);
refs.clearFileButton.addEventListener("click", clearAttachment);

for (const button of document.querySelectorAll("[data-ai-prompt]")) {
  button.addEventListener("click", () => {
    refs.chatInput.value = button.dataset.aiPrompt || "";
    refs.chatInput.focus();
    refs.askAiButton.focus();
  });
}

loadHealth();
setupVoiceInput();
startTimerDisplay();

function switchMode(mode) {
  const createMode = mode === "create";
  refs.createTab.classList.toggle("active", createMode);
  refs.joinTab.classList.toggle("active", !createMode);
  refs.createForm.classList.toggle("hidden", !createMode);
  refs.joinForm.classList.toggle("hidden", createMode);
  refs.formMessage.textContent = "";
}

async function handleCreateRoom(event) {
  event.preventDefault();
  refs.formMessage.textContent = "";
  setFormLoading(refs.createForm, true);

  try {
    const displayName = refs.createName.value.trim() || "Student";
    rememberName(displayName);
    const data = await api("/api/rooms", {
      method: "POST",
      body: {
        userId: state.userId,
        displayName,
        name: refs.roomName.value.trim(),
        topic: refs.roomTopic.value.trim()
      }
    });

    enterRoom(data);
  } catch (error) {
    refs.formMessage.textContent = messageFromError(error);
  } finally {
    setFormLoading(refs.createForm, false);
  }
}

async function handleJoinRoom(event) {
  event.preventDefault();
  refs.formMessage.textContent = "";
  setFormLoading(refs.joinForm, true);

  try {
    const displayName = refs.joinName.value.trim() || "Student";
    rememberName(displayName);
    const data = await api("/api/rooms/join", {
      method: "POST",
      body: {
        userId: state.userId,
        displayName,
        roomCode: refs.joinCode.value.trim()
      }
    });

    enterRoom(data);
  } catch (error) {
    refs.formMessage.textContent = messageFromError(error);
  } finally {
    setFormLoading(refs.joinForm, false);
  }
}

function enterRoom(data) {
  state.room = data.room;
  state.capacity = data.capacity || { current: (data.members || []).length, max: 6 };
  state.members = data.members || [];
  state.memory = data.memory || [];
  state.tasks = data.tasks || [];
  localStorage.setItem("studynet:lastRoomCode", state.room.code);
  refs.entryPanel.classList.add("hidden");
  refs.hero.classList.add("hidden");
  refs.roomPanel.classList.remove("hidden");
  document.body.classList.add("in-room");
  renderRoom();
  refs.roomNotice.textContent = "Room ready. Invite up to 6 students with the room code.";
  connectChat();
}

function renderRoom() {
  const owner = state.members.find((member) => member.role === "owner");
  refs.roomTitle.textContent = state.room.name;
  refs.roomCode.textContent = state.room.code;
  refs.roomTopicValue.textContent = state.room.topic || "None yet";
  refs.roomOwnerValue.textContent = owner?.display_name || "Unknown";
  refs.roomMemberCount.textContent = `${state.capacity.current || state.members.length}/${state.capacity.max || 6}`;
  renderMembers();
  renderMessages();
  renderParticipants();
  renderMemory();
  renderTasks();
  renderTimer();
  renderNetwork();
}

function connectChat() {
  closeSocket();
  setSocketStatus("connecting");
  state.network.reconnectNote = "connecting";
  renderNetwork();

  const protocol = window.location.protocol === "https:" ? "wss" : "ws";
  const params = new URLSearchParams({
    userId: state.userId,
    name: state.displayName
  });
  const socket = new WebSocket(`${protocol}://${window.location.host}/api/rooms/${state.room.code}/ws?${params}`);
  state.socket = socket;

  socket.addEventListener("open", () => {
    setSocketStatus("online");
    state.network.reconnectAttempts = 0;
    state.network.reconnectNote = "connected";
    refs.roomNotice.textContent = "Connected to the room coordinator.";
  });

  socket.addEventListener("message", (event) => {
    const payload = safeJson(event.data);
    if (!payload) {
      return;
    }

    if (payload.type === "hello") {
      state.participants = payload.participants || [];
      state.messages = payload.messages || [];
      applyNetworkInfo(payload.network);
      applyTimer(payload.timer);
      renderParticipants();
      renderMessages();
      renderTimer();
      renderNetwork();
      return;
    }

    if (payload.type === "presence") {
      state.participants = payload.participants || [];
      renderParticipants();
      return;
    }

    if (payload.type === "message" && payload.message) {
      state.messages.push(payload.message);
      state.messages = state.messages.slice(-50);
      renderMessages();
      if (payload.message.role === "ai") {
        setAiStatus("AI ready", "ready");
        setTimeout(() => {
          void refreshRoom();
        }, 250);
      }
    }

    if (payload.type === "timer" && payload.timer) {
      applyTimer(payload.timer);
      renderTimer();
    }

  });

  socket.addEventListener("close", () => {
    if (state.socket === socket) {
      setSocketStatus("offline");
      refs.roomNotice.textContent = "Disconnected. Reconnecting and keeping room history in D1.";
      scheduleReconnect();
    }
  });

  socket.addEventListener("error", () => {
    setSocketStatus("offline");
    refs.roomNotice.textContent = "WebSocket connection hit an error. Reconnect will retry automatically.";
  });
}

function closeSocket() {
  if (state.socket) {
    const socket = state.socket;
    state.socket = null;
    socket.close();
  }
  clearReconnectTimer();
}

function setSocketStatus(status) {
  state.network.status = status;
  refs.socketBadge.textContent = status;
  refs.socketBadge.classList.toggle("ready", status === "online");
  refs.socketBadge.classList.toggle("connecting", status === "connecting");
  refs.socketBadge.classList.toggle("error", status === "offline");
  refs.networkStatus.textContent = status;
  refs.networkStatus.classList.toggle("ready", status === "online");
  refs.networkStatus.classList.toggle("connecting", status === "connecting");
  refs.networkStatus.classList.toggle("error", status === "offline");
  renderNetwork();
}

function renderParticipants() {
  refs.participantCount.textContent = `${state.participants.length} online`;
  renderMembers();
}

function renderMembers() {
  const onlineIds = new Set(state.participants.map((participant) => participant.userId));
  refs.membersList.replaceChildren();

  if (state.members.length === 0) {
    refs.membersList.append(emptyItem("No members yet."));
    return;
  }

  for (const member of state.members) {
    const row = document.createElement("div");
    row.className = "member-row";
    const identity = document.createElement("span");
    identity.textContent = member.display_name;
    const status = document.createElement("small");
    const online = onlineIds.has(member.user_id);
    status.textContent = `${member.role} · ${online ? "online" : "away"}`;
    status.className = online ? "online-text" : "";
    row.append(identity, status);
    refs.membersList.append(row);
  }
}

function renderMessages() {
  refs.messagesList.replaceChildren();

  if (state.messages.length === 0) {
    const empty = document.createElement("div");
    empty.className = "message system";
    empty.textContent = "No live messages yet.";
    refs.messagesList.append(empty);
    return;
  }

  for (const message of state.messages) {
    const bubble = document.createElement("article");
    bubble.className = "message";
    if (message.userId === state.userId) {
      bubble.classList.add("mine");
    }

    if (message.role === "system") {
      bubble.classList.add("system");
    }

    if (message.role === "ai") {
      bubble.classList.add("ai");
    }

    const meta = document.createElement("div");
    meta.className = "message-meta";
    const author = document.createElement("span");
    author.textContent = message.displayName || "Student";
    const time = document.createElement("span");
    time.textContent = formatTime(message.createdAt);
    meta.append(author, time);

    const text = document.createElement("div");
    text.textContent = message.text;
    bubble.append(meta, text);
    refs.messagesList.append(bubble);
  }

  refs.messagesList.scrollTop = refs.messagesList.scrollHeight;
}

function renderMemory() {
  refs.memoryList.replaceChildren();

  if (state.memory.length === 0) {
    refs.memoryList.append(emptyItem("No shared memory yet."));
    return;
  }

  for (const memory of state.memory) {
    const item = document.createElement("div");
    item.className = "item";
    const title = document.createElement("strong");
    title.textContent = memory.text;
    const meta = document.createElement("small");
    meta.textContent = memory.type;
    item.append(title, meta);
    refs.memoryList.append(item);
  }
}

function renderTasks() {
  refs.tasksList.replaceChildren();

  if (state.tasks.length === 0) {
    refs.tasksList.append(emptyItem("No tasks yet."));
    return;
  }

  for (const task of state.tasks) {
    const item = document.createElement("div");
    item.className = "item";
    const title = document.createElement("strong");
    title.textContent = task.title;
    const meta = document.createElement("small");
    meta.textContent = task.status === "done" ? "done" : "todo";
    const button = document.createElement("button");
    button.className = "mini-button";
    button.type = "button";
    button.textContent = task.status === "done" ? "Reopen" : "Done";
    button.addEventListener("click", () => {
      void updateTask(task.id, task.status === "done" ? "todo" : "done");
    });
    item.append(title, meta, button);
    refs.tasksList.append(item);
  }
}

function applyTimer(timer) {
  if (!timer) {
    return;
  }

  state.timer = {
    durationSeconds: Number(timer.durationSeconds) || 1500,
    remainingSeconds: Number(timer.remainingSeconds) || 0,
    running: Boolean(timer.running),
    startedAt: timer.startedAt || null,
    updatedAt: timer.updatedAt || new Date().toISOString()
  };
  refs.timerMinutes.value = String(Math.round(state.timer.durationSeconds / 60));
}

function renderTimer() {
  const remaining = getLocalRemainingSeconds();
  refs.timerTime.textContent = formatDuration(remaining);
  refs.timerStatus.textContent = state.timer.running ? "running" : remaining === 0 ? "done" : "ready";
  refs.timerStatus.classList.toggle("ready", !state.timer.running && remaining > 0);
  refs.timerStatus.classList.toggle("connecting", state.timer.running);
  refs.timerStatus.classList.toggle("error", remaining === 0);
}

function startTimerDisplay() {
  if (state.timerTick) {
    window.clearInterval(state.timerTick);
  }

  state.timerTick = window.setInterval(renderTimer, 1000);
  renderTimer();
}

function getLocalRemainingSeconds() {
  if (!state.timer.running || !state.timer.startedAt) {
    return Math.max(0, Math.round(state.timer.remainingSeconds));
  }

  const started = Date.parse(state.timer.startedAt);
  if (!Number.isFinite(started)) {
    return Math.max(0, Math.round(state.timer.remainingSeconds));
  }

  const elapsed = Math.max(0, Math.floor((Date.now() - started) / 1000));
  return Math.max(0, Math.round(state.timer.remainingSeconds) - elapsed);
}

function sendTimerAction(action) {
  if (!state.socket || state.socket.readyState !== WebSocket.OPEN) {
    refs.roomNotice.textContent = "Timer needs the room WebSocket. Reconnect is in progress.";
    return;
  }

  const minutes = Number(refs.timerMinutes.value);
  const durationSeconds = Number.isFinite(minutes) ? Math.round(minutes * 60) : state.timer.durationSeconds;
  state.socket.send(JSON.stringify({ type: "timer", action, durationSeconds }));
}

function applyNetworkInfo(network) {
  if (!network) {
    return;
  }

  state.network.serverId = network.serverId || state.network.serverId;
  state.network.edgeColo = network.edgeColo || state.network.edgeColo;
}

function renderNetwork() {
  refs.serverIdValue.textContent = state.network.serverId;
  refs.edgeColoValue.textContent = state.network.edgeColo;
  refs.reconnectValue.textContent = state.network.reconnectNote;
}

function scheduleReconnect() {
  if (!state.room || state.network.reconnectTimer) {
    return;
  }

  state.network.reconnectAttempts += 1;
  const delay = Math.min(1000 * state.network.reconnectAttempts, 8000);
  state.network.reconnectNote = `retry ${state.network.reconnectAttempts} in ${Math.round(delay / 1000)}s`;
  renderNetwork();

  state.network.reconnectTimer = window.setTimeout(() => {
    state.network.reconnectTimer = null;
    if (state.room) {
      connectChat();
    }
  }, delay);
}

function clearReconnectTimer() {
  if (state.network.reconnectTimer) {
    window.clearTimeout(state.network.reconnectTimer);
    state.network.reconnectTimer = null;
  }
}

function emptyItem(text) {
  const item = document.createElement("div");
  item.className = "item";
  const meta = document.createElement("small");
  meta.textContent = text;
  item.append(meta);
  return item;
}

function handleChatSubmit(event) {
  event.preventDefault();
  const text = refs.chatInput.value.trim();
  const askAi = event.submitter === refs.askAiButton || Boolean(state.pendingAttachment);
  refs.chatStatus.textContent = "";
  if (!text && !state.pendingAttachment) {
    return;
  }

  if (!state.socket || state.socket.readyState !== WebSocket.OPEN) {
    refs.chatStatus.textContent = "Chat is still connecting. Try again in a moment.";
    return;
  }

  state.socket.send(JSON.stringify({
    type: "chat",
    text: text || "Please review the current study source.",
    askAi,
    attachment: state.pendingAttachment
  }));
  if (askAi || mentionsAi(text)) {
    setAiStatus("AI thinking", "connecting");
  }
  refs.chatInput.value = "";
  if (state.pendingAttachment) {
    refs.chatStatus.textContent = "Study source stays active for follow-up questions. Clear it when finished.";
  } else {
    refs.chatStatus.textContent = "";
  }
}

async function handleMemorySubmit(event) {
  event.preventDefault();
  const text = refs.memoryInput.value.trim();
  if (!text || !state.room) {
    return;
  }

  setFormLoading(refs.memoryForm, true);
  refs.roomNotice.textContent = "";
  try {
    const data = await api(`/api/rooms/${state.room.code}/memory`, {
      method: "POST",
      body: { type: "note", text }
    });
    applyRoomState(data);
    refs.memoryInput.value = "";
    refs.roomNotice.textContent = "Saved to shared room memory.";
    renderRoom();
  } catch (error) {
    refs.roomNotice.textContent = messageFromError(error);
  } finally {
    setFormLoading(refs.memoryForm, false);
  }
}

async function handleTaskSubmit(event) {
  event.preventDefault();
  const title = refs.taskInput.value.trim();
  if (!title || !state.room) {
    return;
  }

  setFormLoading(refs.taskForm, true);
  refs.roomNotice.textContent = "";
  try {
    const data = await api(`/api/rooms/${state.room.code}/tasks`, {
      method: "POST",
      body: { title }
    });
    applyRoomState(data);
    refs.taskInput.value = "";
    refs.roomNotice.textContent = "Task added.";
    renderRoom();
  } catch (error) {
    refs.roomNotice.textContent = messageFromError(error);
  } finally {
    setFormLoading(refs.taskForm, false);
  }
}

async function updateTask(taskId, status) {
  if (!state.room) {
    return;
  }

  try {
    const data = await api(`/api/rooms/${state.room.code}/tasks/${taskId}`, {
      method: "PATCH",
      body: { status }
    });
    applyRoomState(data);
    renderRoom();
  } catch (error) {
    refs.roomNotice.textContent = messageFromError(error);
  }
}

async function refreshRoom() {
  if (!state.room) {
    return;
  }

  const data = await api(`/api/rooms/${state.room.code}`);
  applyRoomState(data);
  renderRoom();
}

function applyRoomState(data) {
  state.room = data.room || state.room;
  state.capacity = data.capacity || state.capacity;
  state.members = data.members || state.members;
  state.memory = data.memory || state.memory;
  state.tasks = data.tasks || state.tasks;
}

function leaveRoom() {
  closeSocket();
  state.room = null;
  state.capacity = { current: 0, max: 6 };
  state.members = [];
  state.memory = [];
  state.tasks = [];
  state.participants = [];
  state.messages = [];
  state.timer = {
    durationSeconds: 1500,
    remainingSeconds: 1500,
    running: false,
    startedAt: null,
    updatedAt: new Date().toISOString()
  };
  state.network.serverId = "pending";
  state.network.edgeColo = "local";
  state.network.reconnectAttempts = 0;
  state.network.reconnectNote = "standing by";
  refs.roomPanel.classList.add("hidden");
  closeSettings();
  clearAttachment();
  refs.hero.classList.remove("hidden");
  refs.entryPanel.classList.remove("hidden");
  refs.roomNotice.textContent = "";
  refs.chatStatus.textContent = "";
  document.body.classList.remove("in-room");
  setSocketStatus("offline");
  setAiStatus("AI ready", "ready");
  renderTimer();
}

async function copyRoomCode() {
  if (!state.room) {
    return;
  }

  try {
    await navigator.clipboard.writeText(state.room.code);
    refs.formMessage.textContent = "";
  } catch {
    refs.formMessage.textContent = `Room code: ${state.room.code}`;
  }
}

async function handleStudyFileSelect(event) {
  const file = event.target.files?.[0];
  if (!file) {
    return;
  }

  refs.fileStatus.textContent = "Reading file...";
  refs.clearFileButton.disabled = true;
  try {
    const attachment = await extractStudyFileText(file);
    const trimmed = normalizeExtractedText(attachment.text).slice(0, MAX_ATTACHMENT_CHARACTERS);
    if (!trimmed) {
      throw new Error("Could not extract readable text from that file.");
    }

    state.pendingAttachment = {
      name: file.name,
      mediaType: file.type || guessMediaType(file.name),
      text: trimmed,
      pageCount: attachment.pageCount,
      extractedPages: attachment.extractedPages,
      warning: attachment.warning
    };
    renderAttachment();
    refs.chatStatus.textContent = attachment.warning
      ? `${attachment.warning} Ask a question anyway, or try a text-based export.`
      : "Study source ready. Ask AI; it will stay active for follow-up questions.";
  } catch (error) {
    clearAttachment();
    refs.chatStatus.textContent = messageFromError(error);
  } finally {
    refs.clearFileButton.disabled = false;
  }
}

async function extractStudyFileText(file) {
  if (file.type === "application/pdf" || file.name.toLowerCase().endsWith(".pdf")) {
    return extractPdfText(file);
  }

  if (file.type.startsWith("text/") || /\.(txt|md)$/i.test(file.name)) {
    return {
      text: await file.text()
    };
  }

  throw new Error("Use a PDF, TXT, or Markdown file.");
}

async function extractPdfText(file) {
  if (!window.pdfjsLib) {
    throw new Error("PDF reader did not load. Try a TXT file or check your connection.");
  }

  window.pdfjsLib.GlobalWorkerOptions.workerSrc = "https://cdnjs.cloudflare.com/ajax/libs/pdf.js/3.11.174/pdf.worker.min.js";
  const data = new Uint8Array(await file.arrayBuffer());
  const pdf = await window.pdfjsLib.getDocument({ data }).promise;
  const pageLimit = Math.min(pdf.numPages, MAX_PDF_PAGES);
  const pages = [];

  for (let pageNumber = 1; pageNumber <= pageLimit; pageNumber += 1) {
    const page = await pdf.getPage(pageNumber);
    const content = await page.getTextContent();
    const pageText = content.items
      .map((item) => typeof item.str === "string" ? item.str : "")
      .filter(Boolean)
      .join(" ");
    const cleanPageText = pageText.replace(/[ \t]+/g, " ").trim();
    if (cleanPageText) {
      pages.push(`[Page ${pageNumber}]\n${cleanPageText}`);
    }
  }

  const extractedText = pages.join("\n\n").trim();
  if (!extractedText) {
    throw new Error("This PDF looks scanned or image-based, so StudyNet cannot read it yet. Try a text-based PDF, TXT, or Markdown export.");
  }

  const warnings = [];
  if (extractedText.replace(/\s/g, "").length < MIN_EXTRACTED_PDF_CHARACTERS) {
    warnings.push("Only a small amount of PDF text was extracted; the PDF may be scanned or image-heavy.");
  }

  let text = extractedText;
  if (pdf.numPages > pageLimit) {
    const truncationNote = `[System note]\nOnly the first ${pageLimit} of ${pdf.numPages} pages were extracted for this chat.`;
    text = `${text}\n\n${truncationNote}`;
    warnings.push(`Only the first ${pageLimit} of ${pdf.numPages} PDF pages are active.`);
  }

  return {
    text,
    pageCount: pdf.numPages,
    extractedPages: pageLimit,
    warning: warnings.join(" ") || undefined
  };
}

function normalizeExtractedText(text) {
  return text
    .replace(/\r\n/g, "\n")
    .replace(/[ \t]+/g, " ")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

function renderAttachment() {
  if (!state.pendingAttachment) {
    refs.fileStatus.textContent = "No study source selected.";
    refs.attachmentChip.classList.add("hidden");
    refs.attachmentChip.textContent = "";
    return;
  }

  const characterCount = state.pendingAttachment.text.length.toLocaleString();
  const pageDetails = state.pendingAttachment.pageCount
    ? `, ${state.pendingAttachment.extractedPages || state.pendingAttachment.pageCount}/${state.pendingAttachment.pageCount} pages`
    : "";
  const warning = state.pendingAttachment.warning ? ` ${state.pendingAttachment.warning}` : "";
  refs.fileStatus.textContent = `Study source ready (${characterCount} chars${pageDetails}).${warning} Active until cleared.`;
  refs.attachmentChip.textContent = "Study source active";
  refs.attachmentChip.classList.remove("hidden");
}

function clearAttachment() {
  state.pendingAttachment = null;
  refs.studyFileInput.value = "";
  renderAttachment();
}

function guessMediaType(fileName) {
  return fileName.toLowerCase().endsWith(".pdf") ? "application/pdf" : "text/plain";
}

function openSettings() {
  refs.settingsPanel.classList.remove("hidden");
  refs.memoryInput.focus();
}

function closeSettings() {
  refs.settingsPanel.classList.add("hidden");
}

function setupVoiceInput() {
  const Recognition = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!Recognition) {
    state.voiceSupported = false;
    refs.voiceButton.disabled = true;
    refs.voiceButton.textContent = "Voice unavailable";
    refs.chatStatus.textContent = "Voice input is not supported in this browser.";
    return;
  }

  state.voiceSupported = true;
  const recognition = new Recognition();
  recognition.lang = "en-US";
  recognition.interimResults = false;
  recognition.maxAlternatives = 1;
  recognition.addEventListener("result", (event) => {
    const transcript = event.results?.[0]?.[0]?.transcript?.trim();
    if (transcript) {
      refs.chatInput.value = [refs.chatInput.value.trim(), transcript].filter(Boolean).join(" ");
      refs.chatInput.focus();
      refs.chatStatus.textContent = "Voice captured. Review it, then send.";
    }
  });
  recognition.addEventListener("end", () => {
    state.listening = false;
    refs.voiceButton.textContent = "Voice";
    refs.voiceButton.classList.remove("active");
  });
  recognition.addEventListener("error", () => {
    state.listening = false;
    refs.voiceButton.textContent = "Voice";
    refs.voiceButton.classList.remove("active");
    refs.chatStatus.textContent = "Voice input stopped. You can type instead.";
  });
  state.recognition = recognition;
}

function toggleVoiceInput() {
  if (!state.voiceSupported || !state.recognition) {
    refs.chatStatus.textContent = "Voice input is not supported in this browser.";
    return;
  }

  if (state.listening) {
    state.recognition.stop();
    return;
  }

  try {
    state.listening = true;
    refs.voiceButton.textContent = "Listening";
    refs.voiceButton.classList.add("active");
    refs.chatStatus.textContent = "Listening for your message...";
    state.recognition.start();
  } catch {
    state.listening = false;
    refs.voiceButton.textContent = "Voice";
    refs.voiceButton.classList.remove("active");
    refs.chatStatus.textContent = "Voice input could not start. You can type instead.";
  }
}

function rememberName(displayName) {
  state.displayName = displayName;
  localStorage.setItem("studynet:displayName", displayName);
}

async function loadHealth() {
  try {
    const response = await fetch("/api/health");
    const data = await response.json();

    if (!response.ok || !data.ok) {
      throw new Error("Worker health check failed.");
    }

    refs.apiBadge.textContent = "online";
    refs.apiBadge.classList.add("ready");
    refs.apiBadge.classList.remove("error");
  } catch {
    refs.apiBadge.textContent = "offline";
    refs.apiBadge.classList.add("error");
    refs.apiBadge.classList.remove("ready");
  }
}

async function api(path, options = {}) {
  const init = {
    method: options.method || "GET",
    headers: { "content-type": "application/json" }
  };

  if (options.body) {
    init.body = JSON.stringify(options.body);
  }

  const response = await fetch(path, init);
  const data = await response.json().catch(() => ({}));

  if (!response.ok) {
    throw new Error(data.error || `Request failed with ${response.status}`);
  }

  return data;
}

function messageFromError(error) {
  return error instanceof Error ? error.message : "Something went wrong.";
}

function setFormLoading(form, loading) {
  for (const element of form.querySelectorAll("button, input")) {
    element.disabled = loading;
  }
}

function setAiStatus(text, mode) {
  refs.aiStatus.textContent = text;
  refs.aiStatus.classList.toggle("ready", mode === "ready");
  refs.aiStatus.classList.toggle("connecting", mode === "connecting");
  refs.aiStatus.classList.toggle("error", mode === "error");
}

function mentionsAi(text) {
  return /(^|\s)@ai\b/i.test(text);
}

function safeJson(value) {
  try {
    return JSON.parse(value);
  } catch {
    return null;
  }
}

function formatTime(value) {
  if (!value) {
    return "";
  }

  return new Intl.DateTimeFormat(undefined, {
    hour: "numeric",
    minute: "2-digit"
  }).format(new Date(value));
}

function formatDuration(totalSeconds) {
  const safeSeconds = Math.max(0, Math.round(totalSeconds));
  const minutes = Math.floor(safeSeconds / 60);
  const seconds = safeSeconds % 60;
  return `${String(minutes).padStart(2, "0")}:${String(seconds).padStart(2, "0")}`;
}
