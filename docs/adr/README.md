# Architecture decision records

An ADR records one decision, why it was made and what it costs. Add one when a choice is hard to reverse or affects more than one package.

- Name files `NNNN-short-title.md`, using the next free number.
- Use the sections Status, Context, Decision, Alternatives considered and Consequences.
- Status is `Proposed`, `Accepted`, `Rejected` or `Superseded by NNNN`. Only a maintainer moves an ADR to `Accepted`.
- Do not rewrite an accepted decision. Write a new ADR that supersedes it.
- Mark anything that has not been measured or verified as such.

The files in this directory are the index. `docs/plan.md` stays the source of truth for scope; an ADR takes precedence on the specific decision it records once it is accepted.
