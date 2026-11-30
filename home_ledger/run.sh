#!/usr/bin/with-contenv bashio
bashio::log.info "Starting Home Ledger..."
exec python3 /app/main.py
