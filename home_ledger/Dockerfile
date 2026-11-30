ARG BUILD_FROM=ghcr.io/home-assistant/base:3.24
FROM ${BUILD_FROM}

# Pillow makes the small preview pictures of uploaded photos; tzdata gives Home Assistant's time zone.
RUN apk add --no-cache python3 py3-aiohttp py3-pillow tzdata

ARG BUILD_VERSION
ENV BUILD_VERSION=${BUILD_VERSION}

COPY app /app
COPY run.sh /run.sh
RUN chmod a+x /run.sh

CMD ["/run.sh"]
