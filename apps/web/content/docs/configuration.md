Put a file named `.patch.yml` at the root of the repository. Every field is optional, and a value in the file wins over the same setting in the dashboard.

```yaml
version: 1

review:
  auto: true
  drafts: false
  effort: standard
  min_severity: low
  max_comments: 25

exclude:
  - "generated/**"
  - "**/*.pb.go"

instructions: |
  Money is stored in cents, as integers.
  Every query in src/db must filter by tenant.
  Do not comment on naming.
```

| Field | Values | Default |
|---|---|---|
| `version` | `1` | `1` |
| `review.auto` | `true`, `false` | Repository setting |
| `review.drafts` | `true`, `false` | Repository setting |
| `review.effort` | `instant`, `standard`, `deep`, `max` | Repository setting |
| `review.min_severity` | `critical`, `high`, `medium`, `low`, `info` | Repository setting |
| `review.max_comments` | 1 to 100 | 25 |
| `exclude` | Up to 200 globs, added to the ones in the dashboard | None |
| `instructions` | Up to 4,000 characters, replaces the dashboard text | Repository setting |

## Which version of the file counts

Patch reads the file from the **base branch** of the pull request. A pull request that edits `.patch.yml` is reviewed under the old rules, and the new ones apply after it is merged. This way a change cannot switch off its own review.

## If the file has a mistake

An unknown field or a wrong value makes Patch ignore the whole file and use the dashboard settings. The summary on GitHub and the repository settings page both name the problem.

## Always skipped

Lock files, `node_modules`, `vendor`, `dist`, `build`, `.next`, minified files, source maps and snapshots.

## Writing good instructions

Say what a new colleague could not know from the code: units, invariants, deliberate exceptions. Instructions guide the review, but they cannot turn off the checks on findings.
