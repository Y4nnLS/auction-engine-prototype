// #region Runtime state

const sockets = { A: null, B: null };

const liveState = {
  auction: null,
  lastLeaderChanged: null,
  lastAcceptedBid: null,
  lastRejectedBid: null,
  lastMaxBidConfigured: null,
  lastMaxBidCanceled: null,
  lastAuctionClosed: null,
  events: [],
  clients: {
    A: {
      connected: false,
      connectionId: null,
      bidderId: null,
      subscribedAuctions: [],
      subscribedDealers: [],
      lastMessage: null,
    },
    B: {
      connected: false,
      connectionId: null,
      bidderId: null,
      subscribedAuctions: [],
      subscribedDealers: [],
      lastMessage: null,
    },
  },
};

let currentDebugTab = "auction-state";
let currentDebugUrl = "";

// #endregion

// #region Generic helpers

function safeStringify(value) {
  return JSON.stringify(value, null, 2);
}

function setScenarioPlan(lines) {
  document.getElementById("scenarioPlan").textContent = Array.isArray(lines)
    ? lines.join("\n")
    : String(lines);
}

function appendSeparatedLog(elementId, message) {
  const el = document.getElementById(elementId);
  const separator = "\n-----------------------\n";
  el.textContent += `${message}${separator}`;
  el.scrollTop = el.scrollHeight;
}

function logTo(slot, message) {
  appendSeparatedLog(`log${slot}`, message);
}

// #endregion

// #region DOM readers

function getAuctionId() {
  return document.getElementById("auctionId").value.trim();
}

function getDealerId() {
  return document.getElementById("dealerId").value.trim();
}

function getConnectionId(slot) {
  return document.getElementById(`connectionId${slot}`).value.trim();
}

function getBidderId(slot) {
  return document.getElementById(`bidderId${slot}`).value.trim();
}

function getBidAmount(slot) {
  return Number(document.getElementById(`bidAmount${slot}`).value);
}

function getMaxBidAmount(slot) {
  return Number(document.getElementById(`maxBidAmount${slot}`).value);
}

function getAuctionIdsCsv() {
  return document
    .getElementById("auctionIdsInput")
    .value
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
}

function getDealerIdsCsv() {
  return document
    .getElementById("dealerIdsInput")
    .value
    .split(",")
    .map((v) => v.trim())
    .filter(Boolean);
}

function createClientTimestamp() {
  return Date.now();
}

// #endregion

// #region Auth/token helpers

async function issueDemoToken(slot) {
  const response = await fetch("http://localhost:3002/issue-token", {
    method: "POST",
    headers: {
      "content-type": "application/json",
    },
    body: JSON.stringify({
      bidderId: getBidderId(slot),
      principalId: getBidderId(slot),
      dealerIds: ["dealer-01", "dealer-02"],
      scopes: ["auction:bid"],
    }),
  });

  if (!response.ok) {
    throw new Error(`Failed to issue token: ${response.status}`);
  }

  const payload = await response.json();
  return `Bearer ${payload.token}`;
}

// #endregion

// #region Incoming message normalization

function normalizeIncomingMessage(message) {
  if (!message || typeof message !== "object" || !message.payload) {
    return message;
  }

  const payload = typeof message.payload === "object" ? message.payload : {};

  if (message.type === "connected") {
    return {
      ...message,
      connectionId: payload.connectionId,
      bidderId: payload.bidderId,
      message: payload.message,
    };
  }

  if (message.type === "subscribed" || message.type === "unsubscribed") {
    return {
      ...message,
      auctionIds: payload.auctionIds || [],
      dealerIds: payload.dealerIds || [],
    };
  }

  if (message.type === "pong") {
    return {
      ...message,
      timestamp: payload.timestamp,
    };
  }

  if (message.type === "snapshot") {
    return {
      ...message,
      auction: payload.auction || null,
      status: payload.status || null,
      leader: payload.leader || null,
    };
  }

  if (message.type === "bidAccepted") {
    return {
      ...message,
      bidderId: payload.bidderId,
      bidAmount: payload.bidAmount,
      timestamp: payload.timestamp,
      source: payload.source === "AUTO_BID" ? "AUTO" : payload.source,
    };
  }

  if (message.type === "bidRejected") {
    return {
      ...message,
      bidderId: payload.bidderId,
      bidAmount: payload.bidAmount,
      timestamp: payload.timestamp,
      reason: payload.reason,
    };
  }

  if (message.type === "leaderChanged") {
    return {
      ...message,
      leaderBidderId: payload.leader?.bidderId ?? null,
      leaderBidAmount: payload.leader?.bidAmount ?? null,
      leaderTimestamp: payload.leader?.timestamp ?? null,
      previousLeaderBidderId: payload.previousLeader?.bidderId ?? null,
      previousLeaderBidAmount: payload.previousLeader?.bidAmount ?? null,
      previousLeaderTimestamp: payload.previousLeader?.timestamp ?? null,
      source: payload.source === "AUTO_BID" ? "AUTO" : payload.source,
    };
  }

  if (message.type === "maxBidConfigured") {
    return {
      ...message,
      type: "maxBidConfigured",
      bidderId: payload.bidderId,
      maxBidAmount: payload.maxBidAmount,
      updatedAt: payload.updatedAt,
    };
  }

  if (message.type === "maxBidCanceled") {
    return {
      ...message,
      bidderId: payload.bidderId,
      updatedAt: payload.updatedAt,
    };
  }

  if (message.type === "auctionClosed") {
    return {
      ...message,
      winnerBidderId: payload.winner?.bidderId ?? null,
      finalBid: payload.winner?.finalBid ?? null,
      winnerTimestamp: payload.winner?.timestamp ?? null,
    };
  }

  return message;
}

// #endregion

// #region Rendering

function pushEvent(slot, payload) {
  liveState.events.unshift({
    slot,
    receivedAt: new Date().toISOString(),
    payload,
  });
  liveState.events = liveState.events.slice(0, 80);
}

function renderClientStatus(slot) {
  const client = liveState.clients[slot];
  const statusEl = document.getElementById(`status${slot}`);

  if (!client.connected) {
    statusEl.innerHTML = `<span class="danger">Disconnected</span>`;
    return;
  }

  statusEl.innerHTML =
    `<span class="ok">Connected</span> | connectionId=${client.connectionId} | bidderId=${client.bidderId}`;
}

function renderAll() {
  document.getElementById("auctionStatePanel").textContent = safeStringify(liveState.auction);
  document.getElementById("leaderChangedPanel").textContent = safeStringify(liveState.lastLeaderChanged);
  document.getElementById("acceptedBidPanel").textContent = safeStringify(liveState.lastAcceptedBid);
  document.getElementById("rejectedBidPanel").textContent = safeStringify(liveState.lastRejectedBid);
  document.getElementById("maxBidConfiguredPanel").textContent = safeStringify(liveState.lastMaxBidConfigured);
  document.getElementById("maxBidCanceledPanel").textContent = safeStringify(liveState.lastMaxBidCanceled);
  document.getElementById("auctionClosedPanel").textContent = safeStringify(liveState.lastAuctionClosed);
  document.getElementById("clientAPanel").textContent = safeStringify(liveState.clients.A);
  document.getElementById("clientBanel").textContent = safeStringify(liveState.clients.B);
  document.getElementById("eventFeed").textContent = safeStringify(liveState.events);
  renderClientStatus("A");
  renderClientStatus("B");
}

function clearAllLogs() {
  document.getElementById("logA").textContent = "";
  document.getElementById("logB").textContent = "";
  liveState.events = [];
  liveState.lastAcceptedBid = null;
  liveState.lastRejectedBid = null;
  liveState.lastLeaderChanged = null;
  liveState.lastMaxBidConfigured = null;
  liveState.lastMaxBidCanceled = null;
  liveState.lastAuctionClosed = null;
  renderAll();
}

// #endregion

// #region WebSocket client helpers

function getWebSocketUrl(slot, token) {
  return `ws://localhost:3001/ws?connectionId=${encodeURIComponent(getConnectionId(slot))}&token=${encodeURIComponent(token)}`;
}

function handleServerMessage(slot, payload) {
  liveState.clients[slot].lastMessage = payload;
  pushEvent(slot, payload);

  if (payload.type === "connected") {
    liveState.clients[slot].connected = true;
    liveState.clients[slot].connectionId = payload.connectionId;
    liveState.clients[slot].bidderId = payload.bidderId;
  }

  if (payload.type === "subscribed") {
    liveState.clients[slot].subscribedAuctions = Array.from(
      new Set([...(liveState.clients[slot].subscribedAuctions || []), ...(payload.auctionIds || [])]),
    );
    liveState.clients[slot].subscribedDealers = Array.from(
      new Set([...(liveState.clients[slot].subscribedDealers || []), ...(payload.dealerIds || [])]),
    );
  }

  if (payload.type === "unsubscribed") {
    liveState.clients[slot].subscribedAuctions =
      (liveState.clients[slot].subscribedAuctions || []).filter(
        (v) => !(payload.auctionIds || []).includes(v),
      );
    liveState.clients[slot].subscribedDealers =
      (liveState.clients[slot].subscribedDealers || []).filter(
        (v) => !(payload.dealerIds || []).includes(v),
      );
  }

  if (payload.type === "snapshot") liveState.auction = payload.auction;
  if (payload.type === "leaderChanged") liveState.lastLeaderChanged = payload;
  if (payload.type === "bidAccepted") liveState.lastAcceptedBid = payload;
  if (payload.type === "bidRejected") liveState.lastRejectedBid = payload;
  if (payload.type === "maxBidConfigured") liveState.lastMaxBidConfigured = payload;
  if (payload.type === "maxBidCanceled") liveState.lastMaxBidCanceled = payload;
  if (payload.type === "auctionClosed") liveState.lastAuctionClosed = payload;

  renderAll();
}

async function connectSocket(slot) {
  try {
    const token = await issueDemoToken(slot);
    liveState.clients[slot].token = token;

    const url = getWebSocketUrl(slot, token);
    const socket = new WebSocket(url);
    sockets[slot] = socket;

    socket.onopen = () => logTo(slot, `[open] Connected to ${url}`);

    socket.onmessage = (event) => {
      logTo(slot, `[message] ${event.data}`);
      try {
        const parsed = JSON.parse(event.data);
        handleServerMessage(slot, normalizeIncomingMessage(parsed));
      } catch {
        logTo(slot, "[warn] Could not parse JSON message");
      }
    };

    socket.onerror = () => logTo(slot, "[error] WebSocket error");

    socket.onclose = () => {
      logTo(slot, "[close] WebSocket closed");
      liveState.clients[slot].connected = false;
      renderAll();
    };
  } catch (error) {
    logTo(slot, `[error] ${error instanceof Error ? error.message : "Could not issue token"}`);
  }
}

function sendCommand(slot, payload, description) {
  const socket = sockets[slot];

  if (!socket || socket.readyState !== WebSocket.OPEN) {
    logTo(slot, "[warn] Socket is not connected.");
    return false;
  }

  socket.send(JSON.stringify(payload));
  logTo(slot, `[sent] ${description}`);
  return true;
}

function connectAll() {
  connectSocket("A");
  connectSocket("B");
}

// #endregion

// #region User actions

function subscribeAuction(slot) {
  const auctionId = getAuctionId();
  sendCommand(slot, { action: "subscribe", data: { auctionId } }, `subscribe auction -> ${auctionId}`);
}

function subscribeAuctions(slot) {
  const auctionIds = getAuctionIdsCsv();
  sendCommand(slot, { action: "subscribe", data: { auctionIds } }, `subscribe auctions[] -> ${auctionIds.join(",")}`);
}

function subscribeDealer(slot) {
  const dealerId = getDealerId();
  sendCommand(slot, { action: "subscribe", data: { dealerId } }, `subscribe dealer -> ${dealerId}`);
}

function subscribeDealers(slot) {
  const dealerIds = getDealerIdsCsv();
  sendCommand(slot, { action: "subscribe", data: { dealerIds } }, `subscribe dealers[] -> ${dealerIds.join(",")}`);
}

function unsubscribeAuction(slot) {
  const auctionId = getAuctionId();
  sendCommand(slot, { action: "unsubscribe", data: { auctionId } }, `unsubscribe auction -> ${auctionId}`);
}

function unsubscribeAuctions(slot) {
  const auctionIds = getAuctionIdsCsv();
  sendCommand(slot, { action: "unsubscribe", data: { auctionIds } }, `unsubscribe auctions[] -> ${auctionIds.join(",")}`);
}

function unsubscribeDealer(slot) {
  const dealerId = getDealerId();
  sendCommand(slot, { action: "unsubscribe", data: { dealerId } }, `unsubscribe dealer -> ${dealerId}`);
}

function unsubscribeDealers(slot) {
  const dealerIds = getDealerIdsCsv();
  sendCommand(slot, { action: "unsubscribe", data: { dealerIds } }, `unsubscribe dealers[] -> ${dealerIds.join(",")}`);
}

function placeBid(slot, customTimestamp = null) {
  const auctionId = getAuctionId();
  const bidAmount = getBidAmount(slot);
  const timestamp = customTimestamp ?? createClientTimestamp();
  const token = liveState.clients[slot].token;

  sendCommand(
    slot,
    { action: "placeBid", data: { auctionId, bidAmount, timestamp, token } },
    `placeBid -> ${auctionId} / ${bidAmount} / ts=${timestamp}`,
  );

  return timestamp;
}

function setMaxBid(slot) {
  const auctionId = getAuctionId();
  const maxBidAmount = getMaxBidAmount(slot);
  const timestamp = Date.now();
  const token = liveState.clients[slot].token;

  sendCommand(
    slot,
    { action: "setMaxBid", data: { auctionId, maxBidAmount, timestamp, token } },
    `setMaxBid -> ${auctionId} / ${maxBidAmount} / ts=${timestamp}`,
  );
}

function cancelMaxBid(slot) {
  const auctionId = getAuctionId();
  const timestamp = Date.now();
  const token = liveState.clients[slot].token;

  sendCommand(
    slot,
    { action: "cancelMaxBid", data: { auctionId, timestamp, token } },
    `cancelMaxBid -> ${auctionId} / ts=${timestamp}`,
  );
}

function openAuction() {
  const auctionId = getAuctionId();
  const dealerId = getDealerId();

  sendCommand(
    "A",
    { action: "openAuction", data: { auctionId, dealerId } },
    `openAuction -> ${auctionId} / ${dealerId}`,
  );
}

function closeAuction() {
  const auctionId = getAuctionId();

  sendCommand(
    "A",
    { action: "closeAuction", data: { auctionId } },
    `closeAuction -> ${auctionId}`,
  );
}

function sendSimultaneousBid(sameBidAmount) {
  const delayMs = Number(document.getElementById("simultaneousDelayMs").value);

  if (!sockets.A || sockets.A.readyState !== WebSocket.OPEN) {
    return logTo("A", "[warn] Socket A is not connected.");
  }

  if (!sockets.B || sockets.B.readyState !== WebSocket.OPEN) {
    return logTo("B", "[warn] Socket B is not connected.");
  }

  const auctionId = getAuctionId();
  const bidAmountA = getBidAmount("A");
  const bidAmountB = getBidAmount("B");
  const timestampBase = Date.now();

  logTo("A", `[scheduled] placeBid in ${delayMs}ms`);
  logTo("B", `[scheduled] placeBid in ${delayMs}ms`);

  setTimeout(() => {
    sendCommand(
      "A",
      {
        action: "placeBid",
        data: {
          auctionId,
          bidAmount: bidAmountA,
          timestamp: timestampBase,
          token: liveState.clients["A"].token,
        },
      },
      `simultaneous placeBid -> ${auctionId} / ${bidAmountA} / ts=${timestampBase}`,
    );

    sendCommand(
      "B",
      {
        action: "placeBid",
        data: {
          auctionId,
          bidAmount: sameBidAmount ? bidAmountA : bidAmountB,
          timestamp: timestampBase + 1,
          token: liveState.clients["B"].token,
        },
      },
      `simultaneous placeBid -> ${auctionId} / ${bidAmountB} / ts=${timestampBase + 1}`,
    );
  }, delayMs);
}

// #endregion

// #region Scenarios

function scenarioValidBidA() {
  setScenarioPlan([
    "Cenário 1: Bid válido A",
    "Pré-condição: leilão resetado e aberto.",
    "Ação: A envia um bid válido.",
    "Esperado: bidAccepted + leaderChanged + snapshot.",
  ]);
  placeBid("A");
}

function scenarioInvalidIncrementB() {
  document.getElementById("bidAmountB").value = String(Number(document.getElementById("bidAmountA").value) + 50);
  setScenarioPlan([
    "Cenário 2: Incremento inválido B",
    "Pré-condição: líder atual em 10000.",
    "Ação: B envia 10050.",
    "Esperado: bidRejected com MIN_INCREMENT_NOT_REACHED.",
  ]);
  placeBid("B");
}

function scenarioRaceSameValue() {
  document.getElementById("bidAmountA").value = String(Number(document.getElementById("bidAmountA").value) + 100);
  document.getElementById("bidAmountB").value = String(Number(document.getElementById("bidAmountA").value) + 100);
  setScenarioPlan([
    "Cenário 3: Corrida mesmo valor",
    "Ação: A e B enviam 10100 quase ao mesmo tempo.",
    "Esperado: apenas um aceita; o outro rejeita.",
  ]);
  sendSimultaneousBid(true);
}

function scenarioRaceDifferentValues() {
  document.getElementById("bidAmountA").value = String(Number(document.getElementById("bidAmountA").value) + 100);
  document.getElementById("bidAmountB").value = String(Number(document.getElementById("bidAmountB").value) + 100);
  setScenarioPlan([
    "Cenário 4: Corrida valores diferentes",
    "Ação: A envia 10100 e B envia 10200.",
    "Esperado: 10100 pode entrar primeiro, mas 10200 deve ser aceito no retry e virar líder final.",
  ]);
  sendSimultaneousBid(false);
}

function scenarioReplayIdempotentA() {
  document.getElementById("bidAmountA").value = "10100";
  const sameTimestamp = Date.now();

  setScenarioPlan([
    "Cenário 5: Replay idempotente A",
    "Ação: A envia o mesmo bid duas vezes com o mesmo timestamp.",
    "Esperado: mesmo resultado lógico, sem duplicar o estado.",
  ]);

  placeBid("A", sameTimestamp);
  setTimeout(() => placeBid("A", sameTimestamp), 400);
}

function scenarioSubscribeAuctionArrayA() {
  setScenarioPlan([
    "Cenário 6: Subscribe auctions[] A",
    "Ação: A assina vários auctionIds.",
    "Esperado: evento subscribed com auctionIds[].",
  ]);
  subscribeAuctions("A");
}

function scenarioSubscribeDealerB() {
  setScenarioPlan([
    "Cenário 7: Subscribe dealer B",
    "Ação: B assina dealerId.",
    "Esperado: evento subscribed com dealerIds[].",
  ]);
  subscribeDealer("B");
}

function scenarioSubscribeDealerArrayB() {
  setScenarioPlan([
    "Cenário 8: Subscribe dealers[] B",
    "Ação: B assina vários dealers.",
    "Esperado: evento subscribed com dealerIds[].",
  ]);
  subscribeDealers("B");
}

function scenarioUnsubscribeAuctionA() {
  setScenarioPlan([
    "Cenário 9: Unsubscribe auction A",
    "Pré-condição: A já inscrito no leilão.",
    "Ação: A cancela inscrição por auction.",
    "Esperado: evento unsubscribed.",
  ]);
  unsubscribeAuction("A");
}

function scenarioUnsubscribeDealerB() {
  setScenarioPlan([
    "Cenário 10: Unsubscribe dealer B",
    "Pré-condição: B já inscrito no dealer.",
    "Ação: B cancela inscrição por dealer.",
    "Esperado: evento unsubscribed com dealerIds[].",
    "Verificar: B não recebe mais eventos desse dealer.",
  ]);
  unsubscribeDealer("B");
}

function scenarioUnsubscribeAuctionArrayA() {
  setScenarioPlan([
    "Cenário 11: Unsubscribe auctions[] A",
    "Pré-condição: A inscrito em múltiplos auctions (rodar cenário 6 antes).",
    "Ação: A cancela inscrição em todos os auctions do CSV.",
    "Esperado: evento unsubscribed com auctionIds[].",
    "Verificar: painel Cliente A → subscribedAuctions deve esvaziar.",
  ]);
  unsubscribeAuctions("A");
}

function scenarioUnsubscribeDealerArrayB() {
  setScenarioPlan([
    "Cenário 12: Unsubscribe dealers[] B",
    "Pré-condição: B inscrito em múltiplos dealers (rodar cenário 8 antes).",
    "Ação: B cancela inscrição em todos os dealers do CSV.",
    "Esperado: evento unsubscribed com dealerIds[].",
    "Verificar: painel Cliente B → subscribedDealers deve esvaziar.",
  ]);
  unsubscribeDealers("B");
}

function scenarioSubscribeUnsubscribeRoundtripA() {
  setScenarioPlan([
    "Cenário 13: Subscribe → Unsubscribe → recheck A",
    "Pré-condição: leilão aberto.",
    "Passo 1 (0ms): A faz subscribe no auction.",
    "Passo 2 (600ms): A faz unsubscribe do mesmo auction.",
    "Passo 3 (1200ms): B envia um bid válido.",
    "Esperado: A recebe snapshot no passo 1 mas NÃO recebe o bid do passo 3.",
    "Verificar: log A silencioso após o unsubscribe.",
  ]);

  subscribeAuction("A");

  setTimeout(() => {
    unsubscribeAuction("A");
  }, 600);

  setTimeout(() => {
    placeBid("B");
  }, 1200);
}

function scenarioSetMaxBidA() {
  document.getElementById("maxBidAmountA").value = "15000";
  setScenarioPlan([
    "Cenário 14: setMaxBid A",
    "Ação: A define teto 15000.",
    "Esperado: maxBidConfigured e registro em auto-bids.",
  ]);
  setMaxBid("A");
}

function scenarioIncreaseMaxBidA() {
  document.getElementById("maxBidAmountA").value = "17000";
  setScenarioPlan([
    "Cenário 15: aumentar teto A",
    "Pré-condição: A já possui teto.",
    "Ação: A define teto maior.",
    "Esperado: maxBidConfigured atualizado.",
  ]);
  setMaxBid("A");
}

function scenarioDecreaseMaxBidA() {
  document.getElementById("maxBidAmountA").value = "12000";
  setScenarioPlan([
    "Cenário 16: diminuir teto A",
    "Pré-condição: A já possui teto.",
    "Ação: A define teto menor.",
    "Esperado: maxBidConfigured atualizado com valor menor.",
  ]);
  setMaxBid("A");
}

function scenarioCancelMaxBidA() {
  setScenarioPlan([
    "Cenário 17: cancelMaxBid A",
    "Pré-condição: A possui max bid ativo.",
    "Ação: A cancela o teto.",
    "Esperado: maxBidCanceled.",
  ]);
  cancelMaxBid("A");
}

function scenarioAutoBidARespondsToB() {
  document.getElementById("maxBidAmountA").value = "12000";
  document.getElementById("bidAmountB").value = "10100";

  setScenarioPlan([
    "Cenário 18: auto-bid A reage ao bid B",
    "Pré-condição: resetar com includeAutoBid=false.",
    "Ação: A define teto, depois B envia bid válido.",
    "Esperado: A reage com source AUTO até onde o teto permitir.",
  ]);

  setMaxBid("A");
  setTimeout(() => placeBid("B"), 700);
}

function scenarioTwoAutoBids() {
  document.getElementById("maxBidAmountA").value = "12500";
  document.getElementById("maxBidAmountB").value = "13000";

  setScenarioPlan([
    "Cenário 19: disputa entre dois auto-bids",
    "Pré-condição: resetar com includeAutoBid=false.",
    "Ação: A define teto, B define teto, depois dispara um bid manual.",
    "Esperado: disputa automática até alguém parar no teto.",
  ]);

  setMaxBid("A");
  setTimeout(() => setMaxBid("B"), 500);
  setTimeout(() => {
    document.getElementById("bidAmountA").value = "10100";
    placeBid("A");
  }, 1000);
}

function scenarioCloseAuction() {
  setScenarioPlan([
    "Cenário 20: closeAuction",
    "Ação: fechar o leilão.",
    "Esperado: auctionClosed + snapshot CLOSED.",
  ]);
  closeAuction();
}

function scenarioBidAfterClosed() {
  document.getElementById("bidAmountA").value = "10100";
  setScenarioPlan([
    "Cenário 21: bid após CLOSED",
    "Pré-condição: fechar o leilão primeiro.",
    "Ação: A envia bid após closeAuction.",
    "Esperado: bidRejected com AUCTION_CLOSED.",
  ]);
  closeAuction();
  setTimeout(() => placeBid("A"), 700);
}

function scenarioOpenAuction() {
  setScenarioPlan([
    "Cenário 22: openAuction",
    "Ação: abrir ou reabrir o leilão.",
    "Esperado: snapshot OPEN.",
  ]);
  openAuction();
}

// #endregion

// #region Debug iframe helpers

function getDebugEndpointUrl(tab) {
  const auctionId = getAuctionId();
  const connectionIdA = getConnectionId("A");
  const connectionIdB = getConnectionId("B");
  const cacheBust = `t=${Date.now()}`;

  if (tab === "auction-state") {
    return `http://localhost:3001/debug/auction-state/${encodeURIComponent(auctionId)}?${cacheBust}`;
  }

  if (tab === "bid-log") {
    return `http://localhost:3001/debug/bid-log/${encodeURIComponent(auctionId)}?${cacheBust}`;
  }

  if (tab === "auto-bids") {
    return `http://localhost:3001/debug/auto-bids/${encodeURIComponent(auctionId)}?${cacheBust}`;
  }

  if (tab === "connection-a") {
    return `http://localhost:3001/debug/connection/${encodeURIComponent(connectionIdA)}?${cacheBust}`;
  }

  if (tab === "connection-b") {
    return `http://localhost:3001/debug/connection/${encodeURIComponent(connectionIdB)}?${cacheBust}`;
  }

  return "";
}

function selectDebugTab(tab) {
  currentDebugTab = tab;
  document
    .querySelectorAll(".tab-button")
    .forEach((button) => button.classList.remove("active"));

  const activeButton = document.getElementById(`debug-tab-${tab}`);
  if (activeButton) activeButton.classList.add("active");

  refreshDebugFrame();
}

function refreshDebugFrame() {
  currentDebugUrl = getDebugEndpointUrl(currentDebugTab);
  document.getElementById("debugEndpointUrl").textContent = currentDebugUrl;
  document.getElementById("debugFrame").src = currentDebugUrl;
}

function openDebugInNewTab() {
  if (!currentDebugUrl) refreshDebugFrame();
  window.open(currentDebugUrl, "_blank");
}

// #endregion

// #region Startup and global bindings

window.connectSocket = connectSocket;
window.connectAll = connectAll;
window.subscribeAuction = subscribeAuction;
window.subscribeAuctions = subscribeAuctions;
window.subscribeDealer = subscribeDealer;
window.subscribeDealers = subscribeDealers;
window.unsubscribeAuction = unsubscribeAuction;
window.unsubscribeAuctions = unsubscribeAuctions;
window.unsubscribeDealer = unsubscribeDealer;
window.unsubscribeDealers = unsubscribeDealers;
window.placeBid = placeBid;
window.setMaxBid = setMaxBid;
window.cancelMaxBid = cancelMaxBid;
window.openAuction = openAuction;
window.closeAuction = closeAuction;
window.sendSimultaneousBid = sendSimultaneousBid;
window.scenarioValidBidA = scenarioValidBidA;
window.scenarioInvalidIncrementB = scenarioInvalidIncrementB;
window.scenarioRaceSameValue = scenarioRaceSameValue;
window.scenarioRaceDifferentValues = scenarioRaceDifferentValues;
window.scenarioReplayIdempotentA = scenarioReplayIdempotentA;
window.scenarioSubscribeAuctionArrayA = scenarioSubscribeAuctionArrayA;
window.scenarioSubscribeDealerB = scenarioSubscribeDealerB;
window.scenarioSubscribeDealerArrayB = scenarioSubscribeDealerArrayB;
window.scenarioUnsubscribeAuctionA = scenarioUnsubscribeAuctionA;
window.scenarioUnsubscribeDealerB = scenarioUnsubscribeDealerB;
window.scenarioUnsubscribeAuctionArrayA = scenarioUnsubscribeAuctionArrayA;
window.scenarioUnsubscribeDealerArrayB = scenarioUnsubscribeDealerArrayB;
window.scenarioSubscribeUnsubscribeRoundtripA = scenarioSubscribeUnsubscribeRoundtripA;
window.scenarioSetMaxBidA = scenarioSetMaxBidA;
window.scenarioIncreaseMaxBidA = scenarioIncreaseMaxBidA;
window.scenarioDecreaseMaxBidA = scenarioDecreaseMaxBidA;
window.scenarioCancelMaxBidA = scenarioCancelMaxBidA;
window.scenarioAutoBidARespondsToB = scenarioAutoBidARespondsToB;
window.scenarioTwoAutoBids = scenarioTwoAutoBids;
window.scenarioCloseAuction = scenarioCloseAuction;
window.scenarioBidAfterClosed = scenarioBidAfterClosed;
window.scenarioOpenAuction = scenarioOpenAuction;
window.clearAllLogs = clearAllLogs;
window.renderAll = renderAll;
window.selectDebugTab = selectDebugTab;
window.refreshDebugFrame = refreshDebugFrame;
window.openDebugInNewTab = openDebugInNewTab;

window.onload = () => {
  renderAll();
  refreshDebugFrame();
  setScenarioPlan([
    "Fluxo recomendado:",
    "1. resetar o leilão",
    "2. Connect A + B",
    "3. Subscribe auction A e B",
    "4. rodar o cenário",
    "5. conferir painel ao vivo + debug HTTP",
  ]);
};

// #endregion