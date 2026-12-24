# Work and proof in Atoi

What Atoi returns while a Task runs, what each word means, and what to do when a
call is refused.

- [Task states](#task-states)
- [When nothing started](#when-nothing-started)
- [Safety profiles](#safety-profiles)
- [Proof and checks](#proof-and-checks)
- [The change set](#the-change-set)
- [Acting on exactly what the person saw](#acting-on-exactly-what-the-person-saw)
- [Keys for retries](#keys-for-retries)
- [Apply on the person's computer](#apply-on-the-persons-computer)
- [Draft pull request](#draft-pull-request)
- [Reporting a Project's source](#reporting-a-projects-source)
- [When a call is refused](#when-a-call-is-refused)
- [Handing work over](#handing-work-over)

## Task states

`atoi_tasks` `get` returns one of five states. Repeat the word it returns.

| `status` | Meaning | What you do |
| --- | --- | --- |
| `queued` | Accepted, not started | Wait |
| `running` | Working now | Wait |
| `needs-you` with an approval in `asks` | Waits for the person's decision | Show it to them, then `approve` or `deny` through `atoi_threads` or `atoi_inbox` |
| `needs-you` with empty `asks` | The run was interrupted | Report the summary. The person continues it in Atoi |
| `done` | Finished. This says nothing about how good the result is | Read Result, Changes, Checks and Proof |
| `failed` | Stopped. `result.cancellation` is `true` when a person stopped it | Report the summary. Do not call it done |

`cancel` stops a Task. `continue` works only after `done` or `failed`, needs a
`prompt`, and starts a new Task. On an open Task it answers `conflict`.

## When nothing started

`start`, `continue` and a Thread's `launch` can succeed and return no `task`:

- `precondition`: the Project has no usable source. Bind it first.
- `placementRequired`: the person has to choose or allow a computer in Atoi. Pass
  on the message and the link.

Atoi also joins requests that look the same. The same prompt with the same
`safety_profile` in the same Project, while the first Task is open or within ten
minutes after it was done, returns that first Task. So does a key you already used,
even with another prompt. Check what the Task you get back is about, and say so when
it is an old one.

## Safety profiles

- `safe`: reading, diagnosis and audits. The Task cannot change files.
- `workspace-write`: the Task may prepare changes.

Always send one. Without it Atoi uses the Project's default, which can be
`workspace-write`. A profile never approves a later `apply` or `draft-pr`.

## Proof and checks

Proof is a receipt id with a list of claims, and each claim has its own status.
Name every claim that is not `verified`, with its status. Do not fold them into
one word. Checks belong to the Task, next to its change set, and are reported the
same way.

## The change set

`atoi_tasks` with `{"action": "changes", "task_id": "<task-id>"}`, or
`atoi task changes <task-id> --json` in the terminal, always returns one. Read its
`status` first:

| `status` | Meaning |
| --- | --- |
| `verified` | Can be applied or published |
| `unverified` | Has files, but `blockers` says why it cannot be used yet |
| `unavailable` | Has no file content to apply. `blockers` says whether nothing changed or a changed file could not be captured |

The blockers decide the next step:

- **The base revision has not been reported.** Another run does not help. If nobody
  has pushed to the branch since the Task started, report it as in the skill's third
  step for Tasks, then read the change set again. If somebody has, see
  [When the branch has moved](#when-the-branch-has-moved).
- **The repository and branch are not bound.** Bind the source.
- **A file cannot be carried.** That file changed, and the change set holds nothing
  or only a part of it. Name it.
- **The Task is not complete, or its proof is not verified.** Ask the person
  whether to follow up with `continue`. That is a new run and uses credit again.

A list of files in a message never replaces the change set.

### When the branch has moved

A change set goes onto the base revision that the Project reports now, which need
not be the one the Task started from. A draft pull request writes each changed file
whole. So if others changed the same files in between and you report the newer
revision, the pull request takes their edits out again, and nothing warns you.

Do not report a newer revision to make an old change set fit. Tell the person that
the branch has moved, and offer to report the new base and start a new Task from
it. The terminal's `atoi task apply` is safe here: it compares each file first and
stops when one is different.

## Acting on exactly what the person saw

A follow-up can make a new change set between your reading and the person's yes.
So `apply` and `draft-pr` always name what they saw:

- in the tools, `change_set_id` and `change_set_fingerprint`
- in the terminal, `--expected-change-set-id` and
  `--expected-change-set-fingerprint`

If either has changed, Atoi refuses. Read the change set again and ask again.

## Keys for retries

A key names one decision. Send the same key when you repeat a call because no
answer came. Use a new key for new work, and never reuse one for something else.

| Call | Key |
| --- | --- |
| `apply` | `apply:<fingerprint>` |
| `draft-pr` | `draft-pr:<fingerprint>` |
| `atoi_threads` `send`, `reply` | `delivery_id` |
| `atoi_threads` `steer` | `delivery_id`, but never repeat a `steer`. The second call ends the reply that the first one started. Read the Thread instead |
| `atoi_tasks` `start`, `continue`; `atoi_threads` `launch` | `idempotency_key` |
| `atoi_workspace` `create`; `atoi_automations` `create`, `trigger` | `idempotency_key`. Without one, a repeated call makes or runs a second one |

The terminal uses the same keys for `apply` and `draft-pr`. `toggle` on an
Automation takes no key and flips the state each time. Use `update` with
`enabled`.

## Apply on the person's computer

The tools run on Atoi's servers and cannot write to the person's files. An
`atoi_tasks` `apply` records the action. Send `applied_revision` only for a
revision that you saw applied, because Atoi records it on your word.

The terminal does both halves in the checkout: it applies the verified files and
reports the revision back.

```sh
atoi task apply <task-id> --confirm \
  --expected-change-set-id <change-set-id> \
  --expected-change-set-fingerprint <fingerprint> \
  [--directory <path>] --json
```

Its result has `localApply`. If that says the change was already applied, it
confirms the earlier write and is not a second one. Afterwards run
`git status --short` in the same checkout.

Stop before you apply when:

- **the checkout is not the Project's repository and branch.** Report both.
- **the checkout has unrelated changes.** Name the files. Do not reset, stash or
  overwrite them.

## Draft pull request

```sh
atoi task draft-pr <task-id> --confirm \
  --expected-change-set-id <change-set-id> \
  --expected-change-set-fingerprint <fingerprint> \
  [--head atoi/<name>] [--title <title>] [--body <body>] --json
```

With the tools: `atoi_tasks` `draft-pr` with `task_id`, `change_set_id`,
`change_set_fingerprint`, `confirmation: true` and `idempotency_key`. You may add
`head_branch`, `pull_request_title` and `pull_request_body`.

- Leave the branch name out or start it with `atoi/`. Atoi refuses any other.
- The person needs GitHub connected in Atoi. If it is not, the call is
  `forbidden`.
- The base branch on GitHub must still be at the reported base revision. If it
  moved, the call answers `conflict`, and
  [reporting the new one is not the way out](#when-the-branch-has-moved).

The pull request exists only when the result has its URL. A `prepared` receipt is
still open. After you fix the cause, read the change set again. If it is the same
one, repeat the call with the same key. If not, show it and ask again.

## Reporting a Project's source

`atoi project status <project-id> --json` reads Git in the checkout, compares it
with the Project's source and reports what it finds to Atoi. It refuses a checkout of
another repository or branch. Run it only in a clean checkout that is level with the remote
branch. Otherwise it reports a base revision that the branch on GitHub is not at,
and a later draft pull request answers `conflict`.

`atoi_workspace` `report` records what you tell it and looks at nothing. Send it
only what you have seen. `unknown` is an honest answer, so keep it.

## When a call is refused

An error has a `code`. A refusal is an answer: do not look for another way to the
same end.

| `code` | Usual meaning | What you do |
| --- | --- | --- |
| `invalid_request` | A field is missing or has the wrong form, or `confirmation` was not sent | Check the tool's rules in [tools.md](tools.md). Never add `confirmation` just to get past it |
| `unauthenticated` | The login is missing or has ended | Ask the person to run `atoi account login`, then to restart the client |
| `forbidden` | This account, or this route, may not do it | Tell the person. If it was an approval, they give it in Atoi |
| `not_found` | A wrong id, or something this account cannot see | Read the ids again. Check the Workspace and the account |
| `conflict` | Things have moved on: another change set, a Task that is still open, an approval that expired | Read the object again, then ask again |
| `in_progress` | The same message is still being answered | Wait, then read the Thread |
| `rate_limited` | Too many calls | Wait, then call less often |
| `payment_required` | The person has no credit for this | Pass on the message. The person decides |
| `not_enabled` | Atoi has this turned off | Say so and stop |
| `internal_error` | Atoi failed | Try once more with the same key, then report it |

If a call times out, read the object first. Then repeat the call with the same
key, except a `steer`.

## Handing work over

A good handover:

```text
Workspace: Atlas (<workspace-id>)   Project: Website (<project-id>)
Source: owner/repository, branch main, in sync at <revision>
Task: <task-id>, done
Result: changed the text of the pricing page
Changes: change set <change-set-id>, verified, fingerprint <fingerprint>, 3 files
Checks: unit tests and type check passed
Proof: receipt <receipt-id>, 4 of 4 claims verified
Next decision: apply it here, or open a draft pull request
```

A bad one:

```text
Done. The changes are shipped.
```

Nobody can check the second one.
