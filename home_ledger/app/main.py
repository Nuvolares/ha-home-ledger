"""Home Ledger web server (served to Home Assistant through Ingress)."""
import asyncio
import hashlib
import json
import logging
import mimetypes
import os
import re
import tempfile
import time
import uuid
import zipfile
from datetime import date
from pathlib import Path
from urllib.parse import quote

import aiohttp
from aiohttp import web

import demo
import photos
from ha import HomeAssistant
from store import FIELDS, Invalid, Store, clean, dumps, parse_date

log = logging.getLogger("home_ledger")

DATA_DIR = Path(os.environ.get("HL_DATA_DIR", "/data"))
FILES_DIR = DATA_DIR / "files"
STATIC_DIR = Path(__file__).resolve().parent / "static"
DEMO = bool(os.environ.get("HL_DEMO"))

DEFAULT_OPTIONS = {
    "due_soon_days": 14,
    "notify_time": "09:00",
    "persistent_notifications": True,
    "notify_services": [],
    "warranty_notice_days": 30,
    "max_upload_mb": 50,
    "log_level": "info",
    "image_search_key": "",
}

ALLOWED_CLIENTS = {"172.30.32.2", "127.0.0.1", "::1"}  # Supervisor ingress proxy + local checks
EDITABLE = {"areas", "items", "tasks", "log", "contacts", "plans", "projects", "checklist", "documents"}
CREATABLE = EDITABLE - {"documents"}  # documents are created by uploading a file
# Shown in the browser; anything else is downloaded. Never HTML or SVG: they could run scripts
# on Home Assistant's own address.
INLINE_TYPES = {"image/jpeg", "image/png", "image/gif", "image/webp", "image/avif", "application/pdf"}

try:
    from PIL import Image, ImageOps
except ImportError:  # thumbnails are optional
    Image = None


def load_options() -> dict:
    opts = dict(DEFAULT_OPTIONS)
    try:
        opts.update(json.loads((DATA_DIR / "options.json").read_text()))
    except FileNotFoundError:
        pass
    except ValueError as err:
        log.error("Could not parse options.json: %s", err)
    return opts


# --- middleware -----------------------------------------------------------------

@web.middleware
async def guard(request: web.Request, handler):
    # Home Assistant does the login; only its ingress proxy may talk to us.
    if not DEMO and request.remote not in ALLOWED_CLIENTS:
        raise web.HTTPForbidden()
    try:
        response = await handler(request)
    except Invalid as err:
        return web.json_response({"error": str(err)}, status=400)
    if request.path.startswith("/static/"):
        response.headers["Cache-Control"] = "no-cache"  # the browser checks its copy on every load
    return response


def user_name(request: web.Request) -> str | None:
    """The signed-in Home Assistant user, set by the Supervisor's ingress proxy."""
    if DEMO:
        return "Demo"
    return (request.headers.get("X-Remote-User-Display-Name")
            or request.headers.get("X-Remote-User-Name") or None)


def changed(request: web.Request) -> None:
    if request.app["ha"]:
        request.app["ha"].changed()


async def body_json(request: web.Request) -> dict:
    try:
        body = await request.json()
    except ValueError:
        raise Invalid("expected JSON")
    if not isinstance(body, dict):
        raise Invalid("expected an object")
    return body


def record_id(request: web.Request) -> int:
    try:
        return int(request.match_info["id"])
    except ValueError:
        raise web.HTTPNotFound()


# --- page -------------------------------------------------------------------------

INDEX_HTML: str | None = None


async def index(request: web.Request) -> web.Response:
    global INDEX_HTML
    if INDEX_HTML is None:
        h = hashlib.sha256()
        for name in ("app.js", "style.css"):
            h.update((STATIC_DIR / name).read_bytes())
        v = h.hexdigest()[:12]
        INDEX_HTML = ((STATIC_DIR / "index.html").read_text(encoding="utf-8")
                      .replace('src="static/app.js"', f'src="static/app.js?v={v}"')
                      .replace('href="static/style.css"', f'href="static/style.css?v={v}"'))
    return web.Response(text=INDEX_HTML, content_type="text/html", headers={"Cache-Control": "no-cache"})


# --- data -------------------------------------------------------------------------

def today(app: web.Application) -> date:
    return app["ha"].today() if app["ha"] else date.today()


async def api_all(request: web.Request) -> web.Response:
    """Everything at once: a household's ledger is small, and the page filters and searches it."""
    store: Store = request.app["store"]
    ha: HomeAssistant | None = request.app["ha"]
    if await asyncio.to_thread(store.auto_complete, today(request.app)):
        changed(request)
    data = await asyncio.to_thread(store.dump)
    for doc in data["documents"]:
        doc.pop("file", None)
        doc["has_thumb"] = bool(doc.pop("thumb", None))
    opts = request.app["opts"]
    data.update({
        "today": today(request.app).isoformat(),
        "currency": ha.currency if ha else "EUR",
        "due_soon_days": int(opts["due_soon_days"]),
        "warranty_days": int(opts["warranty_notice_days"]) or 30,
        "max_upload_mb": int(opts["max_upload_mb"]),
        "photo_search": bool(search_key(request.app)), "photo_error": request.app["photo_error"],
        "ha": None if DEMO else {"connected": ha.connected, "error": ha.last_error},
        "demo": DEMO,
        "user": user_name(request),
        "checklist_template": store.checklist_template(),
    })
    return web.json_response(data, headers={"Cache-Control": "no-store"})


def kind_of(request: web.Request, allowed: set[str]) -> str:
    kind = request.match_info["kind"]
    if kind not in allowed:
        raise web.HTTPNotFound()
    return kind


async def api_create(request: web.Request) -> web.Response:
    kind = kind_of(request, CREATABLE)
    body = await body_json(request)
    store: Store = request.app["store"]
    values = clean(kind, body)
    if kind == "log" and not values.get("done_by"):
        values["done_by"] = user_name(request)
    if kind == "checklist":
        step_dates(request, values, None)
        if values.get("sort") is None and values.get("project_id"):
            values["sort"] = await asyncio.to_thread(store.next_sort, values["project_id"])
    record = await asyncio.to_thread(store.create, kind, values)
    if kind == "items":
        request.app["photo_wake"].set()  # look for a photo of it
    if kind == "projects" and body.get("with_checklist", True):
        # A new project starts with the checklist template (permits, quotes, inspections, ...).
        await asyncio.to_thread(store.add_checklist, record["id"], store.checklist_template())
    changed(request)
    return web.json_response(record, status=201)


def step_dates(request: web.Request, values: dict, old: dict | None) -> None:
    """A checklist step gets the date it was ticked off, unless one was given."""
    if "status" not in values:
        return
    if values["status"] == "open":
        values["done_on"] = None
    elif not values.get("done_on") and not (old and old["status"] == values["status"] and old["done_on"]):
        values["done_on"] = today(request.app).isoformat()


async def api_update(request: web.Request) -> web.Response:
    kind = kind_of(request, EDITABLE)
    rid = record_id(request)
    values = clean(kind, await body_json(request), partial=True)
    if kind == "checklist":
        old = await asyncio.to_thread(request.app["store"].get, "checklist", rid)
        if old is None:
            raise web.HTTPNotFound()
        step_dates(request, values, old)
    record = await asyncio.to_thread(request.app["store"].update, kind, rid, values)
    if record is None:
        raise web.HTTPNotFound()
    if kind == "items" and ("make" in values or "model" in values):
        request.app["photo_wake"].set()
    changed(request)
    return web.json_response(record)


async def api_delete(request: web.Request) -> web.Response:
    kind = kind_of(request, EDITABLE)
    rid = record_id(request)
    files = await asyncio.to_thread(request.app["store"].delete, kind, rid)
    for name in files:
        try:
            (FILES_DIR / name).unlink()
        except FileNotFoundError:
            pass
    if kind == "tasks" and request.app["ha"]:
        await request.app["ha"].dismiss(rid)
    changed(request)
    return web.json_response({"ok": True})


async def api_done(request: web.Request) -> web.Response:
    rid = record_id(request)
    body = await body_json(request)
    done_on = parse_date(body.get("done_on"), "done_on") or today(request.app).isoformat()
    extra = clean("log", {"title": "x", "done_on": done_on, "notes": body.get("notes"),
                          "cost": body.get("cost"), "contact_id": body.get("contact_id")})
    entry = await asyncio.to_thread(request.app["store"].complete, rid, done_on, extra["notes"],
                                    extra["cost"], extra["contact_id"], user_name(request))
    if request.app["ha"]:
        await request.app["ha"].dismiss(rid)
    changed(request)
    return web.json_response(entry, status=201)


async def api_skip(request: web.Request) -> web.Response:
    task = await asyncio.to_thread(request.app["store"].skip, record_id(request))
    if request.app["ha"]:
        await request.app["ha"].dismiss(task["id"])
    changed(request)
    return web.json_response(task)


async def api_add_checklist(request: web.Request) -> web.Response:
    """Add the checklist template to an existing project; steps it already has are left out."""
    store: Store = request.app["store"]
    project = await asyncio.to_thread(store.get, "projects", record_id(request))
    if not project:
        raise web.HTTPNotFound()
    added = await asyncio.to_thread(store.add_checklist, project["id"], store.checklist_template())
    return web.json_response({"added": added})


async def api_checklist_template(request: web.Request) -> web.Response:
    body = await body_json(request)
    steps = body.get("steps")
    if not isinstance(steps, list) or not all(isinstance(s, str) for s in steps):
        raise Invalid("steps must be a list of texts")
    steps = [s.strip()[:500] for s in steps if s.strip()][:200]
    store: Store = request.app["store"]
    await asyncio.to_thread(store.set_meta, "checklist_template", json.dumps(steps))
    return web.json_response({"steps": steps})


async def api_import_areas(request: web.Request) -> web.Response:
    ha: HomeAssistant | None = request.app["ha"]
    names = demo.HA_AREAS if DEMO else None
    if names is None:
        try:
            names = await ha.areas()
        except (RuntimeError, aiohttp.ClientError, asyncio.TimeoutError, ValueError) as err:
            return web.json_response({"error": f"Could not get the areas from Home Assistant: {err}"}, status=502)
    added = await asyncio.to_thread(add_areas, request.app["store"], names)
    return web.json_response({"added": added})


def add_areas(store: Store, names: list[str]) -> list[str]:
    have = {a["name"].strip().lower() for a in store.all("areas")}
    added = []
    for name in names:
        if name.strip().lower() not in have:
            store.create("areas", {"name": name.strip(), "notes": None})
            have.add(name.strip().lower())
            added.append(name.strip())
    return added


# --- files ------------------------------------------------------------------------

def make_thumb(source: Path, target: Path) -> bool:
    if Image is None:
        return False
    try:
        with Image.open(source) as img:
            img = ImageOps.exif_transpose(img)
            img.thumbnail((480, 480))
            img.convert("RGB").save(target, "JPEG", quality=80)
        return True
    except Exception as err:  # noqa: BLE001 - any unreadable picture just has no thumbnail
        log.debug("No thumbnail for %s: %s", source.name, err)
        return False


UPLOAD_TOKEN = re.compile(r"^[0-9a-f]{32}$")
UPLOAD_PREFIX = ".upload-"


def upload_limit(app: web.Application) -> int:
    return int(app["opts"]["max_upload_mb"]) * 1024 * 1024


def too_large(limit: int) -> Invalid:
    return Invalid(f"The file is larger than {limit // (1024 * 1024)} MB (see max_upload_mb in the app's options)")


def stored_path(original: str) -> Path:
    ext = re.sub(r"[^a-z0-9]", "", Path(original).suffix.lower())[:8]
    return FILES_DIR / f"{uuid.uuid4().hex}{'.' + ext if ext else ''}"


async def api_upload_piece(request: web.Request) -> web.Response:
    """One piece of a file, sent before the document itself.

    Proxies in front of Home Assistant (its ingress, NGINX, Cloudflare) may refuse large requests, so the
    page sends files in pieces small enough for them. A piece sent again (after a failed try) overwrites
    from its offset.
    """
    token = request.match_info["token"]
    if not UPLOAD_TOKEN.match(token):
        raise web.HTTPNotFound()
    try:
        offset = int(request.query.get("offset", "0"))
    except ValueError:
        raise Invalid("offset must be a number")
    limit = upload_limit(request.app)
    path = FILES_DIR / f"{UPLOAD_PREFIX}{token}"
    have = path.stat().st_size if path.exists() else 0
    if not 0 <= offset <= have:
        raise Invalid("The upload's pieces arrived out of order. Try again.")
    FILES_DIR.mkdir(parents=True, exist_ok=True)
    size = offset
    with path.open("r+b" if path.exists() else "wb") as fh:
        fh.truncate(offset)
        fh.seek(offset)
        while chunk := await request.content.read(256 * 1024):
            size += len(chunk)
            if size > limit:
                fh.close()
                path.unlink(missing_ok=True)
                raise too_large(limit)
            fh.write(chunk)
    return web.json_response({"size": size})


def drop_stale_uploads() -> None:
    """Pieces of uploads that were never finished, after a day."""
    cutoff = time.time() - 86400
    for path in FILES_DIR.glob(f"{UPLOAD_PREFIX}*"):
        try:
            if path.stat().st_mtime < cutoff:
                path.unlink()
        except FileNotFoundError:
            pass


async def api_upload(request: web.Request) -> web.Response:
    """A document: its file sent along (one request), or put together from pieces sent before (upload)."""
    limit = upload_limit(request.app)
    fields: dict = {}
    stored: Path | None = None
    original = mime = None
    token = sent_name = sent_type = None
    size = 0
    try:
        reader = await request.multipart()
    except (AssertionError, ValueError):
        raise Invalid("expected a file upload")
    FILES_DIR.mkdir(parents=True, exist_ok=True)
    try:
        async for part in reader:
            if part.name == "file" and part.filename:
                if stored:
                    raise Invalid("one file at a time")
                original = Path(part.filename).name[:200]
                stored = stored_path(original)
                mime = mimetypes.guess_type(original)[0] or part.headers.get("Content-Type") \
                    or "application/octet-stream"
                with stored.open("wb") as fh:
                    while chunk := await part.read_chunk(256 * 1024):
                        size += len(chunk)
                        if size > limit:
                            raise too_large(limit)
                        fh.write(chunk)
            elif part.name == "upload":
                token = (await part.text()).strip()
            elif part.name == "filename":
                sent_name = (await part.text()).strip()
            elif part.name == "content_type":
                sent_type = (await part.text()).strip()[:100]
            elif part.name in FIELDS["documents"]:
                fields[part.name] = (await part.text())[:20000]
        if token and not stored:
            pieces = FILES_DIR / f"{UPLOAD_PREFIX}{token}"
            if not UPLOAD_TOKEN.match(token) or not pieces.is_file():
                raise Invalid("The upload wasn't found (it may have expired). Try again.")
            original = Path(sent_name or "file").name[:200] or "file"
            stored = stored_path(original)
            pieces.rename(stored)
            size = stored.stat().st_size
            if size > limit:
                raise too_large(limit)
            mime = mimetypes.guess_type(original)[0] or sent_type or "application/octet-stream"
        if not stored:
            raise Invalid("no file was sent")
        if not fields.get("title"):
            fields["title"] = Path(original).stem or original
        if not fields.get("kind"):
            fields["kind"] = "photo" if mime.startswith("image/") else "other"
        values = clean("documents", fields)
        thumb = None
        if mime.startswith("image/"):
            target = stored.with_name(stored.stem + "_t.jpg")
            if await asyncio.to_thread(make_thumb, stored, target):
                thumb = target.name
        record = await asyncio.to_thread(request.app["store"].create, "documents", values, {
            "file": stored.name, "original_name": original, "mime": mime, "size": size, "thumb": thumb})
    except BaseException:
        if stored:
            stored.unlink(missing_ok=True)
            stored.with_name(stored.stem + "_t.jpg").unlink(missing_ok=True)
        raise
    record.pop("file", None)
    record["has_thumb"] = bool(record.pop("thumb", None))
    log.info("Stored %s (%d KB)", original, size // 1024)
    return web.json_response(record, status=201)


# --- photos found online ------------------------------------------------------------

def search_key(app: web.Application) -> str:
    return str(app["opts"].get("image_search_key") or "").strip()


async def save_found(app: web.Application, item: dict, query: str, cand: dict, got: tuple,
                     replace: bool) -> dict | None:
    """Store a downloaded picture as the item's photo (see Store.add_found_photo)."""
    data, mime, ext = got
    FILES_DIR.mkdir(parents=True, exist_ok=True)
    stored = FILES_DIR / f"{uuid.uuid4().hex}.{ext}"
    thumb = stored.with_name(stored.stem + "_t.jpg")
    try:
        await asyncio.to_thread(stored.write_bytes, data)
        if not await asyncio.to_thread(make_thumb, stored, thumb):
            raise Invalid("This picture can't be shown. Pick another one.")
        source = cand.get("page") or ""
        values = clean("documents", {
            "title": f"{query} photo", "kind": "photo", "doc_date": today(app).isoformat(),
            "notes": (f"Found online{' on ' + cand['source'] if cand.get('source') else ''}"
                      f"{': ' + source if source else ''}")[:2000]})
        doc, old_files = await asyncio.to_thread(app["store"].add_found_photo, item["id"], query.lower(), values, {
            "file": stored.name, "original_name": f"{query}.{ext}"[:200], "mime": mime, "size": len(data),
            "thumb": thumb.name, "source_url": (source or cand["thumb"])[:2000]}, replace)
    except BaseException:
        stored.unlink(missing_ok=True)
        thumb.unlink(missing_ok=True)
        raise
    if doc is None:  # the item got a picture meanwhile (or was deleted)
        stored.unlink(missing_ok=True)
        thumb.unlink(missing_ok=True)
        return None
    for name in old_files:
        (FILES_DIR / name).unlink(missing_ok=True)
    if app["ha"]:
        app["ha"].changed()
    return doc


async def find_missing_photos(app: web.Application) -> None:
    """Items with a make and model but no picture get the best match, once per make and model."""
    key = search_key(app)
    if not key or photos.Image is None:
        return
    store: Store = app["store"]
    for item in await asyncio.to_thread(store.needs_photo):
        query = photos.query_for(item)
        if not query or item.get("photo_lookup") == query.lower():
            continue
        async with app["photo_lock"]:
            try:
                found = await photos.first_photo(app["http"], key, query)
            except photos.PhotoError as err:
                app["photo_error"] = str(err)
                log.warning("Photo search for %s: %s", item["name"], err)
                return  # a refused key or the limit: try again on the next round
            app["photo_error"] = None
            if found and await save_found(app, item, query, *found, replace=False):
                log.info("Found a photo of %s (%s)", item["name"], query)
            else:
                # Searched once; a photo removed later doesn't come back. Changing the make or model
                # searches again, and the item page can search by hand.
                await asyncio.to_thread(store.set_photo_lookup, item["id"], query.lower())
        await asyncio.sleep(1.2)  # Brave's free plan allows one search a second


async def photo_finder(app: web.Application) -> None:
    while True:
        app["photo_wake"].clear()
        try:
            await find_missing_photos(app)
        except Exception:  # noqa: BLE001 - keep the loop alive; the next run tries again
            log.exception("Photo search failed")
        try:
            await asyncio.wait_for(app["photo_wake"].wait(), 3600)
        except asyncio.TimeoutError:
            pass


async def item_for_photo(request: web.Request) -> tuple[dict, str]:
    item = await asyncio.to_thread(request.app["store"].get, "items", record_id(request))
    if not item:
        raise web.HTTPNotFound()
    query = photos.query_for(item)
    if not query:
        raise Invalid("Fill in the item's make and model first; the search uses both.")
    return item, query


async def api_photo_search(request: web.Request) -> web.Response:
    """Pictures for the item's make and model, for picking one by hand."""
    _, query = await item_for_photo(request)
    try:
        results = await photos.search(request.app["http"], search_key(request.app), query)
    except photos.PhotoError as err:
        raise Invalid(str(err))
    return web.json_response({"query": query, "results": results})


async def api_photo_pick(request: web.Request) -> web.Response:
    item, query = await item_for_photo(request)
    body = await body_json(request)
    cand = {"thumb": str(body.get("thumb") or ""), "page": str(body.get("page") or "")[:2000],
            "source": str(body.get("source") or "")[:200]}
    if not photos.allowed(cand["thumb"]):
        raise Invalid("That picture isn't from the search results.")
    async with request.app["photo_lock"]:
        got = await photos.download(request.app["http"], cand["thumb"])
        if not got:
            raise Invalid("This picture couldn't be downloaded or is too small. Pick another one.")
        doc = await save_found(request.app, item, query, cand, got, replace=True)
    return web.json_response(doc, status=201)


async def api_file(request: web.Request) -> web.StreamResponse:
    doc = await asyncio.to_thread(request.app["store"].get, "documents", record_id(request))
    if not doc or not doc["file"]:
        raise web.HTTPNotFound()
    thumb = request.query.get("thumb") and doc["thumb"]
    path = FILES_DIR / (doc["thumb"] if thumb else doc["file"])
    if not path.is_file():
        raise web.HTTPNotFound(text="the file is missing")
    mime = "image/jpeg" if thumb else doc["mime"]
    inline = mime in INLINE_TYPES and not request.query.get("download")
    name = (doc["original_name"] or path.name) if not thumb else "thumbnail.jpg"
    ascii_name = name.encode("ascii", "replace").decode().replace("?", "_").replace('"', "_")
    headers = {
        "Content-Type": mime if inline else "application/octet-stream",
        "Content-Disposition": f"{'inline' if inline else 'attachment'}; filename=\"{ascii_name}\"; "
                               f"filename*=UTF-8''{quote(name, safe='')}",
        "X-Content-Type-Options": "nosniff",
        "Cache-Control": "private, max-age=86400",
    }
    if mime != "application/pdf":  # Chrome won't show a PDF from a sandboxed page
        headers["Content-Security-Policy"] = "sandbox; default-src 'none'; img-src 'self'"
    return web.FileResponse(path, headers=headers)


async def api_export(request: web.Request) -> web.StreamResponse:
    """Everything in one zip file: the records as JSON and every stored document."""
    store: Store = request.app["store"]

    def build() -> Path:
        data = store.dump()
        fd, tmp = tempfile.mkstemp(suffix=".zip")
        os.close(fd)
        with zipfile.ZipFile(tmp, "w", zipfile.ZIP_DEFLATED) as zf:
            for doc in data["documents"]:
                path = FILES_DIR / (doc.get("file") or "")
                if doc.get("file") and path.is_file():
                    safe = re.sub(r"[^\w.() -]", "_", doc["original_name"] or path.name)
                    arcname = f"documents/{doc['id']}-{safe}"
                    zf.write(path, arcname)
                    doc["export_path"] = arcname
                doc.pop("file", None)
                doc.pop("thumb", None)
            zf.writestr("home-ledger.json", dumps(data))
        return Path(tmp)

    tmp = await asyncio.to_thread(build)
    try:
        response = web.StreamResponse(headers={
            "Content-Type": "application/zip",
            "Content-Disposition": f'attachment; filename="home-ledger-{today(request.app).isoformat()}.zip"',
            "Content-Length": str(tmp.stat().st_size),
        })
        await response.prepare(request)
        with tmp.open("rb") as fh:
            while chunk := await asyncio.to_thread(fh.read, 256 * 1024):
                await response.write(chunk)
        await response.write_eof()
        return response
    finally:
        tmp.unlink(missing_ok=True)


# --- lifecycle --------------------------------------------------------------------

async def first_areas(app: web.Application) -> None:
    """On the first start, take over the areas from Home Assistant as the rooms."""
    store: Store = app["store"]
    if store.get_meta("areas_seeded") or store.all("areas"):
        return
    ha: HomeAssistant = app["ha"]
    while not ha.connected:
        await asyncio.sleep(5)
    try:
        added = await asyncio.to_thread(add_areas, store, await ha.areas())
        log.info("Took over %d areas from Home Assistant", len(added))
    except (RuntimeError, aiohttp.ClientError, asyncio.TimeoutError, ValueError) as err:
        log.warning("Could not get the areas from Home Assistant: %s", err)
    store.set_meta("areas_seeded", "1")


async def auto_tasks(app: web.Application) -> None:
    """Tasks covered by a subscription or service plan are logged as done on their due date."""
    while True:
        try:
            await asyncio.to_thread(drop_stale_uploads)
        try:
            done = await asyncio.to_thread(app["store"].auto_complete, today(app))
            if done:
                log.info("Done automatically: %s", ", ".join(done))
                if app["ha"]:
                    app["ha"].changed()
        except Exception:  # noqa: BLE001 - keep the loop alive; the next run tries again
            log.exception("Automatic tasks failed")
        await asyncio.sleep(300)


async def on_startup(app: web.Application) -> None:
    app["http"] = aiohttp.ClientSession()
    app["tasks"] = []
    if DEMO:
        await asyncio.to_thread(demo.seed, app["store"])
    else:
        app["ha"] = HomeAssistant(app["http"], app["store"], app["opts"])
        app["tasks"] += [asyncio.create_task(app["ha"].run()), asyncio.create_task(first_areas(app))]
    app["tasks"].append(asyncio.create_task(auto_tasks(app)))
    app["photo_lock"], app["photo_wake"], app["photo_error"] = asyncio.Lock(), asyncio.Event(), None
    app["tasks"].append(asyncio.create_task(photo_finder(app)))


async def on_cleanup(app: web.Application) -> None:
    for task in app["tasks"]:
        task.cancel()
    await app["http"].close()


def main() -> None:
    opts = load_options()
    logging.basicConfig(level=str(opts["log_level"]).upper(),
                        format="%(asctime)s %(levelname)s %(name)s: %(message)s", datefmt="%H:%M:%S")
    logging.getLogger("aiohttp.access").setLevel(logging.WARNING)
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    FILES_DIR.mkdir(parents=True, exist_ok=True)

    app = web.Application(middlewares=[guard],
                          client_max_size=(int(opts["max_upload_mb"]) + 1) * 1024 * 1024)
    app["opts"] = opts
    app["store"] = Store(DATA_DIR / "home_ledger.db")
    app["ha"] = None
    r = app.router
    r.add_get("/", index)
    r.add_get("/api/all", api_all)
    r.add_get("/api/export.zip", api_export)
    r.add_post("/api/documents", api_upload)
    r.add_put("/api/uploads/{token}", api_upload_piece)
    r.add_get("/api/files/{id}", api_file)
    r.add_post("/api/tasks/{id}/done", api_done)
    r.add_post("/api/tasks/{id}/skip", api_skip)
    r.add_post("/api/areas/import", api_import_areas)
    r.add_get("/api/items/{id}/photo/search", api_photo_search)
    r.add_post("/api/items/{id}/photo", api_photo_pick)
    r.add_post("/api/projects/{id}/checklist", api_add_checklist)
    r.add_put("/api/checklist_template", api_checklist_template)
    r.add_post("/api/{kind}", api_create)
    r.add_put("/api/{kind}/{id}", api_update)
    r.add_delete("/api/{kind}/{id}", api_delete)
    r.add_static("/static", STATIC_DIR)
    app.on_startup.append(on_startup)
    app.on_cleanup.append(on_cleanup)
    log.info("Home Ledger %s starting", os.environ.get("BUILD_VERSION", "dev"))
    web.run_app(app, host="0.0.0.0", port=int(os.environ.get("HL_PORT", 8099)), print=None)


if __name__ == "__main__":
    main()
