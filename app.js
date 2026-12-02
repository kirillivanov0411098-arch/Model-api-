const $ = selector => document.querySelector(selector);
const $$ = selector => [...document.querySelectorAll(selector)];
let cachedUsage = { history: [] };
let cachedKeys = [];
let historyOffset = 0;
let historyTotal = 0;

function toast(message) {
  const el = $("#toast");
  el.textContent = message;
  el.classList.add("show");
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.remove("show"), 2600);
}
async function api(url, options = {}) {
  const adminToken = sessionStorage.getItem("modelApiAdminToken") || "";
  const response = await fetch(url, { ...options, headers: { "content-type": "application/json", ...(adminToken ? { "x-model-api-admin": adminToken } : {}), ...(options.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok && response.status !== 503) throw new Error(data?.error?.message || data?.error || data?.message || `HTTP ${response.status}`);
  return { response, data };
}
function fmt(n) { return Number(n || 0).toLocaleString("ru-RU"); }
function date(value) { return value ? new Date(value).toLocaleString("ru-RU") : "—"; }

function navigate(page) {
  $$(".page").forEach(el => el.classList.toggle("active", el.id === `page-${page}`));
  $$(".nav-item").forEach(el => el.classList.toggle("active", el.dataset.page === page));
  const names = { overview: "Обзор", keys: "API-ключи", models: "Модели", usage: "Использование", claude: "Claude Desktop", settings: "Настройки" };
  $("#crumb").textContent = names[page] || "Обзор";
  if (page === "keys") loadKeys();
  if (page === "usage") loadUsage();
  if (page === "settings") loadSettings();
  window.scrollTo({ top: 0, behavior: "smooth" });
}
$$("[data-page]").forEach(button => button.addEventListener("click", () => navigate(button.dataset.page)));
$$("[data-goto]").forEach(button => button.addEventListener("click", () => navigate(button.dataset.goto)));

async function loadDiagnostics() {
  const root = $("#diagnostics-list");
  if (!root) return;
  try {
    const { data } = await api("/api/diagnostics");
    const summary = data.summary || { passed: 0, warnings: 0, total: 0 };
    root.innerHTML = `<div class="diagnostics-summary"><strong>${fmt(summary.passed)} / ${fmt(summary.total)} проверок пройдено</strong><span class="tag ${summary.warnings ? "pending" : "good"}">${summary.warnings ? `${fmt(summary.warnings)} предупреждений` : "Всё в порядке"}</span></div><div class="diagnostics-grid">${(data.checks || []).map(item => `<div class="diagnostic-row"><span class="diagnostic-mark ${item.status === "ok" ? "ok" : "warn"}">${item.status === "ok" ? "✓" : "!"}</span><div><strong>${escapeHtml(item.label)}</strong><small>${escapeHtml(item.detail)}</small></div></div>`).join("")}</div>`;
  } catch (error) {
    root.textContent = `Не удалось выполнить диагностику: ${error.message}`;
  }
}

async function loadStatus() {
  const { data } = await api("/api/status");
  $("#server-status").textContent = "Сервер работает";
  $("#stat-provider").textContent = data.providerConfigured ? "Ключ сохранён" : "Не настроен";
  $("#provider-badge").textContent = data.providerConfigured ? "Ключ сохранён" : "Не настроен";
  $("#provider-badge").className = `tag ${data.providerConfigured ? "pending" : "pending"}`;
  const notice = $("#provider-notice");
  if (notice) notice.hidden = data.providerConfigured;
  const modelUi = [
    ["opus", "Claude Opus 5.5"], ["fable", "Claude Fable 5.2"],
    ["sonnet", "Claude Sonnet 5.5"], ["haiku", "Claude Haiku 5.5"]
  ];
  for (const [key] of modelUi) {
    $(`#${key}-state`).textContent = data.models[`${key}Name`];
    $(`#${key}-model-status`).textContent = data.providerConfigured ? "Ключ сохранён · доступ не проверен" : "Ожидает API-ключ";
    $(`#${key}-tag`).textContent = data.providerConfigured ? "Ожидает проверки" : "Ожидает";
    $(`#${key}-tag`).className = "tag pending";
    $(`#${key}-model-id`).textContent = data.models[`${key}Name`];
  }
  if (Array.isArray(data.providerTest?.models)) {
    for (const result of data.providerTest.models) {
      const key = ["opus", "fable", "sonnet", "haiku"].find(name => data.models?.[`${name}ModelId`] === result.id);
      if (key) $(`#${key}-model-status`).textContent = result.ok ? "Есть в списке · генерация не проверена" : "Не найдена в списке провайдера";
    }
    $("#provider-badge").textContent = data.providerTest.ok ? "Модели найдены в списке" : "Есть недоступные модели";
    $("#provider-badge").className = `tag ${data.providerTest.ok ? "good" : "pending"}`;
  }
}
async function loadKeys() {
  const { data } = await api("/api/keys");
  cachedKeys = data.keys;
  const active = data.keys.filter(k => !k.revoked);
  $("#stat-keys").textContent = fmt(active.length);
  const root = $("#keys-list");
  if (!data.keys.length) { root.className = "empty-state"; root.textContent = "Ключей пока нет. Создай первый API-ключ."; return; }
  root.className = "";
  root.innerHTML = `<table class="history-table"><thead><tr><th>Название</th><th>Префикс</th><th>Создан</th><th>Последнее использование</th><th>Токенов за час</th><th>За 24 часа</th><th>Запросов за 24 часа</th><th>Статус</th><th></th></tr></thead><tbody>${data.keys.map(k => `<tr><td>${escapeHtml(k.name)}</td><td><code>${escapeHtml(k.prefix)}…</code></td><td>${date(k.createdAt)}</td><td>${date(k.lastUsedAt)}</td><td>${fmt(k.tokensLastHour || 0)}</td><td>${fmt(k.tokensLast24Hours || 0)}</td><td>${fmt(k.requestsLast24Hours || 0)}</td><td class="${k.revoked ? "bad" : "ok"}">${k.revoked ? "Отозван" : "Активен"}</td><td>${k.revoked ? "" : `<button class="text-button" data-rotate="${k.id}">Перевыпустить</button> <button class="text-button" data-revoke="${k.id}">Отозвать</button>`}</td></tr>`).join("")}</tbody></table>`;
  $$('[data-rotate]').forEach(button => button.addEventListener("click", async () => {
    if (!confirm("Перевыпустить ключ? Старый ключ сразу перестанет работать.")) return;
    const { data: replacement } = await api(`/api/keys/${button.dataset.rotate}/rotate`, { method: "POST" });
    $("#new-key-value").textContent = replacement.key;
    $("#key-dialog").showModal();
    toast("Ключ перевыпущен. Скопируй новый ключ сейчас.");
    loadKeys();
  }));
  $$("[data-revoke]").forEach(button => button.addEventListener("click", async () => {
    if (!confirm("Отозвать этот API-ключ? Он перестанет работать.")) return;
    await api(`/api/keys/${button.dataset.revoke}`, { method: "DELETE" });
    toast("Ключ отозван");
    loadKeys();
  }));
}
function escapeHtml(value) {
  return String(value ?? "").replace(/[&<>"']/g, ch => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[ch]));
}
async function createKey() {
  const name = prompt("Название ключа:", "Claude Code");
  if (name === null) return;
  const { data } = await api("/api/keys", { method: "POST", body: JSON.stringify({ name }) });
  $("#new-key-value").textContent = data.key;
  $("#key-dialog").showModal();
  loadKeys();
}
$("#create-key").addEventListener("click", createKey);
$("#close-dialog").addEventListener("click", () => $("#key-dialog").close());
$("#done-key").addEventListener("click", () => $("#key-dialog").close());
$("#copy-new-key").addEventListener("click", async () => {
  await navigator.clipboard.writeText($("#new-key-value").textContent);
  toast("API-ключ скопирован");
});

function renderHistory(items, target) {
  const root = $(target);
  if (!items?.length) { root.className = "empty-state"; root.textContent = "Запросов пока нет"; return; }
  root.className = "";
  root.innerHTML = `<table class="history-table"><thead><tr><th>Время</th><th>Модель</th><th>Токены</th><th>Время ответа</th><th>Статус</th></tr></thead><tbody>${items.map(r => `<tr><td>${date(r.createdAt)}</td><td>${escapeHtml(r.model)}</td><td>${r.totalTokens == null ? "—" : fmt(r.totalTokens)}</td><td>${fmt(r.durationMs)} мс</td><td class="${r.status >= 200 && r.status < 300 ? "ok" : "bad"}">${r.status}</td></tr>`).join("")}</tbody></table>`;
}
async function loadHistory(reset = false) {
  if (reset) historyOffset = 0;
  const days = Number($("#history-days")?.value || 30);
  const model = $("#history-model")?.value || "";
  const params = new URLSearchParams({ days: String(days), model, limit: "50", offset: String(historyOffset) });
  const { data } = await api(`/api/usage/history?${params}`);
  historyTotal = Number(data.total || 0);
  const target = $("#usage-history");
  if (reset) target.innerHTML = "";
  if (!data.items?.length && historyOffset === 0) {
    target.className = "empty-state";
    target.textContent = "За выбранный период запросов нет";
  } else if (data.items?.length) {
    const previous = reset ? [] : [...target.querySelectorAll("tbody tr")].map(row => row.outerHTML);
    const rows = data.items.map(r => `<tr><td>${date(r.createdAt)}</td><td>${escapeHtml(r.model)}</td><td>${r.totalTokens == null ? "—" : fmt(r.totalTokens)}</td><td>${fmt(r.durationMs)} мс</td><td class="${r.status >= 200 && r.status < 300 ? "ok" : "bad"}">${r.status}</td></tr>`).join("");
    target.className = "";
    target.innerHTML = `<table class="history-table"><thead><tr><th>Время</th><th>Модель</th><th>Токены</th><th>Время ответа</th><th>Статус</th></tr></thead><tbody>${previous.join("")}${rows}</tbody></table>`;
  }
  historyOffset += data.items?.length || 0;
  const more = $("#history-more");
  if (more) {
    more.hidden = historyOffset >= historyTotal;
    more.textContent = `Загрузить ещё (${fmt(Math.max(0, historyTotal - historyOffset))})`;
  }
  const note = $("#usage-note");
  if (note) note.textContent = `${data.note} Показано ${fmt(Math.min(historyOffset, historyTotal))} из ${fmt(historyTotal)}.`;
}async function loadUsage() {
  const { data } = await api("/api/usage");
  cachedUsage = data;
  $("#usage-total").textContent = fmt(data.totalTokens);
  $("#usage-input").textContent = fmt(data.inputTokens);
  $("#usage-output").textContent = fmt(data.outputTokens);
  $("#usage-count").textContent = fmt(data.requests);
  const quotaLabel = Number(data.hourlyQuotaLimit) > 0 ? fmt(data.hourlyQuotaLimit) : "без ограничения";
  const committed = Number(data.hourlyCommittedTokens ?? data.hourlyTokens ?? 0);
  $("#usage-hourly").textContent = `${fmt(committed)} / ${quotaLabel}`;
  $("#usage-hourly-fill").style.width = `${Math.max(0, Math.min(100, Number(data.hourlyPercent || 0)))}%`;
  const quotaNote = $("#usage-hourly-note");
  if (quotaNote) quotaNote.textContent = `Фактически использовано: ${fmt(data.hourlyTokens)} · зарезервировано активными запросами: ${fmt(data.hourlyReservedTokens)} · осталось: ${data.hourlyRemainingTokens == null ? "без ограничения" : fmt(data.hourlyRemainingTokens)} токенов. ${data.note}`;
  $("#stat-tokens").textContent = fmt(data.totalTokens);
  $("#stat-requests").textContent = fmt(data.requests);
  $("#usage-note").textContent = data.note;
  const modelRoot = $("#usage-model-breakdown");
  const modelRows = data.byModel || [];
  if (!modelRows.length) {
    modelRoot.className = "empty-state";
    modelRoot.textContent = "Статистика по моделям появится после первых запросов";
  } else {
    modelRoot.className = "";
    modelRoot.innerHTML = `<table class="history-table"><thead><tr><th>Модель</th><th>Запросы</th><th>Всего токенов</th><th>Входящие</th><th>Исходящие</th><th>За час</th><th>Оценка</th></tr></thead><tbody>${modelRows.map(item => `<tr><td>${escapeHtml(item.model)}</td><td>${fmt(item.requests)}</td><td>${fmt(item.totalTokens)}</td><td>${fmt(item.inputTokens)}</td><td>${fmt(item.outputTokens)}</td><td>${fmt(item.hourlyTokens)}</td><td>${fmt(item.estimatedRequests)}</td></tr>`).join("")}</tbody></table>`;
  }
  renderUsageChart(data.hourlySeries || []);
  renderModelCompare(data.byModel24h || {});
  const modelFilter = $("#history-model");
  if (modelFilter) {
    const selected = modelFilter.value;
    modelFilter.innerHTML = `<option value="">Все модели</option>${(data.byModel || []).map(item => `<option value="${escapeHtml(item.model)}">${escapeHtml(item.model)}</option>`).join("")}`;
    modelFilter.value = selected;
  }
  await loadHistory(true);
  renderHistory(data.history.slice(0, 5), "#recent-history");
}
function renderUsageChart(series) {
  const root = $("#usage-chart");
  const points = Array.isArray(series) ? series : [];
  if (!points.some(item => Number(item.totalTokens) > 0)) {
    root.className = "usage-chart empty-state";
    root.textContent = "За последние 24 часа запросов пока нет";
    return;
  }
  const width = 900, height = 230, left = 58, right = 18, top = 16, bottom = 34;
  const plotW = width - left - right, plotH = height - top - bottom;
  const max = Math.max(1, ...points.map(item => Number(item.totalTokens) || 0));
  const coords = points.map((item, index) => ({
    x: left + (points.length <= 1 ? 0 : index * plotW / (points.length - 1)),
    y: top + plotH - (Math.max(0, Number(item.totalTokens) || 0) / max) * plotH,
    value: Math.max(0, Number(item.totalTokens) || 0),
    hour: item.hour
  }));
  const path = coords.map((point, index) => `${index ? "L" : "M"}${point.x.toFixed(1)},${point.y.toFixed(1)}`).join(" ");
  const area = `${path} L${(left + plotW).toFixed(1)},${(top + plotH).toFixed(1)} L${left},${(top + plotH).toFixed(1)} Z`;
  const grid = [0, 0.5, 1].map(fraction => {
    const y = top + plotH * fraction;
    const value = max * (1 - fraction);
    return `<line x1="${left}" y1="${y}" x2="${left + plotW}" y2="${y}" class="chart-grid"/><text x="${left - 9}" y="${y + 4}" text-anchor="end" class="chart-axis">${escapeHtml(fmt(value))}</text>`;
  }).join("");
  const labels = [0, 6, 12, 18, 23].map(index => {
    const point = coords[index];
    const label = point?.hour ? new Date(point.hour).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" }) : "";
    return `<text x="${point.x}" y="${height - 8}" text-anchor="middle" class="chart-axis">${escapeHtml(label)}</text>`;
  }).join("");
  root.className = "usage-chart";
  root.innerHTML = `<svg viewBox="0 0 ${width} ${height}" role="img" aria-label="График расхода токенов за последние 24 часа" preserveAspectRatio="none">${grid}<path d="${area}" class="chart-area"/><path d="${path}" class="chart-line"/>${coords.filter((point, index) => index % 3 === 0 || index === coords.length - 1).map(point => `<circle cx="${point.x}" cy="${point.y}" r="3.5" class="chart-point"><title>${escapeHtml(fmt(point.value))} токенов</title></circle>`).join("")}${labels}</svg><div class="chart-legend"><span><i class="legend-total"></i> Все модели</span><b>${fmt(points.reduce((sum, item) => sum + (Number(item.totalTokens) || 0), 0))} токенов за показанный период</b></div>`;
}
function renderModelCompare(byModel) {
  const root = $("#model-compare");
  const entries = Object.entries(byModel || {})
    .filter(([model]) => /opus|fable/i.test(model))
    .sort((a, b) => b[1] - a[1]);
  if (!entries.length || entries.every(([, value]) => Number(value) <= 0)) {
    root.className = "model-compare empty-state";
    root.textContent = "За последние 24 часа данных для сравнения нет";
    return;
  }
  const max = Math.max(1, ...entries.map(([, value]) => Number(value) || 0));
  root.className = "model-compare";
  root.innerHTML = entries.map(([model, value]) => `<div class="compare-row"><div class="compare-label"><strong>${escapeHtml(model)}</strong><b>${fmt(value)}</b></div><div class="compare-track"><div class="compare-fill" style="width:${Math.max(0, Math.min(100, Number(value) / max * 100))}%"></div></div></div>`).join("");
}
async function loadSettings() {
  const [{ data }, { data: provider }] = await Promise.all([api("/api/settings"), api("/api/provider")]);
  $("#request-limit").value = data.requestLimit;
  $("#hourly-token-limit").value = data.hourlyTokenLimit ?? 500000000;
  const modelLimits = data.modelHourlyLimits || {};
  $("#quota-opus").value = modelLimits["Claude Opus 5.5"] ?? 0;
  $("#quota-fable").value = modelLimits["Claude Fable 5.2"] ?? 0;
  $("#quota-sonnet").value = modelLimits["Claude Sonnet 5.5"] ?? 0;
  $("#quota-haiku").value = modelLimits["Claude Haiku 5.5"] ?? 0;
  $("#anthropic-workspace-id").value = provider.workspaceId || "";
  const ids = provider.modelIds || {};
  $("#model-id-opus").value = ids.opus || "claude-opus-5-5";
  $("#model-id-fable").value = ids.fable || "claude-fable-5-2";
  $("#model-id-sonnet").value = ids.sonnet || "claude-sonnet-5-5";
  $("#model-id-haiku").value = ids.haiku || "claude-haiku-5-5";
  $("#desktop-opus-id").textContent = ids.opus || "claude-opus-5-5";
  $("#desktop-fable-id").textContent = ids.fable || "claude-fable-5-2";
  $("#provider-hint").textContent = provider.configured
    ? `Ключ Anthropic сохранён (${provider.keyHint}). Реальный доступ проверяется кнопкой ниже.`
    : "Ключ ещё не добавлен. Создай его в Claude Console → API Keys. Нужен отдельный API key, не подписка Claude.";
}
$("#save-limit").addEventListener("click", async () => {
  const requestLimit = Number($("#request-limit").value);
  const hourlyTokenLimit = Number($("#hourly-token-limit").value);
  const modelHourlyLimits = {
    "Claude Opus 5.5": Number($("#quota-opus").value),
    "Claude Fable 5.2": Number($("#quota-fable").value),
    "Claude Sonnet 5.5": Number($("#quota-sonnet").value),
    "Claude Haiku 5.5": Number($("#quota-haiku").value)
  };
  if (!Number.isInteger(requestLimit) || requestLimit < 1 || requestLimit > 600) return toast("Укажи от 1 до 600 запросов в минуту");
  if (![hourlyTokenLimit, ...Object.values(modelHourlyLimits)].every(value => Number.isSafeInteger(value) && value >= 0 && value <= 10000000000)) return toast("Укажи квоты от 0 до 10 млрд токенов");
  await api("/api/settings", { method: "PUT", body: JSON.stringify({ requestLimit, hourlyTokenLimit, modelHourlyLimits }) });
  toast("Квоты сохранены");
});
$("#save-model-ids").addEventListener("click", async () => {
  const modelIds = {
    opus: $("#model-id-opus").value.trim(),
    fable: $("#model-id-fable").value.trim(),
    sonnet: $("#model-id-sonnet").value.trim(),
    haiku: $("#model-id-haiku").value.trim()
  };
  if (Object.values(modelIds).some(value => !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,127}$/.test(value))) return toast("Проверь ID: 1–128 символов, латиница, цифры, точка, дефис, двоеточие или подчёркивание");
  if (new Set(Object.values(modelIds)).size !== 4) return toast("ID четырёх моделей должны различаться");
  try {
    const { data } = await api("/api/model-ids", { method: "PUT", body: JSON.stringify({ modelIds }) });
    $("#desktop-opus-id").textContent = data.modelIds.opus;
    $("#desktop-fable-id").textContent = data.modelIds.fable;
    await loadStatus();
    toast("ID моделей сохранены");
  } catch (error) { toast(error.message); }
});$("#save-provider").addEventListener("click", async () => {
  const apiKey = $("#anthropic-key").value.trim();
  const workspaceId = $("#anthropic-workspace-id").value.trim();
  if (!apiKey) return toast("Вставь API-ключ Anthropic");
  try {
    await api("/api/provider", { method: "PUT", body: JSON.stringify({ apiKey, workspaceId }) });
    $("#anthropic-key").value = "";
    await loadStatus();
    await loadSettings();
    toast("Ключ Anthropic сохранён локально");
  } catch (error) { toast(error.message); }
});
$("#remove-provider").addEventListener("click", async () => {
  if (!confirm("Удалить сохранённый ключ Anthropic с этого компьютера?")) return;
  await api("/api/provider", { method: "DELETE" });
  await loadStatus();
  await loadSettings();
  toast("Ключ удалён");
});
$("#test-provider").addEventListener("click", async () => {
  const button = $("#test-provider");
  button.disabled = true;
  button.textContent = "Проверяю список моделей…";
  $("#test-result").textContent = "Запрашиваю GET /v1/models. Генерация текста не запускается.";
  try {
    const { data } = await api("/api/test", { method: "POST", body: "{}" });
    $("#test-result").textContent = [
      data.message,
      ...(data.models || []).map(model => `${model.name}: ${model.ok ? "НАЙДЕНА" : "НЕ НАЙДЕНА"} — ${model.message}${model.requestId ? ` (request-id: ${model.requestId})` : ""}`)
    ].join("\n");
    for (const model of data.models || []) {
      const key = ({ "Claude Opus 5.5": "opus", "Claude Fable 5.2": "fable", "Claude Sonnet 5.5": "sonnet", "Claude Haiku 5.5": "haiku" })[model.name];
      if (key) $(`#${key}-model-status`).textContent = model.ok ? "Есть в списке · генерация не проверена" : "Не найдена в списке провайдера";
    }
    $("#provider-badge").textContent = data.ok ? "Модели найдены в списке" : "Есть недоступные модели";
    $("#provider-badge").className = `tag ${data.ok ? "good" : "pending"}`;
    toast(data.message);
  } catch (error) {
    $("#test-result").textContent = error.message;
  } finally {
    button.disabled = false;
    button.textContent = "Проверить доступность моделей";
  }
});
$("#history-days").addEventListener("change", () => loadHistory(true).catch(error => toast(error.message)));
$("#history-model").addEventListener("change", () => loadHistory(true).catch(error => toast(error.message)));
$("#history-more").addEventListener("click", () => loadHistory(false).catch(error => toast(error.message)));
$("#export-history").addEventListener("click", async () => {
  try {
    const days = Number($("#history-days")?.value || 30);
    const model = $("#history-model")?.value || "";
    const params = new URLSearchParams({ days: String(days), model, limit: "500", offset: "0" });
    const { data } = await api(`/api/usage/history?${params}`);
    const rows = [["createdAt", "model", "inputTokens", "outputTokens", "totalTokens", "durationMs", "status"], ...(data.items || []).map(r => [r.createdAt, r.model, r.inputTokens, r.outputTokens, r.totalTokens, r.durationMs, r.status])];
    const csv = rows.map(row => row.map(v => `"${String(v ?? "").replaceAll('"', '""')}"`).join(",")).join("\r\n");
    const link = document.createElement("a");
    const objectUrl = URL.createObjectURL(new Blob(["\ufeff" + csv], { type: "text/csv;charset=utf-8" }));
    link.href = objectUrl;
    link.download = "model-api-history.csv";
    link.click();
    setTimeout(() => URL.revokeObjectURL(objectUrl), 1000);
    toast(`Экспортировано записей: ${data.items.length}`);
  } catch (error) { toast(error.message); }
});
$("#refresh").addEventListener("click", async () => { await refreshAll(); toast("Данные обновлены"); });

const desktopDiscoveryButton = $("#desktop-discovery-test");
if (desktopDiscoveryButton) desktopDiscoveryButton.addEventListener("click", async () => {
  const key = prompt("Вставь личный ключ Model API (mk_...). Ключ не сохраняется в панели.");
  if (!key) return;
  const output = $("#desktop-test-result");
  desktopDiscoveryButton.disabled = true;
  output.textContent = "Проверяю GET /v1/models…";
  try {
    const response = await fetch("/v1/models?limit=1000", { headers: { Authorization: `Bearer ${key.trim()}` } });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data?.error?.message || `HTTP ${response.status}`);
    const models = Array.isArray(data.data) ? data.data : [];
    output.textContent = `Успешно: HTTP ${response.status}. Найдено моделей: ${models.length}.\n` + models.map(model => `${model.display_name || model.id} — ${model.id}`).join("\n") + "\n\nЭто подтверждает авторизацию и обнаружение моделей, но не проверяет генерацию или доступ провайдера.";
    toast("Ключ и список моделей проверены");
  } catch (error) {
    output.textContent = `Проверка не пройдена: ${error.message}`;
    toast(error.message);
  } finally {
    desktopDiscoveryButton.disabled = false;
  }
});

const diagnosticsRefreshButton = $("#refresh-diagnostics");
if (diagnosticsRefreshButton) diagnosticsRefreshButton.addEventListener("click", () => loadDiagnostics().then(() => toast("Диагностика обновлена")));

async function refreshAll() {
  try {
    await loadStatus();
    await loadKeys();
    await loadUsage();
    await loadDiagnostics();
  } catch (error) {
    if (/ADMIN_AUTH_REQUIRED|пароль владельца/i.test(error.message)) {
      const entered = prompt("Введи пароль владельца Model API:");
      if (entered) {
        sessionStorage.setItem("modelApiAdminToken", entered.trim());
        try {
          await loadStatus();
          await loadKeys();
          await loadUsage();
          await loadDiagnostics();
          return;
        } catch (authError) {
          sessionStorage.removeItem("modelApiAdminToken");
          toast(authError.message);
        }
      }
      $("#server-status").textContent = "Требуется вход владельца";
      return;
    }
    $("#server-status").textContent = "Ошибка соединения";
    toast(error.message);
  }
}
refreshAll();
