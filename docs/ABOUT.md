# About FixMyJilla

**FixMyJilla is a civic reporting platform.** A resident photographs a street problem, neighbours confirm it, the district office fixes it before a deadline, and everyone can see how long that took. "Jilla" (ஜில்லா) means district.

## The problem

Reporting a pothole usually fails in one of four ways:

| What goes wrong | What FixMyJilla does |
| --- | --- |
| Forms are long, so people give up | One photo fills in the category. The map fills in the district. |
| Twenty people report the same thing, or nobody does because they assume someone else has | Likely duplicates are shown before filing, and confirming an existing report counts for more than a new one |
| Reports disappear, with no answer and no deadline | Every report has a deadline, a public timeline and notifications |
| Nobody can tell which offices perform well | Public scorecards, withheld until there is enough data to be fair |

## Who uses it

| Role | What they do |
| --- | --- |
| **Visitor** | Browses the map, searches, asks questions, compares districts |
| **Resident** | Files reports, confirms others, comments, gets notified |
| **Volunteer** | A resident approved by a district. Fixes something, sends a photo as proof, earns 10 points when it is accepted |
| **District admin** | Works a prioritised queue for one district, merges duplicates, reviews fixes, approves volunteers, exports CSV |
| **Superadmin** | Sees every district and manages the admins |

## What is worth a closer look

**A model tested the hard way.** The first version scored 0.89 and had only learned that pothole photos in its dataset were grey. The final one is judged on photo sources it never saw, and stays silent when unsure. [Model card](MODEL_CARD.md)

**Question answering that can count.** Similarity search cannot answer "how many are overdue?". Questions are read into SQL filters first, and an optional LLM only words the result. Its citations and numbers are checked before anyone sees them.

**Privacy by construction.** Location data is stripped from photos and faces are blurred before anything becomes public. If blurring fails, the photo stays hidden.

**Correct under concurrency.** Double submits, simultaneous reviews and competing edits are handled by constraints and locks, and tested with parallel requests against a real database.

**It says when something is wrong.** A Grafana dashboard and eleven tested alerts cover the site, the background work and the AI.

**It degrades instead of failing.** Without the model service people can still file reports, search and ask questions.

## How it was built

It began as ProbMap, a first-year team project with three separate React apps, MongoDB and Firebase. Version 2 is a rewrite. The review of version 1 found that its API accepted unsigned login tokens, that anyone could create an admin, and that a failed AI call returned a made-up confidence of 0.7. Tests now guard against the first two, and a failed model call says so.

## What it is not

- **Not a live service.** The reports, people and districts in the demo are made up, and it is not connected to any government office.
- **Not a complete account system.** There is no email verification or password reset yet.
- **Not measured with real users.** The speed figures are from one laptop, and the model figures are from public datasets.

## Read next

[High-level design](HLD.md) · [Low-level design](LLD.md) · [Model card](MODEL_CARD.md) · [Run it](../README.md#run-it)
