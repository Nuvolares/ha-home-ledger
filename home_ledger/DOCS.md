# Home Ledger

Home Ledger is the owner's manual of your home, in Home Assistant's side
panel. It keeps track of:

- **Inventory**: appliances, systems and other things in your home, with make,
  model, serial number, purchase and install dates, price, warranty, the room
  they're in and who services them. Add a photo of the type plate and you
  never have to crawl behind the fridge again.
- **Maintenance**: tasks that repeat every few days, weeks, months or years
  (or just once). Select **Done** to log the work, with the cost and who did
  it. The next date is counted from the day it was done. **Skip once** moves
  a task on by one interval without logging it.
- **Documents**: manuals, warranties, receipts, invoices, inspection reports,
  plans, insurance papers and photos. Link them to an item or a project.
- **Projects**: renovations and repairs, with status, dates, contractor,
  cost, documents and a checklist (see below).
- **Contacts**: the plumber, electrician, chimney sweep and everyone else who
  works on your home, with everything they've done and what you paid them.

Everything stays on your Home Assistant server. Nothing is sent anywhere else.

## Getting started

1. Start the app and open **Home Ledger** in the side panel.
2. On the first start, your Home Assistant areas are taken over as rooms. To
   add or rename rooms, or to take over areas added later, select the gear at
   the top right.
3. Add the things that need looking after first: heating, water heater, smoke
   detectors, gutters, appliances. When you add an item, Home Ledger suggests
   its usual maintenance. The first dates are counted from the install or
   purchase date. On an item's page, **Suggest** shows the suggestions again.
4. Upload the manual, receipt and warranty for each item, and a photo of the
   item or its type plate. On a phone, uploading can take a picture directly.

**Search** at the top looks through everything: names, models, serial
numbers, notes, document titles and contacts.

## What you spent

A project has a **Budget**. Log the work done for it, with its invoices,
with **Log work** on the project page (or pick the project on any work
entry): those costs add up to the project's **actual cost**, shown next to
the budget with what is left or how far over it is.

The overview shows what you spent this year: the cost of all work done
this year, including work on projects. A finished project with no work
linked to it counts its budget instead, on the day it finished. Select the
figure, or the amount on **Recently done**, to see every entry it adds up.

## Maintenance by category

Under **Maintenance**, Upcoming and History are grouped by the category of
the items (Heating & cooling for furnaces and air handlers, Appliance, and so
on); tasks without an item are under **General**. Each category is a fold:
closed, it shows how many tasks it holds, how many are overdue or due soon
and when the next one is due; select it to see the tasks. Categories with
something overdue come first. History is grouped by year, then category,
with the cost of each. Folds stay open or closed as you left them. Switch
to **By due date** (or **By date** in History) for the plain lists.

## One task for several items

Some jobs are done on several units at once, such as replacing the air
filters in two furnaces and an air handler. Create one task and tick every
item it is for under **For items**; items are grouped by category, and the
category's box selects all of them. The task shows on each item's page, and
one **Done** logs the work for all of them. On an item's page, the cost of
a shared job is split evenly between its items in **Spent on it**.

Work done works the same way: one entry, such as an invoice covering three
units, can be for several items. Attach the invoice or receipt when you log
the work or select **Done** on a task, or later with **Attach file** on the
entry. The file is filed for the same items, shows as a link on the entry
and appears under each item's photos and documents. Documents you upload
directly can be linked to several items too.

Deleting an item removes it from shared tasks; a task is deleted only when
none of its items are left.

## Maintenance costs and service plans

Give a task its **usual cost**, and that amount is filled in when you mark
the task done; change it if the bill was different. Every cost is kept in
the history, which feeds the totals on the overview, on items and on
contacts. Opening a task shows what it has cost so far: the last cost, the
average and the total.

### Subscriptions and service plans

A plan is something a company does for you on a schedule, such as lawn care
or a boiler service contract. Add it on the overview under **Subscriptions
and services**, or on the company's contact page. If the company isn't in
your contacts yet, pick **+ New company…** under **Company** and type its
name (phone and email are optional): it is saved to your contacts with the
plan. Optionally give the plan a season:
**Runs from** April **Until** October. Leave both on **All year** for plans
that run all year; a season may also cross the new year (November to
February for snow clearing).

Then pick the plan under **Subscription or service plan** on each task it
covers; **Who does it** switches to the plan's company. On each due date in
the season, the task is logged as done with its usual cost, the plan and the
company. Due dates outside the season are passed over: nothing is logged and
no cost counts, and the task shows its next date in the season. Tasks on a
plan send no reminders.

If you put a task that is already overdue on a plan, the missed dates in the
season are logged straight away. You can still mark it done yourself, for
example when the visit came early. When a plan ends, clear **Active** on it:
its tasks are then yours to mark done again. Deleting a plan does the same.

The overview lists every active plan with its company, season, tasks and what
it has cost this year (the work logged for its tasks). Ended plans stay on
their company's contact page.

Contacts with a company are listed by the company name, with the person in
brackets.

## Item photos

Give an item a photo when you add or edit it, or select **Add photo** on its
page. The photo shows in the item's square in the inventory and at the top of
its page, and is kept with its documents. To show another picture you
uploaded for the item, open that picture under **Photos and documents** and
select **Use as item photo**.

JPEG, PNG, WebP and GIF work. iPhones send a JPEG when you pick a photo here;
HEIC files copied from elsewhere are stored but can't be shown as a preview.

### Photos found online

With a Brave Search API key, Home Ledger finds photos for you:

1. Get a key at <https://brave.com/search/api/>. Brave includes a free
   monthly allowance; Home Ledger uses one search per new make and model,
   plus one each time you select **Find online**.
2. In Home Assistant, go to **Settings > Apps > Home Ledger >
   Configuration**, paste it into **Brave Search API key (photos)** and
   restart the app.

Every item with both a make and a model, and no picture yet, then gets the
best match as its photo. This happens in the background after you add an
item or change its make or model, and right after the app starts. An item
that already has a photo, or any picture among its documents, is left alone,
so your own photos always win.

Each make and model is looked up once. If you remove a photo that was found
online, it doesn't come back. To pick a different one, select **Find
online** on the item's page and choose from the results. The one you pick
replaces the earlier photo found online. Photos found online say so under the
picture, with a link to where they came from.

Only the make and model are sent to Brave Search. The picture is downloaded
from Brave's own copy, not from the site it was found on. Check that it
shows your model; a search sometimes finds a similar one.

## Project checklists

Every new project starts with the standard checklist: the steps most
renovations and repairs go through, from checking whether a permit is needed,
getting quotes and checking the contractor's license and insurance, through
the permit application and approval, to inspections, the final walkthrough,
paying the final invoice and filing warranties and the final permit. To
start a project without it, clear **Start with the standard checklist** when
adding the project.

- Select the box in front of a step to tick it off. The date is noted.
- **Not required** settles a step that doesn't apply, such as the permit
  for a small repair. It drops out of the count (5/12 instead of
  5/15) and is hidden from the list. **Show not required steps** below the checklist brings them
  back into view; select **Required** on one to put it back on the list.
- **Attach** uploads a file for that step, for example the approved permit,
  a quote or the inspection report. It is listed with the project's
  documents too. **Upload** on the project adds files that don't belong to
  a step.
- Select a step to rename it, add notes, change its date or delete it.
  **Add step** adds your own.
- To change the standard checklist, select the gear, then edit **Project
  checklist** (one step per line). It applies to projects added afterwards.
  Projects without a checklist, such as those from before version 0.2.0,
  get it with **Add the standard checklist**.

## Home Assistant sensors

| Entity | State | Attributes |
| --- | --- | --- |
| `sensor.home_ledger_overdue_tasks` | Number of overdue tasks | `tasks`: title, item and due date of each |
| `sensor.home_ledger_tasks_due_soon` | Number of tasks due within `due_soon_days` | `tasks`, `days` |
| `sensor.home_ledger_next_task` | Date of the next open task | `title`, `item` |
| `sensor.home_ledger_warranties_ending` | Number of warranties ending within `warranty_notice_days` | `items`: name and end date |

Use them on a dashboard or in automations, for example to flash a light when
something is overdue. They are updated right away when something changes in
the app, and every minute, so they come back quickly after Home Assistant
restarts. They aren't tied to a device and can't be renamed in the UI.

## Notifications

When a task is due, Home Ledger sends one notification at `notify_time`. It
shows in Home Assistant's notification list, and on the phones you list
under `notify_services`. A task notifies once per due date. Overdue tasks
that were never announced, for example after the app was stopped, are
announced at the next `notify_time`. Marking a task done or skipping it
dismisses its notification. Warranties get one notice `warranty_notice_days`
before they end.

## Options

- `due_soon_days`: tasks due within this many days count as "due soon".
- `notify_time`: time of day for notifications (HH:MM, Home Assistant's time
  zone).
- `persistent_notifications`: show due tasks in Home Assistant's notification
  list.
- `notify_services`: notify services that get the same messages, such as
  `notify.mobile_app_my_phone`.
- `warranty_notice_days`: days before a warranty ends to notify (0 = off).
- `max_upload_mb`: largest file that can be uploaded. Files go up in pieces of
  at most 4 MB, so proxies that limit request sizes (Home Assistant's
  ingress, NGINX, Cloudflare) don't get in the way.
- `log_level`: how much detail goes into the log.
- `image_search_key`: optional Brave Search API key for photos found online
  (see Item photos).

## Who can open it

Every Home Assistant user sees Home Ledger in the side panel, so everyone in
the household can look things up and mark maintenance as done. The history
shows who logged each entry. To hide it from someone's sidebar, they can
select their name at the bottom of the sidebar, then **Change the order and
hide items from the sidebar**.

## Your data

Records are stored in a SQLite database and uploaded files in the app's own
`/data` folder. Both are part of every Home Assistant backup that includes
this app. Uploaded photos and PDFs can make those backups bigger.

To get everything out, select the gear, then **Download export**. You get one
zip file with all entries as JSON (`home-ledger.json`) and every uploaded
document.
