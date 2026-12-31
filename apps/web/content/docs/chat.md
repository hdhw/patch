Chat answers questions about one repository from its index. Each answer lists the places in the code that were read, and links to the exact lines on GitHub.

Useful questions name a behavior, a file or a function:

- Where is the session cookie set, and what are its flags?
- What calls `applyDiscount`?
- What happens when a webhook arrives twice?

## Where answers come from

Patch searches the index of the default branch by symbol name and text. If an embedding model is set up, it also searches by meaning. Only the parts it finds are sent to the model. When they do not contain the answer, Patch should tell you what is missing.

The answer is still written by a model, so open the cited lines before you rely on it. References to files that do not exist in the index are marked.

## Proposing a change

Ask for a fix, and Patch adds an edit that you can review, change and approve. See [Fixes](fixes.md).

## Privacy

Your conversations are visible only to you. You can delete them at any time, and they are deleted automatically after the retention period of your organization.
