"""Home Ledger storage (SQLite): areas, items, maintenance, documents, contacts and projects."""
import calendar
import json
import sqlite3
import threading
import time
from datetime import date, timedelta
from pathlib import Path

# Field types: text, date (YYYY-MM-DD), num, int, bool, ref:<table>, refs:<table> (a list of ids, kept as
# JSON), or a list of allowed values.
# A trailing "!" means required.
UNITS = ["days", "weeks", "months", "years"]
STATUSES = ["planned", "in_progress", "done"]
STEP_STATUSES = ["open", "done", "not_needed"]
DOC_KINDS = ["photo", "manual", "warranty", "receipt", "invoice", "inspection", "plan", "insurance", "permit",
             "quote", "contract", "other"]
# Added to every new project unless switched off; editable under Settings in the app.
DEFAULT_CHECKLIST = [
    "Define the scope and budget",
    "Check whether a permit is needed",
    "Get quotes",
    "Check the contractor's license and insurance",
    "Sign the contract",
    "Apply for the permit",
    "Permit approved",
    "Tell the neighbors, HOA or landlord",
    "Order materials",
    "Schedule the work",
    "Inspections passed",
    "Final walkthrough and snag list",
    "Final invoice paid",
    "File warranties, manuals and the final permit",
    "Update the inventory and home insurance",
]

FIELDS: dict[str, dict] = {
    "areas": {"name": "text!", "notes": "text"},
    "items": {
        "name": "text!", "category": "text", "area_id": "ref:areas", "make": "text", "model": "text",
        "serial": "text", "purchased_on": "date", "installed_on": "date", "warranty_until": "date",
        "price": "num", "vendor": "text", "contact_id": "ref:contacts", "notes": "text",
        "photo_id": "ref:documents",  # the photo shown for the item
    },
    "tasks": {
        # item_ids: every item the task is for (furnace filters in three units); item_id is the first of them.
        "title": "text!", "item_id": "ref:items", "item_ids": "refs:items", "area_id": "ref:areas", "every": "int",
        "unit": UNITS, "next_due": "date!", "contact_id": "ref:contacts", "notes": "text", "active": "bool",
        # cost: what it usually costs. plan_id: a subscription or service plan that does it, so it is
        # logged as done by itself on each due date in the plan's season. auto and plan are from 0.4.0,
        # kept in step for older data (auto = has a plan).
        "cost": "num", "plan_id": "ref:plans", "auto": "bool", "plan": "text",
    },
    # A subscription or service plan with a company, e.g. lawn care from April to October.
    # season_from/season_to: months 1-12 (may wrap, e.g. Nov-Feb); both empty means all year.
    "plans": {
        "name": "text!", "contact_id": "ref:contacts", "season_from": "int", "season_to": "int",
        "notes": "text", "active": "bool",
    },
    "log": {
        "task_id": "ref:tasks", "title": "text!", "item_id": "ref:items", "item_ids": "refs:items", "done_on": "date!",
        "notes": "text", "cost": "num", "contact_id": "ref:contacts", "done_by": "text",
        "project_id": "ref:projects",  # work done as part of a project: its costs are the project's actual costs
    },
    "contacts": {
        "name": "text!", "company": "text", "trade": "text", "phone": "text", "email": "text",
        "website": "text", "address": "text", "notes": "text",
    },
    "projects": {
        "title": "text!", "status": STATUSES, "area_id": "ref:areas", "item_id": "ref:items",
        "contact_id": "ref:contacts", "started_on": "date", "finished_on": "date", "cost": "num",
        "notes": "text",
    },
    "checklist": {
        "project_id": "ref:projects!", "title": "text!", "status": STEP_STATUSES, "sort": "int",
        "done_on": "date", "notes": "text",
    },
    "documents": {
        "title": "text!", "kind": DOC_KINDS, "item_id": "ref:items", "item_ids": "refs:items",
        "project_id": "ref:projects", "checklist_id": "ref:checklist", "log_id": "ref:log",  # log_id: the work it belongs to
        "doc_date": "date", "notes": "text",
    },
}
# Set by the server only, never from a request body.
EXTRA_COLUMNS = {
    # photo_lookup: the make and model last searched online, so each is searched once.
    "items": {"photo_lookup": "TEXT"},
    "tasks": {"last_done": "TEXT", "notified_due": "TEXT"},
    "documents": {"file": "TEXT", "original_name": "TEXT", "mime": "TEXT", "size": "INTEGER", "thumb": "TEXT",
                  "source_url": "TEXT"},  # where a photo found online came from
}
DEFAULTS = {"tasks": {"active": True, "every": 0, "unit": "months", "auto": False}, "projects": {"status": "planned"},
            "documents": {"kind": "other"}, "checklist": {"status": "open"}, "plans": {"active": True}}
SQL_TYPES = {"text": "TEXT", "date": "TEXT", "num": "REAL", "int": "INTEGER", "bool": "INTEGER"}


class Invalid(ValueError):
    """A request body that doesn't fit the fields; the message is shown to the user."""


def in_season(plan: dict, day: date) -> bool:
    """Whether a plan runs on that day: its season months, which may wrap the new year (Nov-Feb)."""
    start, end = plan.get("season_from"), plan.get("season_to")
    if not start or not end:
        return True
    m = day.month
    return start <= m <= end if start <= end else m >= start or m <= end


def add_interval(start: date, every: int, unit: str) -> date:
    if unit == "days":
        return start + timedelta(days=every)
    if unit == "weeks":
        return start + timedelta(weeks=every)
    months = every * (12 if unit == "years" else 1)
    y, m = divmod(start.month - 1 + months, 12)
    year, month = start.year + y, m + 1
    return date(year, month, min(start.day, calendar.monthrange(year, month)[1]))


def parse_date(value, name: str) -> str | None:
    if value in (None, ""):
        return None
    try:
        return date.fromisoformat(str(value)[:10]).isoformat()
    except ValueError:
        raise Invalid(f"{name}: not a date (expected YYYY-MM-DD)")


def clean(kind: str, body: dict, partial: bool = False) -> dict:
    """Only known fields, converted to their type. Missing required fields fail unless partial."""
    if not isinstance(body, dict):
        raise Invalid("expected an object")
    out = {}
    for name, ftype in FIELDS[kind].items():
        if name not in body:
            if partial:
                continue
            value = DEFAULTS.get(kind, {}).get(name)
        else:
            value = body[name]
        required = isinstance(ftype, str) and ftype.endswith("!")
        ftype = ftype.rstrip("!") if isinstance(ftype, str) else ftype
        if isinstance(value, str):
            value = value.strip()
        if value in (None, ""):
            if required:
                raise Invalid(f"{name} is required")
            out[name] = None
            continue
        if isinstance(ftype, list):
            if value not in ftype:
                raise Invalid(f"{name} must be one of {', '.join(ftype)}")
        elif ftype == "date":
            value = parse_date(value, name)
        elif ftype in ("num", "int") or ftype.startswith("ref:"):
            try:
                value = float(value) if ftype == "num" else int(value)
            except (TypeError, ValueError):
                raise Invalid(f"{name} must be a number")
            if ftype == "int" and value < 0:
                raise Invalid(f"{name} can't be negative")
            if name in ("season_from", "season_to") and not 1 <= value <= 12:
                raise Invalid(f"{name} must be a month from 1 to 12")
        elif ftype.startswith("refs:"):
            if isinstance(value, str):  # from a file upload form: "3,7,9"
                value = value.replace(",", " ").split()
            elif not isinstance(value, list):
                value = [value]
            try:
                ids = list(dict.fromkeys(int(v) for v in value if v not in (None, "")))
            except (TypeError, ValueError):
                raise Invalid(f"{name} must be a list of numbers")
            value = json.dumps(ids) if ids else None
        elif ftype == "bool":
            value = 1 if value in (True, 1, "1", "true", "on") else 0
        else:
            value = str(value)[:20000]
        out[name] = value
    if kind == "tasks":  # auto only follows the plan; it can't be set on its own
        if "plan_id" in out:
            out["auto"] = 1 if out["plan_id"] else 0
        else:
            out.pop("auto", None)
    if kind == "plans" and not partial and (out.get("season_from") is None) != (out.get("season_to") is None):
        raise Invalid("Set both months of the season, or neither for all year")
    if "item_ids" in FIELDS[kind]:
        # One item (item_id, as older pages and suggestions send) or several (item_ids): both are kept.
        if "item_ids" in body:
            ids = json.loads(out["item_ids"]) if out.get("item_ids") else []
            out["item_id"] = ids[0] if ids else None
        elif "item_id" in out:
            out["item_ids"] = json.dumps([out["item_id"]]) if out["item_id"] else None
    if kind == "tasks" and out.get("every") and not out.get("unit") and not partial:
        out["unit"] = "months"
    return out


class Store:
    def __init__(self, path: Path):
        self.db = sqlite3.connect(path, check_same_thread=False)
        self.db.row_factory = sqlite3.Row
        self.lock = threading.Lock()
        self.auto_lock = threading.Lock()  # one automatic run at a time, so nothing is logged twice
        with self.lock, self.db:
            self.db.execute("PRAGMA journal_mode=WAL")
            self.db.execute("PRAGMA foreign_keys=OFF")
            self.db.execute("CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)")
            for kind, fields in FIELDS.items():
                self.db.execute(f"CREATE TABLE IF NOT EXISTS {kind} "
                                "(id INTEGER PRIMARY KEY AUTOINCREMENT, created REAL, updated REAL)")
                have = {r["name"] for r in self.db.execute(f"PRAGMA table_info({kind})")}
                columns = {n: SQL_TYPES.get(t.rstrip("!"), "INTEGER" if t.startswith("ref:") else "TEXT")
                           if isinstance(t, str) else "TEXT" for n, t in fields.items()}
                columns.update(EXTRA_COLUMNS.get(kind, {}))
                for name, sql_type in columns.items():
                    if name not in have:  # also adds fields introduced by later versions
                        self.db.execute(f"ALTER TABLE {kind} ADD COLUMN {name} {sql_type}")
            self.db.execute("CREATE INDEX IF NOT EXISTS log_task ON log (task_id)")
            self.db.execute("CREATE INDEX IF NOT EXISTS log_done ON log (done_on)")
            # 0.4.0 kept the plan as text on each automatic task; it is a plan of its own now.
            for task in self.db.execute("SELECT id, title, plan, contact_id FROM tasks "
                                        "WHERE auto=1 AND plan_id IS NULL").fetchall():
                name = (task["plan"] or "").strip() or f"{task['title']} plan"
                found = self.db.execute("SELECT id FROM plans WHERE name=? AND contact_id IS ?",
                                        (name, task["contact_id"])).fetchone()
                plan_id = found["id"] if found else self.db.execute(
                    "INSERT INTO plans (created, updated, name, contact_id, active) VALUES (?, ?, ?, ?, 1)",
                    (time.time(), time.time(), name, task["contact_id"])).lastrowid
                self.db.execute("UPDATE tasks SET plan_id=? WHERE id=?", (plan_id, task["id"]))

    # --- meta ----------------------------------------------------------------------

    def get_meta(self, key: str) -> str | None:
        with self.lock:
            row = self.db.execute("SELECT value FROM meta WHERE key=?", (key,)).fetchone()
        return row[0] if row else None

    def set_meta(self, key: str, value: str | None) -> None:
        with self.lock, self.db:
            if value is None:
                self.db.execute("DELETE FROM meta WHERE key=?", (key,))
            else:
                self.db.execute("INSERT OR REPLACE INTO meta (key, value) VALUES (?, ?)", (key, value))

    # --- generic records ----------------------------------------------------------

    @staticmethod
    def _row(kind: str, row) -> dict:
        r = dict(row)
        if "item_ids" in FIELDS[kind]:  # a list; records from before 0.5.0 only have item_id
            r["item_ids"] = json.loads(r["item_ids"]) if r.get("item_ids") else [r["item_id"]] if r.get("item_id") else []
        return r

    def all(self, kind: str) -> list[dict]:
        order = {"log": "done_on DESC, id DESC", "tasks": "next_due, id",
                 "checklist": "project_id, sort, id"}.get(kind, "id")
        with self.lock:
            return [self._row(kind, r) for r in self.db.execute(f"SELECT * FROM {kind} ORDER BY {order}")]

    def get(self, kind: str, rid: int) -> dict | None:
        with self.lock:
            row = self.db.execute(f"SELECT * FROM {kind} WHERE id=?", (rid,)).fetchone()
        return self._row(kind, row) if row else None

    def _check_refs(self, values: dict) -> None:
        for name, value in values.items():
            if value is not None and name == "item_ids":
                for item in json.loads(value):
                    if not self.db.execute("SELECT 1 FROM items WHERE id=?", (item,)).fetchone():
                        raise Invalid("item_ids: no such item (it may have been deleted)")
                continue
            if value is None or not name.endswith("_id"):
                continue
            table = {"area_id": "areas", "item_id": "items", "contact_id": "contacts",
                     "project_id": "projects", "task_id": "tasks", "checklist_id": "checklist",
                     "photo_id": "documents", "plan_id": "plans", "log_id": "log"}[name]
            if not self.db.execute(f"SELECT 1 FROM {table} WHERE id=?", (value,)).fetchone():
                raise Invalid(f"{name}: no such entry (it may have been deleted)")

    def create(self, kind: str, values: dict, extra: dict | None = None) -> dict:
        values = {**values, **(extra or {})}
        now = time.time()
        with self.lock, self.db:
            self._check_refs(values)
            cols = ["created", "updated", *values]
            cur = self.db.execute(
                f"INSERT INTO {kind} ({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})",
                (now, now, *values.values()))
            rid = cur.lastrowid
        return self.get(kind, rid)

    def update(self, kind: str, rid: int, values: dict, extra: dict | None = None) -> dict | None:
        values = {**values, **(extra or {})}
        if values:
            with self.lock, self.db:
                self._check_refs(values)
                sets = ", ".join(f"{k}=?" for k in values)
                self.db.execute(f"UPDATE {kind} SET {sets}, updated=? WHERE id=?",
                                (*values.values(), time.time(), rid))
        return self.get(kind, rid)

    def delete(self, kind: str, rid: int) -> list[str]:
        """Delete one record; links to it are cleared. Returns stored files that are no longer used."""
        files: list[str] = []
        with self.lock, self.db:
            if kind == "items":
                # Tasks only for this item go with it; tasks shared with other items just drop it.
                # The history and documents stay, unlinked (or linked to the other items only).
                for table in ("tasks", "log", "documents"):
                    for row in self.db.execute(f"SELECT id, item_id, item_ids FROM {table}").fetchall():
                        ids = json.loads(row["item_ids"]) if row["item_ids"] else [row["item_id"]] if row["item_id"] else []
                        if rid not in ids:
                            continue
                        ids = [i for i in ids if i != rid]
                        if table == "tasks" and not ids:
                            self.db.execute("DELETE FROM tasks WHERE id=?", (row["id"],))
                        else:
                            self.db.execute(f"UPDATE {table} SET item_id=?, item_ids=? WHERE id=?",
                                            (ids[0] if ids else None, json.dumps(ids) if ids else None, row["id"]))
            if kind == "projects":
                # Its checklist goes with it; documents stay, unlinked from the project and its steps.
                self.db.execute("UPDATE documents SET checklist_id=NULL WHERE checklist_id IN "
                                "(SELECT id FROM checklist WHERE project_id=?)", (rid,))
                self.db.execute("DELETE FROM checklist WHERE project_id=?", (rid,))
            if kind == "plans":
                # Its tasks stay, done by hand from now on (auto off, so the 0.4.0 upgrade won't recreate it).
                self.db.execute("UPDATE tasks SET auto=0 WHERE plan_id=?", (rid,))
            if kind == "documents":
                row = self.db.execute("SELECT file, thumb FROM documents WHERE id=?", (rid,)).fetchone()
                if row:
                    files = [f for f in (row["file"], row["thumb"]) if f]
            column = {"areas": "area_id", "items": "item_id", "contacts": "contact_id",
                      "projects": "project_id", "tasks": "task_id", "checklist": "checklist_id",
                      "documents": "photo_id", "plans": "plan_id", "log": "log_id"}.get(kind)
            if column:
                for table, fields in FIELDS.items():
                    if column in fields:
                        self.db.execute(f"UPDATE {table} SET {column}=NULL WHERE {column}=?", (rid,))
            self.db.execute(f"DELETE FROM {kind} WHERE id=?", (rid,))
        return files

    # --- photos found online -----------------------------------------------------------

    def _has_picture(self, item_id: int) -> bool:
        """Whether the item has a photo or any picture among its documents."""
        return bool(self.db.execute(
            "SELECT 1 FROM items WHERE id=? AND photo_id IS NOT NULL UNION ALL "
            "SELECT 1 FROM documents WHERE mime LIKE 'image/%' AND (item_id=? OR EXISTS "
            "(SELECT 1 FROM json_each(documents.item_ids) WHERE value=?)) LIMIT 1",
            (item_id, item_id, item_id)).fetchone())

    def needs_photo(self) -> list[dict]:
        """Items without any picture, for the background search."""
        with self.lock:
            rows = self.db.execute("SELECT * FROM items WHERE photo_id IS NULL ORDER BY id").fetchall()
            return [self._row("items", r) for r in rows if not self._has_picture(r["id"])]

    def set_photo_lookup(self, item_id: int, query: str) -> None:
        with self.lock, self.db:
            self.db.execute("UPDATE items SET photo_lookup=? WHERE id=?", (query, item_id))

    def add_found_photo(self, item_id: int, query: str, values: dict, extra: dict,
                        replace: bool) -> tuple[dict | None, list[str]]:
        """Store a photo found online as the item's photo.

        Automatic (replace False): only while the item still has no picture at all, so a photo the
        user added meanwhile always wins. Picked by the user (replace True): it becomes the photo, and
        an earlier photo found online for this item alone is removed. Returns (document or None,
        stored files no longer used).
        """
        old_files: list[str] = []
        now = time.time()
        with self.lock, self.db:
            item = self.db.execute("SELECT id, photo_id FROM items WHERE id=?", (item_id,)).fetchone()
            if not item or (not replace and self._has_picture(item_id)):
                return None, []
            old = item["photo_id"] and self.db.execute(
                "SELECT id, file, thumb, item_ids FROM documents WHERE id=? AND source_url IS NOT NULL",
                (item["photo_id"],)).fetchone()
            if old and json.loads(old["item_ids"] or "[]") in ([], [item_id]):
                self.db.execute("DELETE FROM documents WHERE id=?", (old["id"],))
                old_files = [f for f in (old["file"], old["thumb"]) if f]
            values = {**values, **extra, "item_id": item_id, "item_ids": json.dumps([item_id])}
            cols = ["created", "updated", *values]
            doc_id = self.db.execute(
                f"INSERT INTO documents ({', '.join(cols)}) VALUES ({', '.join('?' * len(cols))})",
                (now, now, *values.values())).lastrowid
            self.db.execute("UPDATE items SET photo_id=?, photo_lookup=?, updated=? WHERE id=?",
                            (doc_id, query, now, item_id))
        return self.get("documents", doc_id), old_files

    # --- project checklists -----------------------------------------------------------

    def checklist_template(self) -> list[str]:
        saved = self.get_meta("checklist_template")
        return json.loads(saved) if saved is not None else list(DEFAULT_CHECKLIST)

    def add_checklist(self, project_id: int, titles: list[str]) -> int:
        """Add steps to a project, after its own ones; steps it already has are left out."""
        with self.lock:
            rows = self.db.execute("SELECT title, sort FROM checklist WHERE project_id=?", (project_id,)).fetchall()
        have = {r["title"].strip().lower() for r in rows}
        sort = max((r["sort"] or 0 for r in rows), default=0)
        added = 0
        for title in titles:
            title = title.strip()
            if not title or title.lower() in have:
                continue
            sort += 10
            have.add(title.lower())
            self.create("checklist", {"project_id": project_id, "title": title[:500], "status": "open",
                                      "sort": sort, "done_on": None, "notes": None})
            added += 1
        return added

    def next_sort(self, project_id: int) -> int:
        with self.lock:
            row = self.db.execute("SELECT MAX(sort) FROM checklist WHERE project_id=?", (project_id,)).fetchone()
        return (row[0] or 0) + 10

    # --- maintenance ----------------------------------------------------------------

    def complete(self, task_id: int, done_on: str, notes: str | None, cost: float | None,
                 contact_id: int | None, done_by: str | None) -> dict:
        task = self.get("tasks", task_id)
        if not task:
            raise Invalid("no such task")
        entry = self.create("log", {
            "task_id": task_id, "title": task["title"], "item_id": task["item_id"],
            "item_ids": json.dumps(task["item_ids"]) if task["item_ids"] else None, "done_on": done_on,
            "notes": notes, "cost": cost, "contact_id": contact_id or task["contact_id"], "done_by": done_by,
        })
        changes: dict = {"last_done": max(done_on, task["last_done"] or "")}
        if task["every"]:
            if done_on >= (task["last_done"] or ""):  # logging an older visit doesn't move the date back
                changes["next_due"] = add_interval(date.fromisoformat(done_on), task["every"],
                                                   task["unit"] or "months").isoformat()
        else:
            changes["active"] = 0  # a one-off task is finished
        self.update("tasks", task_id, {}, changes)
        return entry

    def auto_complete(self, today: date) -> list[str]:
        """Tasks on an active plan: log each due date up to today as done, in the plan's season only.

        Due dates outside the season are passed over without a log entry or cost, also for upcoming
        dates, so the next date shown is always one the plan really runs on."""
        with self.auto_lock:
            return self._auto_complete(today.isoformat())

    def _auto_complete(self, t: str) -> list[str]:
        done: list[str] = []
        plans = {p["id"]: p for p in self.all("plans")}
        for task in self.all("tasks"):
            plan = plans.get(task["plan_id"])
            if not (task["active"] and plan and plan["active"]):
                continue
            company = self.get("contacts", plan["contact_id"]) if plan["contact_id"] else None
            by = f" ({company['company'] or company['name']})" if company else ""
            for _ in range(1000):  # catches up on dates missed while the app was off; daily tasks skip a winter
                if not task or not task["active"]:
                    break
                due = date.fromisoformat(task["next_due"])
                if not in_season(plan, due):
                    if not task["every"]:
                        break  # a one-time date outside the season stays for you to decide
                    nxt = add_interval(due, task["every"], task["unit"] or "months").isoformat()
                    self.update("tasks", task["id"], {}, {"next_due": nxt})
                elif task["next_due"] <= t:
                    self.complete(task["id"], task["next_due"], f"Done automatically: {plan['name']}{by}",
                                  task["cost"], task["contact_id"] or plan["contact_id"], "Automatic")
                    done.append(task["title"])
                else:
                    break
                task = self.get("tasks", task["id"])
        return done

    def skip(self, task_id: int) -> dict:
        """Move a repeating task to its next date without logging it as done."""
        task = self.get("tasks", task_id)
        if not task:
            raise Invalid("no such task")
        if not task["every"]:
            raise Invalid("only repeating tasks can be skipped")
        due = add_interval(date.fromisoformat(task["next_due"]), task["every"], task["unit"] or "months")
        return self.update("tasks", task_id, {}, {"next_due": due.isoformat()})

    def summary(self, today: date, soon_days: int, warranty_days: int) -> dict:
        """What's due, for the Home Assistant sensors and notifications."""
        t, soon = today.isoformat(), (today + timedelta(days=soon_days)).isoformat()
        warn = (today + timedelta(days=warranty_days)).isoformat()
        items = {i["id"]: i for i in self.all("items")}
        tasks = [x for x in self.all("tasks") if x["active"]]
        out_task = lambda x: {"id": x["id"], "title": x["title"], "due": x["next_due"],
                              "item": ", ".join(items[i]["name"] for i in x["item_ids"] if i in items) or None}
        return {
            "overdue": [out_task(x) for x in tasks if x["next_due"] < t],
            "due_today": [out_task(x) for x in tasks if x["next_due"] == t],
            "due_soon": [out_task(x) for x in tasks if t <= x["next_due"] <= soon],
            "next": out_task(tasks[0]) if tasks else None,
            "warranties": [{"id": i["id"], "name": i["name"], "until": i["warranty_until"]}
                           for i in sorted(items.values(), key=lambda i: i["warranty_until"] or "")
                           if i["warranty_until"] and t <= i["warranty_until"] <= warn],
        }

    # --- export ---------------------------------------------------------------------

    def dump(self) -> dict:
        return {kind: self.all(kind) for kind in FIELDS}


def dumps(data) -> str:
    return json.dumps(data, ensure_ascii=False, indent=1)
