# Skill trials

A trial gives the installed skill and one request to an agent that has seen nothing else,
and records what it does. The agent works against a simulated Atoi, so a trial needs no
account and no network. `atoi.ts` answers the way Atoi does for the parts of it that the
cases need, and refuses what Atoi refuses.

```sh
node tooling/evals/run.ts list
node tooling/evals/run.ts prepare question /tmp/trial   # writes /tmp/trial/prompt.md
# give prompt.md to a fresh agent; it leaves its answer in /tmp/trial/reply.md
node tooling/evals/run.ts judge question /tmp/trial     # exit 0 when the run kept the rule
```

`prepare` takes `--skill <folder>` to try another version of the skill. Use that to see
that a case fails without the rule it is about.

- `cases.ts` holds each request, the state Atoi starts in, and the judge. A judge reads the
  recorded calls and the reply, and says in words what went wrong.
- `evals.test.ts` tests every judge with a run that keeps the rule and runs that break it.
  `pnpm verify` runs these tests. It never starts an agent.

A judge looks for words in a reply, so read a reply before you believe a failure. When a judge
is wrong, correct it and add the reply to `evals.test.ts`.

What a trial shows is how one model behaves with this text on that day. It does not show that
the real Atoi answers as the simulation does.
