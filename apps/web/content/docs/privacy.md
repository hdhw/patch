This page describes what the software does with your data. It is not a contract or a privacy policy.

## What is stored

| Data | Why | Until |
|---|---|---|
| Your GitHub ID, login, name, avatar and an access token | To sign you in and check what you can see | Revoking the app on GitHub deletes the token and ends your sessions |
| Indexed code, in sections, with symbols and imports | To find related code | The repository is disconnected or removed |
| Reviews, findings and fixes, including the lines they quote | To show the history | The retention period, or the repository is disconnected |
| Chat messages | To continue a conversation | You delete them, or the retention period |
| Events from GitHub | To process them once | The content is removed after processing, the record after 30 days |
| Token counts for each model call, without the prompt | To show usage | Two years |
| Audit log | To show who changed what | Two years |

Admins set the retention period in **Settings**, up to the limit of the plan.

## What leaves the server

- **To the model provider:** the changed code, related code, and the title and description of the pull request. In chat, your question and the code it found. **Settings** shows which provider your organization uses. How that provider handles the data depends on its terms.
- **To OSV:** names and versions of the dependencies a pull request changes. The administrator can turn this off.
- **To GitHub:** reviews, comments, and the fixes you approve.

## Secrets in code

Patch looks for credentials with known formats and replaces them before code is stored, indexed or sent to a model. When a pull request adds one, you get a finding that does not repeat it. Unknown formats can be missed, so this does not replace a secret manager.

## How code is handled

- Code is parsed and never executed.
- Static analysis runs in a separate container without network access.
- Text in a repository is treated as data. The review model has no tools and no access to other repositories, so instructions hidden in code can affect at most the wording of a finding in that review.
- Access tokens and provider keys are encrypted in the database.

## Deleting your data

- **One repository:** disconnect it in its settings. This deletes the index, reviews, findings, fixes and chats.
- **Everything of an organization:** uninstall Patch in **Settings** or on GitHub.

Comments that were posted on GitHub stay there. Backups made by the administrator of the server expire on their own schedule.

## Permissions on GitHub

| Permission | Used for |
|---|---|
| Contents: read and write | Reading code. Writing only to create a fix branch that you asked for |
| Pull requests: read and write | Reading changes, and posting reviews and fix pull requests |
| Metadata: read | Repository names and access |
