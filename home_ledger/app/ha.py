"""Home Assistant link: sensors for what's due, and notifications when a task becomes due."""
import asyncio
import json
import logging
import os
from datetime import date, datetime, time as dtime
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import aiohttp

from store import Store

log = logging.getLogger("home_ledger.ha")

API = "http://supervisor/core/api"
PREFIX = "sensor.home_ledger_"


class HomeAssistant:
    def __init__(self, session: aiohttp.ClientSession, store: Store, opts: dict):
        self.session = session
        self.store = store
        self.opts = opts
        self.token = os.environ.get("SUPERVISOR_TOKEN", "")
        self.tz: ZoneInfo | None = None
        self.currency = "EUR"
        self.connected = False
        self.last_error: str | None = None
        self.dirty = asyncio.Event()

    # --- REST ----------------------------------------------------------------------

    async def request(self, method: str, path: str, payload=None, timeout: float = 15):
        async with self.session.request(
                method, f"{API}{path}", json=payload, timeout=aiohttp.ClientTimeout(total=timeout),
                headers={"Authorization": f"Bearer {self.token}"}) as resp:
            text = await resp.text()
            if resp.status >= 400:
                raise RuntimeError(f"{method} {path}: HTTP {resp.status} {text[:200]}")
            try:
                return json.loads(text) if text else None
            except ValueError:
                return text

    async def load_config(self) -> None:
        cfg = await self.request("GET", "/config")
        try:
            self.tz = ZoneInfo(cfg.get("time_zone") or "UTC")
        except (ZoneInfoNotFoundError, ValueError):
            log.warning("Unknown time zone %r, using the system time", cfg.get("time_zone"))
        self.currency = cfg.get("currency") or self.currency
        self.connected = True

    def now(self) -> datetime:
        return datetime.now(self.tz) if self.tz else datetime.now()

    def today(self) -> date:
        return self.now().date()

    async def areas(self) -> list[str]:
        """The names of the areas set up in Home Assistant."""
        result = await self.request("POST", "/template",
                                    {"template": "{{ areas() | map('area_name') | list | to_json }}"})
        names = json.loads(result) if isinstance(result, str) else result
        return [n for n in names or [] if isinstance(n, str) and n.strip()]

    async def service(self, domain: str, service: str, data: dict) -> None:
        await self.request("POST", f"/services/{domain}/{service}", data)

    # --- sensors -----------------------------------------------------------------------

    async def publish(self) -> None:
        summary = await asyncio.to_thread(
            self.store.summary, self.today(), int(self.opts["due_soon_days"]),
            int(self.opts["warranty_notice_days"]) or 30)
        lists = lambda tasks: [{k: t[k] for k in ("title", "item", "due")} for t in tasks[:25]]
        sensors = {
            "overdue_tasks": (len(summary["overdue"]), {
                "friendly_name": "Home Ledger overdue tasks", "icon": "mdi:wrench-clock",
                "unit_of_measurement": "tasks", "state_class": "measurement", "tasks": lists(summary["overdue"])}),
            "tasks_due_soon": (len(summary["due_soon"]), {
                "friendly_name": "Home Ledger tasks due soon", "icon": "mdi:calendar-check",
                "unit_of_measurement": "tasks", "state_class": "measurement",
                "days": int(self.opts["due_soon_days"]), "tasks": lists(summary["due_soon"])}),
            "next_task": (summary["next"]["due"] if summary["next"] else "unknown", {
                "friendly_name": "Home Ledger next task", "icon": "mdi:hammer-wrench", "device_class": "date",
                "title": summary["next"]["title"] if summary["next"] else None,
                "item": summary["next"]["item"] if summary["next"] else None}),
            "warranties_ending": (len(summary["warranties"]), {
                "friendly_name": "Home Ledger warranties ending", "icon": "mdi:shield-alert-outline",
                "unit_of_measurement": "items", "state_class": "measurement",
                "items": [{"name": w["name"], "until": w["until"]} for w in summary["warranties"][:25]]}),
        }
        for name, (state, attrs) in sensors.items():
            await self.request("POST", f"/states/{PREFIX}{name}", {"state": state, "attributes": attrs})
        await self.notify(summary)

    # --- notifications ------------------------------------------------------------------

    def notify_time_reached(self) -> bool:
        hh, mm = (int(x) for x in str(self.opts["notify_time"]).split(":"))
        return self.now().time() >= dtime(hh, mm)

    async def send(self, notification_id: str, title: str, message: str) -> None:
        if self.opts["persistent_notifications"]:
            await self.service("persistent_notification", "create",
                               {"notification_id": notification_id, "title": title, "message": message})
        for target in self.opts.get("notify_services") or []:
            target = target.strip()
            if not target:
                continue
            service = target.split(".", 1)[1] if target.startswith("notify.") else target
            try:
                await self.service("notify", service, {"title": title, "message": message})
            except (RuntimeError, aiohttp.ClientError, asyncio.TimeoutError) as err:
                log.warning("Could not notify %s: %s", target, err)

    async def notify(self, summary: dict) -> None:
        if not self.notify_time_reached():
            return
        tasks = {t["id"]: t for t in await asyncio.to_thread(self.store.all, "tasks")}
        plans = {p["id"]: p for p in await asyncio.to_thread(self.store.all, "plans")}
        for due in summary["overdue"] + summary["due_today"]:
            task = tasks.get(due["id"])
            on_plan = task and plans.get(task["plan_id"], {}).get("active")
            if not task or on_plan or task["notified_due"] == task["next_due"]:  # a plan does it: no reminder
                continue
            what = f" ({due['item']})" if due["item"] else ""
            when = "today" if due["due"] == self.today().isoformat() else f"since {due['due']}"
            await self.send(f"home_ledger_task_{task['id']}", "Home maintenance due",
                            f"**{task['title']}**{what} is due {when}. Mark it done in Home Ledger.")
            await asyncio.to_thread(self.store.update, "tasks", task["id"], {}, {"notified_due": task["next_due"]})
            log.info("Notified: %s is due", task["title"])
        if int(self.opts["warranty_notice_days"]) > 0:
            for w in summary["warranties"]:
                key = f"warranty_notified:{w['id']}"
                if self.store.get_meta(key) == w["until"]:
                    continue
                await self.send(f"home_ledger_warranty_{w['id']}", "Warranty ending",
                                f"The warranty of **{w['name']}** ends on {w['until']}.")
                await asyncio.to_thread(self.store.set_meta, key, w["until"])

    async def dismiss(self, task_id: int) -> None:
        if not self.opts["persistent_notifications"]:
            return
        try:
            await self.service("persistent_notification", "dismiss",
                               {"notification_id": f"home_ledger_task_{task_id}"})
        except (RuntimeError, aiohttp.ClientError, asyncio.TimeoutError) as err:
            log.debug("Could not dismiss the notification: %s", err)

    # --- loop ------------------------------------------------------------------------------

    def changed(self) -> None:
        self.dirty.set()

    async def run(self) -> None:
        while True:
            try:
                if not self.connected:
                    await self.load_config()
                    log.info("Connected to Home Assistant (time zone %s)", self.tz)
                self.dirty.clear()
                await self.publish()
                self.last_error = None
            except (RuntimeError, aiohttp.ClientError, asyncio.TimeoutError, OSError, ValueError) as err:
                if str(err) != self.last_error:
                    log.warning("Home Assistant: %s", err)
                self.last_error = str(err)
            try:
                # Every minute, so a notification goes out soon after notify_time and the date
                # sensors roll over at midnight; changes made in the app are sent right away.
                await asyncio.wait_for(self.dirty.wait(), timeout=60)
            except asyncio.TimeoutError:
                pass
