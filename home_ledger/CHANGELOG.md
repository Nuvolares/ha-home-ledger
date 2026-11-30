# Changelog

## 0.12.1

- Uploads no longer fail with "413 Content Too Large" when a proxy in front
  of Home Assistant (its ingress, NGINX, Cloudflare) limits request sizes:
  files now go up in pieces, which get smaller if a proxy still refuses
  them. `max_upload_mb` still sets the largest file.

## 0.12.0

- **Subscriptions and services** on the overview: every active plan with its
  company, season, tasks and what it has cost this year, and **Add** to
  create one.
- A plan's **Company** can be a new one: pick **+ New company…** and type
  its name; it is saved to your contacts with the plan.

## 0.11.0

- **Photos found online**: with a Brave Search API key in the app's options
  (`image_search_key`, from brave.com/search/api), items with a make and
  model but no picture get a photo found online. A photo you added always
  wins, and a found photo you remove doesn't come back.
- **Find online** on an item's page shows the search results to pick a
  different photo.

## 0.10.1

- **Recently done** lists work done only again; finished projects no longer
  show there next to the work linked to them.

## 0.10.0

- A project's **Cost** is now its **Budget**. Link work done to a project
  (the new **Project** field on work done, or **Log work** on the project) and
  its costs add up to the project's **actual cost**, shown next to the budget
  with what's left or how far over it is.
- Project work counts in the spending totals when it is done. A finished
  project with no work linked still counts its budget, as before.

## 0.9.0

- **Where the money went**: select the "spent" figure on the overview (or the
  amount on Recently done) to see every cost it adds up: work done and
  finished projects.
- Finished projects show in **Recently done** next to work done.
- Only finished projects count as spent, in the year they finished.
  Projects in progress are listed as not counted yet.

## 0.8.0

- **Maintenance by category**: Upcoming and History are grouped into folds by
  the category of their items (Heating & cooling, Appliance, ...). A fold
  shows how many tasks it holds, what is overdue or due soon and the next
  date, and opens to list them. Folds stay as you left them. **By due date**
  and **By date** switch back to the plain lists.

## 0.7.0

- **Invoices with work done**: attach an invoice or receipt when you log
  work or mark a task done, or later with **Attach file** on the entry. It is
  filed for the same items and shows as a link on the entry.
- Documents can belong to several items, like work done and tasks.

## 0.6.0

- **Service plans** are their own records, tied to a company, with an
  optional season (lawn care from April to October). Tasks on a plan are
  only logged, with their cost, on due dates in the season; dates outside it
  are passed over. Add plans on the company's contact page.
- Picking a plan for a task sets **Who does it** to the plan's company.
- Contacts with a company are shown by the company name.
- Automatic tasks from 0.4.0 are moved to plans of their own on upgrade.

## 0.5.0

- **One task for several items**: pick every unit a task is for, such as the
  air filters in two furnaces and an air handler. A category's box selects
  all of its items. One **Done** logs the work for all of them, and the task
  shows on each item's page.

## 0.4.0

- **Automatic tasks**: mark a task as covered by a subscription or service
  plan and it is logged as done on its due date, with its usual cost, and
  sends no reminders.
- **Usual cost** on maintenance tasks; it fills in the cost when you mark the
  task done.
- A task's cost history (last cost, average, total) shows when you open it,
  and the usual or last cost shows in the task list.

## 0.3.0

- **Item photos**: add a photo when adding or editing an item, or with **Add
  photo** on the item page. It shows in the item's square in the inventory
  and at the top of the item page. Any picture uploaded for the item can be
  made its photo with **Use as item photo**.

## 0.2.2

- Checklist steps marked **Not required** no longer count: the progress shows
  done steps out of the steps that still matter (5/12 instead of 5/15).

## 0.2.1

- Checklist steps marked **Not required** are hidden. **Show not required
  steps** below the checklist shows them again, and **Required** puts one back.

## 0.2.0

- **Project checklists**: every new project starts with a checklist of the
  usual steps: permit needed?, quotes, contractor license and insurance,
  contract, permit application and approval, neighbors or HOA, materials,
  inspections, final walkthrough, final invoice, filing the paperwork. Tick
  steps off or mark them **Not required**; the project shows its progress.
- Add, rename, remove or note steps per project, and change the standard
  checklist under Settings (the gear). Projects created before this version
  can get the standard checklist with one select.
- **Attach** files to a checklist step, such as the permit to *Permit
  approved*. The document kind is picked from the step (permit, quote,
  contract, invoice, inspection report).
- New document kinds: Permit, Quote and Contract.

## 0.1.0

- First version: inventory of the things in your home, a maintenance schedule
  with history, documents and photos, contacts and projects, all stored on
  your Home Assistant server.
- Suggests the usual maintenance when you add an item, such as cleaning the
  dishwasher filter or servicing the boiler.
- Sensors for overdue tasks, tasks due soon, the next task and warranties
  ending, plus notifications when a task becomes due.
- Takes over Home Assistant's areas as rooms on the first start.
- Export everything as one zip file.
