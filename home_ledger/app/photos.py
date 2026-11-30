"""Item photos found online from the item's make and model (Brave Search image search).

Only the make and model are sent to Brave. Pictures are downloaded from Brave's own image server
(the copy shown in its results), never from the sites they were found on, so this never reaches
into the home network or onto arbitrary websites.
"""
import io
import logging
import os
from urllib.parse import urlsplit

import aiohttp

try:
    from PIL import Image
except ImportError:  # without Pillow pictures can't be checked, so none are fetched
    Image = None

log = logging.getLogger("home_ledger.photos")

SEARCH_URL = os.environ.get("HL_IMAGE_SEARCH_URL", "https://api.search.brave.com/res/v1/images/search")
# HL_IMAGE_SEARCH_URL points the search at a test server, whose pictures it then serves too.
TESTING = "HL_IMAGE_SEARCH_URL" in os.environ
IMAGE_HOST = urlsplit(SEARCH_URL).hostname if TESTING else "imgs.search.brave.com"
MAX_BYTES = 8 * 1024 * 1024
MIN_SIDE = 120  # smaller pictures are icons or logos, not the product
FORMATS = {"JPEG": ("image/jpeg", "jpg"), "PNG": ("image/png", "png"), "WEBP": ("image/webp", "webp")}
TIMEOUT = aiohttp.ClientTimeout(total=20)


class PhotoError(Exception):
    """Searching failed (no key, a refused key, the limit reached); the message is shown to the user."""


def query_for(item: dict) -> str | None:
    """What to search for: make and model, both needed (a make alone finds the brand's logo)."""
    make, model = (item.get("make") or "").strip(), (item.get("model") or "").strip()
    return f"{make} {model}" if make and model else None


def allowed(url: str | None) -> bool:
    if not url:
        return False
    parts = urlsplit(url)
    return parts.hostname == IMAGE_HOST and parts.scheme in (("http", "https") if TESTING else ("https",))


async def search(http: aiohttp.ClientSession, key: str, query: str, count: int = 12) -> list[dict]:
    """Picture candidates: {thumb, page, title, source}, best match first."""
    if not key:
        raise PhotoError("Add a Brave Search API key under the app's options (image_search_key) to find photos online.")
    try:
        async with http.get(SEARCH_URL, params={"q": query, "count": str(count), "safesearch": "strict"},
                            headers={"X-Subscription-Token": key, "Accept": "application/json"},
                            timeout=TIMEOUT) as r:
            if r.status in (401, 403):
                raise PhotoError("Brave Search refused the API key. Check image_search_key in the app's options.")
            if r.status == 429:
                raise PhotoError("Brave Search's limit is reached for now. Try again later.")
            if r.status >= 400:
                raise PhotoError(f"Brave Search answered {r.status}. Try again later.")
            data = await r.json(content_type=None)
    except (aiohttp.ClientError, TimeoutError, ValueError) as err:
        raise PhotoError(f"Brave Search couldn't be reached: {err or type(err).__name__}") from err
    out = []
    for res in data.get("results") or []:
        thumb = (res.get("thumbnail") or {}).get("src")
        if allowed(thumb):
            out.append({"thumb": thumb, "page": res.get("url") or "", "title": (res.get("title") or "")[:200],
                        "source": res.get("source") or urlsplit(res.get("url") or "").hostname or ""})
    return out


async def download(http: aiohttp.ClientSession, url: str) -> tuple[bytes, str, str] | None:
    """The picture as (bytes, mime, extension), or None when it isn't a usable photo."""
    if not allowed(url) or Image is None:
        return None
    try:
        async with http.get(url, allow_redirects=False, timeout=TIMEOUT) as r:
            if r.status != 200:
                return None
            data = bytearray()
            async for chunk in r.content.iter_chunked(64 * 1024):
                data += chunk
                if len(data) > MAX_BYTES:
                    return None
    except (aiohttp.ClientError, TimeoutError) as err:
        log.debug("Could not download %s: %s", url, err)
        return None
    try:
        with Image.open(io.BytesIO(data)) as img:
            fmt, (w, h) = img.format, img.size
            img.verify()
    except Exception:  # noqa: BLE001 - anything Pillow can't read isn't a photo
        return None
    if fmt not in FORMATS or min(w, h) < MIN_SIDE:
        return None
    mime, ext = FORMATS[fmt]
    return bytes(data), mime, ext


async def first_photo(http: aiohttp.ClientSession, key: str, query: str) -> tuple[dict, tuple] | None:
    """The best match that downloads as a usable picture: (candidate, download)."""
    for cand in (await search(http, key, query, count=6)):
        got = await download(http, cand["thumb"])
        if got:
            return cand, got
    return None
