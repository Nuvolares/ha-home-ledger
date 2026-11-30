"""Made-up house for previews and the build check (HL_DEMO=1)."""
import json
from datetime import date, timedelta

from store import DEFAULT_CHECKLIST, Store

HA_AREAS = ["Kitchen", "Living room", "Basement", "Garage", "Garden", "Attic"]


def seed(store: Store) -> None:
    if store.get_meta("demo_seeded"):
        return
    today = date.today()
    d = lambda days: (today + timedelta(days=days)).isoformat()

    area = {name: store.create("areas", {"name": name, "notes": None})["id"]
            for name in ["Kitchen", "Basement", "Garage", "Garden", "Roof & outside", "Whole house"]}
    contact = {}
    for c in [
        {"name": "Mara Jensen", "company": "Jensen Heating", "trade": "Heating & plumbing",
         "phone": "+49 30 1234567", "email": "service@example.com", "website": "https://example.com"},
        {"name": "Tom Weber", "company": "Weber Roofing", "trade": "Roofer", "phone": "+49 30 7654321"},
        {"name": "Elektro Klein", "trade": "Electrician", "phone": "+49 30 5550100", "email": "info@example.org"},
        {"name": "Sam Green", "company": "Green Lawn Co.", "trade": "Gardener", "phone": "+49 30 5550199"},
    ]:
        contact[c["trade"]] = store.create("contacts", {**dict.fromkeys(
            ["company", "phone", "email", "website", "address", "notes"]), **c})["id"]

    def item(**kw) -> int:
        base = dict.fromkeys(["category", "area_id", "make", "model", "serial", "purchased_on", "installed_on",
                              "warranty_until", "price", "vendor", "contact_id", "notes"])
        return store.create("items", {**base, **kw})["id"]

    boiler = item(name="Gas boiler", category="Heating & cooling", area_id=area["Basement"], make="Vaillant",
                  model="ecoTEC plus 306", serial="21183400100299", installed_on=d(-6 * 365),
                  warranty_until=d(-1 * 365), price=4200, contact_id=contact["Heating & plumbing"],
                  notes="Service code on the front panel. Pressure should sit between 1.5 and 2 bar.")
    dishwasher = item(name="Dishwasher", category="Appliance", area_id=area["Kitchen"], make="Bosch",
                      model="SMV4HVX31E", purchased_on=d(-700), installed_on=d(-698), warranty_until=d(25),
                      price=649, vendor="MediaMarkt")
    fridge = item(name="Fridge", category="Appliance", area_id=area["Kitchen"], make="Liebherr",
                  model="CNd 5723", purchased_on=d(-200), warranty_until=d(3 * 365 - 200), price=1099)
    smoke = item(name="Smoke detectors (6)", category="Safety", area_id=area["Whole house"], make="Ei Electronics",
                 model="Ei650", installed_on=d(-3 * 365), notes="Battery lasts 10 years; replace the units in "
                 f"{today.year + 7}.")
    roof = item(name="Roof", category="Roof & exterior", area_id=area["Roof & outside"],
                installed_on=d(-15 * 365), contact_id=contact["Roofer"], notes="Clay tiles, last inspected after "
                "the storm.")
    mower = item(name="Robot mower", category="Garden & outdoor", area_id=area["Garden"], make="Husqvarna",
                 model="Automower 305", purchased_on=d(-400), warranty_until=d(330), price=1299)
    water = item(name="Water softener", category="Plumbing", area_id=area["Basement"], make="Grünbeck",
                 model="softliQ:SD18", installed_on=d(-2 * 365), contact_id=contact["Heating & plumbing"])

    def plan(**kw) -> int:
        return store.create("plans", {"contact_id": None, "season_from": None, "season_to": None, "notes": None,
                                      "active": 1, **kw})["id"]

    lawn = plan(name="Lawn care", contact_id=contact["Gardener"], season_from=4, season_to=10,
                notes="Weekly mowing and edging; fertilizer in spring and autumn.")
    care = plan(name="Husqvarna Care", notes="Yearly service of the robot mower at the dealer.")

    def task(**kw) -> int:
        base = {"item_id": None, "area_id": None, "every": 0, "unit": "months", "contact_id": None,
                "notes": None, "active": 1, "cost": None, "plan_id": None}
        return store.create("tasks", {**base, **kw})["id"]

    t_boiler = task(title="Annual boiler service", item_id=boiler, every=1, unit="years", next_due=d(-4), cost=190,
                    contact_id=contact["Heating & plumbing"], notes="Book in late summer, before the cold.")
    task(title="Clean dishwasher filter", item_id=dishwasher, every=1, unit="months", next_due=d(2))
    task(title="Test smoke detectors", item_id=smoke, every=1, unit="years", next_due=d(9))
    task(title="Clean gutters", area_id=area["Roof & outside"], every=6, unit="months", next_due=d(-20), cost=80)
    task(title="Refill softener salt", item_id=water, every=8, unit="weeks", next_due=d(40))
    task(title="Clean fridge condenser coils", item_id=fridge, every=1, unit="years", next_due=d(160))
    task(title="Winter service for the mower", item_id=mower, every=1, unit="years", next_due=d(75), cost=149,
         plan_id=care)
    task(title="Mow the lawn", area_id=area["Garden"], every=1, unit="weeks", next_due=d(2), cost=45,
         contact_id=contact["Gardener"], plan_id=lawn)
    task(title="Bleed radiators", area_id=area["Whole house"], every=1, unit="years", next_due=d(12))
    task(title="Check hoses and connections for leaks", item_id=dishwasher,
         item_ids=json.dumps([dishwasher, water, boiler]), every=6, unit="months",
         next_due=d(30))
    t_roof = task(title="Roof inspection", item_id=roof, every=2, unit="years", next_due=d(500),
                  contact_id=contact["Roofer"])

    for days, title, t, it, cost, who in [
        (-369, "Annual boiler service", t_boiler, boiler, 189.0, contact["Heating & plumbing"]),
        (-730, "Annual boiler service", t_boiler, boiler, 175.0, contact["Heating & plumbing"]),
        (-230, "Roof inspection", t_roof, roof, 120.0, contact["Roofer"]),
        (-28, "Clean dishwasher filter", None, dishwasher, None, None),
    ]:
        store.create("log", {"task_id": t, "title": title, "item_id": it, "done_on": d(days), "notes": None,
                             "cost": cost, "contact_id": who, "done_by": "Demo"})

    proj = {}
    for p in [
        {"title": "Replace bathroom tiles", "status": "planned", "area_id": None, "cost": 3500,
         "notes": "Get two quotes first."},
        {"title": "Storm damage on the roof", "status": "done", "area_id": area["Roof & outside"], "item_id": roof,
         "contact_id": contact["Roofer"], "started_on": d(-240), "finished_on": d(-232),
         "notes": "Six tiles replaced; insurance paid 600.", "cost": 900},
        {"title": "Wallbox in the garage", "status": "in_progress", "area_id": area["Garage"],
         "contact_id": contact["Electrician"], "started_on": d(-10), "cost": 1450},
    ]:
        pid = store.create("projects", {**dict.fromkeys(["area_id", "item_id", "contact_id", "started_on",
                                                         "finished_on", "cost", "notes"]), **p})["id"]
        proj[p["title"]] = pid
        store.add_checklist(pid, DEFAULT_CHECKLIST)
        steps = [s for s in store.all("checklist") if s["project_id"] == pid]
        # How far along each project is: steps ticked off, and steps it didn't need.
        done, not_needed = {
            "done": (len(steps), {"Apply for the permit", "Permit approved", "Inspections passed"}),
            "in_progress": (7, {"Tell the neighbors, HOA or landlord"}),
        }.get(p["status"], (2, set()))
        for i, s in enumerate(steps):
            status = "not_needed" if s["title"] in not_needed else "done" if i < done else "open"
            if status != "open":
                store.update("checklist", s["id"], {"status": status, "done_on": d(-30 + i)})
    # Work done on projects: their actual costs, next to the budget.
    for days, title, project, cost, who in [
        (-233, "Six roof tiles replaced", "Storm damage on the roof", 860.0, contact["Roofer"]),
        (-8, "Wallbox delivered", "Wallbox in the garage", 699.0, None),
        (-3, "Cable run to the garage", "Wallbox in the garage", 520.0, contact["Electrician"]),
    ]:
        store.create("log", {"task_id": None, "title": title, "item_id": None, "done_on": d(days), "notes": None,
                             "cost": cost, "contact_id": who, "done_by": "Demo", "project_id": proj[project]})
    store.set_meta("demo_seeded", "1")
