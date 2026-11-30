# Home Ledger for Home Assistant

A Home Assistant app (formerly called an add-on) that is the owner's manual of
your home, kept entirely on your own server: an inventory of appliances and
systems, a maintenance schedule with history, manuals, warranties and
receipts, contractors and projects. Due maintenance shows up as Home Assistant
sensors and notifications.

![Home Ledger](home_ledger/logo.png)

## Install

1. In Home Assistant, go to **Settings → Apps → Install app**.
2. Open the menu in the top right, select **Repositories**, add
   `https://github.com/Nuvolares/ha-home-ledger` and select **Add**.
3. Install **Home Ledger**, start it and open it from the side panel.

## Test a local copy

1. Install the **Samba share** or **Terminal & SSH** app.
2. Copy the `home_ledger` folder into the `local_apps` folder (called `addons`
   on older installations).
3. In the app store, open the top-right menu and select **Check for updates**.
   The app appears under **Local apps**.
4. After changing files, select **Check for updates** again and then
   **Rebuild** on the app page.

## Preview without Home Assistant

With Python 3.11+ and aiohttp (and optionally Pillow for thumbnails)
installed, this starts the app with a made-up house:

```sh
cd home_ledger/app
HL_DEMO=1 HL_DATA_DIR=../../.dev-data python3 main.py
```

Then open http://localhost:8099.

See [home_ledger/DOCS.md](home_ledger/DOCS.md) for usage and options.

## How it works

- A Python (aiohttp) service stores everything in SQLite and uploaded files in
  `/data`, and serves the page through Home Assistant Ingress.
- Through the Supervisor's Home Assistant API it publishes the
  `sensor.home_ledger_*` sensors, sends notifications when tasks become due,
  and reads Home Assistant's areas and time zone.
- The page is plain HTML, CSS and JavaScript with no outside libraries. It
  loads the whole ledger at once and filters and searches it in the browser.

## License

MIT, see [LICENSE](LICENSE).
