A review runs when a pull request opens, reopens, becomes ready for review or gets a new commit. You can also start one by hand. A new commit stops the review of the older one.

## The stages

1. **Reading the changed files.** The changed files and the `.patch.yml` from the base branch.
2. **Finding related code.** Files connected through imports, callers and search. Instant skips this.
3. **Static analysis.** A syntax check and a secret scan always run. From Standard up, Semgrep and a check of changed dependencies against the [OSV database](https://osv.dev) run too.
4. **Reviewing the change.** One or more model passes, depending on the effort level.
5. **Checking findings against the source.** See below.
6. **Merging duplicates**, then at Deep and Max **trying to refute each finding**.
7. **Posting to GitHub.** One review, with a summary and inline comments.

Patch does not install, build, run or test your code at any stage.

## What a finding contains

Every finding has a severity, a confidence, the file and line range, an explanation, and a quote from the code it is about. Many also have a suggested fix.

| Severity | Meaning |
|---|---|
| Critical | Data loss, a security hole or an outage is likely |
| High | Wrong results or a crash in normal use |
| Medium | A problem in some situations |
| Low | Minor, but worth a look |
| Info | Something to know |

## Why a finding is dropped

A finding is removed before you see it when:

- the code it quotes is not in the file at the reviewed commit
- it is about lines the pull request did not change
- its confidence is below the threshold of the effort level
- its severity is below the one you set
- a verification pass refuted it
- it repeats another finding

Open **How this review ran** on a review to see what was dropped and why.

## After the review

Resolve or dismiss a finding on the review page. When a later commit changes the code a finding was about, Patch marks it as resolved. Findings from an earlier review are not posted a second time.

## Limits

- 300 changed files in one review
- 25 inline comments, unless you change `max_comments`. The rest are listed in the summary.
- Files above 400 kB and binary files are not indexed
- 10,000 indexed files in a repository

When a limit or a missing service affects a review, the summary on GitHub says so.
