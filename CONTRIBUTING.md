# Working on this repo

## First day

Follow the quick start in the README, then run `npm run check`.

## Branches and reviews

- Branch from `main` as `feat/…`, `fix/…` or `docs/…`. Keep pull requests small.
- CI must pass, and one other person reviews before merge.
- In review, check behaviour, tests, error handling, and anything that sends or changes data.

## Code standards

- TypeScript strict mode. Validate input at the edges with Zod.
- Always use query parameters. Never build SQL from input.
- Never edit an applied migration; add a new numbered file in `sql/`.
- `stdout` belongs to the MCP protocol. Log to `stderr`, without secrets or message contents.
- A change to retrieval must keep `npm run eval` passing. Add a question when you fix a miss.
- A new tool that has outside effects must go through the approval queue.

## Releases and environments

- `main` is releasable. Tag releases as `vMAJOR.MINOR.PATCH`.
- Configuration comes from environment variables. Add each new one to `.env.example`. Never commit `.env`.
