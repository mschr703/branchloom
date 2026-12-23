# Repository access in a team project

A team project can use several GitHub repositories. For each one the owner can choose who needs it. A project keeps its previous behavior until somebody makes that choice.

| Choice | Meaning |
| --- | --- |
| Required | Everyone who works on the code needs it. Anyone without access is listed as missing. |
| Optional | The owner shares it with individual people when they need it. |
| Private for selected people | Meant only for the people the owner selected. |

Next to the choice stands the highest permission Branchloom gives out, the working rule for people and agents, and the state for each person. A working rule is an instruction. It never replaces access rights.

## States

| State | Known from |
| --- | --- |
| Connected | A confirmed grant, or an answer from GitHub |
| Invitation open | An invitation was sent and not accepted yet |
| Access missing | Nothing was granted, the invitation ended, or GitHub reports less than was granted |
| Not set up on this device | The access is there, the working copy is not. Only shown for the own device |

**Check on GitHub** reads the actual permission of the own account and, for the owner, of everyone who was given access. It changes nothing on GitHub. The answer and its time stay on this device. If GitHub does not answer, the last known state remains and is labelled as unconfirmed. Opening the list never asks GitHub about other people.

## What never happens by itself

- Joining with an invitation code, choosing a rule or restarting the app sends no GitHub invitation. The rule only fills in the form, and the owner reviews and confirms each person.
- A repository that is private on GitHub, or meant for selected people, needs a confirmation of its own for anyone who had not been selected.
- Confirming twice, also on a second device, finds the first invitation and sends no other one.
- Reading is never turned into writing. GitHub offers no read-only access to private repositories of personal accounts, so the form does not offer it either. A person who may only read gets nothing there, and the view says why.
- Changing a rule, a role or the selection removes no right on GitHub. Withdrawing access stays a separate step and only covers invitations that Branchloom sent from this device.
- A member never learns the name of a repository they have no access to. They only see how many required ones are missing. Planning stays available.

## Older versions

The rule is stored in its own table with its own revision. An older app that saves the working rule or the private paths keeps it. The team service applies the selection and the highest permission itself, so an older app cannot invite an unselected person to a repository for selected people. A service that knows no rules does not announce them, and the app then hides the choice instead of losing it.

## Verified with

Automated tests run the real service, desktop and GitHub code for two people against a simulated GitHub: joining, sharing, accepting here and in the browser, another GitHub account, an existing invitation, a refusal, an outage, a restart and a withdrawal. A run with real GitHub accounts and two physical devices is still open for these additions.
