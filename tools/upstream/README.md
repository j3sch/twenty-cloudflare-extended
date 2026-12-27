# Tracking both upstream projects

Use Node 26 and Yarn 4 at the repository root. Reports are written under `.cache/twenty/` and never apply changes.

| Source | Command | Output | Baseline in `upstream.config.json` |
| --- | --- | --- | --- |
| [Cloudflare port](https://github.com/weiguangchao/twenty-cloudflare/tree/cloudflare-migration) | `yarn upstream:port` | `port-report.md` and JSON | `port.baseline` |
| [Twenty](https://github.com/twentyhq/twenty/tree/main) | `yarn upstream:check` | `report.md` and JSON | `baseline` |

Review port changes on a separate branch. Add `git remote add upstream https://github.com/weiguangchao/twenty-cloudflare.git` once, then run `git fetch upstream cloudflare-migration`. Inspect the reported range with `git diff <base> <head>`. Review Worker bindings, authentication, migrations and workflow changes before merging or cherry-picking. Run `yarn upstream:verify` and the full CI checks before advancing `port.baseline`. The file importer and `--diff` apply only to Twenty.

## Porting changes from Twenty

Use Node 26 and the checked-in Yarn version. Run the commands at the repository root.

| Command | Result |
| --- | --- |
| `yarn upstream:check` | Compares the baseline in `upstream.config.json` with `twentyhq/twenty` main. Writes the report in Markdown and JSON under `.cache/twenty`. |
| `yarn upstream:diff` | Also verifies the normalized source hashes in `imports.json` and writes `local-to-source.diff` against each recorded version. |
| `yarn upstream:import --pr 34365` | Previews a merged PR using its first parent and merge commit. |
| `yarn upstream:import --feature bulk-edit` | Previews the pinned file list using the recorded source as the merge base. |
| `yarn upstream:verify --quick` | Checks dependencies, static GraphQL documents, panel registration and menu wiring offline. |
| `yarn upstream:verify` | Also rebuilds shared, checks frontend and Worker types and runs focused Jest and workerd tests. |

## Reviewing a change

1. Read the report. The categories are hints based on paths and patches. The script splits large comparisons at GitHub's 300-file limit and reports the last status seen per path. If the report still flags missing files, split the range with `--base SHA --head SHA` before advancing the baseline. Both arguments require full commit hashes.
2. Review `.cache/twenty/review/<sha>/changes.diff` and `report.json`. An older PR can already be included in the pinned feature. Review conflicts against the newer file. Keep local adaptations when the source has stayed the same.
3. For a mixed change, define a feature with an explicit `ref` and `files`. Supply `base` for pre-existing files without an import history. Adapt Worker code and schema migrations manually. Review licensing and dependencies before applying any source.
4. Repeat the preview command with `--apply` to write the selected files and manifest. This requires clean targets and blocks manual entries, missing imports, GraphQL issues and merge conflicts. The importer supports TypeScript in front, shared and UI. It never installs dependencies, commits or deploys.
5. Review the resulting diff and run verification. Import scanning checks paths and package presence. Static GraphQL validation uses the two Worker contracts. Dynamic documents, interpolated fragments, generated bindings and runtime resolver coverage require separate review and codegen. Follow the build and test order in `.github/workflows/ci-worker.yaml`.
6. Update the comparison baseline only after reviewing the entire range. Keep the per-file source revisions independent of this baseline.

Public GitHub requests work anonymously within API limits. Set `GITHUB_TOKEN` through the process environment if needed. The weekly workflow uses a read-only token on Sundays at 06:17 UTC once installed on the default branch. The workflow publishes a report only.
