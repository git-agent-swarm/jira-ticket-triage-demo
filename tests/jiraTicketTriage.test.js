import assert from "node:assert/strict";
import test from "node:test";
import {
  JiraTriageError,
  buildJiraIssuePayload,
  createJiraIssue,
  inferIssueType,
  issueEndpoint,
  loadConfigFromEnv,
  redactMeta,
  slugLabel,
  triageTicket
} from "../src/jiraTicketTriage.js";

function jsonResponse(payload, status = 200) {
  return {
    ok: status >= 200 && status < 300,
    status,
    async text() {
      return JSON.stringify(payload);
    }
  };
}

function fakeFetch(responseFactory) {
  const calls = [];
  const fetch = async (url, options) => {
    calls.push({
      url,
      method: options.method,
      headers: options.headers,
      body: JSON.parse(options.body)
    });
    return responseFactory(url, options, calls.length);
  };
  return { calls, fetch };
}

const urgentTicket = {
  title: "Checkout form fails when customers choose same-day service",
  description: "Cannot complete checkout. We are losing paid jobs and three users are blocked.",
  source: "website",
  customer: "VoltWorks Electrical",
  email: "ops@example.com",
  severity: "high",
  blockedUsers: 3,
  revenueImpact: 2400,
  tags: ["checkout", "lead capture"]
};

test("triages urgent broken-workflow tickets as high priority bugs", () => {
  const triage = triageTicket(urgentTicket);

  assert.equal(triage.issueType, "Bug");
  assert.equal(triage.priority, "Highest");
  assert.ok(triage.score >= 9);
  assert.deepEqual(triage.labels, [
    "website",
    "voltworks-electrical",
    "bug",
    "highest",
    "checkout",
    "lead-capture"
  ]);
});

test("infers story for feature/report requests", () => {
  assert.equal(
    inferIssueType({
      title: "Add weekly vendor summary",
      description: "Managers want a dashboard report every Friday"
    }),
    "Story"
  );
});

test("builds Jira REST v3 payload with ADF description", () => {
  const payload = buildJiraIssuePayload(urgentTicket, {
    projectKey: "OPS",
    componentName: "Website"
  });

  assert.equal(payload.fields.project.key, "OPS");
  assert.equal(payload.fields.summary, urgentTicket.title);
  assert.equal(payload.fields.issuetype.name, "Bug");
  assert.equal(payload.fields.priority.name, "Highest");
  assert.deepEqual(payload.fields.components, [{ name: "Website" }]);
  assert.equal(payload.fields.description.type, "doc");
  assert.equal(payload.fields.description.version, 1);
  assert.equal(payload.fields.description.content[0].type, "paragraph");
});

test("truncates long summaries to Jira-safe length", () => {
  const payload = buildJiraIssuePayload(
    {
      title: "x".repeat(400),
      description: "Long customer intake",
      source: "email"
    },
    { projectKey: "OPS" }
  );

  assert.equal(payload.fields.summary.length, 255);
});

test("builds site and OAuth issue endpoints", () => {
  assert.equal(
    issueEndpoint({ siteUrl: "https://example.atlassian.net/" }),
    "https://example.atlassian.net/rest/api/3/issue"
  );
  assert.equal(
    issueEndpoint({ cloudId: "abc 123", oauthAccessToken: "token" }),
    "https://api.atlassian.com/ex/jira/abc%20123/rest/api/3/issue"
  );
});

test("creates Jira issue through injected fetch using Basic auth", async () => {
  const { calls, fetch } = fakeFetch(() =>
    jsonResponse({
      id: "10001",
      key: "OPS-7",
      self: "https://example.atlassian.net/rest/api/3/issue/10001"
    })
  );

  const result = await createJiraIssue(urgentTicket, {
    siteUrl: "https://example.atlassian.net",
    projectKey: "OPS",
    email: "owner@example.com",
    apiToken: "jira-token",
    fetch
  });

  assert.equal(result.key, "OPS-7");
  assert.equal(calls.length, 1);
  assert.equal(calls[0].url, "https://example.atlassian.net/rest/api/3/issue");
  assert.equal(calls[0].method, "POST");
  assert.match(calls[0].headers.authorization, /^Basic /);
  assert.equal(calls[0].headers["content-type"], "application/json");
  assert.equal(calls[0].body.fields.project.key, "OPS");
});

test("creates Jira issue through OAuth cloud endpoint", async () => {
  const { calls, fetch } = fakeFetch(() => jsonResponse({ id: "10002", key: "OPS-8" }));

  await createJiraIssue(urgentTicket, {
    cloudId: "cloud-id",
    oauthAccessToken: "oauth-token",
    projectKey: "OPS",
    fetch
  });

  assert.equal(calls[0].url, "https://api.atlassian.com/ex/jira/cloud-id/rest/api/3/issue");
  assert.equal(calls[0].headers.authorization, "Bearer oauth-token");
});

test("rejects missing config before network calls", async () => {
  const { calls, fetch } = fakeFetch(() => jsonResponse({}));

  await assert.rejects(
    () =>
      createJiraIssue(urgentTicket, {
        siteUrl: "https://example.atlassian.net",
        projectKey: "",
        email: "owner@example.com",
        apiToken: "jira-token",
        fetch
      }),
    /projectKey/
  );
  assert.equal(calls.length, 0);
});

test("redacts authorization from Jira failure metadata", async () => {
  const { fetch } = fakeFetch(() =>
    jsonResponse(
      {
        errorMessages: ["No project found"],
        token: "do-not-print"
      },
      400
    )
  );

  await assert.rejects(
    () =>
      createJiraIssue(urgentTicket, {
        siteUrl: "https://example.atlassian.net",
        projectKey: "OPS",
        email: "owner@example.com",
        apiToken: "jira-token",
        fetch
      }),
    (error) => {
      assert.ok(error instanceof JiraTriageError);
      const serialized = JSON.stringify(error.meta);
      assert.match(serialized, /\[redacted\]/);
      assert.doesNotMatch(serialized, /jira-token|do-not-print/);
      return true;
    }
  );
});

test("loads config from environment-shaped objects", () => {
  assert.deepEqual(
    loadConfigFromEnv({
      JIRA_SITE_URL: "https://example.atlassian.net",
      JIRA_PROJECT_KEY: "OPS",
      JIRA_EMAIL: "owner@example.com",
      JIRA_API_TOKEN: "token",
      JIRA_CLOUD_ID: "cloud-id",
      JIRA_OAUTH_ACCESS_TOKEN: "oauth-token"
    }),
    {
      siteUrl: "https://example.atlassian.net",
      projectKey: "OPS",
      email: "owner@example.com",
      apiToken: "token",
      cloudId: "cloud-id",
      oauthAccessToken: "oauth-token"
    }
  );
});

test("sanitizes labels and redacts auth strings", () => {
  assert.equal(slugLabel("Lead Capture / Client Portal!"), "lead-capture-client-portal");
  assert.equal(
    redactMeta("Authorization: Basic abc123 and Bearer token.secret"),
    "Authorization: Basic [redacted] and Bearer [redacted]"
  );
});
