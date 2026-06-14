# Jira Ticket Triage Demo

Dependency-light Node.js proof for turning messy client/support intake into clean Jira Cloud issue payloads.

This repo does not connect to Kobey's Jira workspace and does not include Jira credentials. It demonstrates a practical automation boundary: classify incoming work, assign priority, generate labels, build an Atlassian Document Format description, and optionally post to Jira Cloud through an injected fetch client.

## What It Shows

- Converts raw client/support tickets into structured Jira issue fields.
- Infers `Bug`, `Task`, or `Story` from the ticket content.
- Assigns priority from severity, blocked users, revenue impact, urgency terms, and due dates.
- Builds Jira Cloud REST v3 issue payloads with ADF descriptions.
- Supports Basic auth with email/API token or OAuth bearer auth with cloud ID.
- Redacts auth headers and tokens from error metadata.
- Includes a CLI sample and fully mocked tests.
- Uses only Node built-ins: `fs`, `path`, `Buffer`, and `node:test`.

## Quick Start

```bash
npm test
npm start
```

The sample command reads `sample-tickets.json` and prints the Jira payloads it would create.

Optional live integration:

```bash
cp .env.example .env
# fill JIRA_SITE_URL, JIRA_PROJECT_KEY, JIRA_EMAIL, and JIRA_API_TOKEN
```

Then call `createJiraIssue(ticket, config)` from a backend job or API route. Tests do not call Jira.

## Configuration

| Variable | Purpose |
| --- | --- |
| `JIRA_SITE_URL` | Jira Cloud site URL such as `https://your-domain.atlassian.net`. |
| `JIRA_PROJECT_KEY` | Destination project key, for example `OPS`. |
| `JIRA_EMAIL` | Account email for Basic auth. |
| `JIRA_API_TOKEN` | Jira API token for Basic auth. Keep it server-side only. |
| `JIRA_CLOUD_ID` | Optional Atlassian cloud ID for OAuth API routes. |
| `JIRA_OAUTH_ACCESS_TOKEN` | Optional OAuth bearer token. |

## Guardrails

- No Jira board/project changes are made by this repo.
- No cookies, browser sessions, workspace tokens, or account exports are used.
- Tests are fully mocked and do not call Atlassian.
- `.env` is ignored so local credentials are not committed.
- Error metadata redacts authorization and token values.

## Public Proof Context

Built by Kobey Dev Services as an operations/API automation proof.

- Portfolio: https://kobeydev.web.app
- GitHub org: https://github.com/git-agent-swarm
- Google Developer profile: https://me.developers.google.com/u/116492041557080639666
- Atlassian Jira Cloud REST API docs: https://developer.atlassian.com/cloud/jira/platform/rest/v3/api-group-issues/#api-rest-api-3-issue-post

## License

MIT. See `LICENSE`.
