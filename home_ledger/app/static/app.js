/* Home Ledger: the owner's manual of your house, kept in Home Assistant. */
(() => {
  "use strict";

  // --- constants -----------------------------------------------------------------

  const TABS = ["overview", "items", "tasks", "documents", "projects", "contacts"];
  const KINDS = ["areas", "items", "tasks", "log", "contacts", "plans", "projects", "checklist", "documents"];
  const TITLES = { areas: "room", items: "item", tasks: "task", log: "work done", contacts: "contact", plans: "service plan", projects: "project", checklist: "checklist step", documents: "document" };
  const CATEGORIES = ["Appliance", "Heating & cooling", "Plumbing", "Electrical", "Roof & exterior", "Structure & interior",
    "Garden & outdoor", "Safety", "Electronics", "Furniture", "Vehicle", "Other"];
  const TRADES = ["Plumber", "Heating", "Electrician", "Roofer", "Handyman", "Gardener", "Chimney sweep", "Painter",
    "Carpenter", "Locksmith", "Appliance repair", "Cleaning", "Pest control", "Other"];
  const KIND_LABEL = { photo: "Photo", manual: "Manual", warranty: "Warranty", receipt: "Receipt", invoice: "Invoice",
    inspection: "Inspection report", plan: "Plan or drawing", insurance: "Insurance", permit: "Permit",
    quote: "Quote", contract: "Contract", other: "Other" };
  const STATUS_LABEL = { planned: "Planned", in_progress: "In progress", done: "Done" };
  const STEP_LABEL = { open: "To do", done: "Done", not_needed: "Not required" };
  const UNITS = { days: "days", weeks: "weeks", months: "months", years: "years" };
  const UNIT1 = { days: "day", weeks: "week", months: "month", years: "year" };

  // Usual maintenance, offered when an item is added. [title, every, unit]
  const SUGGEST_KEYWORDS = [
    [/dish ?washer|spülmaschine|geschirrspüler/i, [["Clean the filter", 1, "months"], ["Run a cleaning cycle", 3, "months"]]],
    [/fridge|refrigerator|freezer|kühlschrank|gefrier/i, [["Clean the condenser coils", 1, "years"], ["Clean the door seals", 6, "months"]]],
    [/washing machine|washer|waschmaschine/i, [["Clean the pump filter", 3, "months"], ["Run a hot cleaning cycle", 1, "months"]]],
    [/dryer|trockner/i, [["Clean the condenser and lint filter", 3, "months"]]],
    [/boiler|furnace|heat ?pump|heizung|therme|wärmepumpe/i, [["Annual service", 1, "years"]]],
    [/water heater|hot water|boiler|warmwasser/i, [["Flush the tank", 1, "years"], ["Check the anode rod", 2, "years"]]],
    [/air ?con|a\/c|\bac\b|klima/i, [["Clean or replace the filters", 3, "months"], ["Annual service", 1, "years"]]],
    [/smoke|carbon monoxide|\bco\b|rauchmelder/i, [["Test the alarms", 6, "months"]]],
    [/extinguisher|feuerlöscher/i, [["Have the extinguisher checked", 2, "years"]]],
    [/mower|mäher/i, [["Sharpen or replace the blades", 6, "months"], ["Winter service", 1, "years"]]],
    [/softener|enthärter/i, [["Refill the salt", 2, "months"], ["Annual service", 1, "years"]]],
    [/chimney|fireplace|stove|kamin|ofen/i, [["Chimney sweep", 1, "years"]]],
    [/gutter|dachrinne/i, [["Clean the gutters", 6, "months"]]],
    [/septic|klärgrube/i, [["Have the tank pumped", 3, "years"]]],
    [/ventilation|mvhr|lüftung/i, [["Replace the filters", 6, "months"]]],
    [/pool/i, [["Check water chemistry", 1, "weeks"], ["Clean the filter", 1, "months"]]],
    [/car|auto|vehicle|fahrzeug/i, [["Service", 1, "years"], ["Change tyres", 6, "months"]]],
  ];
  const SUGGEST_CATEGORY = {
    "Heating & cooling": [["Annual service", 1, "years"], ["Bleed the radiators", 1, "years"]],
    "Roof & exterior": [["Clean the gutters", 6, "months"], ["Inspect the roof", 1, "years"]],
    "Plumbing": [["Check for leaks", 1, "years"]],
    "Electrical": [["Test the RCD / GFCI switches", 6, "months"]],
    "Safety": [["Test", 6, "months"]],
    "Garden & outdoor": [["Winterize outdoor taps", 1, "years"]],
  };

  // --- small helpers -----------------------------------------------------------------

  const $ = (sel, el = document) => el.querySelector(sel);
  const esc = (v) => String(v ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const local = {
    get(k, d) { try { const v = localStorage.getItem("hl." + k); return v === null ? d : JSON.parse(v); } catch { return d; } },
    set(k, v) { try { localStorage.setItem("hl." + k, JSON.stringify(v)); } catch { /* private mode */ } },
  };
  const plural = (n, w) => `${n} ${w}${n === 1 ? "" : "s"}`;
  const sum = (xs) => xs.reduce((a, b) => a + (Number(b) || 0), 0);
  // The items a task or history entry is for (several for a shared task such as furnace filters).
  const itemsOf = (r) => (r.item_ids && r.item_ids.length ? r.item_ids : r.item_id ? [r.item_id] : []);
  const itemNames = (r) => itemsOf(r).map((id) => nameOf("items", id)).filter(Boolean).join(", ");
  const byName = (a, b) => String(a.name || a.title || "").localeCompare(String(b.name || b.title || ""), undefined, { sensitivity: "base" });
  const join = (parts) => parts.filter(Boolean).join(" · ");

  let D = null; // everything from the server
  const ix = {}; // kind -> Map(id -> record)
  const S = { q: "", area: local.get("area", "all"), docKind: "all", taskView: "upcoming", taskGroup: local.get("taskGroup", "category"),
    openGroups: new Set(local.get("openGroups", [])) };

  async function api(method, path, body) {
    const opt = { method, headers: {} };
    if (body instanceof FormData) opt.body = body;
    else if (body !== undefined) { opt.body = JSON.stringify(body); opt.headers["Content-Type"] = "application/json"; }
    const r = await fetch(path, opt);
    let data = null;
    try { data = await r.json(); } catch { /* not JSON */ }
    if (!r.ok) throw new Error((data && data.error) || `The server answered ${r.status} ${r.statusText}`);
    return data;
  }

  // Dates are plain YYYY-MM-DD days; "today" comes from the server (Home Assistant's time zone).
  const DAY = 86400000;
  const utc = (iso) => { const [y, m, d] = iso.split("-").map(Number); return Date.UTC(y, m - 1, d); };
  const isoOf = (ms) => new Date(ms).toISOString().slice(0, 10);
  const days = (iso) => Math.round((utc(iso) - utc(D.today)) / DAY);
  const fmtD = (iso) => (iso ? new Date(utc(iso)).toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric", timeZone: "UTC" }) : "");
  function rel(iso) {
    const n = days(iso), a = Math.abs(n);
    if (n === 0) return "today";
    if (n === 1) return "tomorrow";
    if (n === -1) return "yesterday";
    const span = a < 60 ? plural(a, "day") : a < 730 ? plural(Math.round(a / 30.44), "month") : plural(Math.round(a / 365.25), "year");
    return n > 0 ? `in ${span}` : `${span} ago`;
  }
  function addInterval(iso, every, unit) {
    const d = new Date(utc(iso));
    if (unit === "days") d.setUTCDate(d.getUTCDate() + every);
    else if (unit === "weeks") d.setUTCDate(d.getUTCDate() + 7 * every);
    else {
      const day = d.getUTCDate();
      d.setUTCDate(1);
      d.setUTCMonth(d.getUTCMonth() + every * (unit === "years" ? 12 : 1));
      const last = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
      d.setUTCDate(Math.min(day, last));
    }
    return isoOf(d.getTime());
  }
  const every = (t) => (!t.every ? "once" : t.every === 1 ? `every ${UNIT1[t.unit] || "month"}` : `every ${t.every} ${t.unit || "months"}`);
  function money(n) {
    if (n === null || n === undefined || n === "") return "";
    try { return new Intl.NumberFormat(undefined, { style: "currency", currency: D.currency || "EUR" }).format(n); }
    catch { return `${Number(n).toFixed(2)} ${D.currency || ""}`; }
  }
  const size = (b) => (!b ? "" : b < 1024 * 1024 ? `${Math.max(1, Math.round(b / 1024))} KB` : `${(b / 1048576).toFixed(1)} MB`);
  const nameOf = (kind, id) => { const r = id !== null && id !== undefined && ix[kind] && ix[kind].get(id); return r ? (kind === "contacts" ? contactLabel(r) : r.name || r.title || "") : ""; };
  // A contact by its company when it has one ("Jensen Heating"), else by the person's name.
  const contactLabel = (c) => c.company || c.name || "";
  const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
  const seasonText = (p) => (p.season_from && p.season_to ? `${MONTHS[p.season_from - 1].slice(0, 3)} to ${MONTHS[p.season_to - 1].slice(0, 3)}` : "all year");
  // The active plan that does a task by itself, if any.
  const planOf = (t) => { const p = t.plan_id && ix.plans.get(t.plan_id); return p && p.active ? p : null; };
  const planLabel = (p) => join([p.name, nameOf("contacts", p.contact_id), seasonText(p)]);
  const fileUrl = (d, thumb) => `api/files/${d.id}${thumb ? "?thumb=1" : ""}`;
  const isImg = (d) => (d.mime || "").startsWith("image/");

  function taskState(t) {
    if (!t.active) return "";
    const n = days(t.next_due);
    return n < 0 ? "bad" : n <= D.due_soon_days ? "warn" : "ok";
  }
  function dueText(t) {
    if (!t.active) return t.last_done ? `done ${fmtD(t.last_done)}` : "paused";
    const n = days(t.next_due);
    return n < 0 ? `${plural(-n, "day")} overdue` : n === 0 ? "due today" : `due ${rel(t.next_due)}`;
  }
  function warranty(i) {
    if (!i.warranty_until) return null;
    const n = days(i.warranty_until);
    if (n < 0) return { cls: "", text: "Warranty ended" };
    if (n <= D.warranty_days) return { cls: "warn", text: `Warranty ends ${rel(i.warranty_until)}` };
    return { cls: "ok", text: "Under warranty" };
  }

  let toastTimer = null;
  function toast(text) {
    const el = $("#toast");
    el.textContent = text;
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => { el.hidden = true; }, 2800);
  }

  // --- data -------------------------------------------------------------------------

  async function reload() {
    D = await api("GET", "api/all");
    for (const k of KINDS) ix[k] = new Map(D[k].map((r) => [r.id, r]));
    const banner = $("#banner");
    if (D.demo) { banner.textContent = "Demo: made-up data, nothing here is connected to Home Assistant."; banner.hidden = false; }
    else if (D.ha && D.ha.error) { banner.textContent = `Can't reach Home Assistant, so its sensors and notifications aren't updated: ${D.ha.error}`; banner.hidden = false; }
    else banner.hidden = true;
    render();
  }

  // --- routing ----------------------------------------------------------------------

  function route() {
    const [tab, id] = location.hash.slice(1).split("/");
    return { tab: TABS.includes(tab) ? tab : "overview", id: id ? Number(id) : null };
  }
  const go = (hash) => {
    if (location.hash === "#" + hash) render();
    else location.hash = hash;
  };

  function render() {
    if (!D) return;
    const r = route();
    const searching = Boolean(S.q.trim());
    for (const b of document.querySelectorAll("#tabs button")) {
      b.setAttribute("aria-selected", String(!searching && b.dataset.tab === r.tab));
      if (b.dataset.tab === "tasks") {
        const n = D.tasks.filter((t) => t.active && days(t.next_due) < 0).length;
        b.innerHTML = `Maintenance${n ? `<span class="count" title="${plural(n, "task")} overdue">${n}</span>` : ""}`;
      }
    }
    let html;
    if (searching) html = viewSearch(S.q.trim().toLowerCase());
    else if (r.id !== null) html = DETAIL[r.tab] ? DETAIL[r.tab](r.id) : null;
    else html = VIEWS[r.tab]();
    $("#view").innerHTML = html ?? `<p class="empty">This entry doesn't exist (anymore). <a href="#${r.tab}">Back</a></p>`;
  }

  // --- pieces -----------------------------------------------------------------------

  const empty = (text) => `<p class="empty">${esc(text)}</p>`;
  const chips = (key, current, list) => `<div class="chips">${list.map(([v, label]) =>
    `<button type="button" class="chip" data-act="chip" data-key="${key}" data-v="${esc(v)}" aria-pressed="${String(v) === String(current)}">${esc(label)}</button>`).join("")}</div>`;
  const btn = (label, act, data = {}, cls = "") => `<button type="button" class="btn ${cls}" data-act="${act}"${Object.entries(data)
    .map(([k, v]) => ` data-${k}="${esc(v)}"`).join("")}>${esc(label)}</button>`;

  // What a task has cost so far, from its history.
  function taskCosts(t) {
    const paid = D.log.filter((l) => l.task_id === t.id && l.cost !== null && l.cost !== undefined)
      .sort((a, b) => b.done_on.localeCompare(a.done_on));
    const times = D.log.filter((l) => l.task_id === t.id).length;
    const total = sum(paid.map((l) => l.cost));
    return { times, paid: paid.length, total, last: paid[0] || null, avg: paid.length ? total / paid.length : 0 };
  }

  // withCompany: on the overview; a contact's own page leaves it out.
  function planRow(p, withCompany) {
    const tasks = D.tasks.filter((t) => t.plan_id === p.id && t.active);
    // What it cost this year: the work logged for its tasks (done automatically or by hand).
    const ids = new Set(D.tasks.filter((t) => t.plan_id === p.id).map((t) => t.id));
    const cost = sum(D.log.filter((l) => ids.has(l.task_id) && l.done_on.startsWith(D.today.slice(0, 4))).map((l) => l.cost));
    return `<li class="row"><span class="dot ${p.active ? "ok" : ""}"></span><div class="main" data-act="edit" data-kind="plans" data-id="${p.id}">
      <div class="title">${esc(p.name)}</div><div class="meta">${esc(join([withCompany && nameOf("contacts", p.contact_id), seasonText(p), p.active ? plural(tasks.length, "task") : "ended", cost ? `${money(cost)} this year` : "", p.notes]))}</div>
      ${tasks.length ? `<div class="meta">${esc(tasks.map((t) => t.title).join(", "))}</div>` : ""}</div></li>`;
  }

  // A task or history entry belongs to the category of its items (Heating & cooling for furnaces and air
  // handlers); tasks without an item are "General".
  function categoryOf(r) {
    const items = itemsOf(r).map((id) => ix.items.get(id)).filter(Boolean);
    if (!items.length) return "General";
    return (items.find((i) => i.category) || {}).category || "Other items";
  }
  function byCategory(rows) {
    const m = new Map();
    for (const r of rows) { const c = categoryOf(r); if (!m.has(c)) m.set(c, []); m.get(c).push(r); }
    const last = (c) => (c === "General" ? 2 : c === "Other items" ? 1 : 0);
    return [...m].sort(([a], [b]) => last(a) - last(b) || a.localeCompare(b));
  }
  // A fold that stays open or closed across visits.
  function group(key, title, meta, badges, inner) {
    return `<details class="fold" data-fold="${esc(key)}"${S.openGroups.has(key) ? " open" : ""}><summary>
      <span class="fold-title">${esc(title)}</span><span class="muted small">${esc(join(meta))}</span>
      <span class="fold-badges">${badges}</span></summary>${inner}</details>`;
  }
  document.addEventListener("toggle", (e) => {
    const d = e.target;
    if (!(d instanceof HTMLDetailsElement) || !d.dataset.fold) return;
    if (d.open) S.openGroups.add(d.dataset.fold); else S.openGroups.delete(d.dataset.fold);
    local.set("openGroups", [...S.openGroups].slice(-200));
  }, true);

  function taskRow(t, showItem = true) {
    const st = taskState(t);
    const last = taskCosts(t).last;
    const where = join([showItem && itemNames(t), nameOf("areas", t.area_id), every(t), nameOf("contacts", t.contact_id),
      t.cost !== null && t.cost !== undefined ? `about ${money(t.cost)}` : last && `last ${money(last.cost)}`]);
    const plan = t.active && planOf(t);
    const auto = plan ? `<span class="badge accent" title="${esc(`Done automatically: ${planLabel(plan)}`)}">Automatic</span>` : "";
    return `<li class="row"><span class="dot ${st}"></span>
      <div class="main" data-act="edit" data-kind="tasks" data-id="${t.id}"><div class="title">${esc(t.title)}</div><div class="meta">${esc(where)}</div></div>
      <div class="end">${auto}<span class="badge ${st}" title="${esc(fmtD(t.next_due))}">${esc(dueText(t))}</span>${t.active ? btn("Done", "done", { id: t.id }, "small") : ""}</div></li>`;
  }

  function logRow(l, showItem = true) {
    const meta = join([fmtD(l.done_on), showItem && itemNames(l), l.project_id && `project: ${nameOf("projects", l.project_id)}`, nameOf("contacts", l.contact_id), l.done_by && `logged by ${l.done_by}`]);
    const docs = D.documents.filter((d) => d.log_id === l.id);
    return `<li class="row"><span class="dot ok"></span><div class="main" data-act="edit" data-kind="log" data-id="${l.id}">
      <div class="title">${esc(l.title)}</div><div class="meta">${esc(meta)}</div>${l.notes ? `<div class="meta">${esc(l.notes)}</div>` : ""}
      ${docs.length ? `<div class="badges">${docs.map((d) => `<a class="badge accent" href="${fileUrl(d)}" target="_blank" rel="noopener" title="Open ${esc(d.original_name || d.title)}">${CLIP_SVG} ${esc(d.title)}</a>`).join("")}</div>` : ""}</div>
      <div class="end">${l.cost !== null && l.cost !== undefined ? `<span class="badge">${esc(money(l.cost))}</span>` : ""}</div></li>`;
  }

  function docIcon(d) {
    if (d.has_thumb) return `<span class="thumb" style="width:40px;height:40px;background-image:url('${fileUrl(d, true)}')"></span>`;
    const ext = (d.original_name || "").split(".").pop().slice(0, 4).toUpperCase() || "FILE";
    return `<span class="thumb small" style="width:40px;height:40px;font-weight:600;font-size:11px">${esc(ext)}</span>`;
  }

  function docRow(d) {
    const meta = join([KIND_LABEL[d.kind], itemNames(d), nameOf("projects", d.project_id), nameOf("checklist", d.checklist_id),
      fmtD(d.doc_date), size(d.size)]);
    return `<li class="row">${docIcon(d)}<div class="main" data-act="edit" data-kind="documents" data-id="${d.id}">
      <div class="title">${esc(d.title)}</div><div class="meta">${esc(meta)}</div></div>
      <div class="end"><a class="btn small" href="${fileUrl(d)}" target="_blank" rel="noopener">Open</a></div></li>`;
  }

  function progress(projectId) {
    const steps = D.checklist.filter((s) => s.project_id === projectId);
    const done = steps.filter((s) => s.status === "done").length;
    const nn = steps.filter((s) => s.status === "not_needed").length;
    // Steps marked "Not required" don't count: total is the steps that still matter.
    const total = steps.length - nn;
    return { all: steps.length, total, done, nn, open: total - done };
  }

  // When a finished project counts as spent: the day it finished, else the day it started.
  const projectDate = (p) => p.finished_on || p.started_on || "";

  const hasCost = (c) => c !== null && c !== undefined && c !== "";

  // A project's cost field is its budget; its actual cost is the work done linked to it. A finished
  // project with no costs logged counts its budget as what it cost (as before work could be linked).
  function projectCost(p) {
    const work = D.log.filter((l) => l.project_id === p.id);
    const logged = work.some((l) => hasCost(l.cost));
    const fromBudget = !logged && p.status === "done" && hasCost(p.cost);
    return { work, logged, fromBudget, budget: hasCost(p.cost) ? Number(p.cost) : null,
      actual: fromBudget ? Number(p.cost) : sum(work.map((l) => l.cost)) };
  }

  // What the "spent" total is made of: work with a cost in that year (also work on projects), and
  // finished projects without logged costs, at their budget.
  function spending(year) {
    const has = (c) => hasCost(c) && Number(c) !== 0;
    return [
      ...D.log.filter((l) => l.done_on.startsWith(year) && has(l.cost)).map((l) => ({ date: l.done_on, title: l.title, cost: Number(l.cost), log: l })),
      ...D.projects.filter((p) => projectDate(p).startsWith(year) && projectCost(p).fromBudget && has(p.cost))
        .map((p) => ({ date: projectDate(p), title: p.title, cost: Number(p.cost), project: p })),
    ].sort((a, b) => b.date.localeCompare(a.date));
  }

  function doneProjectRow(p) {
    return `<li class="row"><span class="dot ok"></span><div class="main" data-go="projects/${p.id}"><div class="title">${esc(p.title)}</div>
      <div class="meta">${esc(join(["Project finished", fmtD(projectDate(p)), nameOf("contacts", p.contact_id)]))}</div></div>
      <div class="end">${costBadge(p)}</div></li>`;
  }

  // "€1,200 of €3,500" once work is logged, else the budget.
  function costBadge(p) {
    const c = projectCost(p);
    if (c.logged) {
      const over = c.budget !== null && c.actual > c.budget;
      return `<span class="badge ${over ? "bad" : ""}" title="Actual cost${c.budget !== null ? " of the budget" : ""}">${esc(money(c.actual))}${c.budget !== null ? ` of ${esc(money(c.budget))}` : ""}</span>`;
    }
    return c.budget !== null ? `<span class="badge" title="${c.fromBudget ? "Budget, counted as the cost: no costs logged" : "Budget"}">${c.fromBudget ? "" : "budget "}${esc(money(c.budget))}</span>` : "";
  }

  function openSpent(year) {
    const rows = spending(year);
    const work = rows.filter((x) => x.log), projects = rows.filter((x) => x.project);
    const total = (xs) => money(sum(xs.map((x) => x.cost)));
    openDialog({ title: `Spent in ${year}: ${total(rows)}`,
      body: (work.length ? `<h3 class="section-title">Work done · ${esc(total(work))}</h3>${list(work.map((x) => logRow(x.log)))}` : "")
        + (projects.length ? `<h3 class="section-title">Finished projects without logged costs · ${esc(total(projects))}</h3>${list(projects.map((x) => doneProjectRow(x.project)))}
          <p class="hint">These count their budget. Link work done to a project to count what it really cost instead.</p>` : ""),
      buttons: ["spacer", { label: "Close" }] });
  }

  function projectRow(p) {
    const dates = p.started_on ? fmtD(p.started_on) + (p.finished_on ? ` – ${fmtD(p.finished_on)}` : "") : "";
    const cls = { planned: "", in_progress: "warn", done: "ok" }[p.status] || "";
    const pr = progress(p.id);
    return `<li class="row"><span class="dot ${cls}"></span><div class="main" data-go="projects/${p.id}"><div class="title">${esc(p.title)}</div>
      <div class="meta">${esc(join([STATUS_LABEL[p.status], nameOf("areas", p.area_id), nameOf("items", p.item_id), nameOf("contacts", p.contact_id), dates]))}</div></div>
      <div class="end">${pr.all ? `<span class="badge ${pr.open ? "" : "ok"}" title="Checklist: ${pr.done} done, ${pr.open} to go${pr.nn ? `, ${pr.nn} not required` : ""}">${pr.done}/${pr.total}</span>` : ""}${costBadge(p)}</div></li>`;
  }

  // The kind of document a step usually produces, picked when attaching a file to it.
  function stepDocKind(title) {
    const rules = [[/permit|approv|genehmig/i, "permit"], [/quote|angebot/i, "quote"], [/contract|vertrag/i, "contract"],
      [/invoice|paid|rechnung/i, "invoice"], [/inspect|abnahme/i, "inspection"], [/warrant|manual|garantie/i, "warranty"],
      [/insurance|versicherung/i, "insurance"], [/plan|drawing|scope/i, "plan"]];
    const hit = rules.find(([re]) => re.test(title));
    return hit ? hit[1] : "";
  }

  const CHECK_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M5 12.5l4.5 4.5L19 7.5" fill="none" stroke="currentColor" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const DASH_SVG = '<svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><path d="M6 12h12" stroke="currentColor" stroke-width="3" stroke-linecap="round"/></svg>';
  const CLIP_SVG = '<svg viewBox="0 0 24 24" width="12" height="12" aria-hidden="true"><path d="M21 11.5l-8.5 8.5a5 5 0 0 1-7-7L14 4.5a3.3 3.3 0 0 1 4.7 4.7L10.2 17.7a1.7 1.7 0 0 1-2.4-2.4L15.5 7.6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';

  function stepRow(s) {
    const docs = D.documents.filter((d) => d.checklist_id === s.id);
    const done = s.status === "done", nn = s.status === "not_needed";
    const box = `<button type="button" class="step-box" data-act="step" data-id="${s.id}" data-v="${done ? "open" : "done"}"
      aria-label="${esc(s.title)}: ${done ? "done, select to mark as to do" : nn ? "not required, select to mark as done" : "select to mark as done"}">${done ? CHECK_SVG : nn ? DASH_SVG : ""}</button>`;
    const meta = join([done && s.done_on && `done ${fmtD(s.done_on)}`, nn && "not required", s.notes]);
    return `<li class="row step ${s.status}">${box}
      <div class="main" data-act="edit" data-kind="checklist" data-id="${s.id}"><div class="title">${esc(s.title)}</div>${meta ? `<div class="meta">${esc(meta)}</div>` : ""}
      ${docs.length ? `<div class="badges">${docs.map((d) => `<a class="badge accent" href="${fileUrl(d)}" target="_blank" rel="noopener" title="Open ${esc(d.original_name || d.title)}">${CLIP_SVG} ${esc(d.title)}</a>`).join("")}</div>` : ""}</div>
      <div class="end">${btn(nn ? "Required" : "Not required", "step", { id: s.id, v: nn ? "open" : "not_needed" }, "small ghost")}${btn("Attach", "new", { kind: "documents", project: s.project_id, step: s.id, dockind: stepDocKind(s.title) }, "small")}</div></li>`;
  }

  function contactCard(c) {
    return `<div class="card link" data-go="contacts/${c.id}"><div class="title" style="font-weight:600">${esc(c.name)}</div>
      <div class="muted small">${esc(join([c.company, c.trade]))}</div>
      <div class="muted small">${esc(join([c.phone, c.email]))}</div></div>`;
  }

  // The picture shown for an item: the one picked as its photo, else its first photo, else any picture of it.
  function itemPhoto(i) {
    const chosen = i.photo_id && ix.documents.get(i.photo_id);
    if (chosen && chosen.has_thumb) return chosen;
    const pics = D.documents.filter((d) => itemsOf(d).includes(i.id) && d.has_thumb);
    return pics.find((d) => d.kind === "photo") || pics[0] || null;
  }

  function itemThumb(i) {
    const photo = itemPhoto(i);
    if (photo) return `<div class="thumb" style="background-image:url('${fileUrl(photo, true)}')"></div>`;
    return `<div class="thumb"><span style="font-size:22px;font-weight:600">${esc((i.name || "?").trim().charAt(0).toUpperCase())}</span></div>`;
  }

  function itemCard(i) {
    const w = warranty(i);
    const overdue = D.tasks.filter((t) => itemsOf(t).includes(i.id) && t.active && days(t.next_due) < 0).length;
    return `<div class="card link item-card" data-go="items/${i.id}">${itemThumb(i)}<div class="body">
      <div class="name">${esc(i.name)}</div>
      <div class="sub">${esc(join([i.make, i.model]) || i.category || "")}</div>
      <div class="sub">${esc(join([nameOf("areas", i.area_id), (i.make || i.model) && i.category]))}</div>
      <div class="badges">${overdue ? `<span class="badge bad">${plural(overdue, "task")} overdue</span>` : ""}${w ? `<span class="badge ${w.cls}">${esc(w.text)}</span>` : ""}</div>
      </div></div>`;
  }

  const list = (rows) => `<ul class="rows">${rows.join("")}</ul>`;
  const card = (title, body, actions = "", n = null, cls = "") =>
    `<section class="card ${cls}"><h3>${esc(title)}${n !== null ? ` <span class="n">${n}</span>` : ""}${actions ? `<span style="margin-left:auto;display:flex;gap:6px">${actions}</span>` : ""}</h3>${body}</section>`;
  function facts(pairs) {
    const shown = pairs.filter(([, v]) => v !== null && v !== undefined && v !== "");
    return shown.length ? `<dl class="facts">${shown.map(([k, v]) => `<dt>${esc(k)}</dt><dd>${v}</dd>`).join("")}</dl>` : "";
  }
  const link = (kind, id) => (id && ix[kind].get(id) ? `<a href="#${kind}/${id}">${esc(nameOf(kind, id))}</a>` : null);
  const detailHead = (back, title, sub, actions) => `<div class="detail-head">
    <button type="button" class="icon-btn back" data-go="${back}" aria-label="Back"><svg viewBox="0 0 24 24" width="20" height="20" aria-hidden="true"><path d="M15 6l-6 6 6 6" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg></button>
    <div><h2>${esc(title)}</h2>${sub ? `<div class="muted">${sub}</div>` : ""}</div><div class="actions">${actions}</div></div>`;

  // --- views ------------------------------------------------------------------------

  const VIEWS = {
    overview() {
      const open = D.tasks.filter((t) => t.active);
      const overdue = open.filter((t) => days(t.next_due) < 0);
      const soon = open.filter((t) => { const n = days(t.next_due); return n >= 0 && n <= D.due_soon_days; });
      const ending = D.items.filter((i) => i.warranty_until && days(i.warranty_until) >= 0 && days(i.warranty_until) <= D.warranty_days)
        .sort((a, b) => a.warranty_until.localeCompare(b.warranty_until));
      const year = D.today.slice(0, 4);
      const spent = sum(spending(year).map((x) => x.cost));
      const running = D.projects.filter((p) => p.status === "in_progress");
      // Work done only: a project shows through the work linked to it.
      const recent = D.log.slice(0, 6);
      const plans = D.plans.filter((p) => p.active).sort(byName);

      if (!D.items.length && !D.tasks.length && !D.documents.length) {
        return `<section class="card" style="max-width:640px"><h3>Welcome to Home Ledger</h3>
          <p>Keep everything about your home in one place: the appliances and systems in it, when they need maintenance,
          their manuals, warranties and receipts, the people who work on them, and what you've done to the house.
          Everything stays on your Home Assistant server.</p>
          <p class="muted">Start with the things that need looking after, such as the heating, the water heater or the smoke
          detectors. Home Ledger suggests their usual maintenance.</p>
          <div class="toolbar">${btn("Add an item", "new", { kind: "items" }, "primary")}${btn("Add a task", "new", { kind: "tasks" })}${btn("Upload a document", "new", { kind: "documents" })}</div></section>`;
      }

      const stat = (v, l, cls, goTo) => `<div class="card stat ${cls}" data-go="${goTo}"><div class="v">${esc(v)}</div><div class="l">${esc(l)}</div></div>`;
      const attention = [...overdue, ...soon];
      return `<div class="stats">
        ${stat(overdue.length, "overdue tasks", overdue.length ? "bad" : "", "tasks")}
        ${stat(soon.length, `due in the next ${D.due_soon_days} days`, soon.length ? "warn" : "", "tasks")}
        ${stat(ending.length, "warranties ending soon", ending.length ? "warn" : "", "items")}
        ${stat(D.items.length, plural(D.items.length, "item").replace(/^\d+ /, "") + " in the inventory", "", "items")}
        ${spent ? `<div class="card stat" data-act="spent" title="See what this adds up"><div class="v">${esc(money(spent))}</div><div class="l">spent in ${esc(year)}</div></div>` : ""}
        </div>
        <div class="cols">
        ${card("Needs attention", attention.length ? list(attention.map((t) => taskRow(t))) : empty("Nothing due right now."), btn("Add task", "new", { kind: "tasks" }, "small"), attention.length || null)}
        ${ending.length ? card("Warranties ending", list(ending.map((i) => `<li class="row"><span class="dot warn"></span><div class="main" data-go="items/${i.id}"><div class="title">${esc(i.name)}</div><div class="meta">${esc(join([i.make, i.model]))}</div></div><div class="end"><span class="badge warn">${esc(fmtD(i.warranty_until))}</span></div></li>`))) : ""}
        ${card("Recently done", recent.length ? list(recent.map((l) => logRow(l))) : empty("Nothing logged yet. Select Done on a task, or log work that was done."),
          (spent ? btn(`${money(spent)} in ${year}`, "spent", {}, "small ghost") : "") + btn("Log work", "new", { kind: "log" }, "small"))}
        ${card("Subscriptions and services", plans.length ? list(plans.map((p) => planRow(p, true))) : empty("Lawn care, a boiler service contract, pest control: a company that looks after something for you. Tasks on a plan are logged as done by themselves."),
          btn("Add", "new", { kind: "plans" }, "small"), plans.length || null)}
        ${running.length ? card("Projects in progress", list(running.map(projectRow))) : ""}
        </div>`;
    },

    items() {
      const counts = new Map();
      for (const i of D.items) counts.set(String(i.area_id ?? "none"), (counts.get(String(i.area_id ?? "none")) || 0) + 1);
      const areaList = [["all", `All ${D.items.length}`],
        ...[...D.areas].sort(byName).filter((a) => counts.get(String(a.id))).map((a) => [String(a.id), `${a.name} ${counts.get(String(a.id))}`])];
      if (counts.get("none")) areaList.push(["none", `No room ${counts.get("none")}`]);
      if (!areaList.some(([v]) => v === String(S.area))) S.area = "all";
      const shown = D.items.filter((i) => S.area === "all" || String(i.area_id ?? "none") === String(S.area)).sort(byName);
      return `<div class="toolbar"><h2>Inventory</h2>${btn("Add item", "new", { kind: "items", area: S.area }, "primary")}</div>
        ${D.items.length ? chips("area", S.area, areaList) : ""}
        ${shown.length ? `<div class="grid">${shown.map(itemCard).join("")}</div>`
          : empty("No items yet. Add the appliances, systems and other things in your home that you want to keep track of.")}`;
    },

    tasks() {
      const open = D.tasks.filter((t) => t.active);
      const views = [["upcoming", `Upcoming ${open.length}`], ["history", `History ${D.log.length}`],
        ["inactive", `Paused and finished ${D.tasks.length - open.length}`]];
      let body;
      if (S.taskView === "history") {
        const years = new Map();
        for (const l of D.log) { const y = l.done_on.slice(0, 4); if (!years.has(y)) years.set(y, []); years.get(y).push(l); }
        body = D.log.length ? [...years].map(([y, ls]) => {
          const total = sum(ls.map((l) => l.cost));
          const rows = S.taskGroup === "category" ? byCategory(ls).map(([cat, xs]) => group(`history:${y}:${cat}`, cat,
            [`${xs.length} ${xs.length === 1 ? "entry" : "entries"}`, sum(xs.map((l) => l.cost)) ? money(sum(xs.map((l) => l.cost))) : ""], "", list(xs.map((l) => logRow(l))))).join("")
            : list(ls.map((l) => logRow(l)));
          return `<h3 class="section-title">${esc(y)}${total ? ` · ${esc(money(total))}` : ""}</h3>${rows}`;
        }).join("") : empty("Nothing logged yet.");
      } else if (S.taskView === "inactive") {
        const rest = D.tasks.filter((t) => !t.active);
        body = rest.length ? list(rest.map((t) => taskRow(t))) : empty("Finished one-time tasks and paused tasks show up here.");
      } else {
        const groups = [
          ["Overdue", open.filter((t) => days(t.next_due) < 0)],
          [`Due in the next ${D.due_soon_days} days`, open.filter((t) => { const n = days(t.next_due); return n >= 0 && n <= D.due_soon_days; })],
          ["Later", open.filter((t) => days(t.next_due) > D.due_soon_days)],
        ].filter(([, ts]) => ts.length);
        if (!open.length) body = empty("No maintenance planned yet. Add a task, or open an item and select Suggest.");
        else if (S.taskGroup === "category") {
          // One fold per category; the most pressing first. Its header says what needs attention.
          const cats = byCategory(open).map(([cat, ts]) => [cat, ts, Math.min(...ts.map((t) => days(t.next_due)))]).sort((a, b) => a[2] - b[2]);
          body = cats.map(([cat, ts, first]) => {
            const late = ts.filter((t) => days(t.next_due) < 0).length;
            const soon = ts.filter((t) => { const n = days(t.next_due); return n >= 0 && n <= D.due_soon_days; }).length;
            const badges = (late ? `<span class="badge bad">${late} overdue</span>` : "") + (soon ? `<span class="badge warn">${soon} due soon</span>` : "");
            const next = ts.find((t) => days(t.next_due) === first);
            return group(`upcoming:${cat}`, cat, [plural(ts.length, "task"), !late && `next ${dueText(next).replace(/^due /, "")}`], badges, list(ts.map((t) => taskRow(t))));
          }).join("");
        } else {
          body = groups.map(([title, ts]) => `<h3 class="section-title">${esc(title)}</h3>${list(ts.map((t) => taskRow(t)))}`).join("");
        }
      }
      return `<div class="toolbar"><h2>Maintenance</h2>${btn("Log work", "new", { kind: "log" })}${btn("Add task", "new", { kind: "tasks" }, "primary")}</div>
        <div class="toolbar">${chips("taskView", S.taskView, views)}${S.taskView !== "inactive" ? chips("taskGroup", S.taskGroup, [["category", "By category"], ["date", S.taskView === "history" ? "By date" : "By due date"]]) : ""}</div>
        <section class="card">${body}</section>`;
    },

    documents() {
      const counts = {};
      for (const d of D.documents) counts[d.kind] = (counts[d.kind] || 0) + 1;
      const kinds = [["all", `All ${D.documents.length}`], ...Object.keys(KIND_LABEL).filter((k) => counts[k]).map((k) => [k, `${KIND_LABEL[k]} ${counts[k]}`])];
      if (!kinds.some(([v]) => v === S.docKind)) S.docKind = "all";
      const shown = D.documents.filter((d) => S.docKind === "all" || d.kind === S.docKind)
        .sort((a, b) => (b.doc_date || "").localeCompare(a.doc_date || "") || b.id - a.id);
      return `<div class="toolbar"><h2>Documents</h2>${btn("Upload", "new", { kind: "documents" }, "primary")}</div>
        ${D.documents.length ? chips("docKind", S.docKind, kinds) : ""}
        <section class="card">${shown.length ? list(shown.map(docRow)) : empty(`Upload manuals, warranties, receipts, inspection reports, plans and photos (up to ${D.max_upload_mb} MB each).`)}</section>`;
    },

    projects() {
      const groups = ["in_progress", "planned", "done"].map((s) => [s, D.projects.filter((p) => p.status === s)
        .sort((a, b) => (b.finished_on || b.started_on || "").localeCompare(a.finished_on || a.started_on || "") || b.id - a.id)]).filter(([, ps]) => ps.length);
      return `<div class="toolbar"><h2>Projects</h2>${btn("Add project", "new", { kind: "projects" }, "primary")}</div>
        <section class="card">${groups.length ? groups.map(([s, ps]) => {
          const total = sum(ps.map((p) => projectCost(p).actual));
          return `<h3 class="section-title">${esc(STATUS_LABEL[s])}${total ? ` · ${esc(money(total))} spent` : ""}</h3>${list(ps.map(projectRow))}`;
        }).join("") : empty("Renovations, repairs and improvements: what was done, by whom, and what it cost.")}</section>`;
    },

    contacts() {
      const shown = [...D.contacts].sort(byName);
      return `<div class="toolbar"><h2>Contacts</h2>${btn("Add contact", "new", { kind: "contacts" }, "primary")}</div>
        ${shown.length ? `<div class="grid">${shown.map(contactCard).join("")}</div>` : empty("The plumber, the electrician, the chimney sweep: everyone who works on your home.")}`;
    },
  };

  // --- detail views --------------------------------------------------------------------

  const DETAIL = {
    items(id) {
      const i = ix.items.get(id);
      if (!i) return null;
      const w = warranty(i);
      const tasks = D.tasks.filter((t) => itemsOf(t).includes(id)).sort((a, b) => b.active - a.active || a.next_due.localeCompare(b.next_due));
      const log = D.log.filter((l) => itemsOf(l).includes(id));
      const docs = D.documents.filter((d) => itemsOf(d).includes(id));
      const photos = docs.filter(isImg);
      const files = docs.filter((d) => !isImg(d));
      const photo = itemPhoto(i);
      const projects = D.projects.filter((p) => p.item_id === id);
      const spent = sum(log.map((l) => l.cost / itemsOf(l).length)) // a shared job is split between its items
        // Projects add their work not already in this item's history, or their budget if none was logged.
        + sum(projects.map((p) => { const c = projectCost(p); return c.fromBudget ? c.actual : sum(c.work.filter((l) => !log.includes(l)).map((l) => l.cost)); }));
      const head = detailHead("items", i.name, esc(join([i.category, nameOf("areas", i.area_id)])),
        btn("Edit", "edit", { kind: "items", id }) + btn("Delete", "del", { kind: "items", id }, "danger"));
      const details = facts([
        ["Make", esc(i.make)], ["Model", esc(i.model)], ["Serial number", esc(i.serial)],
        ["Room", link("areas", i.area_id) && esc(nameOf("areas", i.area_id))],
        ["Purchased", esc(fmtD(i.purchased_on))], ["Installed", i.installed_on && `${esc(fmtD(i.installed_on))} <span class="muted">(${esc(rel(i.installed_on))})</span>`],
        ["Warranty until", w && `${esc(fmtD(i.warranty_until))} <span class="badge ${w.cls}">${esc(w.text)}</span>`],
        ["Price", esc(money(i.price))], ["Bought from", esc(i.vendor)], ["Service contact", link("contacts", i.contact_id)],
        ["Spent on it", spent ? esc(money(spent)) : ""],
      ]);
      return `${head}<div class="cols">
        ${card("Details", (photo ? `<a class="item-photo" href="${fileUrl(photo)}" target="_blank" rel="noopener" title="Open the full picture"><img src="${fileUrl(photo, true)}" alt="${esc(i.name)}"></a>` : "")
          + (photo && photo.source_url ? `<p class="hint" style="margin-top:0">Photo found online${/^https?:\/\//.test(photo.source_url)
            ? ` · <a href="${esc(photo.source_url)}" target="_blank" rel="noopener noreferrer">source</a>` : ""}</p>` : "")
          + (details || empty("No details yet.")) + (i.notes ? `<p class="notes">${esc(i.notes)}</p>` : ""),
          btn(photo ? "Change photo" : "Add photo", "photo", { id }, "small")
          + (D.photo_search && i.make && i.model ? btn("Find online", "findPhoto", { id }, "small") : ""))}
        ${card("Maintenance", tasks.length ? list(tasks.map((t) => taskRow(t, false))) : empty("No maintenance for this item yet."),
          btn("Suggest", "suggest", { id }, "small") + btn("Add", "new", { kind: "tasks", item: id }, "small"), tasks.length || null)}
        ${card("Photos and documents", (photos.length ? `<div class="gallery">${photos.map((d) => `<a href="${fileUrl(d)}" target="_blank" rel="noopener" title="${esc(d.title)}" style="background-image:url('${fileUrl(d, d.has_thumb)}')"></a>`).join("")}</div>` : "")
          + (files.length ? list(files.map(docRow)) : "") + (!docs.length ? empty("Add a photo of the type plate, the manual, the receipt or the warranty.") : ""),
          btn("Upload", "new", { kind: "documents", item: id }, "small"), docs.length || null)}
        ${card("History", log.length ? list(log.map((l) => logRow(l, false))) : empty("Work done on this item shows up here."), btn("Log work", "new", { kind: "log", item: id }, "small"), log.length || null)}
        ${projects.length ? card("Projects", list(projects.map(projectRow))) : ""}
        </div>`;
    },

    projects(id) {
      const p = ix.projects.get(id);
      if (!p) return null;
      const docs = D.documents.filter((d) => d.project_id === id);
      const steps = D.checklist.filter((s) => s.project_id === id);
      const c = projectCost(p);
      const pr = progress(id);
      // Steps marked "Not required" stay out of the way unless asked for.
      const shown = S.showNN ? steps : steps.filter((s) => s.status !== "not_needed");
      const head = detailHead("projects", p.title, esc(STATUS_LABEL[p.status]),
        btn("Edit", "edit", { kind: "projects", id }) + btn("Delete", "del", { kind: "projects", id }, "danger"));
      const checklist = steps.length
        ? `<div class="progress" role="progressbar" aria-valuemin="0" aria-valuemax="${pr.total}" aria-valuenow="${pr.done}">
            <span class="done" style="width:${pr.total ? (100 * pr.done) / pr.total : 0}%"></span></div>
          <p class="muted small" style="margin:6px 0 4px">${esc(join([`${pr.done} of ${pr.total} done`, pr.open ? `${pr.open} to go` : "all done"]))}</p>
          ${shown.length ? list(shown.map(stepRow)) : empty("Every step is marked as not required.")}
          ${pr.nn ? `<div class="toolbar">${btn(S.showNN ? "Hide not required steps" : `Show ${plural(pr.nn, "not required step")}`, "toggleNN", {}, "small ghost")}</div>` : ""}`
        : `${empty("No checklist for this project yet.")}<div class="toolbar">${btn("Add the standard checklist", "addTemplate", { id }, "primary small")}</div>`;
      return `${head}<div class="cols">
        ${card("Checklist", checklist, btn("Add step", "new", { kind: "checklist", project: id }, "small"), steps.length ? `${pr.done}/${pr.total}` : null, "span-all")}
        ${card("Details", (facts([["Status", esc(STATUS_LABEL[p.status])], ["Room", esc(nameOf("areas", p.area_id))], ["Item", link("items", p.item_id)],
          ["Contractor", link("contacts", p.contact_id)], ["Started", esc(fmtD(p.started_on))], ["Finished", esc(fmtD(p.finished_on))],
          ["Budget", c.budget !== null ? esc(money(c.budget)) : ""],
          ["Actual cost", c.logged ? esc(money(c.actual)) : c.fromBudget ? `${esc(money(c.actual))} <span class="muted">(the budget; no costs logged)</span>` : ""],
          [c.budget !== null && c.actual > c.budget ? "Over budget" : "Left", c.logged && c.budget !== null
            ? `<span class="${c.actual > c.budget ? "bad-text" : ""}">${esc(money(Math.abs(c.budget - c.actual)))}</span>` : ""]]) || "")
          + (p.notes ? `<p class="notes">${esc(p.notes)}</p>` : ""))}
        ${card("Work done", c.work.length ? list(c.work.map((l) => logRow(l))) : empty("Log the work and invoices for this project here; their costs add up to its actual cost."),
          btn("Log work", "new", { kind: "log", project: id }, "small"), c.work.length ? money(c.actual) : null)}
        ${card("Documents", docs.length ? list(docs.map(docRow)) : empty("Permits, quotes, contracts, invoices, plans and before-and-after photos."), btn("Upload", "new", { kind: "documents", project: id }, "small"), docs.length || null)}
        </div>`;
    },

    contacts(id) {
      const c = ix.contacts.get(id);
      if (!c) return null;
      const items = D.items.filter((i) => i.contact_id === id).sort(byName);
      const tasks = D.tasks.filter((t) => t.contact_id === id && t.active);
      const plans = D.plans.filter((p) => p.contact_id === id).sort((a, b) => b.active - a.active || byName(a, b));
      const log = D.log.filter((l) => l.contact_id === id);
      const projects = D.projects.filter((p) => p.contact_id === id);
      const spent = sum(log.map((l) => l.cost))
        + sum(projects.map((p) => { const c = projectCost(p); return c.fromBudget ? c.actual : sum(c.work.filter((l) => !log.includes(l)).map((l) => l.cost)); }));
      const web = c.website && /^https?:\/\//i.test(c.website) ? c.website : c.website ? `https://${c.website}` : "";
      const head = detailHead("contacts", c.name, esc(join([c.company, c.trade])),
        btn("Edit", "edit", { kind: "contacts", id }) + btn("Delete", "del", { kind: "contacts", id }, "danger"));
      return `${head}<div class="cols">
        ${card("Details", (facts([["Company", esc(c.company)], ["Trade", esc(c.trade)],
          ["Phone", c.phone && `<a href="tel:${esc(c.phone.replace(/[^\d+]/g, ""))}">${esc(c.phone)}</a>`],
          ["Email", c.email && `<a href="mailto:${esc(c.email)}">${esc(c.email)}</a>`],
          ["Website", web && `<a href="${esc(web)}" target="_blank" rel="noopener noreferrer">${esc(c.website)}</a>`],
          ["Address", c.address && `<span style="white-space:pre-wrap">${esc(c.address)}</span>`], ["Paid in total", spent ? esc(money(spent)) : ""]]) || "")
          + (c.notes ? `<p class="notes">${esc(c.notes)}</p>` : ""))}
        ${items.length ? card("Looks after", `<div class="grid">${items.map(itemCard).join("")}</div>`) : ""}
        ${card("Subscriptions and service plans", plans.length ? list(plans.map((p) => planRow(p))) : empty("A plan this company runs for you, such as lawn care from April to October. Tasks on it are logged as done by themselves."),
          btn("Add plan", "new", { kind: "plans", contact: id }, "small"), plans.length || null)}
        ${tasks.length ? card("Maintenance", list(tasks.map((t) => taskRow(t)))) : ""}
        ${card("Work done", log.length ? list(log.map((l) => logRow(l))) : empty("Nothing logged for this contact yet."), "", log.length || null)}
        ${projects.length ? card("Projects", list(projects.map(projectRow))) : ""}
        </div>`;
    },
  };

  function viewSearch(q) {
    const words = q.split(/\s+/).filter(Boolean);
    const hay = (kind, r) => {
      const parts = Object.values(r).filter((v) => typeof v === "string");
      parts.push(itemNames(r), nameOf("areas", r.area_id), nameOf("contacts", r.contact_id));
      if (kind === "documents") parts.push(KIND_LABEL[r.kind]);
      if (kind === "items") parts.push(...D.areas.filter((a) => a.id === r.area_id).map((a) => a.name));
      const text = parts.join(" ").toLowerCase();
      return words.every((w) => text.includes(w));
    };
    const found = (kind) => D[kind].filter((r) => hay(kind, r));
    const items = found("items").sort(byName), tasks = found("tasks"), log = found("log"), docs = found("documents"),
      projects = found("projects"), contacts = found("contacts").sort(byName);
    const total = items.length + tasks.length + log.length + docs.length + projects.length + contacts.length;
    const sec = (title, n, body) => (n ? `<h3 class="section-title">${esc(title)} · ${n}</h3>${body}` : "");
    return `<div class="toolbar"><h2>${total ? plural(total, "result") : "Nothing found"}</h2>${btn("Clear search", "clearSearch")}</div>
      ${sec("Inventory", items.length, `<div class="grid">${items.map(itemCard).join("")}</div>`)}
      ${tasks.length || log.length || docs.length || projects.length ? `<section class="card" style="margin-top:14px">
        ${sec("Maintenance", tasks.length, list(tasks.map((t) => taskRow(t))))}
        ${sec("History", log.length, list(log.map((l) => logRow(l))))}
        ${sec("Documents", docs.length, list(docs.map(docRow)))}
        ${sec("Projects", projects.length, list(projects.map(projectRow)))}</section>` : ""}
      ${contacts.length ? `<div style="margin-top:14px">${sec("Contacts", contacts.length, `<div class="grid">${contacts.map(contactCard).join("")}</div>`)}</div>` : ""}`;
  }

  // --- dialogs ----------------------------------------------------------------------------

  const dlg = $("#dialog");
  let dlgButtons = [];

  function openDialog({ title, body, buttons }) {
    $("#dialog-title").textContent = title;
    $("#dialog-body").innerHTML = body;
    $("#dialog-error").hidden = true;
    dlgButtons = buttons;
    $("#dialog-foot").innerHTML = buttons.map((b, i) => (b === "spacer" ? '<span class="spacer"></span>'
      : `<button type="button" class="btn ${b.cls || ""}" data-dbtn="${i}">${esc(b.label)}</button>`)).join("");
    if (!dlg.open) dlg.showModal();
    $("#dialog-body").scrollTop = 0;
  }
  const closeDialog = () => { if (dlg.open) dlg.close(); };

  async function runButton(spec, el) {
    if (!spec.run) { closeDialog(); return; }
    const all = [...document.querySelectorAll("#dialog-foot button")];
    all.forEach((b) => { b.disabled = true; });
    $("#dialog-error").hidden = true;
    try {
      const keepOpen = await spec.run($("#dialog-form"), el);
      if (keepOpen !== true) closeDialog();
    } catch (err) {
      $("#dialog-error").textContent = err.message || String(err);
      $("#dialog-error").hidden = false;
    } finally {
      all.forEach((b) => { b.disabled = false; });
    }
  }

  $("#dialog-foot").addEventListener("click", (e) => {
    const b = e.target.closest("[data-dbtn]");
    if (b) runButton(dlgButtons[Number(b.dataset.dbtn)], b);
  });
  // Item picker: a category box ticks its items; the items keep the category box and the count in step.
  $("#dialog-body").addEventListener("change", (e) => {
    const el = e.target;
    const body = $("#dialog-body");
    if (el.dataset.newContact !== undefined) {
      const box = body.querySelector(".new-contact");
      box.hidden = el.value !== "new";
      if (!box.hidden) box.querySelector("input").focus();
      return;
    }
    if (el.name === "plan_id") {
      // The plan's company does the work.
      const p = ix.plans.get(Number(el.value));
      const who = $("#dialog-form").elements.contact_id;
      if (p && p.contact_id && who) who.value = String(p.contact_id);
      return;
    }
    if (el.dataset.pickAll !== undefined) {
      body.querySelectorAll(`[data-pick="${el.dataset.pickAll}"]`).forEach((b) => { b.checked = el.checked; });
    } else if (el.dataset.pick !== undefined) {
      const group = [...body.querySelectorAll(`[data-pick="${el.dataset.pick}"]`)];
      const all = body.querySelector(`[data-pick-all="${el.dataset.pick}"]`);
      if (all) all.checked = group.every((b) => b.checked);
    } else return;
    const n = body.querySelectorAll("[data-pick]:checked").length;
    const count = body.querySelector("[data-pick-count]");
    if (count) count.textContent = n ? `${n} selected` : "none selected";
  });
  $("#dialog-form").addEventListener("submit", (e) => {
    // Enter in a field: the main button, never just closing the dialog.
    e.preventDefault();
    const i = dlgButtons.findIndex((b) => b !== "spacer" && (b.cls || "").includes("primary"));
    if (i >= 0) runButton(dlgButtons[i], null);
  });
  dlg.addEventListener("click", (e) => {
    if (e.target.closest("[data-close]")) closeDialog();
  });

  // --- forms -----------------------------------------------------------------------

  const F = (k, l, t = "text", x = {}) => ({ k, l, t, ...x });
  const FORMS = {
    areas: [F("name", "Name", "text", { req: 1, wide: 1 }), F("notes", "Notes", "textarea", { wide: 1 })],
    items: [F("name", "Name", "text", { req: 1, wide: 1, ph: "e.g. Dishwasher, Gas boiler, Roof" }), F("photo", "Photo", "photo", { wide: 1 }), F("category", "Category", "list", { list: CATEGORIES }),
      F("area_id", "Room", "ref:areas"), F("make", "Make"), F("model", "Model"), F("serial", "Serial number"), F("price", "Price", "num"),
      F("purchased_on", "Purchased", "date"), F("installed_on", "Installed", "date"), F("warranty_until", "Warranty until", "date"),
      F("vendor", "Bought from"), F("contact_id", "Service contact", "ref:contacts", { wide: 1 }), F("notes", "Notes", "textarea", { wide: 1 })],
    tasks: [F("title", "Task", "text", { req: 1, wide: 1, ph: "e.g. Replace the furnace filter" }), F("item_ids", "For items", "refs:items", { wide: 1 }),
      F("area_id", "Room", "ref:areas"), F("every", "Repeat every", "repeat"), F("next_due", "Next due", "date", { req: 1 }),
      F("cost", "Usual cost", "num"), F("contact_id", "Who does it", "ref:contacts"),
      F("plan_id", "Subscription or service plan", "plan", { wide: 1 }),
      F("notes", "Notes", "textarea", { wide: 1 }),
      F("active", "Active (clear to pause this task)", "bool", { editOnly: 1 })],
    log: [F("title", "What was done", "text", { req: 1, wide: 1 }), F("done_on", "Date", "date", { req: 1 }), F("cost", "Cost", "num"),
      F("project_id", "Project", "ref:projects"),
      F("contact_id", "Done by (contact)", "ref:contacts"), F("item_ids", "Items", "refs:items", { wide: 1 }), F("done_by", "Logged by", "text", { editOnly: 1, wide: 1 }),
      F("notes", "Notes", "textarea", { wide: 1 }), F("invoice", "Invoice or receipt", "attach", { wide: 1 })],
    contacts: [F("name", "Name", "text", { req: 1 }), F("company", "Company"), F("trade", "Trade", "list", { list: TRADES }), F("phone", "Phone", "tel"),
      F("email", "Email", "email"), F("website", "Website", "url"), F("address", "Address", "textarea", { wide: 1 }), F("notes", "Notes", "textarea", { wide: 1 })],
    plans: [F("name", "Plan", "text", { req: 1, wide: 1, ph: "e.g. Lawn care, Boiler service contract" }),
      F("contact_id", "Company", "ref:contacts", { wide: 1, newContact: 1 }),
      F("season_from", "Runs from", "month"), F("season_to", "Until", "month"),
      F("notes", "Notes", "textarea", { wide: 1 }), F("active", "Active (clear when the plan ends)", "bool", { editOnly: 1 })],
    projects: [F("title", "Project", "text", { req: 1, wide: 1 }), F("with_checklist", "Start with the standard checklist (permits, quotes, inspections and more)", "bool", { newOnly: 1 }), F("status", "Status", "select", { opts: STATUS_LABEL }), F("cost", "Budget", "num"),
      F("area_id", "Room", "ref:areas"), F("item_id", "Item", "ref:items"), F("started_on", "Started", "date"), F("finished_on", "Finished", "date"),
      F("contact_id", "Contractor", "ref:contacts", { wide: 1 }), F("notes", "Notes", "textarea", { wide: 1 })],
    checklist: [F("title", "Step", "text", { req: 1, wide: 1 }), F("status", "Status", "select", { opts: STEP_LABEL }), F("done_on", "Done on", "date"),
      F("notes", "Notes", "textarea", { wide: 1 }), F("project_id", "", "hidden")],
    documents: [F("file", "File", "file", { req: 1, wide: 1, newOnly: 1 }), F("title", "Title", "text", { wide: 1, ph: "The file name if left empty" }),
      F("kind", "Kind", "select", { opts: KIND_LABEL, auto: 1 }), F("doc_date", "Date", "date"),
      F("project_id", "Project", "ref:projects"), F("checklist_id", "Checklist step", "step", { wide: 1 }), F("item_ids", "Items", "refs:items", { wide: 1 }),
      F("notes", "Notes", "textarea", { wide: 1 }), F("log_id", "", "hidden")],
  };

  function fieldHtml(f, rec, isNew) {
    if ((f.newOnly && !isNew) || (f.editOnly && isNew)) return "";
    const id = `f-${f.k}`;
    const v = rec[f.k];
    const val = v ?? "";
    let input;
    if (f.t === "hidden") return `<input type="hidden" name="${f.k}" value="${esc(val)}">`;
    if (f.t === "step") {
      // Only the steps of the document's own project.
      const steps = D.checklist.filter((s) => rec.project_id && s.project_id === rec.project_id);
      if (!steps.length) return `<input type="hidden" name="${f.k}" value="">`;
      return `<div class="field wide"><label for="${id}">${esc(f.l)}</label><select id="${id}" name="${f.k}"><option value="">None</option>${steps.map((s) =>
        `<option value="${s.id}"${s.id === v ? " selected" : ""}>${esc(s.title)}</option>`).join("")}</select></div>`;
    }
    if (f.t === "photo") {
      // image/* also makes iPhones hand over a JPEG instead of HEIC.
      const cur = rec.id ? itemPhoto(rec) : null;
      return `<div class="field wide"><label for="${id}">${cur ? "Replace the photo" : esc(f.l)}</label><div class="photo-pick">
        ${cur ? `<span class="thumb" style="width:48px;height:48px;background-image:url('${fileUrl(cur, true)}')"></span>` : ""}
        <input id="${id}" name="photo" type="file" accept="image/*"></div></div>`;
    }
    if (f.t === "refs:items") return itemPicker(f, itemsOf(rec));
    if (f.t === "bool") {
      return `<div class="field wide"><label class="check"><input type="checkbox" name="${f.k}"${v ? " checked" : ""}> ${esc(f.l)}</label></div>`;
    } else if (f.t === "textarea") {
      input = `<textarea id="${id}" name="${f.k}">${esc(val)}</textarea>`;
    } else if (f.t === "select") {
      const opts = Object.entries(f.opts);
      if (f.auto && isNew) opts.unshift(["", "Automatic (photo or other)"]);
      input = `<select id="${id}" name="${f.k}">${opts.map(([k, l]) => `<option value="${esc(k)}"${k === val ? " selected" : ""}>${esc(l)}</option>`).join("")}</select>`;
    } else if (f.t.startsWith("ref:")) {
      const kind = f.t.slice(4);
      // Contacts by company first: "Jensen Heating (Mara Jensen)".
      const label = (r) => (kind === "contacts" ? (r.company ? (r.name && r.name !== r.company ? `${r.company} (${r.name})` : r.company) : r.name) : r.name || r.title);
      const recs = [...D[kind]].sort((a, b) => String(label(a)).localeCompare(String(label(b)), undefined, { sensitivity: "base" }));
      // newContact: the company can be added right here; it is saved as a contact first.
      const startNew = f.newContact && !recs.length;
      input = `<select id="${id}" name="${f.k}"${f.newContact ? " data-new-contact" : ""}><option value="">None</option>${recs.map((r) =>
        `<option value="${r.id}"${r.id === v ? " selected" : ""}>${esc(label(r))}</option>`).join("")}${f.newContact ? `<option value="new"${startNew ? " selected" : ""}>+ New company…</option>` : ""}</select>`;
      if (f.newContact) {
        input += `<div class="new-contact"${startNew ? "" : " hidden"}>
          <input name="new_company" type="text" placeholder="Company name" aria-label="New company name">
          <div class="pair"><input name="new_phone" type="tel" placeholder="Phone (optional)" aria-label="Phone">
          <input name="new_email" type="email" placeholder="Email (optional)" aria-label="Email"></div>
          <p class="hint">Saved to your contacts with this plan.</p></div>`;
      }
    } else if (f.t === "month") {
      input = `<select id="${id}" name="${f.k}"><option value="">All year</option>${MONTHS.map((m, i) => `<option value="${i + 1}"${i + 1 === v ? " selected" : ""}>${m}</option>`).join("")}</select>`;
    } else if (f.t === "plan") {
      const plans = D.plans.filter((p) => p.active || p.id === v).sort(byName);
      input = `<select id="${id}" name="${f.k}"><option value="">None: I mark it done myself</option>${plans.map((p) =>
        `<option value="${p.id}"${p.id === v ? " selected" : ""}>${esc(planLabel(p))}</option>`).join("")}</select>
        <p class="hint">${plans.length ? "On a plan, the task is logged as done by itself on each due date in the plan's season, with its usual cost. " : ""}Add plans on the company's contact page.</p>`;
    } else if (f.t === "list") {
      input = `<input id="${id}" name="${f.k}" value="${esc(val)}" list="${id}-list" autocomplete="off"><datalist id="${id}-list">${f.list.map((o) => `<option value="${esc(o)}">`).join("")}</datalist>`;
    } else if (f.t === "repeat") {
      const unit = rec.unit || "months";
      input = `<div class="inline"><input id="${id}" name="every" type="number" min="0" step="1" inputmode="numeric" value="${esc(rec.every ?? 1)}">
        <select name="unit" aria-label="Unit">${Object.entries(UNITS).map(([k, l]) => `<option value="${k}"${k === unit ? " selected" : ""}>${l}</option>`).join("")}</select></div>
        <p class="hint">0 for a one-time task</p>`;
    } else if (f.t === "attach") {
      input = `<input id="${id}" name="${f.k}" type="file"><p class="hint">Optional: the invoice, receipt or a photo, filed with this work and its items.</p>`;
    } else if (f.t === "file") {
      input = `<input id="${id}" name="file" type="file">`;
    } else {
      const type = { num: "number", date: "date", tel: "tel", email: "email", url: "text" }[f.t] || "text";
      input = `<input id="${id}" name="${f.k}" type="${type}"${f.t === "num" ? ' step="any" min="0" inputmode="decimal"' : ""} value="${esc(val)}"${f.ph ? ` placeholder="${esc(f.ph)}"` : ""}>`;
    }
    return `<div class="field${f.wide ? " wide" : ""}"><label for="${id}">${esc(f.l)}${f.req ? " *" : ""}</label>${input}</div>`;
  }

  // Items to tick, grouped by category; a category's box ticks all of its items at once.
  function itemPicker(f, chosen) {
    const sel = new Set(chosen);
    if (!D.items.length) return `<div class="field wide"><label>${esc(f.l)}</label><p class="hint">No items in the inventory yet.</p></div>`;
    const groups = new Map();
    for (const i of [...D.items].sort(byName)) {
      const c = i.category || "Other";
      if (!groups.has(c)) groups.set(c, []);
      groups.get(c).push(i);
    }
    const body = [...groups].sort(([a], [b]) => (a === "Other") - (b === "Other") || a.localeCompare(b)).map(([cat, items], g) => {
      const all = items.every((i) => sel.has(i.id));
      return `<fieldset class="pick-group"><legend><label class="check"><input type="checkbox" data-pick-all="${g}"${all ? " checked" : ""}>
        <strong>${esc(cat)}</strong> <span class="muted small">(${items.length})</span></label></legend>
        ${items.map((i) => `<label class="check"><input type="checkbox" name="${f.k}" value="${i.id}" data-pick="${g}"${sel.has(i.id) ? " checked" : ""}>
          ${esc(i.name)}${i.area_id ? ` <span class="muted small">${esc(nameOf("areas", i.area_id))}</span>` : ""}</label>`).join("")}</fieldset>`;
    }).join("");
    return `<div class="field wide"><label>${esc(f.l)} <span class="muted small" data-pick-count>${sel.size ? `${sel.size} selected` : "none selected"}</span></label>
      <div class="picker">${body}</div></div>`;
  }

  function collect(form, fields, isNew) {
    const out = {};
    for (const f of fields) {
      if ((f.newOnly && !isNew) || (f.editOnly && isNew) || f.t === "file" || f.t === "photo" || f.t === "attach") continue;
      if (f.t === "repeat") {
        out.every = Math.max(0, parseInt(form.elements.every.value || "0", 10) || 0);
        out.unit = form.elements.unit.value;
        continue;
      }
      if (f.t === "refs:items") {
        out[f.k] = [...form.querySelectorAll(`input[name="${f.k}"]:checked`)].map((el) => Number(el.value));
        continue;
      }
      const el = form.elements[f.k];
      if (f.t === "bool") { out[f.k] = el.checked; continue; }
      const s = el.value.trim();
      if (f.req && !s) throw new Error(`${f.l} is required.`);
      if (f.t === "num" && s && !Number.isFinite(Number(s))) throw new Error(`${f.l} must be a number.`);
      if (f.newContact && s === "new") {
        const company = form.elements.new_company.value.trim();
        if (!company) throw new Error("Fill in the new company's name.");
        out[f.k] = { name: company, company, phone: form.elements.new_phone.value.trim() || null, email: form.elements.new_email.value.trim() || null };
        continue;
      }
      out[f.k] = s === "" ? null : f.t === "num" || f.t === "hidden" || f.t === "step" || f.t === "plan" || f.t === "month" || f.t.startsWith("ref:") ? Number(s) : s;
    }
    return out;
  }

  function newDefaults(d) {
    const item = d.item ? ix.items.get(Number(d.item)) : null;
    const rec = {
      item_id: item ? item.id : null,
      item_ids: item ? [item.id] : [],
      area_id: item ? item.area_id : d.area && d.area !== "all" && d.area !== "none" ? Number(d.area) : null,
      project_id: d.project ? Number(d.project) : null,
      contact_id: d.contact ? Number(d.contact) : item ? item.contact_id : null,
    };
    if (d.kind === "plans") rec.active = true;
    if (d.kind === "tasks") Object.assign(rec, { every: 1, unit: "years", next_due: D.today });
    if (d.kind === "log") rec.done_on = D.today;
    const proj = d.kind === "log" && d.project ? ix.projects.get(Number(d.project)) : null;
    if (proj) Object.assign(rec, { item_ids: proj.item_id ? [proj.item_id] : [], contact_id: proj.contact_id, area_id: proj.area_id });
    if (d.kind === "projects") Object.assign(rec, { status: "planned", with_checklist: D.checklist_template.length > 0 });
    if (d.kind === "checklist") rec.status = "open";
    if (d.kind === "documents") {
      const step = d.step ? ix.checklist.get(Number(d.step)) : null;
      const work = d.log ? ix.log.get(Number(d.log)) : null;
      Object.assign(rec, { kind: d.dockind || "", doc_date: work ? work.done_on : D.today, checklist_id: step ? step.id : null,
        log_id: work ? work.id : null, item_ids: work ? itemsOf(work) : rec.item_ids });
    }
    return rec;
  }

  function deleteText(kind, rec) {
    const name = rec.name || rec.title;
    if (kind === "items") return `Delete ${name}? Maintenance tasks only for this item are deleted too; tasks shared with other items just drop it. Its history, documents and projects stay, without the link.`;
    if (kind === "documents") return `Delete ${name}? The stored file is removed for good.`;
    if (kind === "tasks") return `Delete the task "${name}"? Work already logged for it stays in the history.`;
    if (kind === "areas") return `Delete the room ${name}? Items in it stay, without a room.`;
    if (kind === "projects") return `Delete the project ${name} and its checklist? Its documents and work done stay, without the link.`;
    if (kind === "plans") return `Delete the plan ${name}? Its tasks stay; you then mark them done yourself.`;
    if (kind === "checklist") return `Delete the step "${name}"? Files attached to it stay with the project.`;
    return `Delete ${name}?`;
  }

  async function deleteRecord(kind, rec) {
    if (!rec || !confirm(deleteText(kind, rec))) return false;
    await api("DELETE", `api/${kind}/${rec.id}`);
    const r = route();
    if (r.id === rec.id && r.tab === kind) location.hash = kind;
    await reload();
    toast("Deleted");
    return true;
  }

  function openForm(kind, rec, defaults = {}) {
    if (!rec && !defaults && kind !== "documents") return;
    const isNew = !rec;
    const r = rec || defaults;
    const fields = FORMS[kind];
    const buttons = [];
    let madeContact = null; // a company added from this form
    if (!isNew) {
      buttons.push({ label: "Delete", cls: "danger", run: async () => !(await deleteRecord(kind, rec)) });
      if (kind === "tasks" && rec.active && rec.every) {
        buttons.push({ label: "Skip once", run: async () => {
          await api("POST", `api/tasks/${rec.id}/skip`);
          await reload();
          toast(`Skipped. Next due ${fmtD(ix.tasks.get(rec.id).next_due)}`);
        } });
      }
      if (kind === "log") buttons.push({ label: "Attach file", run: async () => { openForm("documents", null, newDefaults({ kind: "documents", log: rec.id, dockind: "invoice" })); return true; } });
      const owner = kind === "documents" && rec.has_thumb && rec.item_id && ix.items.get(rec.item_id);
      if (owner && itemPhoto(owner) !== rec) {
        buttons.push({ label: "Use as item photo", run: async () => {
          await api("PUT", `api/items/${owner.id}`, { photo_id: rec.id });
          await reload();
          toast(`Now the photo of ${owner.name}`);
        } });
      }
      if (kind === "documents") buttons.push({ label: "Download", run: async () => { window.open(`api/files/${rec.id}?download=1`, "_blank", "noopener"); return true; } });
    }
    buttons.push("spacer", { label: "Cancel" }, {
      label: isNew ? (kind === "documents" ? "Upload" : "Add") : "Save", cls: "primary",
      run: async (form) => {
        const values = collect(form, fields, isNew);
        let saved, note = "";
        if (kind === "documents" && isNew) {
          const file = form.elements.file.files[0];
          if (!file) throw new Error("Pick a file to upload.");
          if (file.size > D.max_upload_mb * 1048576) throw new Error(`The file is larger than ${D.max_upload_mb} MB, the limit set in the app's options.`);
          const fd = new FormData();
          for (const [k, v] of Object.entries(values)) if (v !== null && v !== undefined) fd.append(k, v);
          fd.append("file", file);
          saved = await uploadDoc(fd);
        } else {
          const photo = kind === "items" && checkPhoto(form.elements.photo.files[0]);
          if (kind === "log") checkFile(form.elements.invoice.files[0]);
          if (values.contact_id && typeof values.contact_id === "object") {
            // A new company typed into the form: saved as a contact first (once, even if saving fails below).
            const key = JSON.stringify(values.contact_id);
            if (!madeContact || madeContact.key !== key) madeContact = { key, id: (await api("POST", "api/contacts", values.contact_id)).id };
            values.contact_id = madeContact.id;
            note = `${isNew ? "Added" : "Saved"}. ${JSON.parse(key).company} is now in your contacts.`;
          }
          saved = isNew ? await api("POST", `api/${kind}`, values) : await api("PUT", `api/${kind}/${rec.id}`, values);
          // The item is saved either way; a photo that fails to upload is only reported.
          if (photo) [saved, note] = await setItemPhoto(saved, photo).catch((err) => [saved, `Saved, but not the photo: ${err.message}`]);
          const file = kind === "log" && form.elements.invoice.files[0];
          if (file) note = await attachToLog(saved, file);
        }
        await reload();
        toast(note || (isNew ? "Added" : "Saved"));
        if (isNew && kind === "items") {
          const s = suggestionsFor(saved);
          if (s.length) { openSuggest(saved, s); return true; }
          go(`items/${saved.id}`);
        } else if (isNew && (kind === "projects" || kind === "contacts")) {
          go(`${kind}/${saved.id}`);
        }
        return false;
      },
    });
    openDialog({ title: `${isNew ? (kind === "documents" ? "Upload" : "Add") : "Edit"} ${TITLES[kind]}`,
      body: (kind === "tasks" && !isNew ? costSummary(rec) : "") + `<div class="fields">${fields.map((f) => fieldHtml(f, r, isNew)).join("")}</div>`, buttons });
  }

  function costSummary(t) {
    const c = taskCosts(t);
    if (!c.times) return `<p class="hint" style="margin-top:0">Not done yet.</p>`;
    const parts = [`Done ${c.times === 1 ? "once" : `${c.times} times`}`];
    if (c.paid) {
      parts.push(`last ${money(c.last.cost)} on ${fmtD(c.last.done_on)}`);
      if (c.paid > 1) parts.push(`${money(c.avg)} on average`, `${money(c.total)} in total`);
    }
    return `<p class="hint" style="margin-top:0">${esc(parts.join(" · "))}</p>`;
  }

  function checkPhoto(file) {
    if (!file) return null;
    if (!file.type.startsWith("image/")) throw new Error("Pick a picture (JPEG, PNG, WebP or GIF).");
    if (file.size > D.max_upload_mb * 1048576) throw new Error(`The photo is larger than ${D.max_upload_mb} MB, the limit set in the app's options.`);
    return file;
  }

  // Uploads a picture to the item's documents and makes it the item's photo.
  async function setItemPhoto(item, file) {
    const fd = new FormData();
    fd.append("title", `${item.name} photo`);
    fd.append("kind", "photo");
    fd.append("item_id", item.id);
    fd.append("doc_date", D.today);
    fd.append("file", file);
    const doc = await uploadDoc(fd);
    if (!doc.has_thumb) return [item, "Saved, but this picture can't be shown as a preview. JPEG, PNG or WebP work best."];
    return [await api("PUT", `api/items/${item.id}`, { photo_id: doc.id }), ""];
  }

  function openPhoto(item) {
    if (!item) return;
    openDialog({ title: `Photo of ${item.name}`,
      body: `<div class="fields">${fieldHtml(F("photo", "Photo", "photo", { wide: 1 }), item, false)}</div>
        <p class="hint">The photo is also kept with the item's documents. To show another picture you uploaded, open it there and select Use as item photo.${D.photo_search ? (item.make && item.model ? " Or select Find online on the item page." : " To find one online, fill in the make and model.") : ""}</p>`,
      buttons: ["spacer", { label: "Cancel" }, { label: "Save", cls: "primary", run: async (form) => {
        const file = checkPhoto(form.elements.photo.files[0]);
        if (!file) throw new Error("Pick a photo.");
        const [, note] = await setItemPhoto(item, file);
        await reload();
        toast(note || "Photo saved");
      } }] });
  }

  // Pictures found online for the item's make and model; the one picked becomes its photo.
  let found = null;
  async function openFindPhoto(item) {
    if (!item) return;
    found = null;
    openDialog({ title: `Find a photo of ${item.name}`, body: '<p class="muted">Searching…</p>', buttons: ["spacer", { label: "Cancel" }] });
    try {
      const r = await api("GET", `api/items/${item.id}/photo/search`);
      if (!dlg.open) return;
      found = { item: item.id, results: r.results };
      $("#dialog-body").innerHTML = r.results.length
        ? `<p class="muted" style="margin-top:0">Pictures for <b>${esc(r.query)}</b>. Select one to use it as the photo.</p>
          <div class="found-grid">${r.results.map((c, n) => `<button type="button" data-act="pickPhoto" data-n="${n}" title="${esc(join([c.title, c.source]))}">
            <img src="${esc(c.thumb)}" alt="${esc(c.title)}" loading="lazy" referrerpolicy="no-referrer"></button>`).join("")}</div>
          <p class="hint">Found by Brave Search. Check the picture matches your model before you use it.</p>`
        : empty(`Nothing found for ${r.query}. Check the make and model.`);
    } catch (err) {
      if (dlg.open) $("#dialog-body").innerHTML = `<p class="error">${esc(err.message)}</p>`;
    }
  }

  async function pickPhoto(n, el) {
    const c = found && found.results[n];
    if (!c || el.disabled) return;
    const all = [...document.querySelectorAll(".found-grid button")];
    all.forEach((b) => { b.disabled = true; });
    el.classList.add("busy");
    try {
      await api("POST", `api/items/${found.item}/photo`, c);
      closeDialog();
      await reload();
      toast("Photo saved");
    } catch (err) {
      all.forEach((b) => { b.disabled = false; });
      el.classList.remove("busy");
      $("#dialog-error").textContent = err.message;
      $("#dialog-error").hidden = false;
    }
  }

  function checkFile(file) {
    if (file && file.size > D.max_upload_mb * 1048576) throw new Error(`The file is larger than ${D.max_upload_mb} MB, the limit set in the app's options.`);
    return file || null;
  }

  // Uploads a document (a FormData with its fields and "file"). The file goes up in pieces first: a proxy
  // in front of Home Assistant (its ingress, NGINX, Cloudflare) may refuse large requests with 413, and
  // then the pieces get smaller until they pass.
  const MIN_PIECE = 256 * 1024;
  let pieceSize = local.get("pieceSize", 4 * 1048576);
  async function uploadDoc(fd) {
    const file = fd.get("file");
    const token = [...crypto.getRandomValues(new Uint8Array(16))].map((b) => b.toString(16).padStart(2, "0")).join("");
    let offset = 0;
    do {
      const piece = file.slice(offset, offset + pieceSize);
      const r = await fetch(`api/uploads/${token}?offset=${offset}`, { method: "PUT", body: piece, headers: { "Content-Type": "application/octet-stream" } });
      if (r.status === 413 && pieceSize > MIN_PIECE) {
        pieceSize = Math.max(MIN_PIECE, Math.floor(pieceSize / 2));
        local.set("pieceSize", pieceSize);
        continue;
      }
      if (!r.ok) {
        let msg = null;
        try { msg = (await r.json()).error; } catch { /* not JSON: from a proxy */ }
        throw new Error(msg || (r.status === 413 ? "A proxy in front of Home Assistant refused the upload as too large."
          : `The server answered ${r.status} ${r.statusText}`));
      }
      offset += piece.size;
    } while (offset < file.size);
    fd.delete("file");
    fd.append("upload", token);
    fd.append("filename", file.name);
    fd.append("content_type", file.type || "");
    return api("POST", "api/documents", fd);
  }

  // Stores an invoice or receipt with a work entry and the same items. Returns a note if it failed.
  async function attachToLog(entry, file) {
    const fd = new FormData();
    fd.append("title", `Invoice: ${entry.title}`);
    fd.append("kind", "invoice");
    fd.append("log_id", entry.id);
    fd.append("doc_date", entry.done_on);
    fd.append("item_ids", itemsOf(entry).join(","));
    fd.append("file", file);
    try {
      await uploadDoc(fd);
      return "";
    } catch (err) {
      return `Saved, but not the file: ${err.message}`;
    }
  }

  function openDone(t) {
    if (!t) return;
    const fields = [F("done_on", "Done on", "date", { req: 1 }), F("cost", "Cost", "num"),
      F("contact_id", "Done by (contact)", "ref:contacts", { wide: 1 }), F("notes", "Notes", "textarea", { wide: 1 }),
      F("invoice", "Invoice or receipt", "attach", { wide: 1 })];
    const rec = { done_on: D.today, contact_id: t.contact_id, cost: t.cost };
    const hint = t.every ? `Next due ${every(t)} after this date.` : "This is a one-time task, so it's finished afterwards.";
    openDialog({
      title: `Done: ${t.title}`,
      body: `<div class="fields">${fields.map((f) => fieldHtml(f, rec, true)).join("")}</div><p class="hint">${esc(hint)}</p>`,
      buttons: ["spacer", { label: "Cancel" }, { label: "Mark done", cls: "primary", run: async (form) => {
        const file = checkFile(form.elements.invoice.files[0]);
        const entry = await api("POST", `api/tasks/${t.id}/done`, collect(form, fields, true));
        const note = file ? await attachToLog(entry, file) : "";
        await reload();
        const now = ix.tasks.get(t.id);
        toast(note || (now && now.active ? `Done. Next due ${fmtD(now.next_due)}` : "Done"));
      } }],
    });
  }

  function suggestionsFor(item) {
    const text = `${item.name} ${item.model || ""}`;
    const out = [];
    for (const [re, ts] of SUGGEST_KEYWORDS) if (re.test(text)) out.push(...ts);
    out.push(...(SUGGEST_CATEGORY[item.category] || []));
    const have = new Set(D.tasks.filter((t) => itemsOf(t).includes(item.id)).map((t) => t.title.toLowerCase()));
    const seen = new Set();
    return out.filter(([title]) => {
      const k = title.toLowerCase();
      if (seen.has(k) || have.has(k)) return false;
      seen.add(k);
      return true;
    });
  }

  function firstDue(item, n, unit) {
    // The next date in the item's rhythm, counted from when it was installed or bought.
    const start = item.installed_on || item.purchased_on;
    if (!start || start > D.today) return addInterval(D.today, n, unit);
    let due = addInterval(start, n, unit);
    for (let i = 0; due < D.today && i < 1000; i++) due = addInterval(due, n, unit);
    return due;
  }

  function openSuggest(item, suggestions) {
    openDialog({
      title: `Usual maintenance for ${item.name}`,
      body: `<p class="muted" style="margin-top:0">Pick what to keep track of. You can change dates and intervals later.</p>
        ${suggestions.map(([title, n, unit], i) => `<label class="check"><input type="checkbox" name="s${i}" checked> ${esc(title)}
          <span class="muted small">${esc(every({ every: n, unit }))}, first due ${esc(fmtD(firstDue(item, n, unit)))}</span></label>`).join("")}`,
      buttons: [{ label: "Not now", run: async () => { go(`items/${item.id}`); } }, "spacer", { label: "Add selected", cls: "primary", run: async (form) => {
        let added = 0;
        for (const [i, [title, n, unit]] of suggestions.entries()) {
          if (!form.elements[`s${i}`].checked) continue;
          await api("POST", "api/tasks", { title, item_id: item.id, area_id: item.area_id, every: n, unit,
            next_due: firstDue(item, n, unit), contact_id: item.contact_id, active: true });
          added++;
        }
        await reload();
        go(`items/${item.id}`);
        if (added) toast(`${plural(added, "task")} added`);
      } }],
    });
  }

  function openSettings() {
    const counts = new Map();
    for (const i of D.items) counts.set(i.area_id, (counts.get(i.area_id) || 0) + 1);
    const rows = [...D.areas].sort(byName).map((a) => `<li class="row"><div class="main" data-act="edit" data-kind="areas" data-id="${a.id}">
      <div class="title">${esc(a.name)}</div><div class="meta">${esc(plural(counts.get(a.id) || 0, "item"))}</div></div></li>`);
    openDialog({
      title: "Settings",
      body: `<h3 class="section-title">Rooms</h3>${rows.length ? list(rows) : empty("No rooms yet.")}
        <div class="toolbar" style="margin-top:10px">${btn("Add room", "new", { kind: "areas" }, "small")}${D.demo || D.ha ? btn("Take over Home Assistant's areas", "importAreas", {}, "small") : ""}</div>
        <h3 class="section-title">Project checklist</h3>
        <p class="muted" style="margin-top:0">Every new project starts with these steps, one per line. Changes apply to projects
        created from now on. On a project without a checklist, select <b>Add the standard checklist</b>.</p>
        <div class="field"><textarea id="checklist-template" rows="10" aria-label="Project checklist, one step per line">${esc(D.checklist_template.join("\n"))}</textarea></div>
        <div class="toolbar" style="margin-top:8px">${btn("Save checklist", "saveTemplate", {}, "small")}</div>
        <h3 class="section-title">Export</h3>
        <p class="muted" style="margin-top:0">Download everything as one zip file: all entries as JSON, and every uploaded document.
        Home Ledger's data is also part of every Home Assistant backup that includes this app.</p>
        <a class="btn" href="api/export.zip" download>Download export (.zip)</a>`,
      buttons: ["spacer", { label: "Close" }],
    });
  }

  // --- actions ----------------------------------------------------------------------------

  const ACT = {
    new: (d) => openForm(d.kind, null, newDefaults(d)),
    edit: (d) => { const rec = ix[d.kind] && ix[d.kind].get(Number(d.id)); if (rec) openForm(d.kind, rec); },
    del: async (d) => { try { await deleteRecord(d.kind, ix[d.kind].get(Number(d.id))); } catch (err) { toast(err.message); } },
    done: (d) => openDone(ix.tasks.get(Number(d.id))),
    suggest: (d) => {
      const item = ix.items.get(Number(d.id));
      const s = item ? suggestionsFor(item) : [];
      if (s.length) openSuggest(item, s);
      else toast("No suggestions for this kind of item. Select Add to create a task.");
    },
    importAreas: async () => {
      try {
        const r = await api("POST", "api/areas/import");
        await reload();
        openSettings();
        toast(r.added.length ? `Added ${r.added.join(", ")}` : "All of Home Assistant's areas are already here.");
      } catch (err) { toast(err.message); }
    },
    step: async (d) => {
      try {
        await api("PUT", `api/checklist/${d.id}`, { status: d.v });
        await reload();
        if (d.v === "not_needed" && !S.showNN) toast("Step hidden. Select \"Show not required steps\" to get it back.");
      } catch (err) { toast(err.message); }
    },
    addTemplate: async (d) => {
      try {
        const r = await api("POST", `api/projects/${d.id}/checklist`);
        await reload();
        toast(r.added ? `${plural(r.added, "step")} added` : "The checklist template is empty. Fill it in under Settings.");
      } catch (err) { toast(err.message); }
    },
    saveTemplate: async () => {
      try {
        const steps = $("#checklist-template").value.split("\n").map((s) => s.trim()).filter(Boolean);
        await api("PUT", "api/checklist_template", { steps });
        await reload();
        toast(`Checklist saved: ${plural(steps.length, "step")}`);
      } catch (err) { toast(err.message); }
    },
    chip: (d) => {
      S[d.key] = d.v;
      if (d.key === "area" || d.key === "taskGroup") local.set(d.key, d.v);
      render();
    },
    spent: () => openSpent(D.today.slice(0, 4)),
    photo: (d) => openPhoto(ix.items.get(Number(d.id))),
    findPhoto: (d) => openFindPhoto(ix.items.get(Number(d.id))),
    pickPhoto: (d, el) => pickPhoto(Number(d.n), el),
    toggleNN: () => { S.showNN = !S.showNN; render(); },
    clearSearch:() => { $("#search").value = ""; S.q = ""; render(); },
  };

  document.addEventListener("click", (e) => {
    const a = e.target.closest("[data-act]");
    const anchor = e.target.closest("a[href]");
    if (anchor && (!a || a.contains(anchor))) return; // a link inside a row (an attached file) just opens
    if (a) {
      e.preventDefault();
      const fn = ACT[a.dataset.act];
      if (fn) fn(a.dataset, a);
      return;
    }
    const g = e.target.closest("[data-go]");
    if (g && !e.target.closest("a")) {
      if (S.q) { $("#search").value = ""; S.q = ""; }
      closeDialog();
      go(g.dataset.go);
    }
  });

  for (const b of document.querySelectorAll("#tabs button")) {
    b.addEventListener("click", () => {
      if (S.q) { $("#search").value = ""; S.q = ""; }
      go(b.dataset.tab);
    });
  }
  $("#open-settings").addEventListener("click", () => { if (D) openSettings(); });
  $("#search").addEventListener("input", (e) => { S.q = e.target.value; render(); });
  $("#search").addEventListener("keydown", (e) => { if (e.key === "Escape") ACT.clearSearch(); });
  window.addEventListener("hashchange", () => { window.scrollTo(0, 0); render(); });
  document.addEventListener("visibilitychange", () => {
    if (document.visibilityState === "visible" && D && !dlg.open) reload().catch(() => {});
  });

  reload().catch((err) => {
    $("#view").innerHTML = `<section class="card"><h3>Home Ledger couldn't load</h3><p>${esc(err.message)}</p><p>${btn("Try again", "retry")}</p></section>`;
  });
  ACT.retry = () => reload().catch((err) => toast(err.message));
})();
