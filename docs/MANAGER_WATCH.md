# Letting the manager check regularly

A run that ended says nothing about whether the result is right. In a project on this device the manager can look every few hours, compare finished cards with what they ask for and say in the chat what is missing. It reads and reports. It changes no card, starts no agent and adopts nothing.

## Turning it on

Write what you want into the private project chat, for example “Schau alle 3 Stunden, ob alles richtig gelaufen ist”. Branchloom recognizes the rhythm with fixed words and opens a form with your sentence instead of asking the agent. **Regelmäßig nachschauen** above the chat opens the same form. Nothing starts before **Einschalten**. A sentence that was meant as a question can be sent as an ordinary message.

The form holds what the manager should look for, how often it looks (every hour up to once a day) and whether a [notification](NOTIFICATIONS.md) appears when something is wrong. It names the agent that will read the cards. This is the agent of the chat. **Nur jetzt nachschauen** looks once without an order.

An order runs for seven days. Then the manager asks whether to go on. It also asks after three failed looks in a row, and when another agent answers in the chat now.

## What it reads

One look covers up to 20 cards of the project whose last run ended well since the last look. For each card the agent receives:

- title, description and [acceptance criteria](CARD_ACCEPTANCE.md),
- the changed lines of the card, shortened if they are long,
- the last automatic test, opened pages and saved reviews of this work,
- the report of the agent, marked as its own statement.

A card whose text, change, test or report looks like it contains a secret is not sent. The report names it. Archived cards, information cards, completed cards and cards that somebody is working on or reviewing are left out. If nothing has happened since the last look, no agent is asked.

Questions, failed runs, failed checks, waiting workflows and agents without output for 30 minutes come from the records of this device, without a model.

## What a report says

The manager judges every criterion, or up to four points that it takes from a card without criteria. For **met** it has to quote the change, the test or the review. Branchloom looks the quote up word for word. If it is not there, the point becomes **Nicht belegt**. A point that only the report of the agent supports is marked as such, and the card does not count as right.

A card counts as **passt** only if every point is proven that way and no test failed. This is a reading of the material, not a test of the running app and not an acceptance. The criteria on the card show the last check with its time. They keep their own [references](CARD_ACCEPTANCE.md#belege).

A report with news stands in the chat at the place where it arrived. Earlier reports stay under **Regelmäßig nachschauen**, the last ten of them.

## Limits

- It looks only while Branchloom runs. After a longer break it makes up for one look, two minutes after the start of the app at the earliest.
- A paused project, a missing internet connection or a reached usage limit postpones the look.
- A look that was interrupted by closing the app counts as failed and is repeated.
- Each look is one call of the agent, two if the first answer was unusable. It counts as planning in the usage view.
- Shared projects do not offer it yet.
